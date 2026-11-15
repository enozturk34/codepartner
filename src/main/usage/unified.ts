// Unified Cost Dashboard (Aşama 9.6). Tüm sayılar `usage_records`'tan TEK geçişte türetilir: her kayıt tek
// ajana ve tek çağrıya aittir, alt ajan maliyeti ana görev toplamına ayrıca eklenmez (çift sayım yok).
// Maliyetler kayıt anındaki fiyat anlık görüntüsüyle (pricing_id) saklandığı için fiyat değişse de geçmiş korunur.
import type { UnifiedCostReport, UsageFilters } from '@shared/types'
import type { Repos } from '../persistence/repositories'
import { cacheAnalytics } from './cache-analytics'
import { computePerformance } from './performance'
import { SUBSCRIPTION_DISABLED_REASON } from '../providers/claude-agent'

export function unifiedCost(repos: Repos, f: UsageFilters, localityOf: (providerId: string) => 'local' | 'cloud'): UnifiedCostReport {
  const records = repos.usage.list(f, 200_000)
  const r: UnifiedCostReport = {
    calls: records.length,
    cost: { totalUsd: 0, providerReportedUsd: 0, pricingUsd: 0, estimatedUsd: 0, unknownCalls: 0, freeCalls: 0 },
    subscription: { enabled: false, reason: SUBSCRIPTION_DISABLED_REASON, calls: 0 },
    claudeAgent: { calls: 0, estimatedUsd: 0 },
    local: { calls: 0, inputTokens: 0, outputTokens: 0, unknownUsageCalls: 0 },
    tokens: { input: 0, uncached: 0, cachedRead: 0, cacheWrite: 0, output: 0, reasoning: 0 },
    cacheSavings: { actualUsd: 0, estimatedUsd: 0, unknownCalls: 0 },
    // hits: filtredeki önbellek isabet kayıtları; kaçınılan token/maliyet tüm yanıt önbelleği kayıtlarından
    responseCache: { ...repos.responseCache.stats(), hits: 0 },
    pricingVersions: 0,
    cheapestModel: null,
    bestByCategory: []
  }
  const pricing = new Set<string>()
  for (const u of records) {
    if (u.usageSource === 'cache') {
      r.responseCache.hits++
      continue
    }
    if (u.pricingId) pricing.add(u.pricingId)
    // Maliyet kaynağına göre ayrım
    if (u.costUsd === null) r.cost.unknownCalls++
    else {
      r.cost.totalUsd += u.costUsd
      if (u.costSource === 'provider') r.cost.providerReportedUsd += u.costUsd
      else if (u.costSource === 'pricing') r.cost.pricingUsd += u.costUsd
      else if (u.costSource === 'estimated') r.cost.estimatedUsd += u.costUsd
      else if (u.costSource === 'free') r.cost.freeCalls++
    }
    if (u.backend === 'claude-subscription') r.subscription.calls++
    if (u.backend === 'claude-agent') {
      r.claudeAgent.calls++
      r.claudeAgent.estimatedUsd += u.costUsd ?? 0
    }
    if (u.locality === 'local' || localityOf(u.providerId) === 'local') {
      r.local.calls++
      r.local.inputTokens += u.inputTokens ?? 0
      r.local.outputTokens += u.outputTokens ?? 0
      if (u.usageSource === 'unavailable') r.local.unknownUsageCalls++
    }
    const input = u.inputTokens ?? 0
    const read = u.cachedTokens ?? 0
    const write = u.cacheWriteTokens ?? 0
    r.tokens.input += input
    r.tokens.cachedRead += read
    r.tokens.cacheWrite += write
    r.tokens.uncached += Math.max(0, input - read - write)
    r.tokens.output += u.outputTokens ?? 0
    r.tokens.reasoning += u.reasoningTokens ?? 0
  }
  r.pricingVersions = pricing.size
  // Önbellek tasarrufu: katalogda önbellek fiyatı olan kayıtlar "gerçek", çarpanla hesaplananlar "tahmini"
  const known = cacheAnalytics(repos, f)
  r.cacheSavings = { actualUsd: known.savingsActualUsd, estimatedUsd: known.savingsEstimatedUsd, unknownCalls: known.savingsUnknownCalls }
  const perf = computePerformance(repos, { projectId: f.projectId, from: f.from }, localityOf)
  r.cheapestModel = perf.highlights.mostEconomical
  r.bestByCategory = perf.bestByCategory
  return r
}
