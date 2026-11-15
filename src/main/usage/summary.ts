// Ajan Yönetim Merkezi panosu ve ajan detayı sorguları (Aşama 9.0).
import type { AgentDetail, AgentRoleId, AgentView, PlanStep, ToolCallView, UsageFilters, UsageSummary } from '@shared/types'
import type { Repos } from '../persistence/repositories'
import type { ToolRegistry } from '../tools/registry'
import { buildAgentViews } from '../agent/tracker'

const HOUR = 3_600_000

export function agentFilters(f: UsageFilters & { limit?: number }): Parameters<Repos['agents']['list']>[0] {
  return {
    projectId: f.projectId,
    rootSessionId: f.sessionId,
    from: f.from,
    to: f.to,
    providerId: f.providerId,
    modelId: f.modelId,
    role: f.role,
    status: f.status,
    limit: f.limit
  }
}

export function listAgents(repos: Repos, f: UsageFilters & { limit?: number }, plans: (sid: string) => PlanStep[]): AgentView[] {
  return buildAgentViews(repos, repos.agents.list(agentFilters(f)), plans)
}

export function buildSummary(repos: Repos, f: UsageFilters): UsageSummary {
  const agents = repos.agents.list({ ...agentFilters(f), limit: 100_000 })
  const count = (st: string[]): number => agents.filter((a) => st.includes(a.status)).length
  const totals = repos.usage.totals(f)

  const byModel = repos.usage.grouped(f, 'u.provider_id, u.model_id')
  const tokensByModel = byModel
    .map((r) => ({ providerId: r.provider_id as string, modelId: r.model_id as string, input: Number(r.input), output: Number(r.output), total: Number(r.total) }))
    .sort((a, b) => b.total - a.total)
  const costByModel = byModel
    .map((r) => ({
      providerId: r.provider_id as string,
      modelId: r.model_id as string,
      costUsd: Number(r.cost),
      estimated: Number(r.estimated_cost) > 0,
      unknown: Number(r.unknown_cost)
    }))
    .sort((a, b) => b.costUsd - a.costUsd)

  const byAgent = repos.usage.grouped(f, 'u.agent_id', ', MAX(a.name) AS agent_name, MAX(a.role) AS agent_role').filter((r) => r.agent_id)
  const costByAgent = byAgent
    .map((r) => ({ agentId: r.agent_id as string, name: (r.agent_name as string) ?? 'Ajan', role: ((r.agent_role as string) ?? 'main') as AgentRoleId, costUsd: Number(r.cost) }))
    .sort((a, b) => b.costUsd - a.costUsd)
    .slice(0, 12)

  // Zaman serisi: aralık 2 günden kısaysa saatlik, değilse günlük (yerel gün)
  const range = repos.usage.timeRange(f)
  const span = range.min !== null && range.max !== null ? range.max - range.min : 0
  const bucket: 'hour' | 'day' = span <= 2 * 24 * HOUR ? 'hour' : 'day'
  const hourly = repos.usage.grouped(f, 'CAST(u.requested_at / 3600000 AS INTEGER)', ' AS h').map((r) => ({
    t: Number(r['CAST(u.requested_at / 3600000 AS INTEGER)'] ?? r.h) * HOUR,
    input: Number(r.input),
    output: Number(r.output)
  }))
  const series = new Map<number, { t: number; input: number; output: number }>()
  for (const p of hourly) {
    let t = p.t
    if (bucket === 'day') {
      const d = new Date(p.t)
      d.setHours(0, 0, 0, 0)
      t = d.getTime()
    }
    const cur = series.get(t) ?? { t, input: 0, output: 0 }
    cur.input += p.input
    cur.output += p.output
    series.set(t, cur)
  }

  return {
    cards: {
      activeAgents: count(['queued', 'planning', 'running', 'waiting_tool', 'waiting_approval', 'paused']),
      completedAgents: count(['completed']),
      failedAgents: count(['failed']),
      cancelledAgents: count(['cancelled']),
      input: totals.input,
      output: totals.output,
      total: totals.total,
      costUsd: totals.costUsd,
      calls: totals.calls,
      unknownUsageCalls: totals.unknownUsageCalls,
      unknownCostCalls: totals.unknownCostCalls,
      estimatedCostCalls: totals.estimatedCostCalls,
      topTokenModel: tokensByModel[0] && tokensByModel[0].total > 0 ? { providerId: tokensByModel[0].providerId, modelId: tokensByModel[0].modelId, total: tokensByModel[0].total } : null,
      topCostAgent: costByAgent[0] && costByAgent[0].costUsd > 0 ? costByAgent[0] : null
    },
    bucket,
    tokensOverTime: [...series.values()].sort((a, b) => a.t - b.t),
    tokensByModel,
    costByModel,
    costByAgent
  }
}

export function agentDetail(repos: Repos, registry: ToolRegistry, id: string, plans: (sid: string) => PlanStep[], live: (sessionId: string) => boolean): AgentDetail {
  const rec = repos.agents.get(id)
  const tree = repos.agents.listByRoots([rec.rootSessionId])
  // Ağaç: bu ajanın kökü ve tüm torunları
  let rootId = rec.id
  const byId = new Map(tree.map((a) => [a.id, a]))
  for (let cur = byId.get(rootId); cur?.parentAgentId && byId.has(cur.parentAgentId); cur = byId.get(cur.parentAgentId)) rootId = cur.parentAgentId
  const inTree = new Set<string>([rootId])
  let grew = true
  while (grew) {
    grew = false
    for (const a of tree) if (a.parentAgentId && inTree.has(a.parentAgentId) && !inTree.has(a.id)) (inTree.add(a.id), (grew = true))
  }
  const treeViews = buildAgentViews(
    repos,
    tree.filter((a) => inTree.has(a.id)),
    plans
  )
  const agent = treeViews.find((a) => a.id === id)!
  const children = treeViews.filter((a) => a.parentAgentId === id)
  const running = live(rec.rootSessionId)
  const toolCalls: ToolCallView[] = repos.toolCalls.listByAgent(id).map((r) => {
    let args: unknown = r.args
    let summary = r.tool
    try {
      args = JSON.parse(r.args)
      const def = registry.get(r.tool)
      const parsed = def?.schema.safeParse(args)
      if (def && parsed?.success) summary = def.summarize(parsed.data)
    } catch {
      /* ham argüman */
    }
    return {
      id: r.id,
      sessionId: r.sessionId,
      name: r.tool,
      args,
      summary,
      status: r.status === 'running' || r.status === 'pending_approval' ? (running ? r.status : 'cancelled') : r.status,
      risk: { kind: 'none', scope: 'project' },
      output: r.output ?? undefined,
      isError: r.isError,
      durationMs: r.durationMs ?? undefined,
      ...(r.parentId ? { parentToolCallId: r.parentId } : {}),
      ...(r.agentRole ? { agentRole: r.agentRole } : {}),
      ...(r.childSessionId ? { childSessionId: r.childSessionId } : {})
    }
  })
  const terminal = toolCalls
    .filter((t) => t.name === 'run_command')
    .map((t) => ({ toolCallId: t.id, command: String((t.args as { command?: string })?.command ?? t.summary), output: t.output ?? '', isError: !!t.isError, status: t.status }))
  const events = repos.agentEvents.list(id)
  const errors = [
    ...(rec.error ? [rec.error] : []),
    ...toolCalls.filter((t) => t.status === 'error').map((t) => `${t.summary}: ${(t.output ?? '').slice(0, 300)}`)
  ]
  return {
    agent,
    children,
    tree: treeViews,
    events,
    toolCalls,
    terminal,
    errors,
    usage: repos.usage.listByAgent(id),
    fileChanges: repos.fileChanges.auditByAgent(id),
    commands: repos.commands.list({ agentId: id })
  }
}
