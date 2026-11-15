// Birleşik maliyet panosu (Aşama 9.6): gerçek/hesaplanan/tahmini API maliyeti, Claude aboneliği (9.7: ayara göre),
// yerel model kullanımı, token dökümü, önbellek tasarrufu (gerçek/tahmini ayrı), yanıt önbelleği, en ekonomik model
// ve görev türüne göre en başarılı model. Tüm sayılar kullanım kayıtlarından tek geçişte hesaplanır (çift sayım yok).
import { useEffect, useState } from 'react'
import type { UnifiedCostReport } from '@shared/types'
import { call } from '../../lib/api'
import { formatCost } from '../../stores/models'
import { formatTokens } from '../../lib/utils'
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
  return (
    <Card title="Birleşik maliyet görünümü" className="mt-3" testId="unified-cost">
      <div className="grid grid-cols-2 gap-2 md:grid-cols-3 xl:grid-cols-6">
        <Tile
          testId="uc-api"
          label="Toplam API maliyeti"
          value={formatCost(c.totalUsd)}
          sub={`sağlayıcı bildirimi ${formatCost(c.providerReportedUsd)} · fiyat tablosu ${formatCost(c.pricingUsd)} · tahmini ${formatCost(c.estimatedUsd)}${c.unknownCalls ? ` · ${c.unknownCalls} çağrı bilinmiyor` : ''}`}
        />
        <Tile
          testId="uc-subscription"
          label="Claude aboneliği"
          value={r.subscription.enabled ? `${r.subscription.calls} çalıştırma` : r.subscription.calls ? `Kapalı · ${r.subscription.calls} çalıştırma` : 'Kapalı'}
          sub={r.subscription.enabled ? 'Abonelik kotasından; API maliyeti $0 (kota: Hesap kullanımı)' : 'Claude görevleri API anahtarıyla'}
        />
        <Tile testId="uc-claude" label="Claude Agent (API)" value={`${r.claudeAgent.calls} çalıştırma`} sub={`CLI tahmini ${formatCost(r.claudeAgent.estimatedUsd)}`} />
        <Tile testId="uc-local" label="Yerel model kullanımı" value={`${r.local.calls} çağrı`} sub={`${formatTokens(r.local.inputTokens + r.local.outputTokens)} token · API $0 (donanım/enerji hariç)${r.local.unknownUsageCalls ? ` · ${r.local.unknownUsageCalls} çağrıda token bildirilmedi` : ''}`} />
        <Tile
          testId="uc-tokens"
          label="Giriş token dökümü"
          value={formatTokens(r.tokens.input)}
          sub={`normal ${formatTokens(r.tokens.uncached)} · önbellek okuma ${formatTokens(r.tokens.cachedRead)} · yazma ${formatTokens(r.tokens.cacheWrite)} · çıkış ${formatTokens(r.tokens.output)}`}
        />
        <Tile
          testId="uc-savings"
          label="Önbellek tasarrufu"
          value={formatCost(r.cacheSavings.actualUsd)}
          sub={`gerçek fiyatla; tahmini ${formatCost(r.cacheSavings.estimatedUsd)}${r.cacheSavings.unknownCalls ? ` · ${r.cacheSavings.unknownCalls} çağrı bilinmiyor` : ''} · yanıt önbelleği ${r.responseCache.hits} isabet, kaçınılan ${formatCost(r.responseCache.savedCostUsd)}`}
        />
      </div>
      <div className="mt-3 grid gap-3 md:grid-cols-2">
        <div className="text-[12px]">
          <div className="mb-1 font-semibold text-muted">En ekonomik model (tamamlanan görev başına)</div>
          {r.cheapestModel ? (
            <span data-testid="uc-cheapest">
              {r.cheapestModel.modelId} — {formatCost(r.cheapestModel.value)} / görev ({r.cheapestModel.sample} görev)
            </span>
          ) : (
            <span className="text-subtle">Yeterli veri yok</span>
          )}
          <div className="mt-2 text-[11px] text-subtle">
            Maliyetler kayıt anındaki fiyat anlık görüntüsüyle saklanır ({r.pricingVersions} fiyat sürümü kullanıldı); fiyat değişse de geçmiş maliyet değişmez.
          </div>
        </div>
        <div className="text-[12px]">
          <div className="mb-1 font-semibold text-muted">Görev türüne göre en başarılı model</div>
          <ul className="space-y-0.5">
            {r.bestByCategory.filter((b) => b.best).length === 0 && <li className="text-subtle">Yeterli veri yok</li>}
            {r.bestByCategory
              .filter((b) => b.best)
              .map((b) => (
                <li key={b.category}>
                  <span className="text-muted">{CATEGORY_LABEL[b.category]}:</span> {b.best!.modelId} (%{Math.round(b.best!.value * 100)}, {b.best!.sample} görev)
                </li>
              ))}
          </ul>
        </div>
      </div>
    </Card>
  )
}
