// Intelligent Model Router (Aşama 9.5). Kriterler: görev türü, tool calling, vision, bağlam penceresi,
// geçmiş başarı (yalnızca gerçek görevlerden), maliyet, tahmini token, gecikme, kullanıcı tercihi,
// gizlilik ve kullanılabilirlik. Kurallar:
// - Yerelden buluta OTOMATİK geçiş yok: bulut aday yalnızca öneri olur, geçiş mevcut `cloudAck` onay akışından geçer.
// - Kullanıcının maliyet sınırı aşılamaz; fiyatı bilinmeyen bulut model maliyet sınırı varken elenir.
// - Bağlam penceresi mevcut geçmişi + görevi sığdıramayan model elenir (model değişiminde bağlam kaybı olmaz).
import type { ModelInfo, ModelRef, PerformanceReport, RouteDecision, RouterSettings, TaskCategory } from '@shared/types'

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
}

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

/** Önerinin oturuma otomatik uygulanabilmesi: buluta yeni geçiş (veya başka bulut sağlayıcısı) onay gerektirir */
export function switchNeedsConsent(current: ModelRef | null, currentLocality: 'local' | 'cloud' | null, next: RouteCandidate): boolean {
  if (next.locality === 'local') return false
  return !(currentLocality === 'cloud' && current?.providerId === next.ref.providerId)
}

export function routeModel(i: RouteInput): RouteDecision {
  const scores: RouteDecision['scores'] = []
  const viable: Array<{ c: RouteCandidate; cost: number | null; reasons: string[]; parts: Record<keyof typeof W, number> }> = []
  for (const c of i.candidates) {
    const reasons: string[] = []
    const rowCat = i.perf.byCategory.find((r) => r.providerId === c.ref.providerId && r.modelId === c.ref.modelId && r.category === i.category)
    const row = i.perf.rows.find((r) => r.providerId === c.ref.providerId && r.modelId === c.ref.modelId)
    const outTokens = rowCat?.avgOutputTokens ?? row?.avgOutputTokens ?? DEFAULT_OUTPUT_TOKENS
    const cost = estimateTaskCost(c, i.estimatedTokens, outTokens)
    let excluded: string | undefined
    if (!c.available) excluded = 'Sağlayıcı bağlı değil veya devre dışı'
    else if (i.needsTools && c.info.capabilities.tools === 'no') excluded = 'Tool calling desteklemiyor'
    else if (i.needsVision && c.info.capabilities.vision !== 'yes') excluded = 'Görsel (vision) desteği yok'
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
    if (rowCat && rowCat.tasks >= i.perf.thresholds.minCategoryTasks && rowCat.successRate !== null) {
      success = rowCat.successRate
      reasons.push(`Bu görev türünde başarı %${Math.round(success * 100)} (${rowCat.tasks} görev)`)
    } else if (row && row.tasks >= i.perf.thresholds.minTasks && row.successRate !== null) {
      success = row.successRate
      reasons.push(`Genel başarı %${Math.round(success * 100)} (${row.tasks} görev)`)
    } else reasons.push('Geçmiş başarı verisi yok (nötr)')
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
    viable.push({ c, cost, reasons, parts: { success, tools, cost: 0, latency: 0.5, pref, capability } })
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
  const cand = i.candidates.find((c) => same(best.ref, c.ref))!
  const needsConsent = switchNeedsConsent(i.current, i.currentLocality, cand)
  const isCurrent = same(i.current, best.ref)
  return {
    recommended: best.ref,
    scores,
    requiresConsent: !isCurrent && needsConsent,
    switchAllowed: !isCurrent && !needsConsent,
    reason: isCurrent ? 'Mevcut model en uygun.' : needsConsent ? 'Önerilen model bulutta: geçiş için veri paylaşımı onayınız gerekir (otomatik geçilmez).' : 'Önerilen model aynı gizlilik sınıfında; otomatik geçilebilir.'
  }
}
