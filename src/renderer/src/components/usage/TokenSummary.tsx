// 1.0.7: token kullanımı "yeni / önbellekten / çıkış" diye ayrı gösterilir. Önbellek okuması (Claude Code her turda bağlamı
// önbellekten yeniden okur) toplamı şişirir ama ucuzdur (API'de ≈ %10 fiyat); abonelikte ücret yoktur, kotadan düşer.
import type { TokenTotals } from '@shared/types'
import { tokenParts } from '@shared/types'
import { formatTokens } from '../../lib/utils'
import { formatCost } from '../../stores/models'

/** Ücret: abonelik / yerel / tutar (bilinmeyen çağrı notuyla) */
export function billingLabel(t: TokenTotals): string {
  if (t.calls === 0) return '—'
  const sub = t.subscriptionCalls ?? 0
  const local = t.localCalls ?? 0
  if (t.costUsd === 0 && sub > 0 && sub + local >= t.calls - t.unknownCostCalls) return 'abonelik (ücret yok, kotadan)'
  if (t.costUsd === 0 && local >= t.calls) return 'yerel (ücretsiz)'
  const unknown = t.unknownCostCalls - sub - local
  return `${formatCost(t.costUsd)}${unknown > 0 ? ` (+${unknown} fiyatı bilinmeyen)` : ''}${sub > 0 ? ' + abonelik' : ''}`
}

export function TokenSummary({ t, label, testid }: { t: TokenTotals; label?: string; testid?: string }) {
  const p = tokenParts(t)
  return (
    <span
      data-testid={testid}
      className="whitespace-nowrap"
      title={`Yeni giriş: ${p.fresh.toLocaleString('tr-TR')}\nÖnbellekten okunan: ${p.cacheRead.toLocaleString('tr-TR')} (ucuz; her turda bağlam yeniden okunur)\nÖnbelleğe yazılan: ${p.cacheWrite.toLocaleString('tr-TR')}\nÇıkış: ${p.output.toLocaleString('tr-TR')}\nÇağrı: ${t.calls}`}
    >
      {label && <>{label}: </>}
      {formatTokens(p.fresh)} yeni · {formatTokens(p.cacheRead + p.cacheWrite)} önbellek · {formatTokens(p.output)} çıkış · {billingLabel(t)}
    </span>
  )
}
