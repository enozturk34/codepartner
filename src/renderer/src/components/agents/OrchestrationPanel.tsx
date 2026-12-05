// Merkezi Orchestrator planı (Aşama 10.4): analiz, görev dağılımı, ajan/model, durumlar (yalnızca gerçek olaylardan),
// plan onayı, alt ajanı durdurma ve sonuçları inceleme. Sahte ilerleme yüzdesi gösterilmez.
import { Fragment, useEffect, useState } from 'react'
import { Check, ChevronDown, ChevronRight, Circle, Loader2, MinusCircle, Network, Square, X, XCircle } from 'lucide-react'
import { ORCHESTRATOR_CATEGORY_LABEL, type AgentView, type OrchestrationView, type PlanTask } from '@shared/types'
import { useOrchestrator } from '../../stores/orchestrator'
import { useChat } from '../../stores/chat'
import { ToolCallCard } from '../chat/ToolCallCard'
import { useAgents } from '../../stores/agents'
import { useApp } from '../../stores/app'
import { formatCost } from '../../stores/models'
import { cn, formatTokens } from '../../lib/utils'
import { useAgentLive, type LiveStep } from '../../stores/agent-live'
import { TokenSummary } from '../usage/TokenSummary'
import { call, errorMessage } from '../../lib/api'
import { toast } from '../../stores/toast'
import { Button } from '../ui/button'
import { Badge } from '../ui/primitives'
import { t, useT, type MessageKey } from '../../lib/i18n'
import { RoutingCell, RoutingDetails, SourceBadge } from './RoutingDetails'

const STATUS: Record<OrchestrationView['status'], { label: MessageKey; tone: 'neutral' | 'accent' | 'ok' | 'warn' | 'danger' }> = {
  analyzing: { label: 'agents.OrchestrationPanel.status.analyzing', tone: 'accent' },
  planning: { label: 'agents.OrchestrationPanel.status.planning', tone: 'accent' },
  awaiting_approval: { label: 'agents.OrchestrationPanel.status.awaiting_approval', tone: 'warn' },
  running: { label: 'agents.OrchestrationPanel.status.running', tone: 'accent' },
  synthesizing: { label: 'agents.OrchestrationPanel.status.synthesizing', tone: 'accent' },
  completed: { label: 'agents.OrchestrationPanel.status.completed', tone: 'ok' },
  failed: { label: 'agents.OrchestrationPanel.status.failed', tone: 'danger' },
  cancelled: { label: 'agents.OrchestrationPanel.status.cancelled', tone: 'neutral' },
  rejected: { label: 'agents.OrchestrationPanel.status.rejected', tone: 'neutral' }
}

const TASK_STATUS: Record<PlanTask['status'], { label: MessageKey; tone: 'neutral' | 'accent' | 'ok' | 'warn' | 'danger' }> = {
  pending: { label: 'agents.OrchestrationPanel.taskStatus.pending', tone: 'neutral' },
  running: { label: 'agents.OrchestrationPanel.taskStatus.running', tone: 'accent' },
  completed: { label: 'agents.OrchestrationPanel.taskStatus.completed', tone: 'ok' },
  failed: { label: 'agents.OrchestrationPanel.taskStatus.failed', tone: 'danger' },
  cancelled: { label: 'agents.OrchestrationPanel.taskStatus.cancelled', tone: 'neutral' },
  skipped: { label: 'agents.OrchestrationPanel.taskStatus.skipped', tone: 'warn' },
  unsupported: { label: 'agents.OrchestrationPanel.taskStatus.unsupported', tone: 'warn' }
}

const ROLE: Record<PlanTask['role'], MessageKey> = {
  research: 'agents.OrchestrationPanel.role.research',
  code: 'agents.OrchestrationPanel.role.code',
  test: 'agents.OrchestrationPanel.role.test',
  review: 'agents.OrchestrationPanel.role.review',
  creative: 'agents.OrchestrationPanel.role.creative'
}

const money = (v: number | null | undefined): string => (v === null || v === undefined ? t('agents.OrchestrationPanel.unknown') : formatCost(v))

export function OrchestrationCard({ o, compact, embedded }: { o: OrchestrationView; compact?: boolean; /** Sohbet kartının içinde: kendi çerçevesi, başlığı ve onay düğmeleri yok */ embedded?: boolean }) {
  const tr = useT()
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
      if (!r.ok) toast.error(tr('agents.OrchestrationPanel.alreadyDone'))
    } catch (err) {
      toast.error(errorMessage(err))
    }
  }
  return (
    <div data-testid={embedded ? 'orchestration-detail' : 'orchestration-card'} data-status={o.status} className={embedded ? 'text-[12.5px]' : 'rounded-lg border border-border bg-panel-2 text-[12.5px]'}>
      <div className={cn('flex flex-wrap items-center gap-2 border-b border-border px-3 py-2', embedded && 'hidden')}>
        <Network className="size-4 text-accent" />
        <b>Orchestrator</b>
        <Badge tone={st.tone}>
          <span data-testid="orchestration-status">{tr(st.label)}</span>
        </Badge>
        <span className="text-muted" title={tr('agents.OrchestrationPanel.centralTitle')}>
          {central}
        </span>
        {o.mode === 'direct' && <Badge>{tr('agents.OrchestrationPanel.direct')}</Badge>}
        {o.mode === 'delegate' && <Badge tone="accent">{tr('agents.OrchestrationPanel.taskCount', { n: o.tasks.length })}</Badge>}
      </div>
      {a && (
        <div className="grid grid-cols-2 gap-x-4 gap-y-0.5 px-3 py-2 text-muted sm:grid-cols-4">
          <span>
            {tr('agents.OrchestrationPanel.type')} <b className="text-fg">{ORCHESTRATOR_CATEGORY_LABEL[a.taskType]}</b>
          </span>
          <span>
            {tr('agents.OrchestrationPanel.complexity')}{' '}
            <b className="text-fg">
              {a.complexity === 'simple' ? tr('agents.OrchestrationPanel.simple') : a.complexity === 'moderate' ? tr('agents.OrchestrationPanel.moderate') : tr('agents.OrchestrationPanel.complex')}
            </b>
          </span>
          <span>
            {tr('agents.OrchestrationPanel.context')} <b className="text-fg">{formatTokens(a.estimatedContextTokens)}</b>
          </span>
          <span>
            {tr('agents.OrchestrationPanel.privacy')} <b className="text-fg">{a.privacy === 'local_only' ? tr('agents.OrchestrationPanel.localOnly') : tr('agents.OrchestrationPanel.cloudOk')}</b>
          </span>
          {!compact && (
            <span className="col-span-full">
              {tr('agents.OrchestrationPanel.capabilities', { caps: a.requiredCapabilities.join(', ') || '—' })}
              {a.unsupported.length > 0 && <span className="text-warn"> {tr('agents.OrchestrationPanel.unavailable', { list: a.unsupported.join(', ') })}</span>}
            </span>
          )}
          {!compact && <span className="col-span-full">{tr('agents.OrchestrationPanel.expectedOutput', { text: a.expectedOutput })}</span>}
        </div>
      )}
      {o.centralRouting && (
        <div className="px-3 pb-2" data-testid="central-routing">
          <button className="flex flex-wrap items-center gap-1 text-left text-muted hover:text-accent" onClick={() => setCentralOpen(!centralOpen)}>
            {centralOpen ? <ChevronDown className="size-3" /> : <ChevronRight className="size-3" />}
            {tr('agents.OrchestrationPanel.centralDecision')} <b className="text-fg">{o.centralRouting.modelLabel ?? central}</b>
            <SourceBadge source={o.centralRouting.source} />
          </button>
          {centralOpen && <RoutingDetails r={o.centralRouting} />}
        </div>
      )}
      {o.summary && !embedded && <p className="px-3 pb-2">{o.summary}</p>}
      {o.tasks.length > 0 && (
        <div className="overflow-x-auto px-3 pb-2">
          <table className="w-full min-w-[560px] border-collapse">
            <thead className="text-left text-[11px] text-muted">
              <tr>
                <th className="py-1 pr-2">ID</th>
                <th className="pr-2">{tr('agents.OrchestrationPanel.thTask')}</th>
                <th className="pr-2">{tr('agents.OrchestrationPanel.thAgent')}</th>
                <th className="pr-2">{tr('agents.OrchestrationPanel.thModel')}</th>
                <th className="pr-2">{tr('agents.OrchestrationPanel.thDeps')}</th>
                <th className="pr-2">{tr('agents.OrchestrationPanel.thStatus')}</th>
                <th className="pr-2 text-right">{tr('agents.OrchestrationPanel.thEstActual')}</th>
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
                        {tr(ROLE[t.role])} <span className="text-muted">({t.assignedAgent})</span>
                      </td>
                      <td className="pr-2 text-muted" title={t.modelNote ?? undefined}>
                        {t.routing ? (
                          <RoutingCell r={t.routing} />
                        ) : (
                          <>
                            {t.preferredModel ? t.preferredModel.modelId : tr('agents.OrchestrationPanel.central')}
                            {t.modelNote && ' *'}
                          </>
                        )}
                      </td>
                      <td className="pr-2 text-muted">{t.dependencies.join(', ') || '—'}</td>
                      <td className="pr-2">
                        <Badge tone={ts.tone}>{tr(ts.label)}</Badge>
                      </td>
                      <td className="pr-2 text-right whitespace-nowrap text-muted">
                        {money(t.estimatedCostUsd)} / {actual ? money(actual.costUsd) : '—'}
                      </td>
                      <td className="whitespace-nowrap text-right">
                        {t.status === 'running' && t.agentId && (
                          <Button data-testid="task-stop" size="sm" variant="danger" onClick={() => void stop(t.agentId!)} title={tr('agents.OrchestrationPanel.stopTitle')}>
                            <Square /> {tr('agents.OrchestrationPanel.stop')}
                          </Button>
                        )}
                        {t.agentId && !compact && (
                          <Button size="sm" variant="ghost" onClick={() => openAgent(t.agentId!)}>
                            {tr('agents.OrchestrationPanel.agentBtn')}
                          </Button>
                        )}
                      </td>
                    </tr>
                    {open === t.id && (
                      <tr>
                        <td />
                        <td colSpan={7} className="pb-2 text-muted">
                          <p className="whitespace-pre-wrap text-fg">{t.description}</p>
                          <p>{tr('agents.OrchestrationPanel.expectedOutput', { text: t.expectedOutput })}</p>
                          <p>{tr('agents.OrchestrationPanel.criteria', { text: t.completionCriteria })}</p>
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
        <TokenSummary t={o.usage.central} label={tr('agents.OrchestrationPanel.usageCentral')} testid="orch-usage-central" />
        <TokenSummary t={o.usage.subagents} label={tr('agents.OrchestrationPanel.usageSubagents')} testid="orch-usage-subagents" />
        <span data-testid="orchestration-total">
          {tr('agents.OrchestrationPanel.total', { cost: formatCost(o.usage.total.costUsd) })}
          {o.usage.total.unknownCostCalls > 0 && ` ${tr('agents.OrchestrationPanel.unknownPriced', { n: o.usage.total.unknownCostCalls })}`}
        </span>
        <span>{tr('agents.OrchestrationPanel.estimated', { cost: money(o.estimatedCostUsd) })}</span>
        {o.budgetUsd !== null && <span>{tr('agents.OrchestrationPanel.taskBudget', { cost: formatCost(o.budgetUsd) })}</span>}
        {o.error && <span className="text-danger">{o.error}</span>}
        {o.status === 'awaiting_approval' && !embedded && (
          <span className="ml-auto flex gap-2">
            <Button data-testid="plan-approve" size="sm" variant="primary" onClick={() => void decide(o.id, 'approve')}>
              <Check /> {tr('agents.OrchestrationPanel.approvePlan')}
            </Button>
            <Button data-testid="plan-reject" size="sm" variant="danger" onClick={() => void decide(o.id, 'reject')}>
              <X /> {tr('agents.OrchestrationPanel.reject')}
            </Button>
          </span>
        )}
      </div>
    </div>
  )
}

// ---------------- Sohbet içi plan kartı (1.0.7) ----------------
// Orchestrator planı sohbetin içinde, onu başlatan mesajın altında sade bir kart olarak gösterilir: görev listesi,
// canlı durum ve plan onayı burada. Model/yönlendirme ayrıntıları "Ayrıntılar" ile açılır (tam tablo).

function TaskIcon({ status }: { status: PlanTask['status'] }) {
  if (status === 'completed')
    return (
      <span className="flex size-4 shrink-0 items-center justify-center rounded-full bg-accent text-bg">
        <Check className="size-3" strokeWidth={3} />
      </span>
    )
  if (status === 'running') return <Loader2 className="size-4 shrink-0 animate-spin text-accent" />
  if (status === 'failed') return <XCircle className="size-4 shrink-0 text-danger" />
  if (status === 'skipped' || status === 'unsupported' || status === 'cancelled') return <MinusCircle className="size-4 shrink-0 text-subtle" />
  return <Circle className="size-4 shrink-0 text-subtle" />
}

/** Çalışan alt ajanın canlı adımları (Claude'daki gibi: yapılanlar ✓, o an yapılan dönen simge) */
function LiveSteps({ agentId, running }: { agentId: string; running: boolean }) {
  const tr = useT()
  const live = useAgentLive((s) => s.byId[agentId])
  if (!live) return running ? <p className="ml-[26px] mt-0.5 text-[11.5px] text-subtle">{tr('agents.OrchestrationPanel.starting')}</p> : null
  const steps: LiveStep[] = running ? live.steps : live.steps.slice(-3)
  const action = live.agent.currentAction
  const showAction = running && action && !steps.some((x) => x.status === 'running')
  if (!steps.length && !showAction) return null
  return (
    <ul data-testid="task-live" data-agent={agentId} className="ml-[26px] mt-1 flex flex-col gap-0.5 border-l border-border pl-2.5 text-[11.5px]">
      {steps.map((x) => (
        <li key={x.id} data-testid="task-live-step" data-status={x.status} className="flex min-w-0 items-center gap-1.5">
          {x.status === 'running' ? <Loader2 className="size-3 shrink-0 animate-spin text-accent" /> : x.status === 'error' ? <XCircle className="size-3 shrink-0 text-danger" /> : <Check className="size-3 shrink-0 text-subtle" />}
          <span className={cn('min-w-0 truncate font-mono', x.status === 'running' ? 'text-fg' : 'text-subtle')}>{x.summary}</span>
        </li>
      ))}
      {showAction && (
        <li data-testid="task-live-action" className="flex min-w-0 items-center gap-1.5 text-subtle">
          <Loader2 className="size-3 shrink-0 animate-spin" />
          <span className="cp-shimmer min-w-0 truncate">{action}</span>
        </li>
      )}
    </ul>
  )
}

const ACTIVE: ReadonlyArray<OrchestrationView['status']> = ['analyzing', 'planning', 'awaiting_approval', 'running', 'synthesizing']

export const ORCH_ACTIVE = ACTIVE

export function ChatOrchestration({ o }: { o: OrchestrationView }) {
  const tr = useT()
  const decide = useOrchestrator((s) => s.decide)
  const tools = useChat((s) => s.tools[o.sessionId])
  const [details, setDetails] = useState(false)
  const [open, setOpen] = useState<string | null>(null)
  const st = STATUS[o.status]
  const done = o.tasks.filter((t) => t.status === 'completed').length
  const active = ACTIVE.includes(o.status)
  // Orchestrator alt ajanlarının onay bekleyen araç çağrıları (bir spawn_subagent kartına bağlı değiller) burada gösterilir
  const pending = active ? Object.values(tools ?? {}).filter((t) => t.status === 'pending_approval' && !t.parentToolCallId && t.agentRole) : []
  const stop = async (id: string): Promise<void> => {
    try {
      const r = await call('agents:control', { id, action: 'cancel' })
      if (!r.ok) toast.error(tr('agents.OrchestrationPanel.alreadyDone'))
    } catch (err) {
      toast.error(errorMessage(err))
    }
  }
  return (
    <div data-testid="orchestration-card" data-status={o.status} className="cp-fade-in rounded-xl border border-border bg-panel px-4 py-3 text-[13px]">
      <div className="mb-1.5 flex items-center gap-2">
        <span className="text-[11.5px] font-medium uppercase tracking-wide text-subtle">{tr('agents.OrchestrationPanel.plan')}</span>
        <span data-testid="orchestration-status" className={cn('text-[11.5px]', st.tone === 'warn' ? 'text-warning' : st.tone === 'danger' ? 'text-danger' : st.tone === 'ok' ? 'text-success' : 'text-subtle')}>
          {active && o.status !== 'awaiting_approval' && <Loader2 className="mr-1 inline size-3 animate-spin" />}
          {tr(st.label)}
        </span>
        {o.tasks.length > 0 && (
          <span className="ml-auto flex items-center gap-2 text-[11.5px] text-subtle tabular-nums">
            {done}/{o.tasks.length}
            <span className="h-1 w-16 overflow-hidden rounded-full bg-panel-2">
              <span className="block h-full rounded-full bg-accent transition-[width] duration-500 ease-out" style={{ width: `${(done / o.tasks.length) * 100}%` }} />
            </span>
          </span>
        )}
        <button data-testid="plan-details-toggle" className={cn('text-[11.5px] text-accent hover:underline', o.tasks.length === 0 && 'ml-auto')} onClick={() => setDetails(!details)}>
          {details ? tr('agents.OrchestrationPanel.simpleView') : tr('agents.OrchestrationPanel.details')}
        </button>
      </div>
      {o.summary && <p className="mb-2 text-muted">{o.summary}</p>}
      {details ? (
        <OrchestrationCard o={o} compact embedded />
      ) : (
        <ol className="flex flex-col gap-1.5">
          {o.tasks.map((t) => {
            const model = t.routing?.modelLabel ?? t.preferredModel?.modelId ?? null
            return (
              <li key={t.id} data-testid="plan-task" data-task={t.id} data-status={t.status} className="flex flex-col">
                <div className="flex items-start gap-2.5">
                  <span className="mt-0.5">
                    <TaskIcon status={t.status} />
                  </span>
                  <button className="min-w-0 flex-1 text-left" onClick={() => setOpen(open === t.id ? null : t.id)}>
                    <span className={cn(t.status === 'running' && 'cp-shimmer font-medium', (t.status === 'completed' || t.status === 'pending') && 'text-muted')}>{t.title}</span>
                    <span className="ml-1.5 text-[11.5px] text-subtle">
                      · {tr(ROLE[t.role])}
                      {model ? ` · ${model}` : ''}
                    </span>
                  </button>
                  {t.status === 'running' && t.agentId && (
                    <button data-testid="task-stop" className="shrink-0 text-[11.5px] text-subtle hover:text-danger" onClick={() => void stop(t.agentId!)} title={tr('agents.OrchestrationPanel.stopTitle')}>
                      <Square className="inline size-3" /> {tr('agents.OrchestrationPanel.stop')}
                    </button>
                  )}
                </div>
                {t.agentId && (t.status === 'running' || open === t.id) && <LiveSteps agentId={t.agentId} running={t.status === 'running'} />}
                {(t.status === 'failed' || t.status === 'skipped' || t.status === 'unsupported') && t.error && <span className="ml-[26px] text-[11.5px] text-subtle">{t.error}</span>}
                {open === t.id && (
                  <div className="ml-[26px] mt-1 space-y-1 text-[12px] text-muted">
                    <p className="whitespace-pre-wrap text-fg">{t.description}</p>
                    <p>{tr('agents.OrchestrationPanel.expectedOutput', { text: t.expectedOutput })}</p>
                    {t.result && <pre data-testid="task-result" className="max-h-48 overflow-auto whitespace-pre-wrap rounded bg-panel-2 p-2 text-[11.5px] text-fg">{t.result}</pre>}
                  </div>
                )}
              </li>
            )
          })}
        </ol>
      )}
      {pending.length > 0 && (
        <div className="mt-2 space-y-2">
          {pending.map((t) => (
            <ToolCallCard key={t.id} callRef={{ id: t.id, name: t.name, args: typeof t.args === 'string' ? t.args : JSON.stringify(t.args) }} view={t} />
          ))}
        </div>
      )}
      {o.status === 'awaiting_approval' && (
        <div data-testid="plan-approval" className="mt-3 flex flex-wrap items-center gap-2 border-t border-border pt-2.5">
          <span className="text-[12.5px] text-muted">{tr('agents.OrchestrationPanel.applyQuestion')}</span>
          <span className="ml-auto flex gap-2">
            <Button data-testid="plan-approve" size="sm" variant="primary" onClick={() => void decide(o.id, 'approve')}>
              <Check /> {tr('agents.OrchestrationPanel.approve')}
            </Button>
            <Button data-testid="plan-reject" size="sm" variant="ghost" onClick={() => void decide(o.id, 'reject')}>
              <X /> {tr('agents.OrchestrationPanel.reject')}
            </Button>
          </span>
        </div>
      )}
      {(o.error || o.usage.total.calls > 0) && (
        <div className="mt-2 flex flex-wrap gap-x-3 text-[11.5px] text-subtle">
          {o.error && <span className="text-danger">{o.error}</span>}
          {o.usage.total.calls > 0 && <TokenSummary t={o.usage.total} label={tr('agents.OrchestrationPanel.usage')} testid="orch-usage-total" />}
        </div>
      )}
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
  const tr = useT()
  const list = useOrchestrator((s) => s.bySession[sessionId])
  const load = useOrchestrator((s) => s.load)
  useEffect(() => {
    void load(sessionId)
  }, [sessionId, load])
  if (!list?.length) return <p className="text-[12.5px] text-muted">{tr('agents.OrchestrationPanel.noRecord')}</p>
  return (
    <div data-testid="orchestration-list" className="space-y-3">
      {list.slice(0, 10).map((o) => (
        <OrchestrationCard key={o.id} o={o} />
      ))}
    </div>
  )
}
