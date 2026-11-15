// Orchestrator kayıtları (Aşama 10.4, migration 11): analiz, plan görevleri ve durumları.
import type { Db } from './db'
import type { OrchestrationStatus, OrchestrationView, PlanTask, TaskAnalysis } from '@shared/orchestrator-types'

export type OrchestrationRow = Omit<OrchestrationView, 'usage'>

type Row = Record<string, unknown>

function parse<T>(s: unknown, fallback: T): T {
  if (typeof s !== 'string') return fallback
  try {
    return JSON.parse(s) as T
  } catch {
    return fallback
  }
}

const toRec = (r: Row): OrchestrationRow => ({
  id: r.id as string,
  requestId: r.request_id as string,
  sessionId: r.session_id as string,
  mainAgentId: r.main_agent_id as string,
  centralModel: { providerId: r.central_provider_id as string, modelId: r.central_model_id as string },
  status: r.status as OrchestrationStatus,
  mode: (r.mode as OrchestrationRow['mode']) ?? null,
  approvalMode: r.approval_mode as OrchestrationRow['approvalMode'],
  analysis: parse<TaskAnalysis | null>(r.analysis, null),
  tasks: parse<PlanTask[]>(r.tasks, []),
  summary: (r.summary as string | null) ?? null,
  error: (r.error as string | null) ?? null,
  budgetUsd: (r.budget_usd as number | null) ?? null,
  estimatedCostUsd: (r.estimated_cost_usd as number | null) ?? null,
  createdAt: r.created_at as number,
  finishedAt: (r.finished_at as number | null) ?? null
})

const FINAL: OrchestrationStatus[] = ['completed', 'failed', 'cancelled', 'rejected']

export class OrchestrationRepo {
  constructor(private readonly db: Db) {}

  save(o: OrchestrationRow): void {
    this.db
      .prepare(
        `INSERT INTO orchestrations (id, request_id, session_id, main_agent_id, central_provider_id, central_model_id, status, mode, approval_mode,
           analysis, tasks, summary, error, budget_usd, estimated_cost_usd, created_at, finished_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
         ON CONFLICT(id) DO UPDATE SET status=excluded.status, mode=excluded.mode, analysis=excluded.analysis, tasks=excluded.tasks,
           summary=excluded.summary, error=excluded.error, estimated_cost_usd=excluded.estimated_cost_usd, finished_at=excluded.finished_at`
      )
      .run(
        o.id,
        o.requestId,
        o.sessionId,
        o.mainAgentId,
        o.centralModel.providerId,
        o.centralModel.modelId,
        o.status,
        o.mode,
        o.approvalMode,
        o.analysis ? JSON.stringify(o.analysis) : null,
        JSON.stringify(o.tasks),
        o.summary,
        o.error,
        o.budgetUsd,
        o.estimatedCostUsd,
        o.createdAt,
        o.finishedAt
      )
  }

  get(id: string): OrchestrationRow {
    const r = this.db.prepare('SELECT * FROM orchestrations WHERE id = ?').get(id) as Row | undefined
    if (!r) throw new Error(`Orchestration bulunamadı: ${id}`)
    return toRec(r)
  }

  find(id: string): OrchestrationRow | null {
    const r = this.db.prepare('SELECT * FROM orchestrations WHERE id = ?').get(id) as Row | undefined
    return r ? toRec(r) : null
  }

  listBySession(sessionId: string, limit = 50): OrchestrationRow[] {
    return (this.db.prepare('SELECT * FROM orchestrations WHERE session_id = ? ORDER BY created_at DESC, rowid DESC LIMIT ?').all(sessionId, limit) as Row[]).map(toRec)
  }

  /** Uygulama kapanırken yarıda kalan kayıtlar iptal olarak işaretlenir (durum uydurulmaz) */
  markInterrupted(): number {
    const rows = (this.db.prepare(`SELECT * FROM orchestrations WHERE status NOT IN (${FINAL.map(() => '?').join(',')})`).all(...FINAL) as Row[]).map(toRec)
    for (const o of rows) {
      for (const t of o.tasks) if (t.status === 'pending' || t.status === 'running') t.status = 'cancelled'
      this.save({ ...o, status: 'cancelled', error: o.error ?? 'Uygulama kapanırken görev yarıda kaldı', finishedAt: o.finishedAt ?? Date.now() })
    }
    return rows.length
  }
}
