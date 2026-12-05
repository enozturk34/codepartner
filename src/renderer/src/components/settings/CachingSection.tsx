// Prompt önbelleği ayarları ve analitiği (Aşama 9.3).
import { useEffect, useMemo, useState } from 'react'
import type { CacheAnalytics } from '@shared/types'
import { call, errorMessage } from '../../lib/api'
import { toast } from '../../stores/toast'
import { useApp } from '../../stores/app'
import { formatCost } from '../../stores/models'
import { formatTokens } from '../../lib/utils'
import { useT } from '../../lib/i18n'
import { Input, Switch } from '../ui/primitives'
import { Button } from '../ui/button'
import { Card, Row, Segmented, Title } from './parts'

/** Anthropic çarpanlarıyla TTL karşılaştırması (main/prompt-cache.ts ttlComparison ile aynı formül) */
function ttlCompare(price: number, prefix: number, requests: number, gaps5: number, gaps60: number) {
  const base = price * prefix
  const none = base * requests
  const w5 = Math.min(requests, 1 + gaps5)
  const w60 = Math.min(requests, 1 + gaps60)
  return { none, t5: w5 * base * 1.25 + (requests - w5) * base * 0.1, t60: w60 * base * 2 + (requests - w60) * base * 0.1 }
}

export function CachingSection() {
  const t = useT()
  const mode = useApp((s) => s.settings?.caching.mode ?? 'automatic')
  const responseCache = useApp((s) => s.settings?.caching.responseCache ?? false)
  const temperature = useApp((s) => s.settings?.agent.temperature ?? 0.2)
  const [local, setLocal] = useState<{
    context: { entries: number; hits: number; revalidated: number; misses: number; invalidated: number }
    response: { entries: number; hits: number; savedInputTokens: number; savedOutputTokens: number; savedCostUsd: number }
  } | null>(null)
  const loadLocal = (): void => void call('localCache:stats').then(setLocal).catch(() => {})
  const update = useApp((s) => s.updateSettings)
  const [a, setA] = useState<CacheAnalytics | null>(null)
  const [price, setPrice] = useState('3')
  const [prefix, setPrefix] = useState('20000')
  const [requests, setRequests] = useState('10')
  const [gaps5, setGaps5] = useState('2')
  useEffect(() => {
    void call('cache:analytics', { filters: {} }).then(setA).catch((e) => toast.error(errorMessage(e)))
    loadLocal()
  }, [])
  const cmp = useMemo(() => ttlCompare(Number(price) / 1_000_000, Number(prefix), Math.max(1, Number(requests)), Number(gaps5), 0), [price, prefix, requests, gaps5])
  return (
    <>
      <Title desc={t('set1.Caching.desc')}>{t('set1.Caching.title')}</Title>
      <Card>
        <Row
          label={t('set1.Caching.mode')}
          desc={
            mode === 'automatic'
              ? t('set1.Caching.modeAutoDesc')
              : mode === 'aggressive'
                ? t('set1.Caching.modeAggressiveDesc')
                : t('set1.Caching.modeDisabledDesc')
          }
        >
          <div data-testid="cache-mode">
            <Segmented
              value={mode}
              options={[
                { value: 'automatic', label: t('set1.Caching.modeAuto') },
                { value: 'aggressive', label: t('set1.Caching.modeAggressive') },
                { value: 'disabled', label: t('set1.Caching.modeDisabled') }
              ]}
              onChange={(v) => void update({ caching: { mode: v } })}
            />
          </div>
        </Row>
      </Card>
      <div className="mt-3 rounded-lg border border-border bg-panel p-4 text-[12px] text-muted">
        <div className="mb-1 font-semibold text-fg">{t('set1.Caching.supportTitle')}</div>
        <ul className="list-disc space-y-0.5 pl-4">
          <li>{t('set1.Caching.support1')}</li>
          <li>{t('set1.Caching.support2')}</li>
          <li>{t('set1.Caching.support3')}</li>
          <li>{t('set1.Caching.support4')}</li>
          <li>{t('set1.Caching.support5')}</li>
          <li>{t('set1.Caching.support6')}</li>
        </ul>
      </div>
      <h3 className="mb-2 mt-6 text-[13px] font-semibold">{t('set1.Caching.analyticsTitle')}</h3>
      {!a ? (
        <p className="text-[12px] text-subtle">{t('set1.Caching.loading')}</p>
      ) : (
        <div data-testid="cache-analytics" className="grid grid-cols-2 gap-2 text-[12px] md:grid-cols-4">
          {[
            [t('set1.Caching.statInput'), formatTokens(a.promptTokens)],
            [t('set1.Caching.statRead'), formatTokens(a.cachedRead)],
            [t('set1.Caching.statWrite'), formatTokens(a.cacheWrite)],
            [t('set1.Caching.statUncached'), formatTokens(a.uncached)],
            [t('set1.Caching.statHitRate'), a.hitRate === null ? t('set1.Caching.notReported') : `%${Math.round(a.hitRate * 100)}`],
            [t('set1.Caching.statCosts'), `${formatCost(a.normalCost)} / ${formatCost(a.writeCost)} / ${formatCost(a.readCost)}`],
            [t('set1.Caching.statSavings'), a.savingsUsd === null ? t('set1.Caching.unknown') : `${formatCost(a.savingsUsd)}${a.savingsEstimated ? ` ${t('set1.Caching.estimated')}` : ''}`],
            [t('set1.Caching.statCalls'), `${a.callsWithCacheInfo} / ${a.calls}`]
          ].map(([k, v]) => (
            <div key={k} className="rounded-md border border-border bg-panel p-2">
              <div className="text-[11px] text-subtle">{k}</div>
              <div className="mt-0.5 font-semibold">{v}</div>
            </div>
          ))}
          {a.byStrategy.length > 0 && (
            <div className="col-span-full text-[11.5px] text-muted">
              {t('set1.Caching.byStrategy', {
                list: a.byStrategy.map((s) => t('set1.Caching.strategyItem', { label: `${s.strategy}${s.ttl ? ` (${s.ttl})` : ''}`, calls: s.calls })).join(' · ')
              })}
            </div>
          )}
        </div>
      )}
      <h3 className="mb-2 mt-6 text-[13px] font-semibold">{t('set1.Caching.localTitle')}</h3>
      <Card>
        <Row
          label={t('set1.Caching.responseCache')}
          desc={
            <>
              {t('set1.Caching.responseCacheDesc')}
              {temperature !== 0 && <span className="text-warning"> {t('set1.Caching.temperatureWarn', { temperature })}</span>}
            </>
          }
        >
          <Switch checked={responseCache} onCheckedChange={(v) => void update({ caching: { responseCache: v } })} />
        </Row>
        <Row
          label={t('set1.Caching.responseStats')}
          desc={
            local
              ? t('set1.Caching.responseStatsValue', {
                  entries: local.response.entries,
                  hits: local.response.hits,
                  tokens: formatTokens(local.response.savedInputTokens + local.response.savedOutputTokens),
                  cost: formatCost(local.response.savedCostUsd)
                })
              : '—'
          }
        >
          <Button size="sm" variant="ghost" onClick={() => void call('localCache:clear', { which: 'response' }).then(loadLocal)}>
            {t('set1.Common.clear')}
          </Button>
        </Row>
        <Row
          label={t('set1.Caching.contextCache')}
          desc={
            <span data-testid="context-cache-stats">
              {local
                ? t('set1.Caching.contextStatsValue', {
                    entries: local.context.entries,
                    hits: local.context.hits,
                    revalidated: local.context.revalidated,
                    misses: local.context.misses,
                    invalidated: local.context.invalidated
                  })
                : '—'}
              {t('set1.Caching.contextCacheNote')}
            </span>
          }
        >
          <Button size="sm" variant="ghost" onClick={() => void call('localCache:clear', { which: 'context' }).then(loadLocal)}>
            {t('set1.Common.clear')}
          </Button>
        </Row>
      </Card>
      <h3 className="mb-2 mt-6 text-[13px] font-semibold">{t('set1.Caching.ttlTitle')}</h3>
      <div className="rounded-lg border border-border bg-panel p-3 text-[12px]">
        <div className="flex flex-wrap gap-2">
          <label className="flex items-center gap-1">
            {t('set1.Caching.ttlPrice')} <Input value={price} onChange={(e) => setPrice(e.target.value)} className="h-7 w-16" />
          </label>
          <label className="flex items-center gap-1">
            {t('set1.Caching.ttlPrefix')} <Input value={prefix} onChange={(e) => setPrefix(e.target.value)} className="h-7 w-20" />
          </label>
          <label className="flex items-center gap-1">
            {t('set1.Caching.ttlRequests')} <Input value={requests} onChange={(e) => setRequests(e.target.value)} className="h-7 w-14" />
          </label>
          <label className="flex items-center gap-1">
            {t('set1.Caching.ttlGap')} <Input value={gaps5} onChange={(e) => setGaps5(e.target.value)} className="h-7 w-14" />
          </label>
        </div>
        <div data-testid="ttl-compare" className="mt-2 text-muted">
          {t('set1.Caching.ttlNone')} <b className="text-fg">{formatCost(cmp.none)}</b> · {t('set1.Caching.ttl5')} <b className="text-fg">{formatCost(cmp.t5)}</b> · {t('set1.Caching.ttl60')}{' '}
          <b className="text-fg">{formatCost(cmp.t60)}</b>
          <span className="ml-1 text-subtle">{t('set1.Caching.ttlNote')}</span>
        </div>
      </div>
    </>
  )
}
