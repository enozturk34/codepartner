// Yönlendirme kararının açıklaması (Aşama 10.5): kategori, seçilen model/sağlayıcı, seçim kaynağı, gerekçe, tahmini maliyet,
// alternatifler ve maliyetleri, gerekli yetenekler. Plan onayı beklerken kullanıcı görevin modelini değiştirebilir.
import { useState } from 'react'
import {
  MODEL_CAP_LABEL,
  ROLE_PROFILE_LABEL,
  ROUTING_CATEGORY_LABEL,
  ROUTING_GROUP_LABEL,
  SELECTION_SOURCE_LABEL,
  type ModelRef,
  type OrchestrationView,
  type PlanTask,
  type PlanTaskRouting,
  type SelectionSource
} from '@shared/types'
import { formatCost } from '../../stores/models'
import { formatTokens } from '../../lib/utils'
import { ApiError, call, errorMessage } from '../../lib/api'
import { toast } from '../../stores/toast'
import { useOrchestrator } from '../../stores/orchestrator'
import { Button } from '../ui/button'
import { Badge } from '../ui/primitives'

const money = (v: number | null | undefined): string => (v === null || v === undefined ? 'bilinmiyor' : formatCost(v))
const key = (r: ModelRef): string => `${r.providerId}|${r.modelId}`

export function SourceBadge({ source }: { source: SelectionSource }) {
  return (
    <Badge tone={source === 'automatic' ? 'accent' : source === 'pinned' ? 'warn' : 'neutral'}>
      <span data-testid="routing-source">{SELECTION_SOURCE_LABEL[source]}</span>
    </Badge>
  )
}

/** Görev tablosundaki kısa model hücresi */
export function RoutingCell({ r }: { r: PlanTaskRouting }) {
  return (
    <span className="flex flex-wrap items-center gap-1" data-testid="routing-cell" data-source={r.source}>
      <span className="text-fg" title={r.provider ?? undefined}>
        {r.modelLabel ?? (r.blocked ? 'model yok' : '—')}
      </span>
      <SourceBadge source={r.source} />
      {r.requiresApproval && <Badge tone="warn">onay</Badge>}
    </span>
  )
}

export function RoutingDetails({ r, o, t }: { r: PlanTaskRouting; o?: OrchestrationView; t?: PlanTask }) {
  const refresh = useOrchestrator((s) => s.load)
  const editable = !!o && !!t && o.status === 'awaiting_approval' && (t.status === 'pending' || (t.status === 'unsupported' && r.blocked))
  const choices = r.alternatives.filter((a) => !a.excluded)
  const [pick, setPick] = useState('')
  const [cloudAsk, setCloudAsk] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const apply = async (confirmCloud: boolean): Promise<void> => {
    if (!o || !t || !pick) return
    const [providerId, modelId] = [pick.slice(0, pick.indexOf('|')), pick.slice(pick.indexOf('|') + 1)]
    setBusy(true)
    try {
      await call('routing:setTaskModel', { id: o.id, taskId: t.id, model: { providerId, modelId }, confirmCloud })
      setCloudAsk(null)
      await refresh(o.sessionId)
      toast.success('Görev modeli değiştirildi (Manual).')
    } catch (err) {
      if (err instanceof ApiError && err.code === 'CLOUD_CONFIRM_REQUIRED') setCloudAsk(err.message)
      else toast.error(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }
  return (
    <div data-testid="routing-details" className="mt-1 space-y-1 rounded border border-border/70 bg-panel p-2 text-[12px]">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span>
          Kategori:{' '}
          <b className="text-fg" data-testid="routing-category">
            {ROUTING_GROUP_LABEL[r.group]} · {ROUTING_CATEGORY_LABEL[r.category]}
          </b>
        </span>
        <span>
          Rol profili: <b className="text-fg">{ROLE_PROFILE_LABEL[r.profile]}</b>
        </span>
        <span>
          Model:{' '}
          <b className="text-fg" data-testid="routing-model">
            {r.modelLabel ?? '—'}
          </b>
          {r.provider && <span className="text-muted"> ({r.provider}{r.locality === 'local' ? ', yerel' : r.locality === 'cloud' ? ', bulut' : ''})</span>}
        </span>
        <SourceBadge source={r.source} />
        {r.engineLabel && (
          <span>
            Motor: <b className="text-fg">{r.engineLabel}</b>
          </span>
        )}
      </div>
      <div className="flex flex-wrap gap-x-3 gap-y-1 text-muted">
        <span data-testid="routing-estimate">
          Tahmini: {money(r.estimatedCostUsd)} · {formatTokens(r.estimatedTokens.input)} giriş / {formatTokens(r.estimatedTokens.output)} çıkış token
        </span>
        <span>Gerekli yetenekler: {r.requiredCaps.map((c) => MODEL_CAP_LABEL[c]).join(', ') || '—'}</span>
      </div>
      <ul data-testid="routing-rationale" className="list-disc pl-4 text-fg">
        {r.rationale.map((x, i) => (
          <li key={i}>{x}</li>
        ))}
      </ul>
      {r.approvalReason && (
        <p className="text-warn" data-testid="routing-approval">
          {r.approvalReason}
        </p>
      )}
      {r.budgetNote && <p className="text-warn">{r.budgetNote}</p>}
      {r.qualityGap && <p className="text-warn">{r.qualityGap}</p>}
      {r.candidateNote && <p className="text-muted">{r.candidateNote}</p>}
      {r.options.length > 0 && (
        <div>
          <span className="text-muted">Seçenekler:</span>
          <ul className="list-disc pl-4">
            {r.options.map((x, i) => (
              <li key={i}>{x}</li>
            ))}
          </ul>
        </div>
      )}
      {r.fallbacks.length > 0 && (
        <div data-testid="routing-fallbacks">
          {r.fallbacks.map((f, i) => (
            <p key={i} className={f.to ? 'text-warn' : 'text-danger'}>
              Yedek: {f.from.modelId} → {f.to ? f.to.modelId : 'durdu'} — {f.reason}
            </p>
          ))}
        </div>
      )}
      <details>
        <summary className="cursor-pointer text-muted">Alternatifler ve maliyetleri ({r.alternatives.length})</summary>
        <table data-testid="routing-alternatives" className="mt-1 w-full border-collapse text-[11.5px]">
          <thead className="text-left text-muted">
            <tr>
              <th className="pr-2">Model</th>
              <th className="pr-2">Sağlayıcı</th>
              <th className="pr-2 text-right">Tahmini</th>
              <th className="pr-2 text-right">Puan</th>
              <th>Durum</th>
            </tr>
          </thead>
          <tbody>
            {r.alternatives.map((a) => (
              <tr key={key(a.ref)} data-testid="routing-alt" data-model={a.ref.modelId} className="border-t border-border/50 align-top">
                <td className="pr-2">{a.label}</td>
                <td className="pr-2 text-muted">
                  {a.provider} ({a.locality === 'local' ? 'yerel' : 'bulut'})
                </td>
                <td className="pr-2 text-right">{money(a.estimatedCostUsd)}</td>
                <td className="pr-2 text-right">{a.excluded ? '—' : a.score.toFixed(3)}</td>
                <td className={a.excluded ? 'text-danger' : a.needsConsent ? 'text-warn' : 'text-ok'}>{a.excluded ?? a.needsConsent ?? 'uygun'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
      {editable && (
        <div className="flex flex-wrap items-center gap-2 pt-1">
          <select data-testid="routing-change" className="h-7 rounded border border-border bg-panel-2 px-1" value={pick} onChange={(e) => setPick(e.target.value)}>
            <option value="">Modeli değiştir…</option>
            {choices.map((a) => (
              <option key={key(a.ref)} value={key(a.ref)}>
                {a.label} ({a.provider}) · {money(a.estimatedCostUsd)}
                {a.needsConsent ? ' · onay gerekir' : ''}
              </option>
            ))}
          </select>
          <Button data-testid="routing-apply" size="sm" disabled={!pick || busy} onClick={() => void apply(false)}>
            Uygula
          </Button>
          {cloudAsk && (
            <span className="flex flex-wrap items-center gap-2 text-warn" data-testid="routing-cloud-confirm">
              {cloudAsk}
              <Button size="sm" variant="danger" disabled={busy} onClick={() => void apply(true)}>
                Onayla ve buluta gönder
              </Button>
            </span>
          )}
        </div>
      )}
    </div>
  )
}
