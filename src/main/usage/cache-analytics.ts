// Prompt önbelleği analitiği (Aşama 9.3). Token sayıları sağlayıcının bildirdiği kullanımdan gelir.
// Tasarruf = önbelleksiz karşı olgusal giriş maliyeti − gerçekleşen giriş maliyeti (yazma primi düşülür).
// Önbellek fiyatı katalogda yoksa yalnızca belgelenmiş çarpanı olan aile (Anthropic: okuma 0.1x, yazma 1.25x/2x)
// için TAHMİNİ hesaplanır; aksi halde tasarruf bilinmiyor olarak sayılır.
import type { CacheAnalytics, UsageFilters, UsageRecordView } from '@shared/types'
import type { Repos } from '../persistence/repositories'
import type { PricingSnapshot } from '../persistence/agent-repos'

function anthropicFamily(r: UsageRecordView): boolean {
  return r.providerId === 'anthropic' || r.modelId.toLowerCase().startsWith('anthropic/')
}

export function cacheAnalytics(repos: Repos, f: UsageFilters): CacheAnalytics {
  const records = repos.usage.list(f, 100_000).filter((r) => r.usageSource === 'provider' && r.inputTokens !== null)
  const prices = new Map<string, PricingSnapshot | null>()
  const priceOf = (id: string | null): PricingSnapshot | null => {
    if (!id) return null
    if (!prices.has(id)) prices.set(id, repos.pricing.get(id))
    return prices.get(id) ?? null
  }
  const out: CacheAnalytics = {
    calls: records.length,
    callsWithCacheInfo: 0,
    promptTokens: 0,
    cachedRead: 0,
    cacheWrite: 0,
    uncached: 0,
    normalCost: 0,
    writeCost: 0,
    readCost: 0,
    savingsUsd: 0,
    savingsEstimated: false,
    savingsActualUsd: 0,
    savingsEstimatedUsd: 0,
    savingsUnknownCalls: 0,
    hitRate: null,
    byStrategy: [],
    byModel: []
  }
  const strat = new Map<string, CacheAnalytics['byStrategy'][number]>()
  const model = new Map<string, CacheAnalytics['byModel'][number]>()
  let infoPrompt = 0
  for (const r of records) {
    const input = r.inputTokens ?? 0
    const read = r.cachedTokens ?? 0
    const write = r.cacheWriteTokens ?? 0
    const hasInfo = r.cachedTokens !== null || r.cacheWriteTokens !== null
    out.promptTokens += input
    out.cachedRead += read
    out.cacheWrite += write
    out.uncached += Math.max(0, input - read - write)
    if (hasInfo) {
      out.callsWithCacheInfo++
      infoPrompt += input
    }
    // Maliyet bileşenleri ve tasarruf
    let savings: number | null = 0
    let estimatedRow = false
    const snap = priceOf(r.pricingId)
    const p = snap?.pricing
    if (read || write) {
      if (p) {
        let readPrice = p.cacheRead
        let writePrice = p.cacheWrite
        if ((readPrice === undefined && read) || (writePrice === undefined && write)) {
          out.savingsEstimated = true
          estimatedRow = true
          if (anthropicFamily(r)) {
            readPrice ??= p.prompt * 0.1
            writePrice ??= p.prompt * (r.cacheTtl === '1h' ? 2 : 1.25)
          }
        }
        const rp = readPrice ?? p.prompt
        const wp = writePrice ?? p.prompt
        const uncachedCost = Math.max(0, input - read - write) * p.prompt
        out.normalCost += uncachedCost
        out.readCost += read * rp
        out.writeCost += write * wp
        savings = input * p.prompt - (uncachedCost + read * rp + write * wp)
      } else {
        savings = null
        out.savingsUnknownCalls++
      }
    } else if (p) {
      out.normalCost += input * p.prompt
    }
    if (savings !== null) {
      out.savingsUsd = (out.savingsUsd ?? 0) + savings
      if (estimatedRow) out.savingsEstimatedUsd += savings
      else out.savingsActualUsd += savings
    }
    const sk = `${r.cacheStrategy ?? 'kayıt yok'}|${r.cacheTtl ?? ''}`
    const s = strat.get(sk) ?? { strategy: r.cacheStrategy ?? 'kayıt yok', ttl: r.cacheTtl, calls: 0, promptTokens: 0, cachedRead: 0, cacheWrite: 0 }
    s.calls++
    s.promptTokens += input
    s.cachedRead += read
    s.cacheWrite += write
    strat.set(sk, s)
    const mk = `${r.providerId}\u0000${r.modelId}`
    const m = model.get(mk) ?? { providerId: r.providerId, modelId: r.modelId, promptTokens: 0, cachedRead: 0, cacheWrite: 0, hitRate: null, savingsUsd: 0 }
    m.promptTokens += input
    m.cachedRead += read
    m.cacheWrite += write
    m.savingsUsd = savings === null || m.savingsUsd === null ? null : m.savingsUsd + savings
    model.set(mk, m)
  }
  out.hitRate = infoPrompt > 0 ? out.cachedRead / infoPrompt : null
  if (out.savingsUnknownCalls && out.savingsUsd === 0) out.savingsUsd = null
  out.byStrategy = [...strat.values()].sort((a, b) => b.calls - a.calls)
  out.byModel = [...model.values()].map((m) => ({ ...m, hitRate: m.promptTokens > 0 ? m.cachedRead / m.promptTokens : null })).sort((a, b) => b.promptTokens - a.promptTokens)
  return out
}
