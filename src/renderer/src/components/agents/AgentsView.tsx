import { Fragment, useEffect, useMemo, useState } from 'react'
import { Bot, ChevronDown, ChevronRight, Pause, Play, RefreshCw, RotateCcw, Square, Eye, Trash2, Wallet, AlertTriangle } from 'lucide-react'
import type { AgentEventRecord, AgentRoleId, AgentStatus, AgentView, BudgetScope, TokenTotals, UsageRecordView } from '@shared/types'
import { ACTIVE_AGENT_STATUSES, EMPTY_TOTALS, addTotals } from '@shared/types'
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

export const STATUS_LABEL: Record<AgentStatus, string> = {
  queued: 'Sırada',
  planning: 'Planlıyor',
  running: 'Çalışıyor',
  waiting_tool: 'Araç bekliyor',
  waiting_approval: 'Onay bekliyor',
  paused: 'Duraklatıldı',
  completed: 'Tamamlandı',
  failed: 'Başarısız',
  cancelled: 'İptal edildi'
}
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
export const ROLE_LABEL: Record<AgentRoleId, string> = {
  main: 'Ana ajan',
  research: 'Araştırma',
  code: 'Kod',
  test: 'Test',
  review: 'İnceleme',
  creative: 'Yaratıcı'
}
const EVENT_LABEL: Record<string, string> = {
  AgentCreated: 'Ajan oluşturuldu',
  AgentStarted: 'Başladı',
  TaskAssigned: 'Görev atandı',
  PlanningStarted: 'Model çağrısı (planlama)',
  ToolCallStarted: 'Araç başladı',
  ToolCallCompleted: 'Araç bitti',
  FileRead: 'Dosya okundu',
  FileChanged: 'Dosya değişti',
  TerminalCommandStarted: 'Komut başladı',
  TerminalCommandCompleted: 'Komut bitti',
  WaitingForApproval: 'Onay bekliyor',
  AgentPaused: 'Duraklatıldı',
  AgentResumed: 'Devam etti',
  AgentCompleted: 'Tamamlandı',
  AgentFailed: 'Başarısız',
  AgentCancelled: 'İptal edildi',
  UsageRecorded: 'Kullanım kaydedildi',
  BudgetWarning: 'Bütçe uyarısı',
  BudgetExceeded: 'Bütçe aşıldı',
  OrchestrationStarted: 'Orchestrator başladı',
  OrchestrationDirect: 'Doğrudan yürütme (alt ajan yok)',
  PlanCreated: 'Plan oluşturuldu',
  PlanInvalid: 'Geçersiz plan',
  PlanNote: 'Plan notu',
  PlanApproved: 'Plan onaylandı',
  PlanRejected: 'Plan reddedildi',
  TaskResultReceived: 'Görev sonucu alındı',
  ContextLimitReached: 'Bağlam sınırı',
  OrchestrationCompleted: 'Orchestrator bitti'
}

export function StatusBadge({ status }: { status: AgentStatus }) {
  return (
    <Badge tone={STATUS_TONE[status]} title={STATUS_EN[status]}>
      <span data-testid="agent-status" data-status={status}>
        {STATUS_LABEL[status]}
      </span>
    </Badge>
  )
}

export function costText(t: TokenTotals): string {
  if (t.calls === 0) return '—'
  if (t.unknownCostCalls === t.calls) return 'bilinmiyor'
  return `${formatCost(t.costUsd)}${t.unknownCostCalls ? ' +?' : ''}${t.estimatedCostCalls ? ' (tahmini)' : ''}`
}
export function tokenText(t: TokenTotals): string {
  if (t.calls === 0) return '—'
  if (t.unknownUsageCalls === t.calls) return 'bildirilmedi'
  return `${formatTokens(t.total)}${t.unknownUsageCalls ? ' +?' : ''}`
}

function elapsed(a: AgentView, now: number): string {
  const start = a.startedAt ?? a.createdAt
  const end = a.finishedAt ?? (ACTIVE_AGENT_STATUSES.includes(a.status) ? now : start)
  const s = Math.max(0, Math.round((end - start) / 1000))
  return s < 60 ? `${s} sn` : s < 3600 ? `${Math.floor(s / 60)} dk ${s % 60} sn` : `${Math.floor(s / 3600)} sa ${Math.floor((s % 3600) / 60)} dk`
}

function useNow(active: boolean): number {
  const [now, setNow] = useState(Date.now())
  useEffect(() => {
    if (!active) return
    const t = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(t)
  }, [active])
  return now
}

export function AgentsView() {
  const tab = useAgents((s) => s.tab)
  const setTab = useAgents((s) => s.setTab)
  const refresh = useAgents((s) => s.refresh)
  const loading = useAgents((s) => s.loading)
  useEffect(() => {
    void refresh()
  }, [refresh])
  const tabs: Array<[AgentsTab, string]> = [
    ['agents', 'Ajanlar'],
    ['usage', 'Kullanım ve maliyet'],
    ['budgets', 'Bütçeler'],
    ['creative', 'Yaratıcı yetenekler']
  ]
  return (
    <div data-testid="agents-view" className="flex min-h-0 flex-1 flex-col">
      <div className="flex items-center gap-2 border-b border-border px-4 py-2">
        <Bot className="size-4 text-accent" />
        <h2 className="text-[14px] font-semibold">Ajan Yönetim Merkezi</h2>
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
        <Button size="sm" variant="ghost" onClick={() => void refresh()} title="Yenile">
          <RefreshCw className={cn(loading && 'animate-spin')} /> Yenile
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
      <Select testId="filter-project" title="Proje" value={f.projectId ?? ''} onChange={(v) => setFilters({ projectId: v || undefined, sessionId: undefined })}>
        <option value="">Tüm projeler</option>
        {projects.map((p) => (
          <option key={p.id} value={p.id}>
            {p.name}
          </option>
        ))}
      </Select>
      <Select testId="filter-session" title="Oturum" value={f.sessionId ?? ''} onChange={(v) => setFilters({ sessionId: v || undefined })}>
        <option value="">Tüm oturumlar</option>
        {(f.projectId === activeProjectId || !f.projectId ? sessions : []).map((s) => (
          <option key={s.id} value={s.id}>
            {s.title}
          </option>
        ))}
      </Select>
      <Select testId="filter-range" title="Tarih" value={f.range} onChange={(v) => setFilters({ range: v as DateRange })}>
        <option value="all">Tüm zamanlar</option>
        <option value="today">Bugün</option>
        <option value="7d">Son 7 gün</option>
        <option value="30d">Son 30 gün</option>
      </Select>
      <Select testId="filter-provider" title="Sağlayıcı" value={f.providerId ?? ''} onChange={(v) => setFilters({ providerId: v || undefined })}>
        <option value="">Tüm sağlayıcılar</option>
        {providers.map((p) => (
          <option key={p} value={p}>
            {p}
          </option>
        ))}
      </Select>
      <Select testId="filter-model" title="Model" value={f.modelId ?? ''} onChange={(v) => setFilters({ modelId: v || undefined })}>
        <option value="">Tüm modeller</option>
        {models.map((m) => (
          <option key={m} value={m}>
            {m}
          </option>
        ))}
      </Select>
      <Select testId="filter-role" title="Ajan tipi" value={f.role ?? ''} onChange={(v) => setFilters({ role: (v || undefined) as AgentRoleId | undefined })}>
        <option value="">Tüm ajan tipleri</option>
        {(Object.keys(ROLE_LABEL) as AgentRoleId[]).map((r) => (
          <option key={r} value={r}>
            {ROLE_LABEL[r]}
          </option>
        ))}
      </Select>
      <Select testId="filter-status" title="Durum" value={f.status ?? ''} onChange={(v) => setFilters({ status: (v || undefined) as AgentStatus | undefined })}>
        <option value="">Tüm durumlar</option>
        {(Object.keys(STATUS_LABEL) as AgentStatus[]).map((s) => (
          <option key={s} value={s}>
            {STATUS_LABEL[s]} ({STATUS_EN[s]})
          </option>
        ))}
      </Select>
    </div>
  )
}

// ---------------- Ajanlar sekmesi ----------------

const GROUPS: Array<[string, AgentStatus[]]> = [
  ['Aktif', ['planning', 'running', 'waiting_tool']],
  ['Bekleyen', ['queued', 'waiting_approval', 'paused']],
  ['Tamamlanan', ['completed']],
  ['Başarısız', ['failed']],
  ['İptal', ['cancelled']]
]

function AgentsTabView() {
  const agents = useAgents((s) => s.agents)
  const selectedId = useAgents((s) => s.selectedId)
  const select = useAgents((s) => s.select)
  const [group, setGroup] = useState<string | null>(null)
  const now = useNow(agents.some((a) => ACTIVE_AGENT_STATUSES.includes(a.status)))
  const visible = group ? agents.filter((a) => GROUPS.find((g) => g[0] === group)![1].includes(a.status)) : agents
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
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set())
  const toggle = (key: string): void =>
    setCollapsed((c) => {
      const n = new Set(c)
      if (!n.delete(key)) n.add(key)
      return n
    })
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
          title = 'Diğer'
          subtitle = 'Projesi bilinmeyen kayıtlar'
        }
      } else {
        key = `s:${a.rootSessionId}`
        title = a.sessionPrompt || a.sessionTitle || 'Bilinmeyen oturum'
        title = title.length > 80 ? `${title.slice(0, 80)}…` : title
        subtitle = [a.sessionTitle && a.sessionTitle !== title ? a.sessionTitle : '', a.projectName ?? ''].filter(Boolean).join(' · ') || undefined
      }
      let s = map.get(key)
      if (!s) map.set(key, (s = { key, title, subtitle, header: true, rows: [], totals: { ...EMPTY_TOTALS } }))
      s.rows.push(row)
      s.totals = addTotals(s.totals, a.usage)
    }
    return [...map.values()].sort((x, y) => (x.key === 'p:__other' ? 1 : 0) - (y.key === 'p:__other' ? 1 : 0))
  }, [ordered, groupBy])

  return (
    <div className="flex h-full min-h-0">
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex flex-wrap items-center gap-1.5 px-4 py-2">
          <button onClick={() => setGroup(null)} className={cn('rounded-full border px-2.5 py-0.5 text-[12px]', !group ? 'border-accent text-accent' : 'border-border text-muted')}>
            Tümü {agents.length}
          </button>
          {GROUPS.map(([g, st]) => (
            <button
              key={g}
              data-testid={`agent-group-${g}`}
              onClick={() => setGroup(group === g ? null : g)}
              className={cn('rounded-full border px-2.5 py-0.5 text-[12px]', group === g ? 'border-accent text-accent' : 'border-border text-muted')}
            >
              {g} {agents.filter((a) => st.includes(a.status)).length}
            </button>
          ))}
          <div className="ml-auto flex items-center gap-1.5 text-[12px] text-muted">
            <label className="flex cursor-pointer items-center gap-1">
              <input data-testid="agents-group-toggle" type="checkbox" checked={groupBy !== 'none'} onChange={(e) => setGroupBy(e.target.checked ? 'project' : 'none')} />
              Projeye göre grupla
            </label>
            {groupBy !== 'none' && (
              <Select testId="agents-group-by" title="Gruplandır" value={groupBy} onChange={(v) => setGroupBy(v as AgentGroupBy)}>
                <option value="project">Proje / Klasör</option>
                <option value="session">Oturum</option>
              </Select>
            )}
          </div>
        </div>
        <div className="min-h-0 flex-1 overflow-auto px-4 pb-4">
          {ordered.length === 0 ? (
            <p className="py-10 text-center text-[13px] text-subtle">Henüz ajan kaydı yok. Bir sohbette görev verdiğinizde ajanlar burada canlı olarak görünür.</p>
          ) : (
            <table className="w-full border-separate border-spacing-0 text-[12px]">
              <thead className="sticky top-0 bg-bg text-left text-[11px] uppercase tracking-wide text-subtle">
                <tr>
                  <th className="py-1.5 pr-2 font-medium">Ajan / görev</th>
                  <th className="pr-2 font-medium">Durum</th>
                  <th className="pr-2 font-medium">Model</th>
                  <th className="pr-2 font-medium">Süre</th>
                  <th className="pr-2 font-medium" title="Adım (model çağrısı turu) / araç çağrısı">
                    Adım/Araç
                  </th>
                  <th className="pr-2 font-medium">Token</th>
                  <th className="pr-2 font-medium">Maliyet</th>
                  <th className="font-medium" />
                </tr>
              </thead>
              <tbody>
                {sections.map((sec) => (
                  <Fragment key={sec.key}>
                    {sec.header && (
                      <tr data-testid="agent-group-header" data-group-key={sec.key} onClick={() => toggle(sec.key)} className="cursor-pointer bg-panel-2 hover:bg-hover">
                        <td colSpan={8} className="border-b border-border px-1 py-1.5">
                          <div className="flex items-center gap-2">
                            {collapsed.has(sec.key) ? <ChevronRight className="size-3.5 shrink-0 text-muted" /> : <ChevronDown className="size-3.5 shrink-0 text-muted" />}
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
                              {sec.rows.length} kayıt · {tokenText(sec.totals)} token · {costText(sec.totals)}
                            </span>
                          </div>
                        </td>
                      </tr>
                    )}
                    {!collapsed.has(sec.key) && sec.rows.map(({ a, depth }) => (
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
                    <td className="whitespace-nowrap border-b border-border pr-2" data-testid="agent-tokens" title={a.parentAgentId ? undefined : `Alt ağaç dahil: ${tokenText(a.subtreeUsage)}`}>
                      {tokenText(a.usage)}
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
  const control = useAgents((s) => s.control)
  const select = useAgents((s) => s.select)
  const active = ACTIVE_AGENT_STATUSES.includes(a.status)
  const size = compact ? 'icon-sm' : 'sm'
  return (
    <div className="flex items-center gap-0.5">
      {active && a.status !== 'paused' && (
        <Button data-testid="agent-pause" size={size} variant="ghost" title="Duraklat (Pause)" onClick={() => void control(a.id, 'pause')}>
          <Pause />
          {!compact && 'Duraklat'}
        </Button>
      )}
      {a.status === 'paused' && (
        <Button data-testid="agent-resume" size={size} variant="ghost" title="Devam et (Resume)" onClick={() => void control(a.id, 'resume')}>
          <Play />
          {!compact && 'Devam'}
        </Button>
      )}
      {active && (
        <Button
          data-testid="agent-cancel"
          size={size}
          variant="ghost"
          title={a.role === 'main' ? 'İptal et (Cancel) — ana görev ve tüm alt ajanları durur' : 'İptal et (Cancel) — yalnızca bu alt ajan durur, ana görev devam eder'}
          onClick={() => void control(a.id, 'cancel')}
        >
          <Square />
          {!compact && 'İptal'}
        </Button>
      )}
      {(a.status === 'failed' || a.status === 'cancelled') && (
        <Button data-testid="agent-retry" size={size} variant="ghost" title="Yeniden dene (Retry)" onClick={() => void control(a.id, 'retry')}>
          <RotateCcw />
          {!compact && 'Yeniden dene'}
        </Button>
      )}
      {compact && (
        <Button data-testid="agent-details" size={size} variant="ghost" title="Ayrıntılar (View Details)" onClick={() => void select(a.id)}>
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
      return `${d.input ?? '?'} giriş / ${d.output ?? '?'} çıkış token${typeof d.costUsd === 'number' ? ` · ${formatCost(d.costUsd)}` : ''} (${s('usageSource')})`
    case 'AgentFailed':
    case 'AgentCancelled':
      return s('error')
    case 'BudgetWarning':
    case 'BudgetExceeded':
      return `${s('label')}: ${s('detail')}`
    case 'PlanningStarted':
      return d.phase === 'plan' ? 'merkezi model plan hazırlıyor' : `adım ${d.step ?? ''}`
    case 'OrchestrationDirect':
      return s('reason')
    case 'PlanCreated':
      return `${d.tasks ?? '?'} görev${typeof d.unsupported === 'number' && d.unsupported ? ` (${d.unsupported} desteklenmiyor)` : ''}`
    case 'PlanInvalid':
    case 'ContextLimitReached':
      return s('error')
    case 'PlanNote':
      return s('note')
    case 'PlanApproved':
      return s('by')
    case 'TaskResultReceived':
      return `${s('taskId')}${d.isError ? ' (hata)' : ''}`
    case 'OrchestrationCompleted':
      return `${d.completed ?? 0} tamamlandı, ${d.failed ?? 0} tamamlanamadı`
    default:
      return ''
  }
}

function AgentDetailPanel({ now }: { now: number }) {
  const detail = useAgents((s) => s.detail)
  const select = useAgents((s) => s.select)
  if (!detail) return <aside className="w-[460px] shrink-0 border-l border-border p-4 text-[12px] text-subtle">Yükleniyor…</aside>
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
        <Button size="icon-sm" variant="ghost" title="Kapat" onClick={() => void select(null)}>
          ×
        </Button>
      </div>
      <div className="min-h-0 flex-1 space-y-3 overflow-auto p-3">
        {detail.tree.length > 1 && (
          <Card title="Hiyerarşi">
            <AgentTree agents={detail.tree} selectedId={a.id} onSelect={(id) => void select(id)} />
          </Card>
        )}
        {a.role === 'main' && <OrchestrationForAgent agent={a} />}
        <Card title="Görev">
          <Field label="Görev">{a.task}</Field>
          {a.instruction && <Field label="Ana ajandan talimat">{a.instruction}</Field>}
          <Field label="Üst ajan">{a.parentAgentId ? (detail.tree.find((t) => t.id === a.parentAgentId)?.name ?? a.parentAgentId) : '—'}</Field>
          <Field label="Model / sağlayıcı">
            {a.modelId ?? '—'} / {a.providerId ?? '—'}
            {a.backend === 'claude-agent' ? ' (Claude Agent)' : ''}
          </Field>
          <Field label="Çalışma modu">{a.operatingMode ? <ModeBadge mode={a.operatingMode} /> : '—'}</Field>
          <Field label="Gerçekten çağrılan modeller">
            <span data-testid="agent-used-models">
              {a.usedModels && a.usedModels.length ? a.usedModels.map((m) => `${m.providerId}/${m.modelId} (${m.calls} çağrı)`).join(', ') : 'Henüz model çağrısı kaydı yok'}
            </span>
          </Field>
          <Field label="Başlama">{a.startedAt ? new Date(a.startedAt).toLocaleString('tr-TR') : '—'}</Field>
          <Field label="Geçen süre">{elapsed(a, now)}</Field>
          <Field label="Adım / araç çağrısı">
            {a.steps} / {a.toolCalls}
          </Field>
          <Field label="Son işlem">{a.lastAction ?? '—'}</Field>
          <Field label="Mevcut işlem">{a.currentAction ?? '—'}</Field>
          <Field label="Sonraki (plan)">{a.nextAction ?? '—'}</Field>
          <Field label="Aktif dosya">{activeFile ?? '—'}</Field>
          {a.retryOf && <Field label="Yeniden deneme">önceki kayıt: {a.retryOf.slice(0, 8)}</Field>}
        </Card>
        {a.routing && (
          <Card title="Model seçimi" testId="agent-routing">
            <Field label="Kategori">
              {ROUTING_GROUP_LABEL[a.routing.group]} · {ROUTING_CATEGORY_LABEL[a.routing.category]} ({ROLE_PROFILE_LABEL[a.routing.profile]})
            </Field>
            <Field label="Seçim kaynağı">
              <SourceBadge source={a.routing.source} />
            </Field>
            <Field label="Gerekçe">
              <ul className="list-disc pl-4">
                {a.routing.rationale.slice(0, 6).map((x, i) => (
                  <li key={i}>{x}</li>
                ))}
              </ul>
            </Field>
            <Field label="Tahmini / gerçek">
              {formatTokens(a.routing.estimatedInputTokens + a.routing.estimatedOutputTokens)} token · {a.routing.estimatedCostUsd === null ? 'bilinmiyor' : formatCost(a.routing.estimatedCostUsd)} / {tokenText(a.usage)} token · {costText(a.usage)}
            </Field>
            {a.routing.fallbacks.map((f, i) => (
              <p key={i} className="text-[11px] text-warning">
                Yedek: {f.from.modelId} → {f.to ? f.to.modelId : 'durdu'} — {f.reason}
              </p>
            ))}
          </Card>
        )}
        <Card title="Token ve maliyet" testId="agent-usage">
          <Field label="Kendi çağrıları">
            {a.usage.calls} çağrı · {tokenText(a.usage)} token ({formatTokens(a.usage.input)} giriş / {formatTokens(a.usage.output)} çıkış
            {a.usage.cached ? ` / ${formatTokens(a.usage.cached)} önbellek` : ''}) · {costText(a.usage)}
          </Field>
          {a.subtreeUsage.calls !== a.usage.calls && (
            <Field label="Alt ajanlar dahil">
              {a.subtreeUsage.calls} çağrı · {tokenText(a.subtreeUsage)} token · {costText(a.subtreeUsage)}
            </Field>
          )}
          {a.usage.unknownUsageCalls > 0 && <p className="text-[11px] text-warning">{a.usage.unknownUsageCalls} çağrıda sağlayıcı token sayısı bildirmedi (tahmin üretilmedi).</p>}
        </Card>
        <Card title={`Dosyalar (incelenen ${a.filesRead.length}, değiştirilen ${a.filesChanged.length})`}>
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
        <Card title={`Araç çağrıları (${detail.toolCalls.length})`}>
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
          <Card title={`Değişiklik günlüğü (${detail.fileChanges.length})`} testId="agent-file-audit">
            <ul className="selectable space-y-0.5 font-mono text-[11px]">
              {detail.fileChanges.map((f) => (
                <li key={f.id} title={`önceki: ${f.beforeHash ?? '—'}\nyeni: ${f.afterHash ?? '—'}`}>
                  {new Date(f.createdAt).toLocaleTimeString('tr-TR')} {f.op} {f.path}
                  {f.newPath ? ` → ${f.newPath}` : ''} <span className="text-subtle">{(f.beforeHash ?? '∅').slice(0, 8)} → {(f.afterHash ?? '∅').slice(0, 8)}</span>
                </li>
              ))}
            </ul>
          </Card>
        )}
        {detail.commands.length > 0 && (
          <Card title={`Komut günlüğü (${detail.commands.length})`} testId="agent-command-log">
            {detail.commands.map((c) => (
              <div key={c.id} className="mb-2">
                <div className="font-mono text-[11px] text-accent">
                  &gt; {c.command} <span className="text-subtle">({c.cwd} · {c.exitCode === null ? (c.tool === 'run_command' ? 'çıkış kodu yok' : 'etkileşimli') : `çıkış ${c.exitCode}`}{c.timedOut ? ' · zaman aşımı' : ''}{c.cancelled ? ' · iptal' : ''})</span>
                </div>
                {c.output && <pre className="selectable max-h-32 overflow-auto whitespace-pre-wrap rounded bg-bg p-1.5 font-mono text-[11px] text-muted">{c.output.slice(-3000)}</pre>}
              </div>
            ))}
          </Card>
        )}
        {detail.terminal.length > 0 && detail.commands.length === 0 && (
          <Card title="Terminal çıktısı">
            {detail.terminal.map((t) => (
              <div key={t.toolCallId} className="mb-2">
                <div className="font-mono text-[11px] text-accent">&gt; {t.command}</div>
                <pre className={cn('selectable max-h-40 overflow-auto whitespace-pre-wrap rounded bg-bg p-1.5 font-mono text-[11px]', t.isError ? 'text-danger' : 'text-muted')}>{t.output.slice(-4000) || '(çıktı yok)'}</pre>
              </div>
            ))}
          </Card>
        )}
        {detail.errors.length > 0 && (
          <Card title="Hatalar">
            <ul className="selectable space-y-1 text-[12px] text-danger">
              {detail.errors.map((e, i) => (
                <li key={i}>{e}</li>
              ))}
            </ul>
          </Card>
        )}
        <Card title={`Canlı geçmiş (${detail.events.length})`} testId="agent-events">
          <ol className="space-y-0.5 text-[11.5px]">
            {detail.events
              .slice()
              .reverse()
              .map((e) => (
                <li key={e.id} data-testid="agent-event" data-type={e.type} className="flex gap-2">
                  <span className="shrink-0 text-subtle">{new Date(e.createdAt).toLocaleTimeString('tr-TR')}</span>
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
  const s = useAgents((st) => st.summary)
  const records = useAgents((st) => st.records)
  if (!s) return <p className="p-6 text-[12px] text-subtle">Yükleniyor…</p>
  const c = s.cards
  return (
    <div data-testid="usage-dashboard" className="h-full overflow-auto p-4">
      <div className="grid grid-cols-2 gap-2 md:grid-cols-4 xl:grid-cols-8">
        <Stat testId="card-active" label="Aktif ajan" value={String(c.activeAgents)} />
        <Stat testId="card-completed" label="Tamamlanan ajan" value={String(c.completedAgents)} />
        <Stat testId="card-failed" label="Başarısız ajan" value={String(c.failedAgents)} sub={c.cancelledAgents ? `${c.cancelledAgents} iptal` : undefined} />
        <Stat testId="card-input" label="Toplam giriş tokenı" value={formatTokens(c.input)} sub={c.unknownUsageCalls ? `${c.unknownUsageCalls} çağrıda bildirilmedi` : `${c.calls} çağrı`} />
        <Stat testId="card-output" label="Toplam çıkış tokenı" value={formatTokens(c.output)} />
        <Stat testId="card-total" label="Toplam token" value={formatTokens(c.total)} />
        <Stat
          testId="card-cost"
          label="Toplam API maliyeti"
          value={formatCost(c.costUsd)}
          sub={[c.unknownCostCalls ? `${c.unknownCostCalls} çağrının maliyeti bilinmiyor` : '', c.estimatedCostCalls ? `${c.estimatedCostCalls} tahmini` : ''].filter(Boolean).join(' · ') || 'yerel modeller $0'}
        />
        <Stat
          testId="card-top"
          label="En çok token / maliyet"
          value={c.topTokenModel ? c.topTokenModel.modelId : '—'}
          sub={c.topCostAgent ? `En pahalı ajan: ${c.topCostAgent.name} (${formatCost(c.topCostAgent.costUsd)})` : 'Maliyet oluşturan ajan yok'}
        />
      </div>
      <div className="mt-3 grid gap-3 xl:grid-cols-2">
        <Card title={<span className="flex items-center justify-between">Zamana göre token ({s.bucket === 'hour' ? 'saatlik' : 'günlük'}) <Legend items={[{ label: 'giriş', className: 'bg-accent/70' }, { label: 'çıkış', className: 'bg-indigo-400/70' }]} /></span>}>
          <TimeStackChart testId="chart-time" points={s.tokensOverTime} bucket={s.bucket} format={(n) => formatTokens(Math.round(n))} />
        </Card>
        <Card title="Modele göre token">
          <HBarChart testId="chart-model-tokens" items={s.tokensByModel.slice(0, 10).map((m) => ({ key: `${m.providerId}:${m.modelId}`, label: m.modelId, value: m.total, title: `${m.providerId} / ${m.modelId}: ${m.input} giriş, ${m.output} çıkış` }))} format={formatTokens} />
        </Card>
        <Card title="Modele göre maliyet">
          <HBarChart
            testId="chart-model-cost"
            items={s.costByModel.slice(0, 10).map((m) => ({ key: `${m.providerId}:${m.modelId}`, label: m.modelId, value: m.costUsd, note: [m.estimated ? 'tahmini' : '', m.unknown ? `${m.unknown} bilinmiyor` : ''].filter(Boolean).join(', ') || undefined }))}
            format={formatCost}
            empty="Maliyet oluşturan çağrı yok (yerel modeller $0)"
          />
        </Card>
        <Card title="Ajan bazında maliyet (ajanın kendi çağrıları)">
          <HBarChart testId="chart-agent-cost" items={s.costByAgent.map((a) => ({ key: a.agentId, label: `${a.name} · ${a.agentId.slice(0, 6)}`, value: a.costUsd }))} format={formatCost} empty="Maliyet oluşturan ajan yok" />
        </Card>
      </div>
      <ModeUsage />
      <UnifiedCost />
      <AccountUsage />
      <Card title={`Son kullanım kayıtları (${records.length})`} className="mt-3">
        <UsageTable records={records} />
      </Card>
    </div>
  )
}

const SOURCE_LABEL: Record<string, string> = {
  provider: 'sağlayıcı',
  estimated: 'tahmini',
  unavailable: 'yok',
  cache: 'yanıt önbelleği',
  pricing: 'fiyat tablosu',
  free: 'ücretsiz',
  local: 'yerel ($0)'
}

export function UsageTable({ records }: { records: UsageRecordView[] }) {
  if (!records.length) return <p className="text-[12px] text-subtle">Kayıt yok.</p>
  return (
    <div className="overflow-auto">
      <table data-testid="usage-table" className="w-full text-[11.5px]">
        <thead className="text-left text-subtle">
          <tr>
            <th className="pr-2 font-medium">Zaman</th>
            <th className="pr-2 font-medium">Model</th>
            <th className="pr-2 font-medium">Amaç</th>
            <th className="pr-2 font-medium">Giriş</th>
            <th className="pr-2 font-medium">Çıkış</th>
            <th className="pr-2 font-medium">Önbellek</th>
            <th className="pr-2 font-medium">Token kaynağı</th>
            <th className="pr-2 font-medium">Maliyet</th>
            <th className="font-medium">Durum</th>
          </tr>
        </thead>
        <tbody>
          {records.map((r) => (
            <tr key={r.id} data-testid="usage-row" className="border-t border-border">
              <td className="whitespace-nowrap pr-2 text-muted">{relativeTime(r.requestedAt)}</td>
              <td className="max-w-[200px] truncate pr-2" title={`${r.providerId} / ${r.modelId}${r.providerRequestId ? ` · ${r.providerRequestId}` : ''}`}>
                {r.modelId}
              </td>
              <td className="pr-2 text-muted">{r.purpose === 'agent' ? 'ajan' : r.purpose === 'compaction' ? 'sıkıştırma' : r.purpose === 'orchestration' ? 'orchestrator' : 'benchmark'}</td>
              <td className="pr-2">{r.inputTokens ?? '—'}</td>
              <td className="pr-2">{r.outputTokens ?? '—'}</td>
              <td className="pr-2 text-muted">{r.cachedTokens !== null || r.cacheWriteTokens !== null ? `${r.cachedTokens ?? 0} okuma / ${r.cacheWriteTokens ?? 0} yazma` : '—'}</td>
              <td className="pr-2">
                <Badge tone={r.usageSource === 'provider' ? 'ok' : r.usageSource === 'unavailable' ? 'warn' : 'neutral'}>{SOURCE_LABEL[r.usageSource]}</Badge>
              </td>
              <td className="whitespace-nowrap pr-2" title={`${SOURCE_LABEL[r.costSource]}${r.pricingId ? ` · fiyat sürümü ${r.pricingId.slice(0, 8)}` : ''}`}>
                {r.costUsd === null ? 'bilinmiyor' : formatCost(r.costUsd)} <span className="text-subtle">({SOURCE_LABEL[r.costSource]})</span>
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

const SCOPE_LABEL: Record<BudgetScope, string> = { session: 'Oturum', project: 'Proje', agent: 'Ajan başına', daily: 'Günlük' }

function BudgetsTab() {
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
        Bütçe sınırına yaklaşınca uyarı verilir. Sınır aşılınca <b>yeni model çağrıları ve alt ajan görevlendirmeleri durdurulur</b> ve devam için onayınız istenir. Sürmekte olan bir model
        çağrısı kesilmez; ücretlendirmesinin anında durduğu varsayılmaz, tamamlanınca bütçeye eklenir. Yerel modellerin API maliyeti $0 olduğundan onlar için ayrı bir token sınırı
        kullanılır. Maliyeti bilinmeyen çağrılar (fiyatı olmayan özel sağlayıcı vb.) maliyet sınırına katılamaz; bu durumda ayrıca belirtilir.
      </p>
      <Card title="Yeni bütçe" className="mb-3">
        <div className="flex flex-wrap items-end gap-2 text-[12px]">
          <label className="flex flex-col gap-1">
            Kapsam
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
              Oturum
              <Select testId="budget-session" value={scopeId} onChange={setScopeId}>
                <option value="">Seçin</option>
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
              Proje
              <Select testId="budget-project" value={scopeId} onChange={setScopeId}>
                <option value="">Seçin</option>
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </Select>
            </label>
          )}
          <label className="flex flex-col gap-1">
            Bulut maliyet sınırı ($)
            <Input data-testid="budget-usd" value={usd} onChange={(e) => setUsd(e.target.value)} placeholder="ör. 1.00" className="h-7 w-28" />
          </label>
          <label className="flex flex-col gap-1">
            Bulut token sınırı
            <Input data-testid="budget-tokens" value={tokens} onChange={(e) => setTokens(e.target.value)} placeholder="ör. 500000" className="h-7 w-32" />
          </label>
          <label className="flex flex-col gap-1">
            Yerel token sınırı
            <Input data-testid="budget-local" value={local} onChange={(e) => setLocal(e.target.value)} placeholder="ör. 2000000" className="h-7 w-32" />
          </label>
          <label className="flex flex-col gap-1">
            Uyarı eşiği (%)
            <Input value={warn} onChange={(e) => setWarn(e.target.value)} className="h-7 w-16" />
          </label>
          <Button data-testid="budget-save" size="sm" variant="primary" onClick={() => void submit()}>
            <Wallet /> Bütçe ekle
          </Button>
        </div>
      </Card>
      {budgets.length === 0 ? (
        <p className="text-[12px] text-subtle">Tanımlı bütçe yok.</p>
      ) : (
        <div className="space-y-2">
          {budgets.map((b) => (
            <div key={b.budget.id} data-testid="budget-row" data-state={b.state} className="flex flex-wrap items-center gap-3 rounded-lg border border-border bg-panel p-3 text-[12px]">
              <Switch checked={b.budget.enabled} onCheckedChange={(v) => void save({ ...b.budget, enabled: v })} />
              <div className="min-w-[200px] flex-1">
                <div className="font-medium">{b.label}</div>
                <div className="text-muted">
                  {b.budget.limitUsd !== null && <>Maliyet: {formatCost(b.spentUsd)} / ${b.budget.limitUsd.toFixed(2)} · </>}
                  {b.budget.limitTokens !== null && <>Bulut token: {formatTokens(b.cloudTokens)} / {formatTokens(b.budget.limitTokens)} · </>}
                  {b.budget.localLimitTokens !== null && <>Yerel token: {formatTokens(b.localTokens)} / {formatTokens(b.budget.localLimitTokens)} · </>}
                  uyarı %{Math.round(b.budget.warnRatio * 100)}
                  {b.budget.scope === 'agent' && ' (her ajan ayrı değerlendirilir)'}
                </div>
                {b.unknownCostCalls > 0 && <div className="text-warning">{b.unknownCostCalls} çağrının maliyeti bilinmiyor; maliyet hesabına katılmadı.</div>}
              </div>
              <div className="h-1.5 w-40 overflow-hidden rounded bg-border">
                <div className={cn('h-full', b.state === 'exceeded' ? 'bg-danger' : b.state === 'warning' ? 'bg-warning' : 'bg-ok')} style={{ width: `${Math.min(100, b.ratio * 100)}%` }} />
              </div>
              <Badge tone={b.state === 'exceeded' ? 'danger' : b.state === 'warning' ? 'warn' : 'ok'}>
                {b.state === 'exceeded' ? (
                  <>
                    <AlertTriangle className="size-3" /> Aşıldı
                  </>
                ) : b.state === 'warning' ? (
                  'Uyarı'
                ) : (
                  'Normal'
                )}
              </Badge>
              <Button size="icon-sm" variant="ghost" title="Sil" onClick={() => void remove(b.budget.id)}>
                <Trash2 />
              </Button>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
