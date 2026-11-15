// Uzman model seçim motoru (Aşama 10.5). Ağırlıklı ve ayarlanabilir puanlama; sıralama:
//   1) ZORUNLU yetenek, kullanılabilirlik, bağlam ve gizlilik filtreleri (maliyet puanından ÖNCE) —
//      görsel üretemeyen ucuz bir LLM görsel motoru olarak asla seçilmez.
//   2) Bütçe filtresi (kullanıcının sınırı asla aşılmaz; fiyatı bilinmeyen bulut modeli sınır varken elenir).
//   3) Puan: yetenek uyumu, kalite kademesi, gerçek görev başarısı, benchmark, maliyet, bağlam yeterliliği,
//      tool calling güvenilirliği, hız, kullanıcı tercihi, gizlilik, kullanılabilirlik.
//   4) Otomatik seçim yalnızca onay gerektirmeyen adaylar arasından yapılır: yerel modeller veya halihazırda veri gönderilen
//      bulut sağlayıcısının modelleri. Başka bulut sağlayıcısı yalnızca öneri olur (yerelden buluta izinsiz geçiş yok).
// Sabit (pinned) veya manuel model korunur; erişilemezse otomatik değiştirilmez, kullanıcıya bildirilir.
import type { ModelPerfRow, ModelRef, PerformanceReport, TaskCategory } from '@shared/types'
import {
  CAPABILITY_SOURCE_LABEL,
  MODEL_CAP_LABEL,
  QUALITY_TIERS,
  QUALITY_TIER_LABEL,
  type BudgetAssessment,
  type CandidateScore,
  type ModelCapKey,
  type QualityTier,
  type RegistryEntry,
  type RoleProfileId,
  type RoutingAnalysis,
  type RoutingCategory,
  type RoutingDecision,
  type RoutingWeights,
  type SelectionSource
} from '@shared/routing-types'
import { entryCost, type BenchStat } from './registry'
import { engineHint } from './analyze'
import { matchesPreferredName } from './profiles'

export interface SelectInput {
  analysis: RoutingAnalysis
  profile: RoleProfileId
  registry: RegistryEntry[]
  perf: PerformanceReport | null
  benchmark: BenchStat[]
  weights: RoutingWeights
  /**
   * Onaysız otomatik seçilebilecek bulut sağlayıcıları (ör. merkezi model bulutta ve onaylıysa onun sağlayıcısı).
   * Boşsa yalnızca yerel modeller otomatik seçilir.
   */
  autoCloudProviders: string[]
  /** Rolün sabit modeli */
  pin: ModelRef | null
  /** Kullanıcının bu görev için elle seçtiği model */
  manual: ModelRef | null
  /** Planlayıcı/kullanıcı tercih listesi */
  preferred: ModelRef[]
  /** Mevcut model (bağlam sürekliliği) */
  current: ModelRef | null
  /** Uygulanan en sıkı bütçe sınırı */
  budget: { limitUsd: number | null; label: string | null }
  now?: number
}

export const sameRef = (a: ModelRef | null | undefined, b: ModelRef | null | undefined): boolean => !!a && !!b && a.providerId === b.providerId && a.modelId === b.modelId
export const refKey = (r: ModelRef): string => `${r.providerId}/${r.modelId}`
const rank = (t: QualityTier): number => QUALITY_TIERS.indexOf(t)

/** Yönlendirici kategorisi → performans kaydı (9.1) kategorisi */
export const PERF_CATEGORY: Record<RoutingCategory, TaskCategory | null> = {
  complex_coding: 'codegen',
  routine_coding: 'codegen',
  debugging: 'bugfix',
  refactoring: 'refactor',
  architecture: 'architecture',
  code_review: 'review',
  testing: 'testing',
  creative_direction: null,
  ui_ux: 'codegen',
  graphic_design: null,
  image_prompt_engineering: null,
  motion_design: null,
  animation: 'codegen',
  web_research: 'browser',
  deep_research: 'research',
  technical_research: 'research',
  data_analysis: 'research',
  document_analysis: 'docs',
  image_generation: null,
  image_editing: null,
  video_generation: null,
  tts: null,
  asr: null,
  music_generation: null,
  sound_effects: null
}

function qualityFit(tier: QualityTier | null, min: QualityTier): number {
  if (!tier) return 0.5
  const d = rank(tier) - rank(min)
  if (d === 0) return 1
  if (d > 0) return Math.max(0.5, 1 - 0.15 * d)
  return d === -1 ? 0.25 : 0
}

const capScore = (e: RegistryEntry, k: ModelCapKey): number => {
  const c = e.capabilities[k]
  if (c.value === 'no') return 0.2
  if (c.value === 'unknown') return 0.5
  return c.source === 'inferred' ? 0.8 : 1
}

interface Work {
  e: RegistryEntry
  cost: number | null
  excluded: string | null
  budgetExcluded: boolean
  needsConsent: string | null
  reasons: string[]
  parts: Partial<Record<keyof RoutingWeights, number>>
  score: number
}

/** Bütçe dışındaki zorunlu filtreler; ilk başarısız koşulun gerekçesi döner */
function hardFilter(e: RegistryEntry, a: RoutingAnalysis): string | null {
  if (e.kind !== 'llm') return 'Medya motoru; ajan modeli olarak kullanılamaz'
  if (!e.available) return `Kullanılamıyor: ${e.availabilityReason ?? 'sağlayıcı bağlı değil'}`
  if (!e.executable) return e.executableReason ?? 'Çalıştırılamaz'
  for (const k of a.requiredCaps) if (e.capabilities[k].value === 'no') return `${MODEL_CAP_LABEL[k]} desteklemiyor (${CAPABILITY_SOURCE_LABEL[e.capabilities[k].source]})`
  if (e.contextLength && a.requiredContextTokens + a.estimatedOutputTokens > e.contextLength * 0.75) {
    return `Bağlam penceresi yetersiz (~${a.requiredContextTokens + a.estimatedOutputTokens} token gerekli, model ${e.contextLength}); içerik kırpılmaz`
  }
  if (a.privacy === 'local_only' && e.locality === 'cloud') return 'Gizlilik tercihi: yalnızca yerel modeller'
  return null
}

function perfRows(perf: PerformanceReport | null, ref: ModelRef, cat: TaskCategory | null): { cat: ModelPerfRow | null; all: ModelPerfRow | null } {
  if (!perf) return { cat: null, all: null }
  const m = (r: ModelPerfRow): boolean => r.providerId === ref.providerId && r.modelId === ref.modelId
  return { cat: cat ? (perf.byCategory.find((r) => m(r) && r.category === cat) ?? null) : null, all: perf.rows.find(m) ?? null }
}

function adjustedWeights(w: RoutingWeights, a: RoutingAnalysis): RoutingWeights {
  const x = { ...w }
  if (a.latency === 'fast') x.speed *= 2
  if (a.latency === 'quality') x.speed *= 0.5
  if (a.quality === 'max') {
    x.quality *= 1.5
    x.cost *= 0.6
  }
  if (a.quality === 'economy') x.cost *= 1.5
  if (!a.requiredCaps.includes('tool_calling')) x.tools = 0
  return x
}

function describe(e: RegistryEntry, cost: number | null): string {
  return cost === null ? `${e.displayName}: maliyet bilinmiyor` : cost === 0 ? `${e.displayName}: ${e.locality === 'local' ? 'yerel, $0' : 'ücretsiz'}` : `${e.displayName}: ~$${cost.toFixed(4)}`
}

function toScore(w: Work): CandidateScore {
  return {
    ref: w.e.ref,
    label: w.e.displayName,
    providerName: w.e.providerName,
    locality: w.e.locality,
    tier: w.e.tier,
    score: Math.round(w.score * 1000) / 1000,
    parts: w.parts,
    estimatedCostUsd: w.cost,
    excluded: w.excluded,
    needsConsent: w.needsConsent,
    reasons: w.reasons
  }
}

/** Medya motoru seçimi: yalnızca istenen yeteneği GERÇEKTEN ("yes") olan ve CodePartner'da çalıştırılabilen girdiler */
function selectEngine(a: RoutingAnalysis, registry: RegistryEntry[]): { chosen: RegistryEntry | null; scores: CandidateScore[]; reason: string | null } {
  const cap = a.engineCap!
  const scores: CandidateScore[] = []
  const viable: RegistryEntry[] = []
  for (const e of registry) {
    const c = e.capabilities[cap]
    let excluded: string | null = null
    if (c.value !== 'yes') excluded = `${MODEL_CAP_LABEL[cap]} yapamaz${c.value === 'unknown' ? ' (desteği bilinmiyor)' : ''}`
    else if (e.kind !== 'media' && e.executableReason) excluded = e.executableReason
    else if (!e.available) excluded = `Kullanılamıyor: ${e.availabilityReason ?? 'kurulu değil'}`
    else if (a.privacy === 'local_only' && e.locality === 'cloud') excluded = 'Gizlilik tercihi: yalnızca yerel'
    const cs: CandidateScore = {
      ref: e.ref,
      label: e.displayName,
      providerName: e.providerName,
      locality: e.locality,
      tier: e.tier,
      score: excluded ? 0 : 1,
      parts: {},
      estimatedCostUsd: e.locality === 'local' ? 0 : null,
      excluded,
      needsConsent: null,
      reasons: excluded ? [] : [`${MODEL_CAP_LABEL[cap]}: ${CAPABILITY_SOURCE_LABEL[c.source]}${c.note ? ` (${c.note})` : ''}`, e.license ? `Lisans: ${e.license}` : ''].filter(Boolean)
    }
    if (!excluded) viable.push(e)
    // Elenenlerden yalnızca bu yeteneği iddia eden girdiler + yetenekten yoksun en ucuz birkaç LLM gösterilir (açıklanabilirlik)
    scores.push(cs)
  }
  const claimed = scores.filter((s) => !s.excluded || registry.find((e) => sameRef(e.ref, s.ref))!.capabilities[cap].value === 'yes')
  const lacking = scores
    .filter((s) => s.excluded && registry.find((e) => sameRef(e.ref, s.ref))!.kind === 'llm' && registry.find((e) => sameRef(e.ref, s.ref))!.capabilities[cap].value !== 'yes' && registry.find((e) => sameRef(e.ref, s.ref))!.available)
    .map((s) => ({ s, c: entryCost(registry.find((e) => sameRef(e.ref, s.ref))!, 1000, 1000) ?? Infinity }))
    .sort((x, y) => x.c - y.c)
    .slice(0, 3)
    .map((x) => x.s)
  const chosen = viable[0] ?? null
  return { chosen, scores: [...claimed, ...lacking], reason: chosen ? null : `${MODEL_CAP_LABEL[cap]} için kullanılabilir motor yok — ${engineHint(cap)}` }
}

/** Görev için uzman model seçer; her zaman açıklanabilir bir karar döner (seçim yapılamasa bile) */
export function selectModel(i: SelectInput): RoutingDecision {
  const a = i.analysis
  const w = adjustedWeights(i.weights, a)
  const now = i.now ?? Date.now()
  const rationale: string[] = []
  const options: string[] = []
  let requiresApproval = false
  let approvalReason: string | null = null
  const perfCat = PERF_CATEGORY[a.category]

  // Medya motoru (multimodal görevler)
  let engine: { chosen: RegistryEntry | null; scores: CandidateScore[]; reason: string | null } = { chosen: null, scores: [], reason: null }
  if (a.engineCap) engine = selectEngine(a, i.registry)
  const unsupported = a.unsupportedReason ?? (a.engineCap && !engine.chosen ? engine.reason : null)

  // 1) Zorunlu filtreler
  const works: Work[] = i.registry
    .filter((e) => e.kind === 'llm')
    .map((e) => {
      const cost = entryCost(e, a.estimatedInputTokens, a.estimatedOutputTokens)
      return { e, cost, excluded: hardFilter(e, a), budgetExcluded: false, needsConsent: null, reasons: [], parts: {}, score: 0 }
    })
  // 2) Bütçe
  const limit = i.budget.limitUsd
  for (const x of works) {
    if (x.excluded || limit === null || x.e.locality === 'local') continue
    if (x.cost === null) {
      x.excluded = 'Fiyat bilinmiyor; bütçe sınırı doğrulanamaz'
      x.budgetExcluded = true
    } else if (x.cost > limit) {
      x.excluded = `Tahmini maliyet bütçeyi aşıyor ($${x.cost.toFixed(4)} > $${limit.toFixed(4)})`
      x.budgetExcluded = true
    }
  }
  // Onay gerektiren buluta geçiş
  for (const x of works) {
    if (x.e.locality === 'cloud' && !i.autoCloudProviders.includes(x.e.ref.providerId)) x.needsConsent = 'Bulut modeli: veri paylaşımı onayı gerekir (otomatik seçilmez)'
  }

  // 3) Puan (bütçeye takılanlar dahil — kalite farkını açıklamak için)
  const scored = works.filter((x) => !x.excluded || x.budgetExcluded)
  const costs = scored.map((x) => x.cost).filter((c): c is number => c !== null && c > 0)
  const minC = Math.min(...costs)
  const maxC = Math.max(...costs)
  const durations = scored.map((x) => perfRows(i.perf, x.e.ref, null).all?.avgDurationMs ?? null).filter((d): d is number => d !== null)
  const [minD, maxD] = [Math.min(...durations), Math.max(...durations)]
  const total = Object.values(w).reduce((s, v) => s + v, 0) || 1
  for (const x of scored) {
    const e = x.e
    const p: Partial<Record<keyof RoutingWeights, number>> = {}
    const r: string[] = []
    // Yetenek uyumu: zorunluların "bilinmiyor" olması ve güçlü yönler
    const req = a.requiredCaps.map((k) => capScore(e, k))
    const str = a.strengths.map((k) => capScore(e, k))
    const all = [...req, ...str]
    p.capability = all.length ? all.reduce((s, v) => s + v, 0) / all.length : 1
    for (const k of a.requiredCaps) if (e.capabilities[k].value === 'unknown') r.push(`${MODEL_CAP_LABEL[k]} desteği bilinmiyor`)
    for (const k of a.strengths) if (e.capabilities[k].value === 'yes') r.push(`${MODEL_CAP_LABEL[k]}: ${CAPABILITY_SOURCE_LABEL[e.capabilities[k].source]}`)
    // Kalite kademesi
    p.quality = qualityFit(e.tier, a.minTier)
    r.push(e.tier ? `Kademe ${QUALITY_TIER_LABEL[e.tier]} (${CAPABILITY_SOURCE_LABEL[e.tierSource]}); gereken ≥ ${QUALITY_TIER_LABEL[a.minTier]}` : `Kademe bilinmiyor; gereken ≥ ${QUALITY_TIER_LABEL[a.minTier]}`)
    // Gerçek görev başarısı
    const pr = perfRows(i.perf, e.ref, perfCat)
    const th = i.perf?.thresholds ?? { minTasks: 3, minToolCalls: 5, minCategoryTasks: 2 }
    if (pr.cat && pr.cat.tasks >= th.minCategoryTasks && pr.cat.successRate !== null) {
      p.success = pr.cat.successRate
      r.push(`Bu görev türünde başarı %${Math.round(pr.cat.successRate * 100)} (${pr.cat.tasks} gerçek görev)`)
    } else if (pr.all && pr.all.tasks >= th.minTasks && pr.all.successRate !== null) {
      p.success = pr.all.successRate
      r.push(`Genel başarı %${Math.round(pr.all.successRate * 100)} (${pr.all.tasks} gerçek görev)`)
    } else p.success = 0.5
    // Benchmark
    const b = i.benchmark.find((s) => s.providerId === e.ref.providerId && s.modelId === e.ref.modelId)
    if (b && b.tasks > 0) {
      p.benchmark = b.completed / b.tasks
      r.push(`Benchmark ${b.completed}/${b.tasks}`)
    } else p.benchmark = 0.5
    // Maliyet (logaritmik göreli ölçek; yerel/ücretsiz 1, bilinmiyor 0.4)
    if (x.cost === null) p.cost = 0.4
    else if (x.cost === 0 || !costs.length) p.cost = 1
    else p.cost = maxC > minC ? 1 - Math.log10(1 + (x.cost - minC) / minC) / Math.log10(1 + (maxC - minC) / minC) : 1
    r.push(describe(e, x.cost).replace(`${e.displayName}: `, 'Maliyet: '))
    // Bağlam yeterliliği
    const need = a.estimatedInputTokens + a.estimatedOutputTokens
    p.context = e.contextLength ? (need <= e.contextLength * 0.3 ? 1 : need <= e.contextLength * 0.5 ? 0.85 : 0.6) : 0.5
    if (!e.contextLength) r.push('Bağlam penceresi bilinmiyor')
    // Tool calling güvenilirliği
    if (pr.all && pr.all.toolCalls >= th.minToolCalls && pr.all.toolSuccessRate !== null) {
      p.tools = pr.all.toolSuccessRate
      r.push(`Araç çağrısı başarısı %${Math.round(pr.all.toolSuccessRate * 100)} (${pr.all.toolCalls} çağrı)`)
    } else p.tools = e.capabilities.tool_calling.value === 'yes' ? (e.capabilities.tool_calling.source === 'inferred' ? 0.6 : 0.75) : 0.4
    // Hız
    const d = pr.all?.avgDurationMs ?? null
    p.speed = d !== null && durations.length > 1 && maxD > minD ? 1 - (d - minD) / (maxD - minD) : 0.5
    // Kullanıcı tercihi
    const pref = i.preferred.some((m) => sameRef(m, e.ref)) ? 1 : matchesPreferredName(i.profile, `${e.ref.modelId} ${e.displayName}`) ? 0.8 : sameRef(i.current, e.ref) ? 0.6 : 0.3
    p.preference = pref
    if (pref === 1) r.push('Tercih edilen model')
    else if (pref === 0.8) r.push('Rol profilinin tercih ettiği aile (katalogda mevcut)')
    else if (pref === 0.6) r.push('Mevcut model (bağlam sürekliliği)')
    // Gizlilik
    p.privacy = e.locality === 'local' ? 1 : 0.6
    // Kullanılabilirlik
    p.availability = e.availabilityReason ? 0.7 : 1
    x.parts = Object.fromEntries(Object.entries(p).map(([k, v]) => [k, Math.round(v * 1000) / 1000]))
    x.score = (Object.keys(w) as Array<keyof RoutingWeights>).reduce((s, k) => s + (p[k] ?? 0) * w[k], 0) / total
    x.reasons = r
  }
  const byScore = (p: Work, q: Work): number => q.score - p.score || (p.cost ?? Infinity) - (q.cost ?? Infinity)
  const viable = scored.filter((x) => !x.excluded).sort(byScore)
  // Kaliteyi sağlayan adaylar önce: gereken kademeyi karşılayanlar arasından en iyi puan (maliyet puanın parçasıdır →
  // kaliteyi sağlayan en ekonomik aday öne çıkar; en pahalı model kendiliğinden seçilmez)
  const meets = (x: Work): boolean => (x.e.tier ? rank(x.e.tier) >= rank(a.minTier) : a.minTier === 'light')
  const order = (list: Work[]): Work[] => [...list.filter(meets), ...list.filter((x) => !meets(x))]
  const autoPick = order(viable.filter((x) => !x.needsConsent))

  // 4) Seçim: manuel > sabit > otomatik
  let source: SelectionSource = 'automatic'
  let chosen: Work | null = null
  const fixed = i.manual ?? i.pin
  if (fixed) {
    source = i.manual ? 'manual' : 'pinned'
    const label = source === 'manual' ? 'Elle seçilen' : 'Sabitlenen'
    const w0 = works.find((x) => sameRef(x.e.ref, fixed))
    if (!w0) {
      requiresApproval = true
      approvalReason = `${label} model (${refKey(fixed)}) kayıtta yok veya erişilemiyor; otomatik olarak değiştirilmedi.`
      options.push(...autoPick.slice(0, 3).map((x) => `Bu görev için ${describe(x.e, x.cost)} kullanılabilir (onayınızla)`))
    } else if (!w0.e.available) {
      requiresApproval = true
      approvalReason = `${label} model şu an kullanılamıyor (${w0.e.availabilityReason ?? 'bağlantı yok'}); otomatik olarak değiştirilmedi.`
      options.push(...autoPick.slice(0, 3).map((x) => `Bu görev için ${describe(x.e, x.cost)} kullanılabilir (onayınızla)`))
    } else {
      chosen = w0
      rationale.push(`${label} model korunuyor: ${w0.e.displayName}`)
      if (w0.excluded && !w0.budgetExcluded) {
        requiresApproval = true
        approvalReason = `${label} model bu görevin bir koşulunu karşılamıyor: ${w0.excluded}`
      } else if (w0.budgetExcluded) {
        requiresApproval = true
        approvalReason = `${label} model bütçe sınırını aşıyor: ${w0.excluded}`
      }
      if (approvalReason) rationale.push(approvalReason)
    }
  } else if (!unsupported) {
    chosen = autoPick[0] ?? null
    if (chosen && !meets(chosen)) {
      rationale.push(`Gereken kalite kademesinde (≥ ${QUALITY_TIER_LABEL[a.minTier]}) onaysız seçilebilecek aday yok; en uygun aday seçildi.`)
      const better = viable.filter((x) => x.needsConsent && meets(x)).slice(0, 2)
      for (const x of better) options.push(`Onayınızla daha güçlü model: ${describe(x.e, x.cost)} — ${x.needsConsent}`)
    }
  }

  // Bütçe değerlendirmesi
  const budget: BudgetAssessment = { limitUsd: limit, limitLabel: i.budget.label, status: 'ok', note: null, qualityGap: null, splitSuggestion: null }
  const unconstrained = order(scored.filter((x) => !x.needsConsent).sort(byScore))[0] ?? null
  if (source === 'automatic' && !unsupported) {
    if (!chosen && unconstrained?.budgetExcluded) {
      budget.status = 'insufficient'
      budget.note = `${i.budget.label ?? 'Bütçe'} ($${limit?.toFixed(4)}) bu görev için yetmiyor; hiçbir uygun model sınırın altında değil.`
      budget.splitSuggestion = 'Görevi daha küçük parçalara bölün, yerel bir model etkinleştirin veya bütçeyi artırın.'
      options.push(budget.splitSuggestion)
      if (unconstrained.cost !== null) options.push(`${unconstrained.e.displayName} ile tahmini maliyet $${unconstrained.cost.toFixed(4)} (bütçeyi artırırsanız)`)
    } else if (chosen && unconstrained && unconstrained.budgetExcluded && !sameRef(unconstrained.e.ref, chosen.e.ref)) {
      budget.status = 'downgraded'
      const gap = unconstrained.e.tier && chosen.e.tier ? rank(unconstrained.e.tier) - rank(chosen.e.tier) : 0
      budget.note = `Bütçe nedeniyle daha ekonomik model seçildi: ${chosen.e.displayName} (${unconstrained.e.displayName} tahmini $${unconstrained.cost?.toFixed(4) ?? '?'} > sınır $${limit?.toFixed(4)}).`
      budget.qualityGap =
        gap > 0
          ? `Kalite farkı: ${QUALITY_TIER_LABEL[unconstrained.e.tier!]} → ${QUALITY_TIER_LABEL[chosen.e.tier!]} (${gap} kademe düşük)`
          : 'Belirgin kademe farkı yok (puan farkı: ' + (unconstrained.score - chosen.score).toFixed(3) + ')'
      if (a.complexity !== 'simple') budget.splitSuggestion = 'Görev bölünürse güçlü model yalnızca kritik parçada kullanılabilir.'
      if (!meets(chosen) && meets(unconstrained)) {
        requiresApproval = true
        approvalReason = `Bütçe sınırı nedeniyle gereken kalite kademesinin altında bir model seçildi (${budget.qualityGap}); onayınız gerekir.`
      }
    }
  }
  if (chosen && chosen.cost === null && chosen.e.locality === 'cloud' && budget.status === 'ok') {
    budget.status = 'unknown_cost'
    budget.note = `Tahmini maliyet bilinmiyor (${chosen.e.priceNote ?? 'fiyat yok'}).`
  }

  // Gerekçe
  if (unsupported) {
    rationale.push(`Bu görev bu kurulumda çalıştırılamaz: ${unsupported}. Yalnızca öneri üretildi.`)
    const sugg = engine.scores.filter((s) => s.excluded && i.registry.find((e) => sameRef(e.ref, s.ref))?.capabilities[a.engineCap ?? 'music'].value === 'yes')
    for (const s of sugg) options.push(`${s.label}: ${s.excluded}`)
    if (a.engineCap) options.push(engineHint(a.engineCap))
  } else if (chosen && source === 'automatic') {
    rationale.push(`${chosen.e.displayName} (${chosen.e.providerName}) en yüksek puanı aldı (${chosen.score.toFixed(3)}).`)
    rationale.push(...chosen.reasons.slice(0, 4))
    const pricier = viable.filter((x) => x !== chosen && (x.cost ?? 0) > (chosen!.cost ?? 0) && x.e.tier && chosen!.e.tier && rank(x.e.tier) > rank(chosen!.e.tier))
    if (pricier.length) rationale.push(`Daha pahalı/güçlü adaylar gerekmedi: görev ${QUALITY_TIER_LABEL[a.minTier]} kademeyle karşılanıyor.`)
  } else if (!chosen && source === 'automatic') {
    const consent = viable.filter((x) => x.needsConsent)
    rationale.push(budget.status === 'insufficient' ? (budget.note ?? 'Bütçe yetersiz') : 'Kurallara uyan ve onay gerektirmeyen kullanılabilir model yok.')
    for (const x of consent.slice(0, 3)) options.push(`${describe(x.e, x.cost)} — ${x.needsConsent}`)
  }
  if (engine.chosen) rationale.unshift(`Motor: ${engine.chosen.displayName} (${engine.chosen.license ?? 'lisans bilinmiyor'}); ${MODEL_CAP_LABEL[a.engineCap!]} yapamayan modeller motor olarak elendi.`)
  for (const l of a.limitations) rationale.push(`Sınırlama: ${l}`)

  const candidates = [...viable, ...works.filter((x) => x.excluded && !x.budgetExcluded), ...scored.filter((x) => x.budgetExcluded)].map(toScore)
  // Görünüm: önce uygun adaylar (puan sırası), sonra elenenlerden en ilgili olanlar
  const shown = [...candidates.filter((c) => !c.excluded), ...candidates.filter((c) => c.excluded).slice(0, 12)]
  const viableCount = viable.length
  const candidateNote =
    viableCount >= 3
      ? null
      : viableCount === 0
        ? 'Uygun aday bulunamadı.'
        : `Yalnızca ${viableCount} uygun aday değerlendirilebildi (en az 3 hedeflenir); diğerleri yetenek, bağlam, gizlilik, bütçe veya kullanılabilirlik nedeniyle elendi.`
  if (source === 'automatic' && chosen && chosen.needsConsent) requiresApproval = true

  const c = chosen?.e ?? null
  return {
    profile: i.profile,
    analysis: a,
    source,
    chosen: unsupported ? null : (c?.ref ?? null),
    chosenLabel: c?.displayName ?? null,
    chosenProvider: c?.providerName ?? null,
    chosenLocality: c?.locality ?? null,
    engine: engine.chosen?.ref ?? null,
    engineLabel: engine.chosen?.displayName ?? null,
    rationale,
    estimatedCostUsd: chosen ? chosen.cost : null,
    estimatedTokens: { input: a.estimatedInputTokens, output: a.estimatedOutputTokens },
    candidates: shown,
    engineCandidates: engine.scores,
    candidateNote,
    budget,
    requiresApproval,
    approvalReason,
    options: [...new Set(options)],
    createdAt: now
  }
}
