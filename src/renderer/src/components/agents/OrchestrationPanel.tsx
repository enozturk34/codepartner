// Merkezi Orchestrator planı (Aşama 10.4): analiz, görev dağılımı, ajan/model, durumlar (yalnızca gerçek olaylardan),
// plan onayı, alt ajanı durdurma ve sonuçları inceleme. Sahte ilerleme yüzdesi gösterilmez.
import { Fragment, useEffect, useState } from 'react'
import { Check, ChevronDown, ChevronRight, Network, Square, X } from 'lucide-react'
import { ORCHESTRATOR_CATEGORY_LABEL, type AgentView, type OrchestrationView, type PlanTask } from '@shared/types'
import { useOrchestrator } from '../../stores/orchestrator'
import { useChat } from '../../stores/chat'
import { ToolCallCard } from '../chat/ToolCallCard'
import { useAgents } from '../../stores/agents'
import { useApp } from '../../stores/app'
import { formatCost } from '../../stores/models'
import { formatTokens } from '../../lib/utils'
import { call, errorMessage } from '../../lib/api'
import { toast } from '../../stores/toast'
import { Button } from '../ui/button'
import { Badge } from '../ui/primitives'
import { RoutingCell, RoutingDetails, SourceBadge } from './RoutingDetails'

const STATUS: Record<OrchestrationView['status'], { label: string; tone: 'neutral' | 'accent' | 'ok' | 'warn' | 'danger' }> = {
  analyzing: { label: 'Analiz ediliyor', tone: 'accent' },
  planning: { label: 'Plan hazırlanıyor', tone: 'accent' },
  awaiting_approval: { label: 'Onay bekliyor', tone: 'warn' },
  running: { label: 'Çalışıyor', tone: 'accent' },
  synthesizing: { label: 'Sonuçlar birleştiriliyor', tone: 'accent' },
  completed: { label: 'Tamamlandı', tone: 'ok' },
  failed: { label: 'Kısmen/başarısız', tone: 'danger' },
  cancelled: { label: 'İptal edildi', tone: 'neutral' },
  rejected: { label: 'Plan reddedildi', tone: 'neutral' }
}

const TASK_STATUS: Record<PlanTask['status'], { label: string; tone: 'neutral' | 'accent' | 'ok' | 'warn' | 'danger' }> = {
  pending: { label: 'Bekliyor', tone: 'neutral' },
  running: { label: 'Çalışıyor', tone: 'accent' },
  completed: { label: 'Tamamlandı', tone: 'ok' },
  failed: { label: 'Başarısız', tone: 'danger' },
  cancelled: { label: 'İptal', tone: 'neutral' },
  skipped: { label: 'Atlandı', tone: 'warn' },
  unsupported: { label: 'Desteklenmiyor', tone: 'warn' }
}

const ROLE: Record<PlanTask['role'], string> = { research: 'Araştırma', code: 'Kod', test: 'Test', review: 'İnceleme', creative: 'Yaratıcı' }

const money = (v: number | null | undefined): string => (v === null || v === undefined ? 'bilinmiyor' : formatCost(v))

export function OrchestrationCard({ o, compact }: { o: OrchestrationView; compact?: boolean }) {
  const decide = useOrchestrator((s) => s.decide)
  const [open, setOpen] = useState<string | null>(null)
  const [centralOpen, setCentralOpen] = useState(false)
  const st = STATUS[o.status]
  const a = o.analysis
  const central = `${o.centralModel.providerId}/${o.centralModel.modelId}`
  const openAgent = (id: string): void => {
    useApp.getState().openView('agents')
    void useAgents.getState().select(id)
  }
  const stop = async (id: string): Promise<void> => {
    try {
      const r = await call('agents:control', { id, action: 'cancel' })
      if (!r.ok) toast.error('Ajan zaten bitmiş.')
    } catch (err) {
      toast.error(errorMessage(err))
    }
  }
  return (
    <div data-testid="orchestration-card" data-status={o.status} className="rounded-lg border border-border bg-panel-2 text-[12.5px]">
      <div className="flex flex-wrap items-center gap-2 border-b border-border px-3 py-2">
        <Network className="size-4 text-accent" />
        <b>Orchestrator</b>
        <Badge tone={st.tone}>
          <span data-testid="orchestration-status">{st.label}</span>
        </Badge>
        <span className="text-muted" title="Merkezi model (görev başındaki anlık görüntü)">
          {central}
        </span>
        {o.mode === 'direct' && <Badge>Doğrudan (alt ajan yok)</Badge>}
        {o.mode === 'delegate' && <Badge tone="accent">{o.tasks.length} görev</Badge>}
      </div>
      {a && (
        <div className="grid grid-cols-2 gap-x-4 gap-y-0.5 px-3 py-2 text-muted sm:grid-cols-4">
          <span>
            Tür: <b className="text-fg">{ORCHESTRATOR_CATEGORY_LABEL[a.taskType]}</b>
          </span>
          <span>
            Karmaşıklık: <b className="text-fg">{a.complexity === 'simple' ? 'basit' : a.complexity === 'moderate' ? 'orta' : 'karmaşık'}</b>
          </span>
          <span>
            Tahmini bağlam: <b className="text-fg">{formatTokens(a.estimatedContextTokens)}</b>
          </span>
          <span>
            Gizlilik: <b className="text-fg">{a.privacy === 'local_only' ? 'yalnızca yerel' : 'bulut serbest'}</b>
          </span>
          {!compact && (
            <span className="col-span-full">
              Yetenekler: {a.requiredCapabilities.join(', ') || '—'}
              {a.unsupported.length > 0 && <span className="text-warn"> · kullanılamayan: {a.unsupported.join(', ')}</span>}
            </span>
          )}
          {!compact && <span className="col-span-full">Beklenen çıktı: {a.expectedOutput}</span>}
        </div>
      )}
      {o.centralRouting && (
        <div className="px-3 pb-2" data-testid="central-routing">
          <button className="flex flex-wrap items-center gap-1 text-left text-muted hover:text-accent" onClick={() => setCentralOpen(!centralOpen)}>
            {centralOpen ? <ChevronDown className="size-3" /> : <ChevronRight className="size-3" />}
            Merkezi model kararı: <b className="text-fg">{o.centralRouting.modelLabel ?? central}</b>
            <SourceBadge source={o.centralRouting.source} />
          </button>
          {centralOpen && <RoutingDetails r={o.centralRouting} />}
        </div>
      )}
      {o.summary && <p className="px-3 pb-2">{o.summary}</p>}
      {o.tasks.length > 0 && (
        <div className="overflow-x-auto px-3 pb-2">
          <table className="w-full min-w-[560px] border-collapse">
            <thead className="text-left text-[11px] text-muted">
              <tr>
                <th className="py-1 pr-2">ID</th>
                <th className="pr-2">Görev</th>
                <th className="pr-2">Ajan</th>
                <th className="pr-2">Model</th>
                <th className="pr-2">Bağımlılık</th>
                <th className="pr-2">Durum</th>
                <th className="pr-2 text-right">Tahmini / gerçek</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {o.tasks.map((t) => {
                const ts = TASK_STATUS[t.status]
                const actual = o.usage.byTask[t.id]
                return (
                  <Fragment key={t.id}>
                    <tr data-testid="plan-task" data-task={t.id} data-status={t.status} className="border-t border-border/60 align-top">
                      <td className="py-1 pr-2 font-mono">{t.id}</td>
                      <td className="pr-2">
                        <button className="flex items-start gap-1 text-left hover:text-accent" onClick={() => setOpen(open === t.id ? null : t.id)}>
                          {open === t.id ? <ChevronDown className="mt-0.5 size-3 shrink-0" /> : <ChevronRight className="mt-0.5 size-3 shrink-0" />}
                          <span>{t.title}</span>
                        </button>
                      </td>
                      <td className="pr-2 whitespace-nowrap">
                        {ROLE[t.role]} <span className="text-muted">({t.assignedAgent})</span>
                      </td>
                      <td className="pr-2 text-muted" title={t.modelNote ?? undefined}>
                        {t.routing ? (
                          <RoutingCell r={t.routing} />
                        ) : (
                          <>
                            {t.preferredModel ? t.preferredModel.modelId : 'merkezi'}
                            {t.modelNote && ' *'}
                          </>
                        )}
                      </td>
                      <td className="pr-2 text-muted">{t.dependencies.join(', ') || '—'}</td>
                      <td className="pr-2">
                        <Badge tone={ts.tone}>{ts.label}</Badge>
                      </td>
                      <td className="pr-2 text-right whitespace-nowrap text-muted">
                        {money(t.estimatedCostUsd)} / {actual ? money(actual.costUsd) : '—'}
                      </td>
                      <td className="whitespace-nowrap text-right">
                        {t.status === 'running' && t.agentId && (
                          <Button data-testid="task-stop" size="sm" variant="danger" onClick={() => void stop(t.agentId!)} title="Yalnızca bu alt ajanı durdurur">
                            <Square /> Durdur
                          </Button>
                        )}
                        {t.agentId && !compact && (
                          <Button size="sm" variant="ghost" onClick={() => openAgent(t.agentId!)}>
                            Ajan
                          </Button>
                        )}
                      </td>
                    </tr>
                    {open === t.id && (
                      <tr>
                        <td />
                        <td colSpan={7} className="pb-2 text-muted">
                          <p className="whitespace-pre-wrap text-fg">{t.description}</p>
                          <p>Beklenen çıktı: {t.expectedOutput}</p>
                          <p>Tamamlanma ölçütü: {t.completionCriteria}</p>
                          {t.modelNote && <p className="text-warn">{t.modelNote}</p>}
                          {t.error && <p className="text-danger">{t.error}</p>}
                          {t.routing && <RoutingDetails r={t.routing} o={o} t={t} />}
                          {t.result && <pre data-testid="task-result" className="mt-1 max-h-60 overflow-auto whitespace-pre-wrap rounded bg-panel p-2 text-[11.5px] text-fg">{t.result}</pre>}
                        </td>
                      </tr>
                    )}
                  </Fragment>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-border px-3 py-2 text-muted">
        <span title="Merkezi modelin planlama, sentez ve doğrudan yürütme çağrıları">
          Merkezi: {formatTokens(o.usage.central.total)} tk · {formatCost(o.usage.central.costUsd)}
        </span>
        <span>
          Alt ajanlar: {formatTokens(o.usage.subagents.total)} tk · {formatCost(o.usage.subagents.costUsd)}
        </span>
        <span data-testid="orchestration-total">
          Toplam: {formatCost(o.usage.total.costUsd)}
          {o.usage.total.unknownCostCalls > 0 && ` (+${o.usage.total.unknownCostCalls} fiyatı bilinmeyen çağrı)`}
        </span>
        <span>Tahmini: {money(o.estimatedCostUsd)}</span>
        {o.budgetUsd !== null && <span>Görev bütçesi: {formatCost(o.budgetUsd)}</span>}
        {o.error && <span className="text-danger">{o.error}</span>}
        {o.status === 'awaiting_approval' && (
          <span className="ml-auto flex gap-2">
            <Button data-testid="plan-approve" size="sm" variant="primary" onClick={() => void decide(o.id, 'approve')}>
              <Check /> Planı onayla
            </Button>
            <Button data-testid="plan-reject" size="sm" variant="danger" onClick={() => void decide(o.id, 'reject')}>
              <X /> Reddet
            </Button>
          </span>
        )}
      </div>
    </div>
  )
}

/**
 * Sohbet üstünde: oturumun etkin (veya onay bekleyen) orchestration kaydı. Orchestrator alt ajanlarının araç çağrıları
 * bir spawn_subagent kartına bağlı olmadığından, onay bekleyenler burada gösterilir (onay yine izin motorundan gelir).
 */
export function ActiveOrchestration({ sessionId }: { sessionId: string }) {
  const list = useOrchestrator((s) => s.bySession[sessionId])
  const load = useOrchestrator((s) => s.load)
  const tools = useChat((s) => s.tools[sessionId])
  useEffect(() => {
    void load(sessionId)
  }, [sessionId, load])
  const active = list?.find((o) => !['completed', 'failed', 'cancelled', 'rejected'].includes(o.status) && o.mode !== 'direct')
  if (!active) return null
  const pending = Object.values(tools ?? {}).filter((t) => t.status === 'pending_approval' && !t.parentToolCallId && t.agentRole)
  return (
    <div className="max-h-[45vh] space-y-2 overflow-y-auto border-b border-border px-4 py-2">
      <OrchestrationCard o={active} compact />
      {pending.map((t) => (
        <ToolCallCard key={t.id} callRef={{ id: t.id, name: t.name, args: typeof t.args === 'string' ? t.args : JSON.stringify(t.args) }} view={t} />
      ))}
    </div>
  )
}

/** Ajan Yönetim Merkezi detay paneli: ana ajanın orchestration planı */
export function OrchestrationForAgent({ agent }: { agent: AgentView }) {
  const list = useOrchestrator((s) => s.bySession[agent.rootSessionId])
  const load = useOrchestrator((s) => s.load)
  useEffect(() => {
    void load(agent.rootSessionId)
  }, [agent.rootSessionId, agent.status, load])
  const o = list?.find((x) => x.mainAgentId === agent.id)
  if (!o) return null
  return <OrchestrationCard o={o} compact />
}

/** Ajan Yönetim Merkezi: seçili oturumun orchestration geçmişi */
export function OrchestrationList({ sessionId }: { sessionId: string }) {
  const list = useOrchestrator((s) => s.bySession[sessionId])
  const load = useOrchestrator((s) => s.load)
  useEffect(() => {
    void load(sessionId)
  }, [sessionId, load])
  if (!list?.length) return <p className="text-[12.5px] text-muted">Bu sohbette orchestrator kaydı yok.</p>
  return (
    <div data-testid="orchestration-list" className="space-y-3">
      {list.slice(0, 10).map((o) => (
        <OrchestrationCard key={o.id} o={o} />
      ))}
    </div>
  )
}
