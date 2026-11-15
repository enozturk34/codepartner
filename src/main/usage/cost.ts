// Cost Calculation Engine (Aşama 9.0).
// Öncelik: yerel sağlayıcı ($0 API maliyeti) → sağlayıcının bildirdiği maliyet (usage.cost) →
// ücretsiz model ($0) → fiyat tablosundan hesap. Fiyat bilinmiyor/değişkense maliyet UYDURULMAZ (null).
import type { CostSource, ModelPricing } from '@shared/types'

/** Normalleştirilmiş token kullanımı. `input` önbellekten okunan ve önbelleğe yazılan tokenları da içerir (OpenAI kuralı). */
export interface UsageNumbers {
  input: number | null
  output: number | null
  cached: number | null
  cacheWrite: number | null
  reasoning: number | null
  total: number | null
}

export interface CostInput {
  locality: 'local' | 'cloud'
  /** Sağlayıcının yanıtta bildirdiği gerçek maliyet (OpenRouter `usage.cost`) */
  providerCost?: number
  /** Sağlayıcının bildirdiği maliyet istemci tarafı bir tahminse (ör. Claude Agent SDK `total_cost_usd`) */
  providerCostIsEstimate?: boolean
  usage: UsageNumbers | null
  pricing?: ModelPricing | null
  free?: boolean
  /** Değişken fiyatlı yönlendirici (OpenRouter -1) */
  variable?: boolean
  /** Claude aboneliği (9.7): token başına API ücreti yok */
  subscription?: boolean
}

export interface CostResult {
  costUsd: number | null
  source: CostSource
}

export function computeCost(c: CostInput): CostResult {
  if (c.locality === 'local') return { costUsd: 0, source: 'local' }
  if (c.subscription) return { costUsd: 0, source: 'subscription' }
  if (typeof c.providerCost === 'number' && Number.isFinite(c.providerCost) && c.providerCost >= 0) {
    return { costUsd: c.providerCost, source: c.providerCostIsEstimate ? 'estimated' : 'provider' }
  }
  if (c.free) return { costUsd: 0, source: 'free' }
  if (!c.usage || c.usage.input === null || c.usage.output === null) return { costUsd: null, source: 'unavailable' }
  const p = c.pricing
  if (!p || c.variable) return { costUsd: null, source: 'unavailable' }
  const cached = c.usage.cached ?? 0
  const write = c.usage.cacheWrite ?? 0
  const uncached = Math.max(0, c.usage.input - cached - write)
  const estimated = (cached > 0 && p.cacheRead === undefined) || (write > 0 && p.cacheWrite === undefined)
  const cost = uncached * p.prompt + cached * (p.cacheRead ?? p.prompt) + write * (p.cacheWrite ?? p.prompt) + c.usage.output * p.completion
  return { costUsd: cost, source: estimated ? 'estimated' : 'pricing' }
}

/**
 * Önbellek ekonomisi: aynı tokenlar önbelleksiz gönderilseydi ödenecek tutar (karşı olgusal) ile
 * gerçekleşen giriş maliyeti arasındaki fark. Yazma primi düşülür (negatif olabilir).
 */
export function cacheSavings(usage: UsageNumbers, p: ModelPricing | null | undefined): { normal: number; write: number; read: number; savings: number; estimated: boolean } | null {
  if (!p || usage.input === null) return null
  const cached = usage.cached ?? 0
  const write = usage.cacheWrite ?? 0
  if (!cached && !write) return { normal: usage.input * p.prompt, write: 0, read: 0, savings: 0, estimated: false }
  const uncached = Math.max(0, usage.input - cached - write)
  const readCost = cached * (p.cacheRead ?? p.prompt)
  const writeCost = write * (p.cacheWrite ?? p.prompt)
  const counterfactual = usage.input * p.prompt
  const actual = uncached * p.prompt + readCost + writeCost
  return {
    normal: uncached * p.prompt,
    write: writeCost,
    read: readCost,
    savings: counterfactual - actual,
    estimated: (cached > 0 && p.cacheRead === undefined) || (write > 0 && p.cacheWrite === undefined)
  }
}
