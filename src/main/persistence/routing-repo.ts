// Yönlendirme kararları (Aşama 10.5, migration 12). Gerçek kullanım saklanmaz; okunurken usage_records'tan ajan kimliğiyle
// hesaplanır → Usage Engine ile tek kaynak, çift sayım yok.
import type { Db } from './db'
import type { FallbackEvent, RoleProfileId, RoutingCategory, RoutingDecision, RoutingDecisionRecord, SelectionSource } from '@shared/routing-types'

type Row = Record<string, unknown>
export type RoutingRow = Omit<RoutingDecisionRecord, 'actual'>

function parse<T>(s: unknown, fallback: T): T {
  if (typeof s !== 'string') return fallback
  try {
    return JSON.parse(s) as T
  } catch {
    return fallback
  }
}

const toRec = (r: Row): RoutingRow => ({
  id: r.id as string,
  requestId: r.request_id as string,
  sessionId: r.session_id as string,
  orchestrationId: (r.orchestration_id as string | null) ?? null,
  taskId: (r.task_id as string | null) ?? null,
  agentId: (r.agent_id as string | null) ?? null,
  profile: r.profile as RoleProfileId,
  category: r.category as RoutingCategory,
  source: r.source as SelectionSource,
  chosen: r.chosen_provider_id ? { providerId: r.chosen_provider_id as string, modelId: r.chosen_model_id as string } : null,
  decision: parse<RoutingDecision>(r.decision, null as unknown as RoutingDecision),
  fallbacks: parse<FallbackEvent[]>(r.fallbacks, []),
  estimatedCostUsd: (r.estimated_cost_usd as number | null) ?? null,
  estimatedInputTokens: r.estimated_input_tokens as number,
  estimatedOutputTokens: r.estimated_output_tokens as number,
  status: r.status as RoutingRow['status'],
  createdAt: r.created_at as number,
  finishedAt: (r.finished_at as number | null) ?? null
})

export class RoutingDecisionRepo {
  constructor(private readonly db: Db) {}

  save(d: RoutingRow): void {
    this.db
      .prepare(
        `INSERT INTO routing_decisions (id, request_id, session_id, orchestration_id, task_id, agent_id, profile, category, source,
           chosen_provider_id, chosen_model_id, decision, fallbacks, estimated_cost_usd, estimated_input_tokens, estimated_output_tokens,
           status, created_at, finished_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
         ON CONFLICT(id) DO UPDATE SET agent_id=excluded.agent_id, orchestration_id=excluded.orchestration_id, source=excluded.source, chosen_provider_id=excluded.chosen_provider_id,
           chosen_model_id=excluded.chosen_model_id, decision=excluded.decision, fallbacks=excluded.fallbacks,
           estimated_cost_usd=excluded.estimated_cost_usd, status=excluded.status, finished_at=excluded.finished_at`
      )
      .run(
        d.id,
        d.requestId,
        d.sessionId,
        d.orchestrationId,
        d.taskId,
        d.agentId,
        d.profile,
        d.category,
        d.source,
        d.chosen?.providerId ?? null,
        d.chosen?.modelId ?? null,
        JSON.stringify(d.decision),
        JSON.stringify(d.fallbacks),
        d.estimatedCostUsd,
        d.estimatedInputTokens,
        d.estimatedOutputTokens,
        d.status,
        d.createdAt,
        d.finishedAt
      )
  }

  find(id: string): RoutingRow | null {
    const r = this.db.prepare('SELECT * FROM routing_decisions WHERE id = ?').get(id) as Row | undefined
    return r ? toRec(r) : null
  }

  list(f: { sessionId?: string; orchestrationId?: string; requestId?: string; limit?: number }): RoutingRow[] {
    const where: string[] = []
    const args: Array<string | number> = []
    if (f.sessionId) {
      where.push('session_id = ?')
      args.push(f.sessionId)
    }
    if (f.orchestrationId) {
      where.push('orchestration_id = ?')
      args.push(f.orchestrationId)
    }
    if (f.requestId) {
      where.push('request_id = ?')
      args.push(f.requestId)
    }
    const sql = `SELECT * FROM routing_decisions ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY created_at DESC, rowid DESC LIMIT ?`
    return (this.db.prepare(sql).all(...args, f.limit ?? 200) as Row[]).map(toRec)
  }

  byAgents(agentIds: string[]): Map<string, RoutingRow> {
    const out = new Map<string, RoutingRow>()
    if (!agentIds.length) return out
    for (let i = 0; i < agentIds.length; i += 500) {
      const chunk = agentIds.slice(i, i + 500)
      const rows = this.db.prepare(`SELECT * FROM routing_decisions WHERE agent_id IN (${chunk.map(() => '?').join(',')}) ORDER BY created_at`).all(...chunk) as Row[]
      for (const r of rows) out.set(r.agent_id as string, toRec(r))
    }
    return out
  }

  /** Benchmark görevlerinin model bazında sonuçları (usage_records.purpose = 'benchmark') */
  benchmarkStats(): Array<{ providerId: string; modelId: string; tasks: number; completed: number }> {
    const rows = this.db
      .prepare(
        `SELECT a.provider_id AS p, a.model_id AS m, COUNT(*) AS n, SUM(CASE WHEN a.status = 'completed' THEN 1 ELSE 0 END) AS ok
         FROM agents a WHERE a.provider_id IS NOT NULL AND a.model_id IS NOT NULL AND a.status IN ('completed','failed')
           AND a.id IN (SELECT DISTINCT agent_id FROM usage_records WHERE purpose = 'benchmark' AND agent_id IS NOT NULL)
         GROUP BY a.provider_id, a.model_id`
      )
      .all() as Array<{ p: string; m: string; n: number; ok: number }>
    return rows.map((r) => ({ providerId: r.p, modelId: r.m, tasks: r.n, completed: r.ok }))
  }

  /** Yarıda kalan kararlar kapatılır (durum uydurulmaz) */
  markInterrupted(): number {
    const r = this.db.prepare(`UPDATE routing_decisions SET status = 'cancelled', finished_at = ? WHERE status IN ('planned','running')`).run(Date.now())
    return Number(r.changes)
  }
}
