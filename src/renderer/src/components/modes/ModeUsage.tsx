// Mod bazında kullanım ve maliyet (Aşama 10.6). Kaynak: usage_records (tek kaynak) + görev başına mod kaydı.
// Maliyeti bilinmeyen çağrılar sıfır gibi gösterilmez; ayrıca sayılır.
import { useEffect } from 'react'
import { OPERATING_MODE_LABEL, type OperatingMode } from '@shared/mode-types'
import { useModes } from '../../stores/modes'
import { formatCost } from '../../stores/models'
import { formatTokens } from '../../lib/utils'
import { Badge } from '../ui/primitives'

const label = (m: OperatingMode | 'unknown'): string => (m === 'unknown' ? 'Mod yok (10.6 öncesi / görev dışı)' : OPERATING_MODE_LABEL[m])

export function ModeBadge({ mode }: { mode: OperatingMode | null | undefined }) {
  if (!mode) return null
  return (
    <Badge tone={mode === 'free' ? 'ok' : mode === 'intelligent' ? 'accent' : 'neutral'} className="ml-1" title={`Çalışma modu: ${OPERATING_MODE_LABEL[mode]}`}>
      <span data-testid="agent-opmode">{OPERATING_MODE_LABEL[mode]}</span>
    </Badge>
  )
}

export function ModeUsage({ projectId }: { projectId?: string }) {
  const usage = useModes((s) => s.usage)
  const load = useModes((s) => s.loadUsage)
  useEffect(() => {
    void load(projectId)
  }, [projectId]) // eslint-disable-line react-hooks/exhaustive-deps
  if (!usage) return null
  return (
    <div className="mt-3 rounded-lg border border-border p-3 text-[12px]" data-testid="mode-usage">
      <div className="mb-2 flex items-center justify-between">
        <div className="font-medium">Çalışma moduna göre kullanım ve maliyet</div>
        <div className="text-[11px] text-subtle">
          Free Mode API maliyeti: <b data-testid="mode-usage-free-cost">{formatCost(usage.freeApiCostUsd)}</b> · engellenen ücretli çağrı: <b data-testid="mode-usage-blocked">{usage.blocked}</b>
          {usage.violations > 0 && <span className="text-danger"> · ihlal: {usage.violations}</span>}
        </div>
      </div>
      <table className="w-full">
        <thead className="text-left text-[11px] text-subtle">
          <tr>
            <th className="pr-2 font-medium">Mod</th>
            <th className="pr-2 font-medium">Görev</th>
            <th className="pr-2 font-medium">Çağrı</th>
            <th className="pr-2 font-medium">Yerel çağrı</th>
            <th className="pr-2 font-medium">Token (giriş / çıkış)</th>
            <th className="pr-2 font-medium">Maliyet</th>
          </tr>
        </thead>
        <tbody>
          {usage.byMode.map((r) => (
            <tr key={r.mode} data-testid={`mode-usage-row-${r.mode}`}>
              <td className="pr-2">{label(r.mode)}</td>
              <td className="pr-2">{r.tasks}</td>
              <td className="pr-2">{r.calls}</td>
              <td className="pr-2">{r.localCalls}</td>
              <td className="pr-2">
                {formatTokens(r.inputTokens)} / {formatTokens(r.outputTokens)}
              </td>
              <td className="pr-2">
                {formatCost(r.costUsd)}
                {r.unknownCostCalls > 0 && <span className="text-warning" title="Sağlayıcı maliyet bildirmedi ve fiyat bilinmiyor; sıfır sayılmadı"> +{r.unknownCostCalls} bilinmiyor</span>}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {usage.byModel.length > 0 && (
        <details className="mt-2">
          <summary className="cursor-pointer text-[11.5px] text-accent">Model ve sağlayıcı bazında</summary>
          <table className="mt-1 w-full">
            <tbody>
              {usage.byModel.slice(0, 30).map((m) => (
                <tr key={`${m.mode}:${m.providerId}:${m.modelId}`}>
                  <td className="pr-2 text-subtle">{label(m.mode)}</td>
                  <td className="max-w-[260px] truncate pr-2 font-mono text-[11px]">
                    {m.providerId}/{m.modelId}
                  </td>
                  <td className="pr-2">{m.calls} çağrı</td>
                  <td className="pr-2">
                    {formatTokens(m.inputTokens)} / {formatTokens(m.outputTokens)}
                  </td>
                  <td className="pr-2">
                    {formatCost(m.costUsd)}
                    {m.unknownCostCalls > 0 && <span className="text-warning"> +{m.unknownCostCalls} bilinmiyor</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </details>
      )}
      {usage.recentGuardEvents.length > 0 && (
        <details className="mt-2" data-testid="mode-usage-guard">
          <summary className="cursor-pointer text-[11.5px] text-accent">Free Mode güvenlik olayları ({usage.recentGuardEvents.length})</summary>
          <ul className="mt-1 space-y-0.5">
            {usage.recentGuardEvents.map((e) => (
              <li key={e.id} className="text-[11.5px]">
                <span className={e.verdict === 'violation' ? 'text-danger' : 'text-warning'}>{e.verdict === 'violation' ? 'İhlal' : 'Engellendi'}</span> · {new Date(e.at).toLocaleString('tr-TR')} · {e.stage} ·{' '}
                <span className="font-mono">{e.providerId && e.modelId ? `${e.providerId}/${e.modelId}` : (e.endpoint ?? e.kind)}</span> — <span className="text-muted">{e.reason}</span>
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  )
}
