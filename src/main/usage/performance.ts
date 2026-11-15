// Model Performance Intelligence (Aşama 9.1): yalnızca gerçek ajan kayıtlarından, araç çağrılarından ve
// kullanım kayıtlarından ölçüm üretir. Örneklem yoksa değer null döner; tahmin/uydurma yapılmaz.
import type { ModelPerfRow, PerfFilters, PerfHighlight, PerformanceReport, TaskCategory, UsageRecordView } from '@shared/types'
import type { Repos } from '../persistence/repositories'
import type { AgentRecord } from '../persistence/agent-repos'

export const MIN_TASKS = 3
export const MIN_TOOL_CALLS = 5
export const MIN_CATEGORY_TASKS = 2

export const ALL_CATEGORIES: TaskCategory[] = ['architecture', 'codegen', 'bugfix', 'refactor', 'review', 'testing', 'research', 'docs', 'browser', 'computer']

/** Test/derleme doğrulaması sayılan komutlar */
export const TEST_COMMAND_RE = /\b(npm|pnpm|yarn|bun)\s+(run\s+)?test\b|\bnpx\s+(vitest|jest|mocha|playwright)\b|\b(vitest|jest|pytest|mocha)\b|\bgo\s+test\b|\bcargo\s+test\b|\bdotnet\s+test\b|\bmvn\s+test\b|\bgradle\w*\s+test\b|\bphpunit\b|\brspec\b/i

const ratio = (a: number, b: number): number | null => (b > 0 ? a / b : null)
const avg = (xs: number[]): number | null => (xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : null)

interface AgentStats {
  a: AgentRecord
  usage: UsageRecordView[]
  tools: Array<{ tool: string; status: string; args: string }>
}

function rowFor(providerId: string, modelId: string, category: TaskCategory | null, list: AgentStats[], localityOf: (p: string) => 'local' | 'cloud'): ModelPerfRow {
  const completed = list.filter((s) => s.a.status === 'completed')
  const failed = list.filter((s) => s.a.status === 'failed')
  const cancelled = list.filter((s) => s.a.status === 'cancelled')
  const decided = [...completed, ...failed]
  let testRuns = 0
  let testOk = 0
  let toolCalls = 0
  let toolOk = 0
  for (const s of list) {
    for (const t of s.tools) {
      if (t.status !== 'done' && t.status !== 'error') continue
      toolCalls++
      if (t.status === 'done') toolOk++
      if (t.tool === 'run_command') {
        let cmd = ''
        try {
          cmd = String((JSON.parse(t.args) as { command?: unknown }).command ?? '')
        } catch {
          cmd = ''
        }
        if (TEST_COMMAND_RE.test(cmd)) {
          testRuns++
          if (t.status === 'done') testOk++
        }
      }
    }
  }
  const durations = decided.filter((s) => s.a.startedAt && s.a.finishedAt).map((s) => s.a.finishedAt! - s.a.startedAt!)
  // Token ortalamaları: yalnızca token bildirilen çağrıları olan görevler
  const withUsage = decided.filter((s) => s.usage.some((u) => u.usageSource === 'provider' || u.usageSource === 'cache'))
  const inputs = withUsage.map((s) => s.usage.reduce((x, u) => x + (u.inputTokens ?? 0), 0))
  const outputs = withUsage.map((s) => s.usage.reduce((x, u) => x + (u.outputTokens ?? 0), 0))
  // Önbellek isabeti: yalnızca önbellek bilgisi bildiren çağrılar
  const cacheInfo = list.flatMap((s) => s.usage).filter((u) => u.cachedTokens !== null && u.inputTokens !== null)
  const cacheIn = cacheInfo.reduce((x, u) => x + (u.inputTokens ?? 0), 0)
  const cacheHit = cacheInfo.reduce((x, u) => x + (u.cachedTokens ?? 0), 0)
  // Maliyet: bir görevin tüm çağrılarının maliyeti biliniyorsa
  const costKnown = decided.filter((s) => s.usage.every((u) => u.costUsd !== null))
  const costUnknownTasks = decided.length - costKnown.length
  const taskCosts = costKnown.map((s) => s.usage.reduce((x, u) => x + (u.costUsd ?? 0), 0))
  const totalKnownCost = taskCosts.reduce((x, c) => x + c, 0)
  return {
    providerId,
    modelId,
    category,
    tasks: decided.length,
    completed: completed.length,
    failed: failed.length,
    cancelled: cancelled.length,
    successRate: ratio(completed.length, decided.length),
    testRuns,
    testSuccessRate: ratio(testOk, testRuns),
    toolCalls,
    toolSuccessRate: ratio(toolOk, toolCalls),
    avgDurationMs: avg(durations),
    avgInputTokens: avg(inputs),
    avgOutputTokens: avg(outputs),
    cacheHitRate: cacheIn > 0 ? cacheHit / cacheIn : null,
    avgCostUsd: avg(taskCosts),
    costPerCompletedTask: completed.length > 0 && costUnknownTasks === 0 ? totalKnownCost / completed.length : null,
    costUnknownTasks,
    retries: list.filter((s) => s.a.retryOf).length,
    locality: localityOf(providerId)
  }
}

function pick(rows: ModelPerfRow[], value: (r: ModelPerfRow) => number | null, sample: (r: ModelPerfRow) => number, min: number, better: 'max' | 'min'): PerfHighlight | null {
  let best: PerfHighlight | null = null
  for (const r of rows) {
    const v = value(r)
    const n = sample(r)
    if (v === null || n < min) continue
    if (!best || (better === 'max' ? v > best.value : v < best.value) || (v === best.value && n > best.sample)) best = { providerId: r.providerId, modelId: r.modelId, value: v, sample: n }
  }
  return best
}

export function computePerformance(repos: Repos, f: PerfFilters, localityOf: (providerId: string) => 'local' | 'cloud'): PerformanceReport {
  const agents = repos.agents
    .list({ projectId: f.projectId, from: f.from, limit: 100_000 })
    .filter((a) => (a.status === 'completed' || a.status === 'failed' || a.status === 'cancelled') && a.providerId && a.modelId)
  const ids = agents.map((a) => a.id)
  const usage = new Map<string, UsageRecordView[]>()
  for (const u of repos.usage.listByAgents(ids)) if (u.agentId) usage.set(u.agentId, [...(usage.get(u.agentId) ?? []), u])
  const tools = new Map<string, AgentStats['tools']>()
  for (const t of repos.toolCalls.listByAgents(ids)) tools.set(t.agentId, [...(tools.get(t.agentId) ?? []), t])
  const stats: AgentStats[] = agents.map((a) => ({ a, usage: usage.get(a.id) ?? [], tools: tools.get(a.id) ?? [] }))

  const group = (list: AgentStats[], withCategory: boolean): ModelPerfRow[] => {
    const m = new Map<string, AgentStats[]>()
    for (const s of list) {
      if (withCategory && !s.a.category) continue
      const k = `${s.a.providerId}\u0000${s.a.modelId}${withCategory ? `\u0000${s.a.category}` : ''}`
      m.set(k, [...(m.get(k) ?? []), s])
    }
    return [...m.entries()].map(([k, l]) => {
      const [p, mo, c] = k.split('\u0000')
      return rowFor(p!, mo!, withCategory ? (c as TaskCategory) : null, l, localityOf)
    })
  }

  const scoped = f.category ? stats.filter((s) => s.a.category === f.category) : stats
  const rows = group(scoped, false).sort((a, b) => b.tasks - a.tasks)
  const byCategory = group(stats, true)
  return {
    rows,
    byCategory,
    highlights: {
      mostSuccessful: pick(rows, (r) => r.successRate, (r) => r.tasks, MIN_TASKS, 'max'),
      mostEconomical: pick(rows, (r) => r.costPerCompletedTask, (r) => r.completed, 1, 'min'),
      fastest: pick(rows, (r) => r.avgDurationMs, (r) => r.tasks, MIN_TASKS, 'min'),
      bestToolCalling: pick(rows, (r) => r.toolSuccessRate, (r) => r.toolCalls, MIN_TOOL_CALLS, 'max')
    },
    bestByCategory: ALL_CATEGORIES.map((category) => ({
      category,
      best: pick(
        byCategory.filter((r) => r.category === category),
        (r) => r.successRate,
        (r) => r.tasks,
        MIN_CATEGORY_TASKS,
        'max'
      )
    })),
    thresholds: { minTasks: MIN_TASKS, minToolCalls: MIN_TOOL_CALLS, minCategoryTasks: MIN_CATEGORY_TASKS }
  }
}
