// Birleşik maliyet panosu (Aşama 9.6): gerçek/hesaplanan/tahmini API maliyeti, Claude aboneliği (9.7: ayara göre),
// yerel model kullanımı, token dökümü, önbellek tasarrufu (gerçek/tahmini ayrı), yanıt önbelleği, en ekonomik model
// ve görev türüne göre en başarılı model. Tüm sayılar kullanım kayıtlarından tek geçişte hesaplanır (çift sayım yok).
import { useEffect, useState } from 'react'
import type { UnifiedCostReport } from '@shared/types'
import { call } from '../../lib/api'
import { formatCost } from '../../stores/models'
import { formatTokens } from '../../lib/utils'
import { useT } from '../../lib/i18n'
import { toUsageFilters, useAgents } from '../../stores/agents'
import { Card } from './charts'
import { CATEGORY_LABEL } from '../performance/PerformanceView'

function Tile({ label, value, sub, testId }: { label: string; value: string; sub?: string; testId?: string }) {
  return (
    <div data-testid={testId} className="rounded-md border border-border bg-panel-2 p-2.5">
      <div className="text-[11px] text-subtle">{label}</div>
      <div className="mt-0.5 truncate text-[15px] font-semibold" title={value}>
        {value}
      </div>
      {sub && (
        <div className="mt-0.5 truncate text-[11px] text-muted" title={sub}>
          {sub}
        </div>
      )}
    </div>
  )
}

export function UnifiedCost() {
  const tr = useT()
  const filters = useAgents((s) => s.filters)
  const summary = useAgents((s) => s.summary)
  const [r, setR] = useState<UnifiedCostReport | null>(null)
  useEffect(() => {
    void call('usage:unified', { filters: toUsageFilters(filters) })
      .then(setR)
      .catch(() => setR(null))
  }, [filters, summary])
  if (!r) return null
  const c = r.cost
  const unknownCalls = (n: number): string => tr('agents.UnifiedCost.unknownCalls', { n })
  return (
    <Card title={tr('agents.UnifiedCost.title')} className="mt-3" testId="unified-cost">
      <div className="grid grid-cols-2 gap-2 md:grid-cols-3 xl:grid-cols-6">
        <Tile
          testId="uc-api"
          label={tr('agents.UnifiedCost.apiTotal')}
          value={formatCost(c.totalUsd)}
          sub={`${tr('agents.UnifiedCost.apiSub', { provider: formatCost(c.providerReportedUsd), pricing: formatCost(c.pricingUsd), estimated: formatCost(c.estimatedUsd) })}${c.unknownCalls ? ` · ${unknownCalls(c.unknownCalls)}` : ''}`}
        />
        <Tile
          testId="uc-subscription"
          label={tr('agents.UnifiedCost.subscription')}
          value={
            r.subscription.enabled
              ? tr('agents.UnifiedCost.runs', { n: r.subscription.calls })
              : r.subscription.calls
                ? tr('agents.UnifiedCost.offRuns', { n: r.subscription.calls })
                : tr('agents.UnifiedCost.off')
          }
          sub={r.subscription.enabled ? tr('agents.UnifiedCost.subOn') : tr('agents.UnifiedCost.subOff')}
        />
        <Tile testId="uc-claude" label="Claude Agent (API)" value={tr('agents.UnifiedCost.runs', { n: r.claudeAgent.calls })} sub={tr('agents.UnifiedCost.cliEstimate', { cost: formatCost(r.claudeAgent.estimatedUsd) })} />
        <Tile
          testId="uc-local"
          label={tr('agents.UnifiedCost.localUsage')}
          value={tr('agents.UnifiedCost.calls', { n: r.local.calls })}
          sub={`${tr('agents.UnifiedCost.localSub', { tokens: formatTokens(r.local.inputTokens + r.local.outputTokens) })}${r.local.unknownUsageCalls ? ` · ${tr('agents.UnifiedCost.localUnreported', { n: r.local.unknownUsageCalls })}` : ''}`}
        />
        <Tile
          testId="uc-tokens"
          label={tr('agents.UnifiedCost.tokensTitle')}
          value={formatTokens(r.tokens.input)}
          sub={tr('agents.UnifiedCost.tokensSub', { normal: formatTokens(r.tokens.uncached), read: formatTokens(r.tokens.cachedRead), write: formatTokens(r.tokens.cacheWrite), output: formatTokens(r.tokens.output) })}
        />
        <Tile
          testId="uc-savings"
          label={tr('agents.UnifiedCost.savings')}
          value={formatCost(r.cacheSavings.actualUsd)}
          sub={`${tr('agents.UnifiedCost.savingsSub', { estimated: formatCost(r.cacheSavings.estimatedUsd) })}${r.cacheSavings.unknownCalls ? ` · ${unknownCalls(r.cacheSavings.unknownCalls)}` : ''} · ${tr('agents.UnifiedCost.responseCache', { hits: r.responseCache.hits, saved: formatCost(r.responseCache.savedCostUsd) })}`}
        />
      </div>
      <div className="mt-3 grid gap-3 md:grid-cols-2">
        <div className="text-[12px]">
          <div className="mb-1 font-semibold text-muted">{tr('agents.UnifiedCost.cheapest')}</div>
          {r.cheapestModel ? (
            <span data-testid="uc-cheapest">
              {tr('agents.UnifiedCost.cheapestValue', { model: r.cheapestModel.modelId, cost: formatCost(r.cheapestModel.value), n: r.cheapestModel.sample })}
            </span>
          ) : (
            <span className="text-subtle">{tr('agents.UnifiedCost.noData')}</span>
          )}
          <div className="mt-2 text-[11px] text-subtle">{tr('agents.UnifiedCost.pricingNote', { n: r.pricingVersions })}</div>
        </div>
        <div className="text-[12px]">
          <div className="mb-1 font-semibold text-muted">{tr('agents.UnifiedCost.bestByCategory')}</div>
          <ul className="space-y-0.5">
            {r.bestByCategory.filter((b) => b.best).length === 0 && <li className="text-subtle">{tr('agents.UnifiedCost.noData')}</li>}
            {r.bestByCategory
              .filter((b) => b.best)
              .map((b) => (
                <li key={b.category}>
                  <span className="text-muted">{CATEGORY_LABEL[b.category]}:</span> {tr('agents.UnifiedCost.bestValue', { model: b.best!.modelId, pct: Math.round(b.best!.value * 100), n: b.best!.sample })}
                </li>
              ))}
          </ul>
        </div>
      </div>
    </Card>
  )
}
