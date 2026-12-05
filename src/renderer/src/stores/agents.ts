import { create } from 'zustand'
import type { AgentDetail, AgentView, BudgetApprovalRequest, BudgetStatus, CostBudget, UsageFilters, UsageRecordView, UsageSummary } from '@shared/types'
import { call, errorMessage, subscribe } from '../lib/api'
import { toast } from './toast'
import { t } from '../lib/i18n'

export type AgentsTab = 'agents' | 'usage' | 'budgets' | 'creative'
export type DateRange = 'today' | '7d' | '30d' | 'all'

export interface AgentFilterState extends Omit<UsageFilters, 'from' | 'to'> {
  range: DateRange
}

export function toUsageFilters(f: AgentFilterState): UsageFilters {
  const { range, ...rest } = f
  const now = Date.now()
  const from =
    range === 'today'
      ? new Date(new Date().setHours(0, 0, 0, 0)).getTime()
      : range === '7d'
        ? now - 7 * 86_400_000
        : range === '30d'
          ? now - 30 * 86_400_000
          : undefined
  const clean = Object.fromEntries(Object.entries(rest).filter(([, v]) => v !== undefined && v !== '')) as UsageFilters
  return from ? { ...clean, from } : clean
}

export type AgentGroupBy = 'none' | 'project' | 'session'
const GROUP_KEY = 'codepartner.agents.groupBy'
function loadGroupBy(): AgentGroupBy {
  try {
    const v = localStorage.getItem(GROUP_KEY)
    return v === 'none' || v === 'session' ? v : 'project'
  } catch {
    return 'project'
  }
}

interface AgentsState {
  groupBy: AgentGroupBy
  setGroupBy(g: AgentGroupBy): void
  tab: AgentsTab
  filters: AgentFilterState
  agents: AgentView[]
  summary: UsageSummary | null
  records: UsageRecordView[]
  budgets: BudgetStatus[]
  pendingBudgets: BudgetApprovalRequest[]
  selectedId: string | null
  detail: AgentDetail | null
  loading: boolean
  setTab(t: AgentsTab): void
  setFilters(p: Partial<AgentFilterState>): void
  refresh(): Promise<void>
  select(id: string | null): Promise<void>
  control(id: string, action: 'pause' | 'resume' | 'cancel' | 'retry'): Promise<void>
  loadBudgets(): Promise<void>
  saveBudget(b: Omit<CostBudget, 'id' | 'createdAt'> & { id?: string }): Promise<boolean>
  removeBudget(id: string): Promise<void>
  decideBudget(id: string, decision: 'continue' | 'stop'): Promise<void>
}

let detailTimer: ReturnType<typeof setTimeout> | null = null
let summaryTimer: ReturnType<typeof setTimeout> | null = null

export const useAgents = create<AgentsState>((set, get) => ({
  groupBy: loadGroupBy(),
  setGroupBy(groupBy) {
    set({ groupBy })
    try {
      localStorage.setItem(GROUP_KEY, groupBy)
    } catch {
      /* yoksay */
    }
  },
  tab: 'agents',
  filters: { range: 'all' },
  agents: [],
  summary: null,
  records: [],
  budgets: [],
  pendingBudgets: [],
  selectedId: null,
  detail: null,
  loading: false,

  setTab(tab) {
    set({ tab })
    void get().refresh()
  },

  setFilters(p) {
    set((s) => ({ filters: { ...s.filters, ...p } }))
    void get().refresh()
  },

  async refresh() {
    const filters = toUsageFilters(get().filters)
    set({ loading: true })
    try {
      const [agents, summary, records, budgets, pendingBudgets] = await Promise.all([
        call('agents:list', { filters, limit: 500 }),
        call('usage:summary', { filters }),
        call('usage:records', { filters, limit: 100 }),
        call('budgets:list'),
        call('budgets:pending')
      ])
      set({ agents, summary, records, budgets, pendingBudgets })
      const sel = get().selectedId
      if (sel) void get().select(sel)
    } catch (err) {
      toast.error(errorMessage(err))
    } finally {
      set({ loading: false })
    }
  },

  async select(id) {
    set({ selectedId: id })
    if (!id) return set({ detail: null })
    try {
      const detail = await call('agents:get', { id })
      if (get().selectedId === id) set({ detail })
    } catch (err) {
      toast.error(errorMessage(err))
    }
  },

  async control(id, action) {
    try {
      const r = await call('agents:control', { id, action })
      if (!r.ok) toast.info(t('agents.store.notRunning'))
      else if (action === 'retry') toast.success(t('agents.store.restarted'))
      setTimeout(() => void get().refresh(), 300)
    } catch (err) {
      toast.error(errorMessage(err))
    }
  },

  async loadBudgets() {
    try {
      const [budgets, pendingBudgets] = await Promise.all([call('budgets:list'), call('budgets:pending')])
      set({ budgets, pendingBudgets })
    } catch (err) {
      toast.error(errorMessage(err))
    }
  },

  async saveBudget(b) {
    try {
      await call('budgets:save', b)
      await get().loadBudgets()
      toast.success(t('agents.store.budgetSaved'))
      return true
    } catch (err) {
      toast.error(errorMessage(err))
      return false
    }
  },

  async removeBudget(id) {
    try {
      await call('budgets:remove', { id })
      await get().loadBudgets()
    } catch (err) {
      toast.error(errorMessage(err))
    }
  },

  async decideBudget(id, decision) {
    try {
      await call('budgets:decide', { id, decision })
      set((s) => ({ pendingBudgets: s.pendingBudgets.filter((p) => p.id !== id) }))
    } catch (err) {
      toast.error(errorMessage(err))
    }
  }
}))

function matches(a: AgentView, f: UsageFilters): boolean {
  if (f.projectId && a.projectId !== f.projectId) return false
  if (f.sessionId && a.rootSessionId !== f.sessionId) return false
  if (f.providerId && a.providerId !== f.providerId) return false
  if (f.modelId && a.modelId !== f.modelId) return false
  if (f.role && a.role !== f.role) return false
  if (f.status && a.status !== f.status) return false
  if (f.from && a.createdAt < f.from) return false
  return true
}

let started = false
export function startAgentEvents(): void {
  if (started) return
  started = true
  subscribe('agents:event', ({ agent, event }) => {
    const st = useAgents.getState()
    const f = toUsageFilters(st.filters)
    const has = st.agents.some((a) => a.id === agent.id)
    if (has) useAgents.setState({ agents: st.agents.map((a) => (a.id === agent.id ? agent : a)) })
    else if (matches(agent, f)) useAgents.setState({ agents: [agent, ...st.agents] })
    // Detay paneli canlı güncellenir (olay listesi ve araç çağrıları)
    const sel = st.detail
    if (sel && (sel.agent.id === agent.id || sel.tree.some((t) => t.id === agent.id))) {
      useAgents.setState({
        detail: {
          ...sel,
          agent: sel.agent.id === agent.id ? agent : sel.agent,
          tree: sel.tree.some((t) => t.id === agent.id) ? sel.tree.map((t) => (t.id === agent.id ? agent : t)) : sel.tree,
          events: event && event.agentId === sel.agent.id ? [...sel.events, event] : sel.events
        }
      })
      if (event && (event.type === 'ToolCallCompleted' || event.type === 'AgentCreated' || event.type === 'UsageRecorded')) {
        if (detailTimer) clearTimeout(detailTimer)
        detailTimer = setTimeout(() => void useAgents.getState().select(sel.agent.id), 400)
      }
    } else if (sel && event?.type === 'AgentCreated' && agent.parentAgentId && sel.tree.some((t) => t.id === agent.parentAgentId)) {
      void useAgents.getState().select(sel.agent.id)
    }
    if (event?.type === 'UsageRecorded' || event?.type === 'AgentCompleted' || event?.type === 'AgentFailed' || event?.type === 'AgentCancelled') {
      if (summaryTimer) clearTimeout(summaryTimer)
      summaryTimer = setTimeout(async () => {
        try {
          const filters = toUsageFilters(useAgents.getState().filters)
          const [summary, records, budgets] = await Promise.all([call('usage:summary', { filters }), call('usage:records', { filters, limit: 100 }), call('budgets:list')])
          useAgents.setState({ summary, records, budgets })
        } catch {
          /* yoksay */
        }
      }, 800)
    }
  })
  subscribe('budget:event', (ev) => {
    if (ev.type === 'warning') toast.info(t('agents.store.budgetWarning', { message: ev.message }))
    else if (ev.type === 'approval') {
      useAgents.setState((s) => ({ pendingBudgets: [...s.pendingBudgets.filter((p) => p.id !== ev.request.id), ev.request] }))
      toast.error(ev.request.reason)
    } else useAgents.setState((s) => ({ pendingBudgets: s.pendingBudgets.filter((p) => p.id !== ev.id) }))
  })
  void useAgents.getState().loadBudgets()
}
