import { Fragment, useEffect, useMemo, useState } from 'react'
import { Bot, ChevronDown, ChevronRight, Pause, Play, RefreshCw, RotateCcw, Square, Eye, Trash2, Wallet, AlertTriangle } from 'lucide-react'
import type { AgentEventRecord, AgentRoleId, AgentStatus, AgentView, BudgetScope, TokenTotals, UsageRecordView } from '@shared/types'
import { ACTIVE_AGENT_STATUSES, EMPTY_TOTALS, addTotals, cacheHitRate } from '@shared/types'
import { useAgents, type AgentGroupBy, type AgentsTab, type DateRange } from '../../stores/agents'
import { CreativeCapabilitiesTable } from '../creative/CreativeStudioView'
import { useApp } from '../../stores/app'
import { formatCost } from '../../stores/models'
import { cn, formatTokens, relativeTime } from '../../lib/utils'
import { Button } from '../ui/button'
import { Badge, Input, Switch } from '../ui/primitives'
import { OrchestrationForAgent } from './OrchestrationPanel'
import { SourceBadge } from './RoutingDetails'
import { ROLE_PROFILE_LABEL, ROUTING_CATEGORY_LABEL, ROUTING_GROUP_LABEL, SELECTION_SOURCE_LABEL } from '@shared/types'
import { Card, HBarChart, Legend, TimeStackChart } from './charts'
import { AgentTree } from './AgentTree'
import { BudgetApprovals } from './BudgetApprovals'
import { UnifiedCost } from './UnifiedCost'
import { ModeBadge, ModeUsage } from '../modes/ModeUsage'
import { AccountUsage } from './AccountUsage'
import { t, useLang, useT, type MessageKey } from '../../lib/i18n'

/** Anahtar sözlüğünden, okunduğu anda geçerli dilde çözülen etiket nesnesi (modül yüklenirken çevrilmez). */
function labels<K extends string>(keys: Record<K, MessageKey>): Record<K, string> {
  const out = {} as Record<K, string>
  for (const k of Object.keys(keys) as K[]) Object.defineProperty(out, k, { get: () => t(keys[k]), enumerable: true })
  return out
}

export const STATUS_LABEL: Record<AgentStatus, string> = labels<AgentStatus>({
  queued: 'agents.AgentsView.status.queued',
  planning: 'agents.AgentsView.status.planning',
  running: 'agents.AgentsView.status.running',
  waiting_tool: 'agents.AgentsView.status.waiting_tool',
  waiting_approval: 'agents.AgentsView.status.waiting_approval',
  paused: 'agents.AgentsView.status.paused',
  completed: 'agents.AgentsView.status.completed',
  failed: 'agents.AgentsView.status.failed',
  cancelled: 'agents.AgentsView.status.cancelled'
})
/** Kullanıcının istediği İngilizce durum adları (ipucu olarak) */
export const STATUS_EN: Record<AgentStatus, string> = {
  queued: 'Queued',
  planning: 'Planning',
  running: 'Running',
  waiting_tool: 'Waiting for Tool',
  waiting_approval: 'Waiting for Approval',
  paused: 'Paused',
  completed: 'Completed',
  failed: 'Failed',
  cancelled: 'Cancelled'
}
const STATUS_TONE: Record<AgentStatus, 'neutral' | 'accent' | 'ok' | 'warn' | 'danger'> = {
  queued: 'neutral',
  planning: 'accent',
  running: 'accent',
  waiting_tool: 'accent',
  waiting_approval: 'warn',
  paused: 'warn',
  completed: 'ok',
  failed: 'danger',
  cancelled: 'neutral'
}
export const ROLE_LABEL: Record<AgentRoleId, string> = labels<AgentRoleId>({
  main: 'agents.AgentsView.role.main',
  research: 'agents.AgentsView.role.research',
  code: 'agents.AgentsView.role.code',
  test: 'agents.AgentsView.role.test',
  review: 'agents.AgentsView.role.review',
  creative: 'agents.AgentsView.role.creative'
})
const EVENT_LABEL: Record<string, string> = labels<string>({
  AgentCreated: 'agents.AgentsView.event.AgentCreated',
  AgentStarted: 'agents.AgentsView.event.AgentStarted',
  TaskAssigned: 'agents.AgentsView.event.TaskAssigned',
  PlanningStarted: 'agents.AgentsView.event.PlanningStarted',
  ToolCallStarted: 'agents.AgentsView.event.ToolCallStarted',
  ToolCallCompleted: 'agents.AgentsView.event.ToolCallCompleted',
  FileRead: 'agents.AgentsView.event.FileRead',
  FileChanged: 'agents.AgentsView.event.FileChanged',
  TerminalCommandStarted: 'agents.AgentsView.event.TerminalCommandStarted',
  TerminalCommandCompleted: 'agents.AgentsView.event.TerminalCommandCompleted',
  WaitingForApproval: 'agents.AgentsView.event.WaitingForApproval',
  AgentPaused: 'agents.AgentsView.event.AgentPaused',
  AgentResumed: 'agents.AgentsView.event.AgentResumed',
  AgentCompleted: 'agents.AgentsView.event.AgentCompleted',
  AgentFailed: 'agents.AgentsView.event.AgentFailed',
  AgentCancelled: 'agents.AgentsView.event.AgentCancelled',
  UsageRecorded: 'agents.AgentsView.event.UsageRecorded',
  BudgetWarning: 'agents.AgentsView.event.BudgetWarning',
  BudgetExceeded: 'agents.AgentsView.event.BudgetExceeded',
  OrchestrationStarted: 'agents.AgentsView.event.OrchestrationStarted',
  OrchestrationDirect: 'agents.AgentsView.event.OrchestrationDirect',
  PlanCreated: 'agents.AgentsView.event.PlanCreated',
  PlanInvalid: 'agents.AgentsView.event.PlanInvalid',
  PlanNote: 'agents.AgentsView.event.PlanNote',
  PlanApproved: 'agents.AgentsView.event.PlanApproved',
  PlanRejected: 'agents.AgentsView.event.PlanRejected',
  TaskResultReceived: 'agents.AgentsView.event.TaskResultReceived',
  ContextLimitReached: 'agents.AgentsView.event.ContextLimitReached',
  OrchestrationCompleted: 'agents.AgentsView.event.OrchestrationCompleted'
})

export function StatusBadge({ status }: { status: AgentStatus }) {
  useT()
  return (
    <Badge tone={STATUS_TONE[status]} title={STATUS_EN[status]}>
      <span data-testid="agent-status" data-status={status}>
        {STATUS_LABEL[status]}
      </span>
    </Badge>
  )
}

export function costText(totals: TokenTotals): string {
  if (totals.calls === 0) return '—'
  if (totals.unknownCostCalls === totals.calls) return t('agents.AgentsView.unknown')
  return `${formatCost(totals.costUsd)}${totals.unknownCostCalls ? ' +?' : ''}${totals.estimatedCostCalls ? ` (${t('agents.AgentsView.estimatedShort')})` : ''}`
}
/** 2.1: önbellek isabet oranı (önbellekten okunan / toplam giriş); token bildirilmediyse "—" */
export function cacheText(totals: TokenTotals): string {
  if (totals.calls === 0 || totals.unknownUsageCalls === totals.calls) return '—'
  const hit = cacheHitRate(totals)
  return hit === null ? '—' : `%${Math.round(hit * 100)}`
}
/** Önbellek ayrıntısı: okunan / normal giriş / yazılan token, istek sayısı, gerçek sağlayıcılar, tasarruf ve gerçekleşen maliyet */
export function cacheDetail(totals: TokenTotals): string {
  const providers = totals.providers ?? []
  const savings = totals.cacheSavingsUsd ?? 0
  const unknown = totals.cacheSavingsUnknownCalls ?? 0
  return t('agents.AgentsView.cacheTip', {
    cached: formatTokens(totals.cached),
    normal: formatTokens(Math.max(0, totals.input - totals.cached - totals.cacheWrite)),
    write: formatTokens(totals.cacheWrite),
    calls: totals.calls,
    providers: providers.length ? `${providers.join(', ')}${providers.length > 1 ? ` (${t('agents.AgentsView.providerChanged')})` : ''}` : t('agents.AgentsView.notReported'),
    savings: savings || !unknown ? formatCost(savings) : t('agents.AgentsView.unknown'),
    savingsUnknown: unknown ? ` ${t('agents.AgentsView.cacheSavingsUnknown', { n: unknown })}` : '',
    cost: costText(totals)
  })
}
export function tokenText(totals: TokenTotals): string {
  if (totals.calls === 0) return '—'
  if (totals.unknownUsageCalls === totals.calls) return t('agents.AgentsView.notReported')
  return `${formatTokens(totals.total)}${totals.unknownUsageCalls ? ' +?' : ''}`
}

function elapsed(a: AgentView, now: number): string {
  const start = a.startedAt ?? a.createdAt
  const end = a.finishedAt ?? (ACTIVE_AGENT_STATUSES.includes(a.status) ? now : start)
  const s = Math.max(0, Math.round((end - start) / 1000))
  return s < 60
    ? t('agents.AgentsView.elapsed.s', { s })
    : s < 3600
      ? t('agents.AgentsView.elapsed.ms', { m: Math.floor(s / 60), s: s % 60 })
      : t('agents.AgentsView.elapsed.hm', { h: Math.floor(s / 3600), m: Math.floor((s % 3600) / 60) })
}

/** Tarih/saat biçimleri için geçerli arayüz diline göre locale */
const loc = (): string => (useLang.getState().lang === 'en' ? 'en-US' : 'tr-TR')

function useNow(active: boolean): number {
  const [now, setNow] = useState(Date.now())
  useEffect(() => {
    if (!active) return
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [active])
  return now
}

export function AgentsView() {
  const tr = useT()
  const tab = useAgents((s) => s.tab)
  const setTab = useAgents((s) => s.setTab)
  const refresh = useAgents((s) => s.refresh)
  const loading = useAgents((s) => s.loading)
  useEffect(() => {
    void refresh()
  }, [refresh])
  const tabs: Array<[AgentsTab, string]> = [
    ['agents', tr('agents.AgentsView.tab.agents')],
    ['usage', tr('agents.AgentsView.tab.usage')],
    ['budgets', tr('agents.AgentsView.tab.budgets')],
    ['creative', tr('agents.AgentsView.tab.creative')]
  ]
  return (
    <div data-testid="agents-view" className="flex min-h-0 flex-1 flex-col">
      <div className="flex items-center gap-2 border-b border-border px-4 py-2">
        <Bot className="size-4 text-accent" />
        <h2 className="text-[14px] font-semibold">{tr('agents.AgentsView.title')}</h2>
        <div className="ml-4 flex gap-1">
          {tabs.map(([k, l]) => (
            <button
              key={k}
              data-testid={`agents-tab-${k}`}
              onClick={() => setTab(k)}
              className={cn('rounded-md px-2.5 py-1 text-[12.5px]', tab === k ? 'bg-hover text-fg' : 'text-muted hover:text-fg')}
            >
              {l}
            </button>
          ))}
        </div>
        <div className="flex-1" />
        <Button size="sm" variant="ghost" onClick={() => void refresh()} title={tr('agents.AgentsView.refresh')}>
          <RefreshCw className={cn(loading && 'animate-spin')} /> {tr('agents.AgentsView.refresh')}
        </Button>
      </div>
      <BudgetApprovals />
      {tab !== 'budgets' && tab !== 'creative' && <Filters />}
      <div className="min-h-0 flex-1 overflow-hidden">{tab === 'agents' ? <AgentsTabView /> : tab === 'usage' ? <UsageTab /> : tab === 'creative' ? <CreativeCapabilitiesTable /> : <BudgetsTab />}</div>
    </div>
  )
}

function Select({ value, onChange, children, testId, title }: { value: string; onChange: (v: string) => void; children: React.ReactNode; testId?: string; title?: string }) {
  return (
    <select
      data-testid={testId}
      title={title}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className="h-7 max-w-[180px] rounded-md border border-border bg-panel-2 px-1.5 text-[12px] text-fg outline-none focus:border-accent"
    >
      {children}
    </select>
  )
}

function Filters() {
  const tr = useT()
  const lang = useLang((s) => s.lang)
  const f = useAgents((s) => s.filters)
  const setFilters = useAgents((s) => s.setFilters)
  const agents = useAgents((s) => s.agents)
  const summary = useAgents((s) => s.summary)
  const projects = useApp((s) => s.projects)
  const activeProjectId = useApp((s) => s.activeProjectId)
  const sessions = useApp((s) => s.sessions)
  const providers = useMemo(() => [...new Set([...agents.map((a) => a.providerId), ...(summary?.tokensByModel ?? []).map((m) => m.providerId)].filter(Boolean) as string[])], [agents, summary])
  const models = useMemo(() => [...new Set([...agents.map((a) => a.modelId), ...(summary?.tokensByModel ?? []).map((m) => m.modelId)].filter(Boolean) as string[])], [agents, summary])
  return (
    <div data-testid="agent-filters" className="flex flex-wrap items-center gap-2 border-b border-border px-4 py-2 text-[12px] text-muted">
      <Select testId="filter-project" title={tr('agents.AgentsView.project')} value={f.projectId ?? ''} onChange={(v) => setFilters({ projectId: v || undefined, sessionId: undefined })}>
        <option value="">{tr('agents.AgentsView.allProjects')}</option>
        {projects.map((p) => (
          <option key={p.id} value={p.id}>
            {p.name}
          </option>
        ))}
      </Select>
      <Select testId="filter-session" title={tr('agents.AgentsView.session')} value={f.sessionId ?? ''} onChange={(v) => setFilters({ sessionId: v || undefined })}>
        <option value="">{tr('agents.AgentsView.allSessions')}</option>
        {(f.projectId === activeProjectId || !f.projectId ? sessions : []).map((s) => (
          <option key={s.id} value={s.id}>
            {s.title}
          </option>
        ))}
      </Select>
      <Select testId="filter-range" title={tr('agents.AgentsView.date')} value={f.range} onChange={(v) => setFilters({ range: v as DateRange })}>
        <option value="all">{tr('agents.AgentsView.allTime')}</option>
        <option value="today">{tr('agents.AgentsView.today')}</option>
        <option value="7d">{tr('agents.AgentsView.last7')}</option>
        <option value="30d">{tr('agents.AgentsView.last30')}</option>
      </Select>
      <Select testId="filter-provider" title={tr('agents.AgentsView.provider')} value={f.providerId ?? ''} onChange={(v) => setFilters({ providerId: v || undefined })}>
        <option value="">{tr('agents.AgentsView.allProviders')}</option>
        {providers.map((p) => (
          <option key={p} value={p}>
            {p}
          </option>
        ))}
      </Select>
      <Select testId="filter-model" title={tr('agents.AgentsView.model')} value={f.modelId ?? ''} onChange={(v) => setFilters({ modelId: v || undefined })}>
        <option value="">{tr('agents.AgentsView.allModels')}</option>
        {models.map((m) => (
          <option key={m} value={m}>
            {m}
          </option>
        ))}
      </Select>
      <Select testId="filter-role" title={tr('agents.AgentsView.agentType')} value={f.role ?? ''} onChange={(v) => setFilters({ role: (v || undefined) as AgentRoleId | undefined })}>
        <option value="">{tr('agents.AgentsView.allAgentTypes')}</option>
        {(Object.keys(ROLE_LABEL) as AgentRoleId[]).map((r) => (
          <option key={r} value={r}>
            {ROLE_LABEL[r]}
          </option>
        ))}
      </Select>
      <Select testId="filter-status" title={tr('agents.AgentsView.statusLabel')} value={f.status ?? ''} onChange={(v) => setFilters({ status: (v || undefined) as AgentStatus | undefined })}>
        <option value="">{tr('agents.AgentsView.allStatuses')}</option>
        {(Object.keys(STATUS_LABEL) as AgentStatus[]).map((s) => (
          <option key={s} value={s}>
            {lang === 'tr' ? `${STATUS_LABEL[s]} (${STATUS_EN[s]})` : STATUS_LABEL[s]}
          </option>
        ))}
      </Select>
    </div>
  )
}

// ---------------- Ajanlar sekmesi ----------------

// İlk öğe kararlı kimliktir (test seçicileri ve durum için); görünen ad ikinci öğedeki anahtardan çözülür.
const GROUPS: Array<[string, MessageKey, AgentStatus[]]> = [
  ['Aktif', 'agents.AgentsView.group.active', ['planning', 'running', 'waiting_tool']],
  ['Bekleyen', 'agents.AgentsView.group.pending', ['queued', 'waiting_approval', 'paused']],
  ['Tamamlanan', 'agents.AgentsView.group.completed', ['completed']],
  ['Başarısız', 'agents.AgentsView.group.failed', ['failed']],
  ['İptal', 'agents.AgentsView.group.cancelled', ['cancelled']]
]

function AgentsTabView() {
  const tr = useT()
  const agents = useAgents((s) => s.agents)
  const selectedId = useAgents((s) => s.selectedId)
  const select = useAgents((s) => s.select)
  const [group, setGroup] = useState<string | null>(null)
  const now = useNow(agents.some((a) => ACTIVE_AGENT_STATUSES.includes(a.status)))
  const visible = group ? agents.filter((a) => GROUPS.find((g) => g[0] === group)![2].includes(a.status)) : agents
  // Hiyerarşik sıra: kökler (en yeni önce), ardından çocukları
  const ordered = useMemo(() => {
    const ids = new Set(visible.map((a) => a.id))
    const kids = new Map<string, AgentView[]>()
    for (const a of visible) {
      if (a.parentAgentId && ids.has(a.parentAgentId)) kids.set(a.parentAgentId, [...(kids.get(a.parentAgentId) ?? []), a])
    }
    const out: Array<{ a: AgentView; depth: number }> = []
    const walk = (a: AgentView, depth: number): void => {
      out.push({ a, depth })
      for (const k of (kids.get(a.id) ?? []).sort((x, y) => x.createdAt - y.createdAt)) walk(k, depth + 1)
    }
    for (const a of visible) if (!a.parentAgentId || !ids.has(a.parentAgentId)) walk(a, 0)
    return out
  }, [visible])

  const groupBy = useAgents((s) => s.groupBy)
  const setGroupBy = useAgents((s) => s.setGroupBy)
  // Klasörler varsayılan olarak kapalı; yalnızca çalışan ajanı olan klasör (ya da tek klasör varsa o) açık gelir.
  // Kullanıcının elle açtığı/kapattığı klasör, durum değişse de onun seçimiyle kalır.
  const [openOverride, setOpenOverride] = useState<Map<string, boolean>>(new Map())
  const sections = useMemo(() => {
    type Section = { key: string; title: string; subtitle?: string; header: boolean; rows: typeof ordered; totals: TokenTotals }
    if (groupBy === 'none') return [{ key: '__all', title: '', header: false, rows: ordered, totals: { ...EMPTY_TOTALS } }] as Section[]
    const map = new Map<string, Section>()
    for (const row of ordered) {
      const a = row.a
      let key: string
      let title: string
      let subtitle: string | undefined
      if (groupBy === 'project') {
        const name = a.projectName?.trim()
        if (name || a.projectPath) {
          key = `p:${a.projectPath ?? a.projectId ?? name}`
          title = name || a.projectPath!.split(/[\\/]/).filter(Boolean).pop() || a.projectPath!
          subtitle = a.projectPath ?? undefined
        } else {
          key = 'p:__other'
          title = tr('agents.AgentsView.other')
          subtitle = tr('agents.AgentsView.otherSub')
        }
      } else {
        key = `s:${a.rootSessionId}`
        title = a.sessionPrompt || a.sessionTitle || tr('agents.AgentsView.unknownSession')
        title = title.length > 80 ? `${title.slice(0, 80)}…` : title
        subtitle = [a.sessionTitle && a.sessionTitle !== title ? a.sessionTitle : '', a.projectName ?? ''].filter(Boolean).join(' · ') || undefined
      }
      let s = map.get(key)
      if (!s) map.set(key, (s = { key, title, subtitle, header: true, rows: [], totals: { ...EMPTY_TOTALS } }))
      s.rows.push(row)
      s.totals = addTotals(s.totals, a.usage)
    }
    return [...map.values()].sort((x, y) => (x.key === 'p:__other' ? 1 : 0) - (y.key === 'p:__other' ? 1 : 0))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ordered, groupBy, tr])
  const defaultOpen = (sec: (typeof sections)[number]): boolean => sections.length === 1 || sec.rows.some(({ a }) => ACTIVE_AGENT_STATUSES.includes(a.status) || a.status === 'paused')
  const isCollapsed = (sec: (typeof sections)[number]): boolean => !(openOverride.get(sec.key) ?? defaultOpen(sec))
  const toggle = (sec: (typeof sections)[number]): void =>
    setOpenOverride((m) => new Map(m).set(sec.key, isCollapsed(sec)))

  return (
    <div className="flex h-full min-h-0">
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex flex-wrap items-center gap-1.5 px-4 py-2">
          <button onClick={() => setGroup(null)} className={cn('rounded-full border px-2.5 py-0.5 text-[12px]', !group ? 'border-accent text-accent' : 'border-border text-muted')}>
            {tr('agents.AgentsView.all', { n: agents.length })}
          </button>
          {GROUPS.map(([g, gKey, st]) => (
            <button
              key={g}
              data-testid={`agent-group-${g}`}
              onClick={() => setGroup(group === g ? null : g)}
              className={cn('rounded-full border px-2.5 py-0.5 text-[12px]', group === g ? 'border-accent text-accent' : 'border-border text-muted')}
            >
              {tr(gKey)} {agents.filter((a) => st.includes(a.status)).length}
            </button>
          ))}
          <div className="ml-auto flex items-center gap-1.5 text-[12px] text-muted">
            <label className="flex cursor-pointer items-center gap-1">
              <input data-testid="agents-group-toggle" type="checkbox" checked={groupBy !== 'none'} onChange={(e) => setGroupBy(e.target.checked ? 'project' : 'none')} />
              {tr('agents.AgentsView.groupByProject')}
            </label>
            {groupBy !== 'none' && (
              <Select testId="agents-group-by" title={tr('agents.AgentsView.groupBy')} value={groupBy} onChange={(v) => setGroupBy(v as AgentGroupBy)}>
                <option value="project">{tr('agents.AgentsView.groupProjectFolder')}</option>
                <option value="session">{tr('agents.AgentsView.session')}</option>
              </Select>
            )}
          </div>
        </div>
        <div className="min-h-0 flex-1 overflow-auto px-4 pb-4">
          {ordered.length === 0 ? (
            <p className="py-10 text-center text-[13px] text-subtle">{tr('agents.AgentsView.empty')}</p>
          ) : (
            <table className="w-full border-separate border-spacing-0 text-[12px]">
              <thead className="sticky top-0 bg-bg text-left text-[11px] uppercase tracking-wide text-subtle">
                <tr>
                  <th className="py-1.5 pr-2 font-medium">{tr('agents.AgentsView.thAgentTask')}</th>
                  <th className="pr-2 font-medium">{tr('agents.AgentsView.statusLabel')}</th>
                  <th className="pr-2 font-medium">{tr('agents.AgentsView.model')}</th>
                  <th className="pr-2 font-medium">{tr('agents.AgentsView.thDuration')}</th>
                  <th className="pr-2 font-medium" title={tr('agents.AgentsView.thStepsToolTitle')}>
                    {tr('agents.AgentsView.thStepsTool')}
                  </th>
                  <th className="pr-2 font-medium">Token</th>
                  <th className="pr-2 font-medium" title={tr('agents.AgentsView.cacheColTitle')}>
                    {tr('agents.AgentsView.cacheCol')}
                  </th>
                  <th className="pr-2 font-medium">{tr('agents.AgentsView.cost')}</th>
                  <th className="font-medium" />
                </tr>
              </thead>
              <tbody>
                {sections.map((sec) => (
                  <Fragment key={sec.key}>
                    {sec.header && (
                      <tr data-testid="agent-group-header" data-group-key={sec.key} data-open={isCollapsed(sec) ? undefined : 'true'} onClick={() => toggle(sec)} className="cursor-pointer bg-panel-2 hover:bg-hover">
                        <td colSpan={9} className="border-b border-border px-1 py-1.5">
                          <div className="flex items-center gap-2">
                            {isCollapsed(sec) ? <ChevronRight className="size-3.5 shrink-0 text-muted" /> : <ChevronDown className="size-3.5 shrink-0 text-muted" />}
                            <span className="min-w-0 truncate text-[12px] font-medium" title={sec.title + (sec.subtitle ? `\n${sec.subtitle}` : '')}>
                              {sec.title}
                            </span>
                            {sec.subtitle && (
                              <span className="min-w-0 max-w-[320px] truncate text-[11px] text-subtle" title={sec.subtitle}>
                                {sec.subtitle}
                              </span>
                            )}
                            <span className="flex-1" />
                            <span className="whitespace-nowrap text-[11px] text-muted">
                              {tr('agents.AgentsView.groupSummary', { n: sec.rows.length, tokens: tokenText(sec.totals), cost: costText(sec.totals) })}
                            </span>
                          </div>
                        </td>
                      </tr>
                    )}
                    {!isCollapsed(sec) && sec.rows.map(({ a, depth }) => (
                  <tr
                    key={a.id}
                    data-testid="agent-row"
                    data-role={a.role}
                    data-agent-id={a.id}
                    onClick={() => void select(a.id)}
                    className={cn('cursor-pointer hover:bg-hover', selectedId === a.id && 'bg-hover')}
                  >
                    <td className="max-w-[340px] border-b border-border py-1.5 pr-2">
                      <div className="flex items-center gap-1.5" style={{ paddingLeft: depth * 18 }}>
                        {depth > 0 && <span className="text-subtle">└</span>}
                        <Badge tone={a.role === 'main' ? 'accent' : 'neutral'}>{ROLE_LABEL[a.role]}</Badge>
                        {a.role === 'main' && <ModeBadge mode={a.operatingMode} />}
                        <span className="truncate" title={a.task}>
                          {a.task.replace(/\s+/g, ' ')}
                        </span>
                      </div>
                      {a.currentAction && <div className="truncate pl-1 text-[11px] text-accent" style={{ paddingLeft: depth * 18 + 4 }}>{a.currentAction}</div>}
                    </td>
                    <td className="border-b border-border pr-2">
                      <StatusBadge status={a.status} />
                    </td>
                    <td className="max-w-[160px] truncate border-b border-border pr-2 text-muted" title={`${a.providerId ?? ''} / ${a.modelId ?? ''}${a.routing ? ` · ${ROUTING_CATEGORY_LABEL[a.routing.category]} · ${SELECTION_SOURCE_LABEL[a.routing.source]}` : ''}`}>
                      {a.modelId ?? '—'}
                      {a.routing && (
                        <span className="ml-1 text-[10.5px] text-subtle" data-testid="agent-routing-source">
                          {SELECTION_SOURCE_LABEL[a.routing.source]}
                        </span>
                      )}
                    </td>
                    <td className="whitespace-nowrap border-b border-border pr-2 text-muted">{elapsed(a, now)}</td>
                    <td className="border-b border-border pr-2 text-muted">
                      {a.steps}/{a.toolCalls}
                    </td>
                    <td className="whitespace-nowrap border-b border-border pr-2" data-testid="agent-tokens" title={a.parentAgentId ? undefined : tr('agents.AgentsView.subtreeIncluded', { tokens: tokenText(a.subtreeUsage) })}>
                      {tokenText(a.usage)}
                    </td>
                    <td className="whitespace-nowrap border-b border-border pr-2 text-muted" data-testid="agent-cache" title={cacheDetail(a.usage)}>
                      {cacheText(a.usage)}
                    </td>
                    <td className="whitespace-nowrap border-b border-border pr-2" data-testid="agent-cost">
                      {costText(a.usage)}
                    </td>
                    <td className="border-b border-border" onClick={(e) => e.stopPropagation()}>
                      <AgentControls a={a} compact />
                    </td>
                  </tr>
                    ))}
                  </Fragment>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>
      {selectedId && <AgentDetailPanel now={now} />}
    </div>
  )
}

function AgentControls({ a, compact }: { a: AgentView; compact?: boolean }) {
  const tr = useT()
  const control = useAgents((s) => s.control)
  const select = useAgents((s) => s.select)
  const active = ACTIVE_AGENT_STATUSES.includes(a.status)
  const size = compact ? 'icon-sm' : 'sm'
  return (
    <div className="flex items-center gap-0.5">
      {active && a.status !== 'paused' && (
        <Button data-testid="agent-pause" size={size} variant="ghost" title={tr('agents.AgentsView.pauseTitle')} onClick={() => void control(a.id, 'pause')}>
          <Pause />
          {!compact && tr('agents.AgentsView.pause')}
        </Button>
      )}
      {a.status === 'paused' && (
        <Button data-testid="agent-resume" size={size} variant="ghost" title={tr('agents.AgentsView.resumeTitle')} onClick={() => void control(a.id, 'resume')}>
          <Play />
          {!compact && tr('agents.AgentsView.resume')}
        </Button>
      )}
      {active && (
        <Button
          data-testid="agent-cancel"
          size={size}
          variant="ghost"
          title={a.role === 'main' ? tr('agents.AgentsView.cancelMainTitle') : tr('agents.AgentsView.cancelSubTitle')}
          onClick={() => void control(a.id, 'cancel')}
        >
          <Square />
          {!compact && tr('agents.AgentsView.cancel')}
        </Button>
      )}
      {(a.status === 'failed' || a.status === 'cancelled') && (
        <Button data-testid="agent-retry" size={size} variant="ghost" title={tr('agents.AgentsView.retryTitle')} onClick={() => void control(a.id, 'retry')}>
          <RotateCcw />
          {!compact && tr('agents.AgentsView.retry')}
        </Button>
      )}
      {compact && (
        <Button data-testid="agent-details" size={size} variant="ghost" title={tr('agents.AgentsView.detailsTitle')} onClick={() => void select(a.id)}>
          <Eye />
        </Button>
      )}
    </div>
  )
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-[130px_1fr] gap-2 py-0.5 text-[12px]">
      <span className="text-subtle">{label}</span>
      <span className="selectable min-w-0 break-words">{children}</span>
    </div>
  )
}

function eventText(e: AgentEventRecord): string {
  const d = e.data ?? {}
  const s = (k: string): string => (typeof d[k] === 'string' ? (d[k] as string) : '')
  switch (e.type) {
    case 'TaskAssigned':
      return s('task').slice(0, 160)
    case 'ToolCallStarted':
    case 'ToolCallCompleted':
      return `${s('summary') || s('tool')}${e.type === 'ToolCallCompleted' ? ` → ${s('status')}` : ''}`
    case 'FileRead':
      return Array.isArray(d.paths) ? (d.paths as string[]).join(', ') : ''
    case 'FileChanged':
      return `${s('path')} (${s('op')})`
    case 'TerminalCommandStarted':
    case 'TerminalCommandCompleted':
      return s('command')
    case 'WaitingForApproval':
      return s('summary')
    case 'UsageRecorded':
      return `${t('agents.AgentsView.usageTokens', { input: String(d.input ?? '?'), output: String(d.output ?? '?') })}${typeof d.costUsd === 'number' ? ` · ${formatCost(d.costUsd)}` : ''} (${s('usageSource')})`
    case 'AgentFailed':
    case 'AgentCancelled':
      return s('error')
    case 'BudgetWarning':
    case 'BudgetExceeded':
      return `${s('label')}: ${s('detail')}`
    case 'PlanningStarted':
      return d.phase === 'plan' ? t('agents.AgentsView.planPhase') : t('agents.AgentsView.stepN', { n: String(d.step ?? '') })
    case 'OrchestrationDirect':
      return s('reason')
    case 'PlanCreated':
      return `${t('agents.AgentsView.planTasks', { n: String(d.tasks ?? '?') })}${typeof d.unsupported === 'number' && d.unsupported ? ` ${t('agents.AgentsView.planUnsupported', { n: d.unsupported })}` : ''}`
    case 'PlanInvalid':
    case 'ContextLimitReached':
      return s('error')
    case 'PlanNote':
      return s('note')
    case 'PlanApproved':
      return s('by')
    case 'TaskResultReceived':
      return `${s('taskId')}${d.isError ? ` (${t('agents.AgentsView.errorShort')})` : ''}`
    case 'OrchestrationCompleted':
      return t('agents.AgentsView.orchDone', { done: String(d.completed ?? 0), failed: String(d.failed ?? 0) })
    default:
      return ''
  }
}

function AgentDetailPanel({ now }: { now: number }) {
  const tr = useT()
  const detail = useAgents((s) => s.detail)
  const select = useAgents((s) => s.select)
  if (!detail) return <aside className="w-[460px] shrink-0 border-l border-border p-4 text-[12px] text-subtle">{tr('agents.AgentsView.loading')}</aside>
  const a = detail.agent
  const activeFile = a.currentAction && /→|\.[a-z0-9]{1,6}\b/i.test(a.currentAction) ? a.currentAction : null
  return (
    <aside data-testid="agent-detail" className="flex w-[460px] shrink-0 flex-col border-l border-border">
      <div className="flex items-center gap-2 border-b border-border px-3 py-2">
        <Badge tone={a.role === 'main' ? 'accent' : 'neutral'}>{ROLE_LABEL[a.role]}</Badge>
        <span className="truncate text-[13px] font-medium">{a.name}</span>
        <StatusBadge status={a.status} />
        <div className="flex-1" />
        <AgentControls a={a} />
        <Button size="icon-sm" variant="ghost" title={tr('agents.AgentsView.close')} onClick={() => void select(null)}>
          ×
        </Button>
      </div>
      <div className="min-h-0 flex-1 space-y-3 overflow-auto p-3">
        {detail.tree.length > 1 && (
          <Card title={tr('agents.AgentsView.hierarchy')}>
            <AgentTree agents={detail.tree} selectedId={a.id} onSelect={(id) => void select(id)} />
          </Card>
        )}
        {a.role === 'main' && <OrchestrationForAgent agent={a} />}
        <Card title={tr('agents.AgentsView.task')}>
          <Field label={tr('agents.AgentsView.task')}>{a.task}</Field>
          {a.instruction && <Field label={tr('agents.AgentsView.instruction')}>{a.instruction}</Field>}
          <Field label={tr('agents.AgentsView.parentAgent')}>{a.parentAgentId ? (detail.tree.find((n) => n.id === a.parentAgentId)?.name ?? a.parentAgentId) : '—'}</Field>
          <Field label={tr('agents.AgentsView.modelProvider')}>
            {a.modelId ?? '—'} / {a.providerId ?? '—'}
            {a.backend === 'claude-agent' ? ' (Claude Agent)' : ''}
          </Field>
          <Field label={tr('agents.AgentsView.opMode')}>{a.operatingMode ? <ModeBadge mode={a.operatingMode} /> : '—'}</Field>
          <Field label={tr('agents.AgentsView.usedModels')}>
            <span data-testid="agent-used-models">
              {a.usedModels && a.usedModels.length
                ? a.usedModels.map((m) => tr('agents.AgentsView.modelCalls', { provider: m.providerId, model: m.modelId, n: m.calls })).join(', ')
                : tr('agents.AgentsView.noModelCalls')}
            </span>
          </Field>
          <Field label={tr('agents.AgentsView.started')}>{a.startedAt ? new Date(a.startedAt).toLocaleString(loc()) : '—'}</Field>
          <Field label={tr('agents.AgentsView.elapsedLabel')}>{elapsed(a, now)}</Field>
          <Field label={tr('agents.AgentsView.stepsTools')}>
            {a.steps} / {a.toolCalls}
          </Field>
          <Field label={tr('agents.AgentsView.lastAction')}>{a.lastAction ?? '—'}</Field>
          <Field label={tr('agents.AgentsView.currentAction')}>{a.currentAction ?? '—'}</Field>
          <Field label={tr('agents.AgentsView.nextAction')}>{a.nextAction ?? '—'}</Field>
          <Field label={tr('agents.AgentsView.activeFile')}>{activeFile ?? '—'}</Field>
          {a.retryOf && <Field label={tr('agents.AgentsView.retryLabel')}>{tr('agents.AgentsView.retryOf', { id: a.retryOf.slice(0, 8) })}</Field>}
        </Card>
        {a.routing && (
          <Card title={tr('agents.AgentsView.modelChoice')} testId="agent-routing">
            <Field label={tr('agents.AgentsView.category')}>
              {ROUTING_GROUP_LABEL[a.routing.group]} · {ROUTING_CATEGORY_LABEL[a.routing.category]} ({ROLE_PROFILE_LABEL[a.routing.profile]})
            </Field>
            <Field label={tr('agents.AgentsView.selectionSource')}>
              <SourceBadge source={a.routing.source} />
            </Field>
            <Field label={tr('agents.AgentsView.rationale')}>
              <ul className="list-disc pl-4">
                {a.routing.rationale.slice(0, 6).map((x, i) => (
                  <li key={i}>{x}</li>
                ))}
              </ul>
            </Field>
            <Field label={tr('agents.AgentsView.estActual')}>
              {formatTokens(a.routing.estimatedInputTokens + a.routing.estimatedOutputTokens)} token · {a.routing.estimatedCostUsd === null ? tr('agents.AgentsView.unknown') : formatCost(a.routing.estimatedCostUsd)} / {tokenText(a.usage)} token · {costText(a.usage)}
            </Field>
            {a.routing.fallbacks.map((f, i) => (
              <p key={i} className="text-[11px] text-warning">
                {tr('agents.AgentsView.fallback', { from: f.from.modelId, to: f.to ? f.to.modelId : tr('agents.AgentsView.stopped'), reason: f.reason })}
              </p>
            ))}
          </Card>
        )}
        <Card title={tr('agents.AgentsView.tokenCost')} testId="agent-usage">
          <Field label={tr('agents.AgentsView.ownCalls')}>
            {tr('agents.AgentsView.ownValue', {
              calls: a.usage.calls,
              tokens: tokenText(a.usage),
              input: formatTokens(a.usage.input),
              output: formatTokens(a.usage.output),
              cached: a.usage.cached ? tr('agents.AgentsView.cachedSfx', { n: formatTokens(a.usage.cached) }) : '',
              cost: costText(a.usage)
            })}
          </Field>
          {a.subtreeUsage.calls !== a.usage.calls && (
            <Field label={tr('agents.AgentsView.withSubagents')}>
              {tr('agents.AgentsView.subValue', { calls: a.subtreeUsage.calls, tokens: tokenText(a.subtreeUsage), cost: costText(a.subtreeUsage) })}
            </Field>
          )}
          {a.usage.calls > 0 && (
            <Field label={`${tr('agents.AgentsView.cacheCol')} ${cacheText(a.subtreeUsage)}`}>
              <span data-testid="agent-cache-detail" className="whitespace-pre-line">
                {cacheDetail(a.subtreeUsage)}
              </span>
            </Field>
          )}
          {a.usage.unknownUsageCalls > 0 && <p className="text-[11px] text-warning">{tr('agents.AgentsView.unknownUsage', { n: a.usage.unknownUsageCalls })}</p>}
        </Card>
        <Card title={tr('agents.AgentsView.filesTitle', { read: a.filesRead.length, changed: a.filesChanged.length })}>
          {a.filesRead.length + a.filesChanged.length === 0 ? (
            <p className="text-[12px] text-subtle">—</p>
          ) : (
            <ul className="selectable space-y-0.5 font-mono text-[11px]">
              {a.filesChanged.map((f) => (
                <li key={`c-${f}`} className="text-warning">
                  ✎ {f}
                </li>
              ))}
              {a.filesRead.filter((f) => !a.filesChanged.includes(f)).map((f) => (
                <li key={`r-${f}`} className="text-muted">
                  👁 {f}
                </li>
              ))}
            </ul>
          )}
        </Card>
        <Card title={tr('agents.AgentsView.toolCalls', { n: detail.toolCalls.length })}>
          {detail.toolCalls.length === 0 ? (
            <p className="text-[12px] text-subtle">—</p>
          ) : (
            <ul className="space-y-1 text-[12px]">
              {detail.toolCalls.map((t) => (
                <li key={t.id} className="flex items-center gap-1.5">
                  <Badge tone={t.status === 'done' ? 'ok' : t.status === 'error' ? 'danger' : t.status === 'running' || t.status === 'pending_approval' ? 'accent' : 'neutral'}>{t.status}</Badge>
                  <span className="truncate" title={t.summary}>
                    {t.summary}
                  </span>
                  {t.durationMs !== undefined && <span className="ml-auto text-subtle">{t.durationMs} ms</span>}
                </li>
              ))}
            </ul>
          )}
        </Card>
        {detail.fileChanges.length > 0 && (
          <Card title={tr('agents.AgentsView.changeLog', { n: detail.fileChanges.length })} testId="agent-file-audit">
            <ul className="selectable space-y-0.5 font-mono text-[11px]">
              {detail.fileChanges.map((f) => (
                <li key={f.id} title={tr('agents.AgentsView.hashTitle', { before: f.beforeHash ?? '—', after: f.afterHash ?? '—' })}>
                  {new Date(f.createdAt).toLocaleTimeString(loc())} {f.op} {f.path}
                  {f.newPath ? ` → ${f.newPath}` : ''} <span className="text-subtle">{(f.beforeHash ?? '∅').slice(0, 8)} → {(f.afterHash ?? '∅').slice(0, 8)}</span>
                </li>
              ))}
            </ul>
          </Card>
        )}
        {detail.commands.length > 0 && (
          <Card title={tr('agents.AgentsView.commandLog', { n: detail.commands.length })} testId="agent-command-log">
            {detail.commands.map((c) => (
              <div key={c.id} className="mb-2">
                <div className="font-mono text-[11px] text-accent">
                  &gt; {c.command} <span className="text-subtle">({c.cwd} · {c.exitCode === null ? (c.tool === 'run_command' ? tr('agents.AgentsView.noExitCode') : tr('agents.AgentsView.interactive')) : tr('agents.AgentsView.exitCode', { code: c.exitCode })}{c.timedOut ? tr('agents.AgentsView.timedOut') : ''}{c.cancelled ? tr('agents.AgentsView.cancelledSfx') : ''})</span>
                </div>
                {c.output && <pre className="selectable max-h-32 overflow-auto whitespace-pre-wrap rounded bg-bg p-1.5 font-mono text-[11px] text-muted">{c.output.slice(-3000)}</pre>}
              </div>
            ))}
          </Card>
        )}
        {detail.terminal.length > 0 && detail.commands.length === 0 && (
          <Card title={tr('agents.AgentsView.terminalOutput')}>
            {detail.terminal.map((term) => (
              <div key={term.toolCallId} className="mb-2">
                <div className="font-mono text-[11px] text-accent">&gt; {term.command}</div>
                <pre className={cn('selectable max-h-40 overflow-auto whitespace-pre-wrap rounded bg-bg p-1.5 font-mono text-[11px]', term.isError ? 'text-danger' : 'text-muted')}>{term.output.slice(-4000) || tr('agents.AgentsView.noOutput')}</pre>
              </div>
            ))}
          </Card>
        )}
        {detail.errors.length > 0 && (
          <Card title={tr('agents.AgentsView.errors')}>
            <ul className="selectable space-y-1 text-[12px] text-danger">
              {detail.errors.map((e, i) => (
                <li key={i}>{e}</li>
              ))}
            </ul>
          </Card>
        )}
        <Card title={tr('agents.AgentsView.liveHistory', { n: detail.events.length })} testId="agent-events">
          <ol className="space-y-0.5 text-[11.5px]">
            {detail.events
              .slice()
              .reverse()
              .map((e) => (
                <li key={e.id} data-testid="agent-event" data-type={e.type} className="flex gap-2">
                  <span className="shrink-0 text-subtle">{new Date(e.createdAt).toLocaleTimeString(loc())}</span>
                  <span className="shrink-0 font-medium" title={e.type}>
                    {EVENT_LABEL[e.type] ?? e.type}
                  </span>
                  <span className="selectable min-w-0 truncate text-muted" title={eventText(e)}>
                    {eventText(e)}
                  </span>
                </li>
              ))}
          </ol>
        </Card>
      </div>
    </aside>
  )
}

// ---------------- Kullanım ve maliyet sekmesi ----------------

function Stat({ label, value, sub, testId }: { label: string; value: string; sub?: string; testId?: string }) {
  return (
    <div data-testid={testId} className="rounded-lg border border-border bg-panel p-3">
      <div className="text-[11px] text-subtle">{label}</div>
      <div className="mt-1 truncate text-[18px] font-semibold" title={value}>
        {value}
      </div>
      {sub && <div className="mt-0.5 truncate text-[11px] text-muted" title={sub}>{sub}</div>}
    </div>
  )
}

function UsageTab() {
  const tr = useT()
  const s = useAgents((st) => st.summary)
  const records = useAgents((st) => st.records)
  if (!s) return <p className="p-6 text-[12px] text-subtle">{tr('agents.AgentsView.loading')}</p>
  const c = s.cards
  return (
    <div data-testid="usage-dashboard" className="h-full overflow-auto p-4">
      <div className="grid grid-cols-2 gap-2 md:grid-cols-4 xl:grid-cols-8">
        <Stat testId="card-active" label={tr('agents.AgentsView.cardActive')} value={String(c.activeAgents)} />
        <Stat testId="card-completed" label={tr('agents.AgentsView.cardCompleted')} value={String(c.completedAgents)} />
        <Stat testId="card-failed" label={tr('agents.AgentsView.cardFailed')} value={String(c.failedAgents)} sub={c.cancelledAgents ? tr('agents.AgentsView.cancelledSub', { n: c.cancelledAgents }) : undefined} />
        <Stat
          testId="card-input"
          label={tr('agents.AgentsView.cardInput')}
          value={formatTokens(c.input)}
          sub={c.unknownUsageCalls ? tr('agents.AgentsView.notReportedCalls', { n: c.unknownUsageCalls }) : tr('agents.AgentsView.callsN', { n: c.calls })}
        />
        <Stat testId="card-output" label={tr('agents.AgentsView.cardOutput')} value={formatTokens(c.output)} />
        <Stat testId="card-total" label={tr('agents.AgentsView.cardTotal')} value={formatTokens(c.total)} />
        <Stat
          testId="card-cost"
          label={tr('agents.AgentsView.cardCost')}
          value={formatCost(c.costUsd)}
          sub={
            [c.unknownCostCalls ? tr('agents.AgentsView.unknownCostCalls', { n: c.unknownCostCalls }) : '', c.estimatedCostCalls ? tr('agents.AgentsView.estimatedN', { n: c.estimatedCostCalls }) : '']
              .filter(Boolean)
              .join(' · ') || tr('agents.AgentsView.localZero')
          }
        />
        <Stat
          testId="card-top"
          label={tr('agents.AgentsView.cardTop')}
          value={c.topTokenModel ? c.topTokenModel.modelId : '—'}
          sub={c.topCostAgent ? tr('agents.AgentsView.topAgent', { name: c.topCostAgent.name, cost: formatCost(c.topCostAgent.costUsd) }) : tr('agents.AgentsView.noCostAgent')}
        />
      </div>
      <div className="mt-3 grid gap-3 xl:grid-cols-2">
        <Card
          title={
            <span className="flex items-center justify-between">
              {tr('agents.AgentsView.timeTokens', { bucket: s.bucket === 'hour' ? tr('agents.AgentsView.hourly') : tr('agents.AgentsView.daily') })}{' '}
              <Legend items={[{ label: tr('agents.AgentsView.input'), className: 'bg-accent/70' }, { label: tr('agents.AgentsView.output'), className: 'bg-indigo-400/70' }]} />
            </span>
          }
        >
          <TimeStackChart testId="chart-time" points={s.tokensOverTime} bucket={s.bucket} format={(n) => formatTokens(Math.round(n))} />
        </Card>
        <Card title={tr('agents.AgentsView.byModelTokens')}>
          <HBarChart
            testId="chart-model-tokens"
            items={s.tokensByModel.slice(0, 10).map((m) => ({
              key: `${m.providerId}:${m.modelId}`,
              label: m.modelId,
              value: m.total,
              title: tr('agents.AgentsView.modelTokensTitle', { provider: m.providerId, model: m.modelId, input: m.input, output: m.output })
            }))}
            format={formatTokens}
          />
        </Card>
        <Card title={tr('agents.AgentsView.byModelCost')}>
          <HBarChart
            testId="chart-model-cost"
            items={s.costByModel.slice(0, 10).map((m) => ({
              key: `${m.providerId}:${m.modelId}`,
              label: m.modelId,
              value: m.costUsd,
              note: [m.estimated ? tr('agents.AgentsView.estimatedShort') : '', m.unknown ? tr('agents.AgentsView.unknownN', { n: m.unknown }) : ''].filter(Boolean).join(', ') || undefined
            }))}
            format={formatCost}
            empty={tr('agents.AgentsView.noCostCalls')}
          />
        </Card>
        <Card title={tr('agents.AgentsView.byAgentCost')}>
          <HBarChart testId="chart-agent-cost" items={s.costByAgent.map((a) => ({ key: a.agentId, label: `${a.name} · ${a.agentId.slice(0, 6)}`, value: a.costUsd }))} format={formatCost} empty={tr('agents.AgentsView.noCostAgent')} />
        </Card>
      </div>
      <ModeUsage />
      <UnifiedCost />
      <AccountUsage />
      <Card title={tr('agents.AgentsView.recentRecords', { n: records.length })} className="mt-3">
        <UsageTable records={records} />
      </Card>
    </div>
  )
}

const SOURCE_LABEL: Record<string, string> = labels<string>({
  provider: 'agents.AgentsView.source.provider',
  estimated: 'agents.AgentsView.source.estimated',
  unavailable: 'agents.AgentsView.source.unavailable',
  cache: 'agents.AgentsView.source.cache',
  pricing: 'agents.AgentsView.source.pricing',
  free: 'agents.AgentsView.source.free',
  local: 'agents.AgentsView.source.local'
})

export function UsageTable({ records }: { records: UsageRecordView[] }) {
  const tr = useT()
  if (!records.length) return <p className="text-[12px] text-subtle">{tr('agents.AgentsView.noRecords')}</p>
  return (
    <div className="overflow-auto">
      <table data-testid="usage-table" className="w-full text-[11.5px]">
        <thead className="text-left text-subtle">
          <tr>
            <th className="pr-2 font-medium">{tr('agents.AgentsView.thTime')}</th>
            <th className="pr-2 font-medium">{tr('agents.AgentsView.model')}</th>
            <th className="pr-2 font-medium">{tr('agents.AgentsView.thPurpose')}</th>
            <th className="pr-2 font-medium">{tr('agents.AgentsView.thIn')}</th>
            <th className="pr-2 font-medium">{tr('agents.AgentsView.thOut')}</th>
            <th className="pr-2 font-medium">{tr('agents.AgentsView.thCache')}</th>
            <th className="pr-2 font-medium">{tr('agents.AgentsView.thTokenSource')}</th>
            <th className="pr-2 font-medium">{tr('agents.AgentsView.cost')}</th>
            <th className="font-medium">{tr('agents.AgentsView.statusLabel')}</th>
          </tr>
        </thead>
        <tbody>
          {records.map((r) => (
            <tr key={r.id} data-testid="usage-row" className="border-t border-border">
              <td className="whitespace-nowrap pr-2 text-muted">{relativeTime(r.requestedAt)}</td>
              <td className="max-w-[200px] truncate pr-2" title={`${r.providerId} / ${r.modelId}${r.providerRequestId ? ` · ${r.providerRequestId}` : ''}`}>
                {r.modelId}
              </td>
              <td className="pr-2 text-muted">{r.purpose === 'agent' ? tr('agents.AgentsView.purposeAgent') : r.purpose === 'compaction' ? tr('agents.AgentsView.purposeCompaction') : r.purpose === 'orchestration' ? 'orchestrator' : 'benchmark'}</td>
              <td className="pr-2">{r.inputTokens ?? '—'}</td>
              <td className="pr-2">{r.outputTokens ?? '—'}</td>
              <td className="pr-2 text-muted">{r.cachedTokens !== null || r.cacheWriteTokens !== null ? tr('agents.AgentsView.cacheRW', { read: r.cachedTokens ?? 0, write: r.cacheWriteTokens ?? 0 }) : '—'}</td>
              <td className="pr-2">
                <Badge tone={r.usageSource === 'provider' ? 'ok' : r.usageSource === 'unavailable' ? 'warn' : 'neutral'}>{SOURCE_LABEL[r.usageSource]}</Badge>
              </td>
              <td className="whitespace-nowrap pr-2" title={`${SOURCE_LABEL[r.costSource]}${r.pricingId ? ` · ${tr('agents.AgentsView.pricingVersion', { id: r.pricingId.slice(0, 8) })}` : ''}`}>
                {r.costUsd === null ? tr('agents.AgentsView.unknown') : formatCost(r.costUsd)} <span className="text-subtle">({SOURCE_LABEL[r.costSource]})</span>
              </td>
              <td className={cn(r.status === 'ok' ? 'text-muted' : 'text-danger')}>{r.status}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

// ---------------- Bütçeler sekmesi ----------------

const SCOPE_LABEL: Record<BudgetScope, string> = labels<BudgetScope>({
  session: 'agents.AgentsView.scope.session',
  project: 'agents.AgentsView.scope.project',
  agent: 'agents.AgentsView.scope.agent',
  daily: 'agents.AgentsView.scope.daily'
})

function BudgetsTab() {
  const tr = useT()
  const budgets = useAgents((s) => s.budgets)
  const save = useAgents((s) => s.saveBudget)
  const remove = useAgents((s) => s.removeBudget)
  const load = useAgents((s) => s.loadBudgets)
  const projects = useApp((s) => s.projects)
  const sessions = useApp((s) => s.sessions)
  const activeProjectId = useApp((s) => s.activeProjectId)
  const activeSessionId = useApp((s) => s.activeSessionId)
  const [scope, setScope] = useState<BudgetScope>('session')
  const [scopeId, setScopeId] = useState<string>('')
  const [usd, setUsd] = useState('')
  const [tokens, setTokens] = useState('')
  const [local, setLocal] = useState('')
  const [warn, setWarn] = useState('80')
  useEffect(() => {
    void load()
  }, [load])
  useEffect(() => {
    setScopeId(scope === 'session' ? (activeSessionId ?? '') : scope === 'project' ? (activeProjectId ?? '') : '')
  }, [scope, activeSessionId, activeProjectId])
  const num = (v: string): number | null => (v.trim() ? Number(v.replace(',', '.')) : null)
  const submit = async (): Promise<void> => {
    const ok = await save({
      scope,
      scopeId: scope === 'session' || scope === 'project' ? scopeId || null : null,
      limitUsd: num(usd),
      limitTokens: num(tokens) !== null ? Math.round(num(tokens)!) : null,
      localLimitTokens: num(local) !== null ? Math.round(num(local)!) : null,
      warnRatio: Math.min(0.99, Math.max(0.5, Number(warn) / 100)),
      enabled: true
    })
    if (ok) (setUsd(''), setTokens(''), setLocal(''))
  }
  return (
    <div data-testid="budgets-tab" className="h-full overflow-auto p-4">
      <p className="mb-3 max-w-3xl text-[12px] text-muted">
        {tr('agents.AgentsView.budgetInfo1')} <b>{tr('agents.AgentsView.budgetInfoBold')}</b> {tr('agents.AgentsView.budgetInfo2')}
      </p>
      <Card title={tr('agents.AgentsView.newBudget')} className="mb-3">
        <div className="flex flex-wrap items-end gap-2 text-[12px]">
          <label className="flex flex-col gap-1">
            {tr('agents.AgentsView.scopeLabel')}
            <Select testId="budget-scope" value={scope} onChange={(v) => setScope(v as BudgetScope)}>
              {(Object.keys(SCOPE_LABEL) as BudgetScope[]).map((s) => (
                <option key={s} value={s}>
                  {SCOPE_LABEL[s]}
                </option>
              ))}
            </Select>
          </label>
          {scope === 'session' && (
            <label className="flex flex-col gap-1">
              {tr('agents.AgentsView.session')}
              <Select testId="budget-session" value={scopeId} onChange={setScopeId}>
                <option value="">{tr('agents.AgentsView.choose')}</option>
                {sessions.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.title}
                  </option>
                ))}
              </Select>
            </label>
          )}
          {scope === 'project' && (
            <label className="flex flex-col gap-1">
              {tr('agents.AgentsView.project')}
              <Select testId="budget-project" value={scopeId} onChange={setScopeId}>
                <option value="">{tr('agents.AgentsView.choose')}</option>
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </Select>
            </label>
          )}
          <label className="flex flex-col gap-1">
            {tr('agents.AgentsView.cloudUsdLimit')}
            <Input data-testid="budget-usd" value={usd} onChange={(e) => setUsd(e.target.value)} placeholder={tr('agents.AgentsView.phUsd')} className="h-7 w-28" />
          </label>
          <label className="flex flex-col gap-1">
            {tr('agents.AgentsView.cloudTokenLimit')}
            <Input data-testid="budget-tokens" value={tokens} onChange={(e) => setTokens(e.target.value)} placeholder={tr('agents.AgentsView.phTokens')} className="h-7 w-32" />
          </label>
          <label className="flex flex-col gap-1">
            {tr('agents.AgentsView.localTokenLimit')}
            <Input data-testid="budget-local" value={local} onChange={(e) => setLocal(e.target.value)} placeholder={tr('agents.AgentsView.phLocal')} className="h-7 w-32" />
          </label>
          <label className="flex flex-col gap-1">
            {tr('agents.AgentsView.warnThreshold')}
            <Input value={warn} onChange={(e) => setWarn(e.target.value)} className="h-7 w-16" />
          </label>
          <Button data-testid="budget-save" size="sm" variant="primary" onClick={() => void submit()}>
            <Wallet /> {tr('agents.AgentsView.addBudget')}
          </Button>
        </div>
      </Card>
      {budgets.length === 0 ? (
        <p className="text-[12px] text-subtle">{tr('agents.AgentsView.noBudgets')}</p>
      ) : (
        <div className="space-y-2">
          {budgets.map((b) => (
            <div key={b.budget.id} data-testid="budget-row" data-state={b.state} className="flex flex-wrap items-center gap-3 rounded-lg border border-border bg-panel p-3 text-[12px]">
              <Switch checked={b.budget.enabled} onCheckedChange={(v) => void save({ ...b.budget, enabled: v })} />
              <div className="min-w-[200px] flex-1">
                <div className="font-medium">{b.label}</div>
                <div className="text-muted">
                  {b.budget.limitUsd !== null && <>{tr('agents.AgentsView.budgetCost', { spent: formatCost(b.spentUsd), limit: b.budget.limitUsd.toFixed(2) })} · </>}
                  {b.budget.limitTokens !== null && <>{tr('agents.AgentsView.budgetCloud', { used: formatTokens(b.cloudTokens), limit: formatTokens(b.budget.limitTokens) })} · </>}
                  {b.budget.localLimitTokens !== null && <>{tr('agents.AgentsView.budgetLocal', { used: formatTokens(b.localTokens), limit: formatTokens(b.budget.localLimitTokens) })} · </>}
                  {tr('agents.AgentsView.warnPct', { pct: Math.round(b.budget.warnRatio * 100) })}
                  {b.budget.scope === 'agent' && ` ${tr('agents.AgentsView.perAgent')}`}
                </div>
                {b.unknownCostCalls > 0 && <div className="text-warning">{tr('agents.AgentsView.budgetUnknownCost', { n: b.unknownCostCalls })}</div>}
              </div>
              <div className="h-1.5 w-40 overflow-hidden rounded bg-border">
                <div className={cn('h-full', b.state === 'exceeded' ? 'bg-danger' : b.state === 'warning' ? 'bg-warning' : 'bg-ok')} style={{ width: `${Math.min(100, b.ratio * 100)}%` }} />
              </div>
              <Badge tone={b.state === 'exceeded' ? 'danger' : b.state === 'warning' ? 'warn' : 'ok'}>
                {b.state === 'exceeded' ? (
                  <>
                    <AlertTriangle className="size-3" /> {tr('agents.AgentsView.exceeded')}
                  </>
                ) : b.state === 'warning' ? (
                  tr('agents.AgentsView.warning')
                ) : (
                  tr('agents.AgentsView.normal')
                )}
              </Badge>
              <Button size="icon-sm" variant="ghost" title={tr('agents.AgentsView.delete')} onClick={() => void remove(b.budget.id)}>
                <Trash2 />
              </Button>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
