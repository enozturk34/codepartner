// Aşama 9.0 depoları: ajan kayıtları, ajan olayları, kullanım (token) kayıtları, fiyat anlık görüntüleri, bütçeler.
import { randomUUID } from 'node:crypto'
import {
  EMPTY_TOTALS,
  type AgentBackend,
  type AgentEventRecord,
  type AgentEventType,
  type AgentRoleId,
  type AgentStatus,
  type BudgetScope,
  type CommandLogEntry,
  type CostBudget,
  type CostSource,
  type ModelPricing,
  type TaskCategory,
  type TokenTotals,
  type UsageFilters,
  type UsagePurpose,
  type UsageRecordView,
  type UsageSource
} from '@shared/types'
import type { Db } from './db'

type Row = Record<string, unknown>

/** Veritabanındaki ham ajan kaydı (kullanım toplamları ayrı hesaplanır) */
export interface AgentRecord {
  id: string
  requestId: string
  rootSessionId: string
  sessionId: string
  projectId: string | null
  parentAgentId: string | null
  toolCallId: string | null
  name: string
  role: AgentRoleId
  task: string
  instruction: string | null
  category: TaskCategory | null
  status: AgentStatus
  providerId: string | null
  modelId: string | null
  backend: AgentBackend
  steps: number
  toolCalls: number
  filesRead: string[]
  filesChanged: string[]
  lastAction: string | null
  currentAction: string | null
  error: string | null
  retryOf: string | null
  createdAt: number
  startedAt: number | null
  finishedAt: number | null
}

const jsonList = (v: unknown): string[] => {
  try {
    const a = JSON.parse(String(v ?? '[]')) as unknown
    return Array.isArray(a) ? a.filter((x): x is string => typeof x === 'string') : []
  } catch {
    return []
  }
}

const toAgent = (r: Row): AgentRecord => ({
  id: r.id as string,
  requestId: r.request_id as string,
  rootSessionId: r.root_session_id as string,
  sessionId: r.session_id as string,
  projectId: (r.project_id as string | null) ?? null,
  parentAgentId: (r.parent_agent_id as string | null) ?? null,
  toolCallId: (r.tool_call_id as string | null) ?? null,
  name: r.name as string,
  role: r.role as AgentRoleId,
  task: r.task as string,
  instruction: (r.instruction as string | null) ?? null,
  category: (r.category as TaskCategory | null) ?? null,
  status: r.status as AgentStatus,
  providerId: (r.provider_id as string | null) ?? null,
  modelId: (r.model_id as string | null) ?? null,
  backend: ((r.backend as string) ?? 'native') as AgentBackend,
  steps: (r.steps as number) ?? 0,
  toolCalls: (r.tool_call_count as number) ?? 0,
  filesRead: jsonList(r.files_read),
  filesChanged: jsonList(r.files_changed),
  lastAction: (r.last_action as string | null) ?? null,
  currentAction: (r.current_action as string | null) ?? null,
  error: (r.error as string | null) ?? null,
  retryOf: (r.retry_of as string | null) ?? null,
  createdAt: r.created_at as number,
  startedAt: (r.started_at as number | null) ?? null,
  finishedAt: (r.finished_at as number | null) ?? null
})

export interface AgentListFilters {
  projectId?: string
  rootSessionId?: string
  from?: number
  to?: number
  providerId?: string
  modelId?: string
  role?: AgentRoleId
  status?: AgentStatus
  limit?: number
}

export class AgentRepo {
  constructor(private readonly db: Db) {}

  create(a: Omit<AgentRecord, 'steps' | 'toolCalls' | 'filesRead' | 'filesChanged' | 'lastAction' | 'currentAction' | 'error' | 'startedAt' | 'finishedAt' | 'createdAt'>): AgentRecord {
    this.db
      .prepare(
        `INSERT INTO agents (id, request_id, root_session_id, session_id, project_id, parent_agent_id, tool_call_id, name, role, task, instruction,
         category, status, provider_id, model_id, backend, retry_of, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        a.id,
        a.requestId,
        a.rootSessionId,
        a.sessionId,
        a.projectId,
        a.parentAgentId,
        a.toolCallId,
        a.name,
        a.role,
        a.task,
        a.instruction,
        a.category,
        a.status,
        a.providerId,
        a.modelId,
        a.backend,
        a.retryOf,
        Date.now()
      )
    return this.get(a.id)
  }

  get(id: string): AgentRecord {
    const r = this.db.prepare('SELECT * FROM agents WHERE id = ?').get(id) as Row | undefined
    if (!r) throw Object.assign(new Error('Ajan bulunamadı'), { code: 'NOT_FOUND' })
    return toAgent(r)
  }

  find(id: string): AgentRecord | null {
    const r = this.db.prepare('SELECT * FROM agents WHERE id = ?').get(id) as Row | undefined
    return r ? toAgent(r) : null
  }

  update(id: string, p: Partial<Pick<AgentRecord, 'status' | 'steps' | 'toolCalls' | 'filesRead' | 'filesChanged' | 'lastAction' | 'currentAction' | 'error' | 'startedAt' | 'finishedAt' | 'category' | 'providerId' | 'modelId' | 'backend'>>): void {
    const cols: Record<string, unknown> = {
      status: p.status,
      steps: p.steps,
      tool_call_count: p.toolCalls,
      files_read: p.filesRead ? JSON.stringify(p.filesRead) : undefined,
      files_changed: p.filesChanged ? JSON.stringify(p.filesChanged) : undefined,
      last_action: p.lastAction,
      current_action: p.currentAction,
      error: p.error,
      started_at: p.startedAt,
      finished_at: p.finishedAt,
      category: p.category,
      provider_id: p.providerId,
      model_id: p.modelId,
      backend: p.backend
    }
    const set = Object.entries(cols).filter(([, v]) => v !== undefined)
    if (!set.length) return
    this.db.prepare(`UPDATE agents SET ${set.map(([k]) => `${k} = ?`).join(', ')} WHERE id = ?`).run(...(set.map(([, v]) => v) as Array<string | number | null>), id)
  }

  list(f: AgentListFilters = {}): AgentRecord[] {
    const where: string[] = []
    const args: Array<string | number> = []
    if (f.projectId) (where.push('project_id = ?'), args.push(f.projectId))
    if (f.rootSessionId) (where.push('root_session_id = ?'), args.push(f.rootSessionId))
    if (f.from) (where.push('created_at >= ?'), args.push(f.from))
    if (f.to) (where.push('created_at <= ?'), args.push(f.to))
    if (f.providerId) (where.push('provider_id = ?'), args.push(f.providerId))
    if (f.modelId) (where.push('model_id = ?'), args.push(f.modelId))
    if (f.role) (where.push('role = ?'), args.push(f.role))
    if (f.status) (where.push('status = ?'), args.push(f.status))
    const sql = `SELECT * FROM agents ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY created_at DESC, rowid DESC LIMIT ?`
    return (this.db.prepare(sql).all(...args, f.limit ?? 500) as Row[]).map(toAgent)
  }

  /** Verilen kök oturumlardaki tüm ajanlar (alt ağaç hesabı için) */
  listByRoots(rootSessionIds: string[]): AgentRecord[] {
    if (!rootSessionIds.length) return []
    const out: AgentRecord[] = []
    for (let i = 0; i < rootSessionIds.length; i += 200) {
      const chunk = rootSessionIds.slice(i, i + 200)
      out.push(...(this.db.prepare(`SELECT * FROM agents WHERE root_session_id IN (${chunk.map(() => '?').join(',')})`).all(...chunk) as Row[]).map(toAgent))
    }
    return out
  }

  children(id: string): AgentRecord[] {
    return (this.db.prepare('SELECT * FROM agents WHERE parent_agent_id = ? ORDER BY created_at, rowid').all(id) as Row[]).map(toAgent)
  }

  /** Uygulama kapanırken yarıda kalan ajanlar: durum kaybolmasın diye "iptal" olarak işaretlenir */
  markInterrupted(): number {
    const r = this.db
      .prepare(
        `UPDATE agents SET status = 'cancelled', current_action = NULL, finished_at = COALESCE(finished_at, ?),
         error = COALESCE(error, 'Uygulama kapanırken görev yarıda kaldı') WHERE status NOT IN ('completed','failed','cancelled')`
      )
      .run(Date.now())
    return Number(r.changes)
  }
}

export class AgentEventRepo {
  constructor(private readonly db: Db) {}

  add(agentId: string, type: AgentEventType, data: Record<string, unknown> | null): AgentEventRecord {
    const now = Date.now()
    const r = this.db.prepare('INSERT INTO agent_events (agent_id, type, data, created_at) VALUES (?, ?, ?, ?)').run(agentId, type, data ? JSON.stringify(data) : null, now)
    return { id: Number(r.lastInsertRowid), agentId, type, data, createdAt: now }
  }

  list(agentId: string, limit = 500): AgentEventRecord[] {
    return (this.db.prepare('SELECT * FROM (SELECT * FROM agent_events WHERE agent_id = ? ORDER BY id DESC LIMIT ?) ORDER BY id').all(agentId, limit) as Row[]).map((r) => {
      let data: Record<string, unknown> | null = null
      try {
        data = r.data ? (JSON.parse(r.data as string) as Record<string, unknown>) : null
      } catch {
        data = null
      }
      return { id: r.id as number, agentId: r.agent_id as string, type: r.type as AgentEventType, data, createdAt: r.created_at as number }
    })
  }
}

// ---------- Fiyat anlık görüntüleri ----------
export interface PricingSnapshot {
  id: string
  providerId: string
  modelId: string
  pricing: ModelPricing | null
  variable: boolean
  free: boolean
  source: string
  fetchedAt: number
}

const same = (a: number | null | undefined, b: number | null | undefined): boolean => (a ?? null) === (b ?? null)

export class PricingRepo {
  constructor(private readonly db: Db) {}

  private toSnap(r: Row): PricingSnapshot {
    const prompt = r.prompt as number | null
    const completion = r.completion as number | null
    return {
      id: r.id as string,
      providerId: r.provider_id as string,
      modelId: r.model_id as string,
      pricing:
        prompt !== null && completion !== null
          ? {
              prompt,
              completion,
              ...(r.cache_read !== null ? { cacheRead: r.cache_read as number } : {}),
              ...(r.cache_write !== null ? { cacheWrite: r.cache_write as number } : {}),
              ...(r.reasoning !== null ? { reasoning: r.reasoning as number } : {}),
              currency: 'USD',
              fetchedAt: r.fetched_at as number
            }
          : null,
      variable: r.variable === 1,
      free: r.free === 1,
      source: r.source as string,
      fetchedAt: r.fetched_at as number
    }
  }

  latest(providerId: string, modelId: string): PricingSnapshot | null {
    const r = this.db.prepare('SELECT * FROM model_pricing WHERE provider_id = ? AND model_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 1').get(providerId, modelId) as Row | undefined
    return r ? this.toSnap(r) : null
  }

  get(id: string): PricingSnapshot | null {
    const r = this.db.prepare('SELECT * FROM model_pricing WHERE id = ?').get(id) as Row | undefined
    return r ? this.toSnap(r) : null
  }

  /** Fiyat değiştiyse yeni anlık görüntü ekler, değişmediyse son kaydı döndürür (fiyat sürümü referansı) */
  snapshot(p: { providerId: string; modelId: string; pricing: ModelPricing | null; variable: boolean; free: boolean; source: string; fetchedAt?: number }): PricingSnapshot {
    const last = this.latest(p.providerId, p.modelId)
    const pr = p.pricing
    if (
      last &&
      last.variable === p.variable &&
      last.free === p.free &&
      same(last.pricing?.prompt, pr?.prompt) &&
      same(last.pricing?.completion, pr?.completion) &&
      same(last.pricing?.cacheRead, pr?.cacheRead) &&
      same(last.pricing?.cacheWrite, pr?.cacheWrite) &&
      same(last.pricing?.reasoning, pr?.reasoning)
    ) {
      return last
    }
    const id = randomUUID()
    const now = Date.now()
    this.db
      .prepare(
        `INSERT INTO model_pricing (id, provider_id, model_id, prompt, completion, cache_read, cache_write, reasoning, currency, variable, free, source, fetched_at, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'USD', ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        p.providerId,
        p.modelId,
        pr?.prompt ?? null,
        pr?.completion ?? null,
        pr?.cacheRead ?? null,
        pr?.cacheWrite ?? null,
        pr?.reasoning ?? null,
        p.variable ? 1 : 0,
        p.free ? 1 : 0,
        p.source,
        p.fetchedAt ?? pr?.fetchedAt ?? now,
        now
      )
    return this.get(id)!
  }
}

// ---------- Kullanım kayıtları ----------
const toUsage = (r: Row): UsageRecordView => ({
  id: r.id as string,
  agentId: (r.agent_id as string | null) ?? null,
  parentAgentId: (r.parent_agent_id as string | null) ?? null,
  sessionId: (r.session_id as string | null) ?? null,
  agentSessionId: (r.agent_session_id as string | null) ?? null,
  projectId: (r.project_id as string | null) ?? null,
  providerId: r.provider_id as string,
  modelId: r.model_id as string,
  locality: r.locality as 'local' | 'cloud',
  backend: ((r.backend as string) ?? 'native') as AgentBackend,
  providerRequestId: (r.provider_request_id as string | null) ?? null,
  upstreamProvider: (r.upstream_provider as string | null) ?? null,
  runId: (r.run_id as string | null) ?? null,
  purpose: r.purpose as UsagePurpose,
  inputTokens: (r.input_tokens as number | null) ?? null,
  outputTokens: (r.output_tokens as number | null) ?? null,
  cachedTokens: (r.cached_tokens as number | null) ?? null,
  cacheWriteTokens: (r.cache_write_tokens as number | null) ?? null,
  reasoningTokens: (r.reasoning_tokens as number | null) ?? null,
  totalTokens: (r.total_tokens as number | null) ?? null,
  usageSource: r.usage_source as UsageSource,
  costUsd: (r.cost_usd as number | null) ?? null,
  costSource: r.cost_source as CostSource,
  pricingId: (r.pricing_id as string | null) ?? null,
  requestedAt: r.requested_at as number,
  respondedAt: (r.responded_at as number | null) ?? null,
  status: r.status as UsageRecordView['status'],
  finishReason: (r.finish_reason as string | null) ?? null,
  cacheStrategy: (r.cache_strategy as string | null) ?? null,
  cacheTtl: (r.cache_ttl as string | null) ?? null
})

/** Toplam satırı için SQL ifadeleri (bilinmeyen değerler toplama katılmaz, ayrıca sayılır) */
const TOTALS_SQL = `COUNT(*) AS calls, COALESCE(SUM(u.input_tokens),0) AS input, COALESCE(SUM(u.output_tokens),0) AS output,
  COALESCE(SUM(u.cached_tokens),0) AS cached, COALESCE(SUM(u.cache_write_tokens),0) AS cache_write, COALESCE(SUM(u.reasoning_tokens),0) AS reasoning,
  COALESCE(SUM(COALESCE(u.total_tokens, COALESCE(u.input_tokens,0) + COALESCE(u.output_tokens,0))),0) AS total, COALESCE(SUM(u.cost_usd),0) AS cost,
  SUM(CASE WHEN u.usage_source = 'unavailable' THEN 1 ELSE 0 END) AS unknown_usage,
  SUM(CASE WHEN u.cost_usd IS NULL THEN 1 ELSE 0 END) AS unknown_cost,
  SUM(CASE WHEN u.cost_source = 'estimated' THEN 1 ELSE 0 END) AS estimated_cost,
  SUM(CASE WHEN u.cost_source = 'subscription' THEN 1 ELSE 0 END) AS subscription_calls,
  SUM(CASE WHEN u.locality = 'local' THEN 1 ELSE 0 END) AS local_calls,
  COALESCE(SUM(CASE WHEN (COALESCE(u.cached_tokens,0) > 0 OR COALESCE(u.cache_write_tokens,0) > 0) AND u.cost_source IN ('provider','pricing','estimated') THEN (SELECT CASE WHEN p.prompt IS NULL THEN NULL WHEN COALESCE(u.cached_tokens,0) > 0 AND p.cache_read IS NULL THEN NULL WHEN COALESCE(u.cache_write_tokens,0) > 0 AND p.cache_write IS NULL THEN NULL ELSE COALESCE(u.cached_tokens,0) * (p.prompt - COALESCE(p.cache_read,0)) + COALESCE(u.cache_write_tokens,0) * (p.prompt - COALESCE(p.cache_write,0)) END FROM model_pricing p WHERE p.id = u.pricing_id) END),0) AS cache_savings,
  SUM(CASE WHEN (COALESCE(u.cached_tokens,0) > 0 OR COALESCE(u.cache_write_tokens,0) > 0) AND u.cost_source IN ('provider','pricing','estimated') AND (SELECT CASE WHEN p.prompt IS NULL THEN NULL WHEN COALESCE(u.cached_tokens,0) > 0 AND p.cache_read IS NULL THEN NULL WHEN COALESCE(u.cache_write_tokens,0) > 0 AND p.cache_write IS NULL THEN NULL ELSE COALESCE(u.cached_tokens,0) * (p.prompt - COALESCE(p.cache_read,0)) + COALESCE(u.cache_write_tokens,0) * (p.prompt - COALESCE(p.cache_write,0)) END FROM model_pricing p WHERE p.id = u.pricing_id) IS NULL THEN 1 ELSE 0 END) AS cache_savings_unknown,
  GROUP_CONCAT(DISTINCT u.upstream_provider) AS upstream_providers`

export const rowTotals = (r: Row | undefined): TokenTotals =>
  r
    ? {
        calls: Number(r.calls ?? 0),
        input: Number(r.input ?? 0),
        output: Number(r.output ?? 0),
        cached: Number(r.cached ?? 0),
        cacheWrite: Number(r.cache_write ?? 0),
        reasoning: Number(r.reasoning ?? 0),
        total: Number(r.total ?? 0),
        costUsd: Number(r.cost ?? 0),
        unknownUsageCalls: Number(r.unknown_usage ?? 0),
        unknownCostCalls: Number(r.unknown_cost ?? 0),
        estimatedCostCalls: Number(r.estimated_cost ?? 0),
        subscriptionCalls: Number(r.subscription_calls ?? 0),
        localCalls: Number(r.local_calls ?? 0),
        cacheSavingsUsd: Number(r.cache_savings ?? 0),
        cacheSavingsUnknownCalls: Number(r.cache_savings_unknown ?? 0),
        providers: typeof r.upstream_providers === 'string' && r.upstream_providers ? r.upstream_providers.split(',') : []
      }
    : { ...EMPTY_TOTALS }

export type NewUsageRecord = Omit<UsageRecordView, 'id' | 'cacheStrategy' | 'cacheTtl' | 'upstreamProvider'> & { cacheStrategy?: string | null; cacheTtl?: string | null; upstreamProvider?: string | null }

export class UsageRepo {
  constructor(private readonly db: Db) {}

  add(u: NewUsageRecord): UsageRecordView {
    const id = randomUUID()
    this.db
      .prepare(
        `INSERT INTO usage_records (id, agent_id, parent_agent_id, session_id, agent_session_id, project_id, provider_id, model_id, locality, backend,
         provider_request_id, run_id, purpose, input_tokens, output_tokens, cached_tokens, cache_write_tokens, reasoning_tokens, total_tokens,
         usage_source, cost_usd, cost_source, pricing_id, requested_at, responded_at, status, finish_reason, cache_strategy, cache_ttl, upstream_provider)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        u.agentId,
        u.parentAgentId,
        u.sessionId,
        u.agentSessionId,
        u.projectId,
        u.providerId,
        u.modelId,
        u.locality,
        u.backend,
        u.providerRequestId,
        u.runId,
        u.purpose,
        u.inputTokens,
        u.outputTokens,
        u.cachedTokens,
        u.cacheWriteTokens,
        u.reasoningTokens,
        u.totalTokens,
        u.usageSource,
        u.costUsd,
        u.costSource,
        u.pricingId,
        u.requestedAt,
        u.respondedAt,
        u.status,
        u.finishReason,
        u.cacheStrategy ?? null,
        u.cacheTtl ?? null,
        u.upstreamProvider ?? null
      )
    return toUsage(this.db.prepare('SELECT * FROM usage_records WHERE id = ?').get(id) as Row)
  }

  listByAgents(agentIds: string[]): UsageRecordView[] {
    const out: UsageRecordView[] = []
    for (let i = 0; i < agentIds.length; i += 200) {
      const chunk = agentIds.slice(i, i + 200)
      if (chunk.length) out.push(...(this.db.prepare(`SELECT * FROM usage_records WHERE agent_id IN (${chunk.map(() => '?').join(',')})`).all(...chunk) as Row[]).map(toUsage))
    }
    return out
  }

  /** Verilen görev (run) kimliklerinin harcaması; bulut çağrısında maliyet bilinmiyorsa unknownCloud > 0 */
  spendByRuns(runIds: string[]): { costUsd: number; unknownCloud: number } {
    if (!runIds.length) return { costUsd: 0, unknownCloud: 0 }
    const r = this.db
      .prepare(
        `SELECT COALESCE(SUM(cost_usd),0) AS cost, SUM(CASE WHEN cost_usd IS NULL AND locality = 'cloud' AND status = 'ok' THEN 1 ELSE 0 END) AS unknown
         FROM usage_records WHERE run_id IN (${runIds.map(() => '?').join(',')})`
      )
      .get(...runIds) as Row
    return { costUsd: Number(r.cost ?? 0), unknownCloud: Number(r.unknown ?? 0) }
  }

  listByAgent(agentId: string): UsageRecordView[] {
    return (this.db.prepare('SELECT * FROM usage_records WHERE agent_id = ? ORDER BY requested_at, rowid').all(agentId) as Row[]).map(toUsage)
  }

  /** Ajan başına toplamlar */
  totalsByAgent(agentIds: string[]): Map<string, TokenTotals> {
    const out = new Map<string, TokenTotals>()
    for (let i = 0; i < agentIds.length; i += 200) {
      const chunk = agentIds.slice(i, i + 200)
      if (!chunk.length) continue
      const rows = this.db.prepare(`SELECT u.agent_id AS agent_id, ${TOTALS_SQL} FROM usage_records u WHERE u.agent_id IN (${chunk.map(() => '?').join(',')}) GROUP BY u.agent_id`).all(...chunk) as Row[]
      for (const r of rows) out.set(r.agent_id as string, rowTotals(r))
    }
    return out
  }

  /** Kök oturumun toplamı (sıkıştırma gibi ajana bağlı olmayan çağrılar dahil) */
  totalsForSession(sessionId: string): TokenTotals {
    return rowTotals(this.db.prepare(`SELECT ${TOTALS_SQL} FROM usage_records u WHERE u.session_id = ?`).get(sessionId) as Row | undefined)
  }

  /** Filtreli sorgu yardımcıları (pano) */
  where(f: UsageFilters): { sql: string; args: Array<string | number> } {
    const where: string[] = []
    const args: Array<string | number> = []
    if (f.projectId) (where.push('u.project_id = ?'), args.push(f.projectId))
    if (f.sessionId) (where.push('u.session_id = ?'), args.push(f.sessionId))
    if (f.from) (where.push('u.requested_at >= ?'), args.push(f.from))
    if (f.to) (where.push('u.requested_at <= ?'), args.push(f.to))
    if (f.providerId) (where.push('u.provider_id = ?'), args.push(f.providerId))
    if (f.modelId) (where.push('u.model_id = ?'), args.push(f.modelId))
    if (f.role) (where.push('a.role = ?'), args.push(f.role))
    if (f.status) (where.push('a.status = ?'), args.push(f.status))
    return { sql: where.length ? `WHERE ${where.join(' AND ')}` : '', args }
  }

  totals(f: UsageFilters): TokenTotals {
    const w = this.where(f)
    return rowTotals(this.db.prepare(`SELECT ${TOTALS_SQL} FROM usage_records u LEFT JOIN agents a ON a.id = u.agent_id ${w.sql}`).get(...w.args) as Row | undefined)
  }

  grouped(f: UsageFilters, groupBy: string, extraCols = ''): Row[] {
    const w = this.where(f)
    return this.db.prepare(`SELECT ${groupBy} ${extraCols}, ${TOTALS_SQL} FROM usage_records u LEFT JOIN agents a ON a.id = u.agent_id ${w.sql} GROUP BY ${groupBy}`).all(...w.args) as Row[]
  }

  list(f: UsageFilters, limit = 200): UsageRecordView[] {
    const w = this.where(f)
    return (this.db.prepare(`SELECT u.* FROM usage_records u LEFT JOIN agents a ON a.id = u.agent_id ${w.sql} ORDER BY u.requested_at DESC, u.rowid DESC LIMIT ?`).all(...w.args, limit) as Row[]).map(toUsage)
  }

  timeRange(f: UsageFilters): { min: number | null; max: number | null } {
    const w = this.where(f)
    const r = this.db.prepare(`SELECT MIN(u.requested_at) AS mn, MAX(u.requested_at) AS mx FROM usage_records u LEFT JOIN agents a ON a.id = u.agent_id ${w.sql}`).get(...w.args) as Row
    return { min: (r.mn as number | null) ?? null, max: (r.mx as number | null) ?? null }
  }

  /** Bütçe hesabı: bulut maliyeti/tokenı ve yerel token toplamı */
  spend(where: { sessionId?: string; projectId?: string; agentId?: string; since?: number }): { costUsd: number; cloudTokens: number; localTokens: number; unknownCost: number } {
    const w: string[] = []
    const args: Array<string | number> = []
    if (where.sessionId) (w.push('session_id = ?'), args.push(where.sessionId))
    if (where.projectId) (w.push('project_id = ?'), args.push(where.projectId))
    if (where.agentId) (w.push('agent_id = ?'), args.push(where.agentId))
    if (where.since) (w.push('requested_at >= ?'), args.push(where.since))
    const tok = 'COALESCE(total_tokens, COALESCE(input_tokens,0) + COALESCE(output_tokens,0))'
    const r = this.db
      .prepare(
        `SELECT COALESCE(SUM(cost_usd),0) AS cost,
          COALESCE(SUM(CASE WHEN locality = 'cloud' THEN ${tok} ELSE 0 END),0) AS cloud_tokens,
          COALESCE(SUM(CASE WHEN locality = 'local' THEN ${tok} ELSE 0 END),0) AS local_tokens,
          SUM(CASE WHEN cost_usd IS NULL THEN 1 ELSE 0 END) AS unknown_cost
         FROM usage_records ${w.length ? `WHERE ${w.join(' AND ')}` : ''}`
      )
      .get(...args) as Row
    return { costUsd: Number(r.cost ?? 0), cloudTokens: Number(r.cloud_tokens ?? 0), localTokens: Number(r.local_tokens ?? 0), unknownCost: Number(r.unknown_cost ?? 0) }
  }
}

// ---------- Komut günlüğü (Aşama 9.7) ----------
export class CommandLogRepo {
  constructor(private readonly db: Db) {}

  add(c: Omit<CommandLogEntry, 'id'>): CommandLogEntry {
    const id = randomUUID()
    this.db
      .prepare(
        `INSERT INTO command_log (id, agent_id, session_id, project_id, tool_call_id, tool, command, cwd, exit_code, timed_out, cancelled, output, started_at, finished_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        c.agentId,
        c.sessionId,
        c.projectId,
        c.toolCallId,
        c.tool,
        c.command.slice(0, 20_000),
        c.cwd,
        c.exitCode,
        c.timedOut ? 1 : 0,
        c.cancelled ? 1 : 0,
        c.output === null ? null : c.output.slice(-20_000),
        c.startedAt,
        c.finishedAt
      )
    return { ...c, id }
  }

  list(where: { agentId?: string; sessionId?: string }, limit = 500): CommandLogEntry[] {
    const w: string[] = []
    const args: string[] = []
    if (where.agentId) (w.push('agent_id = ?'), args.push(where.agentId))
    if (where.sessionId) (w.push('session_id = ?'), args.push(where.sessionId))
    return (this.db.prepare(`SELECT * FROM command_log ${w.length ? `WHERE ${w.join(' AND ')}` : ''} ORDER BY started_at, rowid LIMIT ?`).all(...args, limit) as Row[]).map((r) => ({
      id: r.id as string,
      agentId: (r.agent_id as string | null) ?? null,
      sessionId: (r.session_id as string | null) ?? null,
      projectId: (r.project_id as string | null) ?? null,
      toolCallId: (r.tool_call_id as string | null) ?? null,
      tool: r.tool as string,
      command: r.command as string,
      cwd: r.cwd as string,
      exitCode: (r.exit_code as number | null) ?? null,
      timedOut: r.timed_out === 1,
      cancelled: r.cancelled === 1,
      output: (r.output as string | null) ?? null,
      startedAt: r.started_at as number,
      finishedAt: (r.finished_at as number | null) ?? null
    }))
  }
}

// ---------- Bütçeler ----------
const toBudget = (r: Row): CostBudget => ({
  id: r.id as string,
  scope: r.scope as BudgetScope,
  scopeId: (r.scope_id as string | null) ?? null,
  limitUsd: (r.limit_usd as number | null) ?? null,
  limitTokens: (r.limit_tokens as number | null) ?? null,
  localLimitTokens: (r.local_limit_tokens as number | null) ?? null,
  warnRatio: r.warn_ratio as number,
  enabled: r.enabled === 1,
  createdAt: r.created_at as number
})

export class BudgetRepo {
  constructor(private readonly db: Db) {}

  list(): CostBudget[] {
    return (this.db.prepare('SELECT * FROM cost_budgets ORDER BY created_at').all() as Row[]).map(toBudget)
  }

  get(id: string): CostBudget {
    const r = this.db.prepare('SELECT * FROM cost_budgets WHERE id = ?').get(id) as Row | undefined
    if (!r) throw Object.assign(new Error('Bütçe bulunamadı'), { code: 'NOT_FOUND' })
    return toBudget(r)
  }

  save(b: Omit<CostBudget, 'id' | 'createdAt'> & { id?: string }): CostBudget {
    const id = b.id ?? randomUUID()
    if (b.id) {
      this.get(b.id)
      this.db
        .prepare('UPDATE cost_budgets SET scope = ?, scope_id = ?, limit_usd = ?, limit_tokens = ?, local_limit_tokens = ?, warn_ratio = ?, enabled = ? WHERE id = ?')
        .run(b.scope, b.scopeId, b.limitUsd, b.limitTokens, b.localLimitTokens, b.warnRatio, b.enabled ? 1 : 0, id)
    } else {
      this.db
        .prepare('INSERT INTO cost_budgets (id, scope, scope_id, limit_usd, limit_tokens, local_limit_tokens, warn_ratio, enabled, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
        .run(id, b.scope, b.scopeId, b.limitUsd, b.limitTokens, b.localLimitTokens, b.warnRatio, b.enabled ? 1 : 0, Date.now())
    }
    return this.get(id)
  }

  remove(id: string): void {
    this.db.prepare('DELETE FROM cost_budgets WHERE id = ?').run(id)
  }
}
