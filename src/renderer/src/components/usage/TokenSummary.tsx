// 1.0.7: token kullanımı "yeni / önbellekten / çıkış" diye ayrı gösterilir. Önbellek okuması (Claude Code her turda bağlamı
// önbellekten yeniden okur) toplamı şişirir ama ucuzdur (API'de ≈ %10 fiyat); abonelikte ücret yoktur, kotadan düşer.
import type { TokenTotals } from '@shared/types'
import { tokenParts } from '@shared/types'
import { formatTokens } from '../../lib/utils'
import { formatCost } from '../../stores/models'
import { t as tg, useLang, useT } from '../../lib/i18n'

/** Ücret: abonelik / yerel / tutar (bilinmeyen çağrı notuyla) */
export function billingLabel(t: TokenTotals): string {
  if (t.calls === 0) return '—'
  const sub = t.subscriptionCalls ?? 0
  const local = t.localCalls ?? 0
  if (t.costUsd === 0 && sub > 0 && sub + local >= t.calls - t.unknownCostCalls) return tg('shell.TokenSummary.billingSubscription')
  if (t.costUsd === 0 && local >= t.calls) return tg('shell.TokenSummary.billingLocal')
  const unknown = t.unknownCostCalls - sub - local
  return `${formatCost(t.costUsd)}${unknown > 0 ? ` ${tg('shell.TokenSummary.unknownPrice', { n: unknown })}` : ''}${sub > 0 ? ` ${tg('shell.TokenSummary.plusSubscription')}` : ''}`
}

export function TokenSummary({ t, label, testid }: { t: TokenTotals; label?: string; testid?: string }) {
  const tr = useT()
  const lang = useLang((s) => s.lang)
  const loc = lang === 'en' ? 'en-US' : 'tr-TR'
  const p = tokenParts(t)
  return (
    <span
      data-testid={testid}
      className="whitespace-nowrap"
      title={`${tr('shell.TokenSummary.tipFresh')} ${p.fresh.toLocaleString(loc)}\n${tr('shell.TokenSummary.tipCacheRead')} ${p.cacheRead.toLocaleString(loc)} ${tr('shell.TokenSummary.tipCacheReadNote')}\n${tr('shell.TokenSummary.tipCacheWrite')} ${p.cacheWrite.toLocaleString(loc)}\n${tr('shell.TokenSummary.tipOutput')} ${p.output.toLocaleString(loc)}\n${tr('shell.TokenSummary.tipCalls')} ${t.calls}`}
    >
      {label && <>{label}: </>}
      {formatTokens(p.fresh)} {tr('shell.TokenSummary.fresh')} · {formatTokens(p.cacheRead + p.cacheWrite)} {tr('shell.TokenSummary.cache')} · {formatTokens(p.output)} {tr('shell.TokenSummary.output')} · {billingLabel(t)}
    </span>
  )
}
