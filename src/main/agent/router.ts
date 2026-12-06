// Intelligent Model Router (Aşama 9.5). Kriterler: görev türü, tool calling, vision, bağlam penceresi,
// geçmiş başarı (yalnızca gerçek görevlerden), maliyet, tahmini token, gecikme, kullanıcı tercihi,
// gizlilik ve kullanılabilirlik. Kurallar:
// - Yerelden buluta OTOMATİK geçiş yok: bulut aday yalnızca öneri olur, geçiş mevcut `cloudAck` onay akışından geçer.
// - Kullanıcının maliyet sınırı aşılamaz; fiyatı bilinmeyen bulut model maliyet sınırı varken elenir.
// - Bağlam penceresi mevcut geçmişi + görevi sığdıramayan model elenir (model değişiminde bağlam kaybı olmaz).
// - Yetkinlik eşiği: görev kategorisi + karmaşıklıktan gereken minimum seviye çıkar; yetersiz model asla önerilmez.
// - Öneri gürültüsü yok: ücretsiz→ücretsiz yalnızca belirgin üstünlükte; pahalı model seçiliyse yalnızca yeterli ve ucuz alternatif;
//   uygun alternatif yoksa mevcut model döner (öneri çubuğu gösterilmez).
import type { ModelInfo, ModelRef, PerformanceReport, RouteDecision, RouterSettings, TaskCategory } from '@shared/types'
import { tierRank, tierShortfall, type Complexity, type TierRule } from './model-tiers'

export interface RouteCandidate {
  ref: ModelRef
  info: ModelInfo
  locality: 'local' | 'cloud'
  available: boolean
}

export interface RouteInput {
  category: TaskCategory | null
  needsTools: boolean
  needsVision: boolean
  /** Mevcut oturum geçmişi + görev için tahmini giriş tokenı */
  estimatedTokens: number
  current: ModelRef | null
  currentLocality: 'local' | 'cloud' | null
  candidates: RouteCandidate[]
  perf: PerformanceReport
  prefs: RouterSettings
  /** Görev karmaşıklığı (verilmezse 'simple'); bkz. inferComplexity */
  complexity?: Complexity
  /** Yetkinlik tablosu (verilmezse varsayılan MODEL_TIER_RULES) */
  tiers?: TierRule[]
}

/** Başarı farkı bu eşiği aşmadıkça iki model "aynı yetkinlikte" sayılıp öneri yapılmaz */
const SUCCESS_MARGIN = 0.15
/** Pahalı modelde alternatif en az bu oranda ucuz olmalı */
const CHEAPER_RATIO = 0.8

const W = { success: 0.35, tools: 0.15, cost: 0.2, latency: 0.1, pref: 0.1, capability: 0.1 }
const DEFAULT_OUTPUT_TOKENS = 1000

const same = (a: ModelRef | null, b: ModelRef): boolean => !!a && a.providerId === b.providerId && a.modelId === b.modelId

/** Görev başına tahmini maliyet (giriş + beklenen çıkış). Yerel → 0; fiyat yoksa null. */
export function estimateTaskCost(c: RouteCandidate, inputTokens: number, outputTokens: number): number | null {
  if (c.locality === 'local') return 0
  if (c.info.free) return 0
  if (!c.info.pricing || c.info.pricingVariable) return null
  return inputTokens * c.info.pricing.prompt + outputTokens * c.info.pricing.completion
}

/**
 * Önerinin oturuma otomatik uygulanabilmesi: buluta yeni geçiş (veya başka bulut sağlayıcısı) onay gerektirir.
 * 2.1: ücretli bir modele otomatik geçiş yalnızca mevcut model de ücretliyse ve yeni modelin maliyeti bilinen ve
 * daha düşük/eşitse olur; ücretsiz ya da maliyeti bilinmeyen modelden ücretliye, ya da daha pahalı modele geçiş onaysız yapılmaz.
 * Maliyetler verilmezse (eski çağıranlar) yalnızca gizlilik kuralı uygulanır.
 */
export function switchNeedsConsent(current: ModelRef | null, currentLocality: 'local' | 'cloud' | null, next: RouteCandidate, cost?: { current: number | null; next: number | null }): boolean {
  if (next.locality === 'local') return false
  if (!(currentLocality === 'cloud' && current?.providerId === next.ref.providerId)) return true
  if (!cost || cost.next === 0) return false
  return !(cost.current !== null && cost.current > 0 && cost.next !== null && cost.next <= cost.current)
}

export function routeModel(i: RouteInput): RouteDecision {
  const scores: RouteDecision['scores'] = []
  const complexity: Complexity = i.complexity ?? 'simple'
  const viable: Array<{ c: RouteCandidate; cost: number | null; reasons: string[]; parts: Record<keyof typeof W, number>; successKnown: boolean }> = []
  for (const c of i.candidates) {
    const reasons: string[] = []
    const rowCat = i.perf.byCategory.find((r) => r.providerId === c.ref.providerId && r.modelId === c.ref.modelId && r.category === i.category)
    const row = i.perf.rows.find((r) => r.providerId === c.ref.providerId && r.modelId === c.ref.modelId)
    const outTokens = rowCat?.avgOutputTokens ?? row?.avgOutputTokens ?? DEFAULT_OUTPUT_TOKENS
    const cost = estimateTaskCost(c, i.estimatedTokens, outTokens)
    let excluded: string | undefined
    let short: string | null
    if (!c.available) excluded = 'Sağlayıcı bağlı değil veya devre dışı'
    else if (i.needsTools && c.info.capabilities.tools === 'no') excluded = 'Tool calling desteklemiyor'
    else if (i.needsVision && c.info.capabilities.vision !== 'yes') excluded = 'Görsel (vision) desteği yok'
    else if ((short = tierShortfall(c.info, i.category, complexity, i.tiers))) excluded = short
    else if (c.info.capabilities.contextLength && i.estimatedTokens > c.info.capabilities.contextLength * 0.75) excluded = `Bağlam penceresi yetersiz (${c.info.capabilities.contextLength} token)`
    else if (i.prefs.preferLocal && c.locality === 'cloud') excluded = 'Gizlilik tercihi: yalnızca yerel modeller'
    else if (i.prefs.maxCostPerTaskUsd !== null && c.locality === 'cloud' && cost === null) excluded = 'Fiyat bilinmiyor; maliyet sınırı doğrulanamaz'
    else if (i.prefs.maxCostPerTaskUsd !== null && cost !== null && cost > i.prefs.maxCostPerTaskUsd) excluded = `Tahmini maliyet sınırı aşıyor ($${cost.toFixed(4)} > $${i.prefs.maxCostPerTaskUsd})`
    if (excluded) {
      scores.push({ ref: c.ref, score: 0, reasons: [], excluded, estimatedCostUsd: cost, locality: c.locality })
      continue
    }
    // Geçmiş başarı: önce görev türü (≥2 görev), sonra genel (≥3 görev); yoksa nötr
    let success = 0.5
    let successKnown = true
    if (rowCat && rowCat.tasks >= i.perf.thresholds.minCategoryTasks && rowCat.successRate !== null) {
      success = rowCat.successRate
      reasons.push(`Bu görev türünde başarı %${Math.round(success * 100)} (${rowCat.tasks} görev)`)
    } else if (row && row.tasks >= i.perf.thresholds.minTasks && row.successRate !== null) {
      success = row.successRate
      reasons.push(`Genel başarı %${Math.round(success * 100)} (${row.tasks} görev)`)
    } else {
      successKnown = false
      reasons.push('Geçmiş başarı verisi yok (nötr)')
    }
    let tools = 0.5
    if (i.needsTools && row && row.toolCalls >= i.perf.thresholds.minToolCalls && row.toolSuccessRate !== null) {
      tools = row.toolSuccessRate
      reasons.push(`Araç çağrısı başarısı %${Math.round(tools * 100)}`)
    }
    const capability = !i.needsTools || c.info.capabilities.tools === 'yes' ? 1 : 0.5
    if (i.needsTools && c.info.capabilities.tools !== 'yes') reasons.push('Tool calling desteği bilinmiyor')
    const pref = (i.prefs.preferredModels.some((p) => same(p, c.ref)) ? 0.7 : 0) + (same(i.current, c.ref) ? 0.3 : 0)
    if (same(i.current, c.ref)) reasons.push('Mevcut model (bağlam sürekliliği)')
    if (i.prefs.preferredModels.some((p) => same(p, c.ref))) reasons.push('Tercih edilen model')
    reasons.push(cost === null ? 'Maliyet bilinmiyor' : cost === 0 ? (c.locality === 'local' ? 'Yerel: API maliyeti $0' : 'Ücretsiz model') : `Tahmini maliyet $${cost.toFixed(4)}`)
    viable.push({ c, cost, reasons, parts: { success, tools, cost: 0, latency: 0.5, pref, capability }, successKnown })
  }
  // Maliyet ve gecikme adaylar arasında göreli normalleştirilir
  const known = viable.filter((v) => v.cost !== null).map((v) => v.cost!)
  const maxCost = Math.max(0, ...known)
  const lat = viable.map((v) => i.perf.rows.find((r) => r.providerId === v.c.ref.providerId && r.modelId === v.c.ref.modelId)?.avgDurationMs ?? null)
  const latKnown = lat.filter((x): x is number => x !== null)
  const [minLat, maxLat] = [Math.min(...latKnown), Math.max(...latKnown)]
  viable.forEach((v, idx) => {
    v.parts.cost = v.cost === null ? 0.3 : maxCost > 0 ? 1 - v.cost / maxCost : 1
    const l = lat[idx] ?? null
    if (l !== null && latKnown.length > 1 && maxLat > minLat) v.parts.latency = 1 - (l - minLat) / (maxLat - minLat)
    const wTools = i.needsTools ? W.tools : 0
    const total = W.success + wTools + W.cost + W.latency + W.pref + W.capability
    const score = (v.parts.success * W.success + v.parts.tools * wTools + v.parts.cost * W.cost + v.parts.latency * W.latency + v.parts.pref * W.pref + v.parts.capability * W.capability) / total
    scores.push({ ref: v.c.ref, score: Math.round(score * 1000) / 1000, reasons: v.reasons, estimatedCostUsd: v.cost, locality: v.c.locality })
  })
  scores.sort((a, b) => (b.excluded ? -1 : 0) - (a.excluded ? -1 : 0) || b.score - a.score)
  const best = scores.find((s) => !s.excluded) ?? null
  if (!best) return { recommended: null, scores, requiresConsent: false, switchAllowed: false, reason: 'Kriterlere uyan kullanılabilir model yok.' }
  // Mevcut model yetkinlik eşiğini karşılıyorsa yalnızca belirgin kazanç sağlayan öneri yapılır
  const curV = i.current ? viable.find((v) => same(i.current, v.c.ref)) : undefined
  let pick = best.ref
  let savingsUsd: number | undefined
  if (curV) {
    if (curV.cost !== null && curV.cost > 0) {
      // Pahalı model: yalnızca yeterli (eşiği geçen) ve belirgin biçimde ucuz/ücretsiz alternatif
      const curCost = curV.cost
      const alt = scores
        .filter((s) => !s.excluded)
        .map((s) => viable.find((v) => same(s.ref, v.c.ref))!)
        .find((v) => v !== curV && v.cost !== null && v.cost <= curCost * CHEAPER_RATIO && (!v.successKnown || !curV.successKnown || v.parts.success >= curV.parts.success - 0.1))
      if (alt) {
        pick = alt.c.ref
        savingsUsd = curCost - alt.cost!
      } else pick = i.current!
    } else {
      // Ücretsiz/yerel (veya maliyeti bilinmeyen) model: yalnızca daha yetkin ya da aynı yetkinlikte belirgin daha başarılı model
      const ct = tierRank(curV.c.info, i.tiers)
      const better = scores
        .filter((s) => !s.excluded)
        .map((s) => viable.find((v) => same(s.ref, v.c.ref))!)
        .find((v) => {
          if (v === curV) return false
          const vt = tierRank(v.c.info, i.tiers)
          return vt > ct || (vt === ct && v.successKnown && v.parts.success - curV.parts.success >= SUCCESS_MARGIN)
        })
      pick = better ? better.c.ref : i.current!
    }
  }
  const cand = i.candidates.find((c) => same(pick, c.ref))!
  const costOf = (r: ModelRef | null): number | null => (r ? (viable.find((v) => same(r, v.c.ref))?.cost ?? null) : null)
  const needsConsent = switchNeedsConsent(i.current, i.currentLocality, cand, i.current ? { current: costOf(i.current), next: costOf(pick) } : undefined)
  const isCurrent = same(i.current, pick)
  let reason = isCurrent ? 'Mevcut model en uygun.' : needsConsent ? 'Önerilen model bulutta: geçiş için veri paylaşımı onayınız gerekir (otomatik geçilmez).' : 'Önerilen model aynı gizlilik sınıfında; otomatik geçilebilir.'
  if (savingsUsd !== undefined) {
    const note = `Bu iş için yeterli, tahmini tasarruf $${savingsUsd >= 0.01 ? savingsUsd.toFixed(2) : savingsUsd.toFixed(4)}`
    scores.find((s) => same(pick, s.ref))?.reasons.unshift(note)
    reason = `${note}. ${reason}`
  }
  return { recommended: pick, scores, requiresConsent: !isCurrent && needsConsent, switchAllowed: !isCurrent && !needsConsent, reason, ...(savingsUsd !== undefined ? { savingsUsd } : {}) }
}
