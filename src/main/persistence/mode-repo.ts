// Çalışma modları (Aşama 10.6, migration 13): görev başına mod, oturum/proje tercihi, Free Mode güvenlik olayları ve
// mod bazında kullanım/maliyet raporu. Kullanım ve maliyet yalnızca usage_records'tan okunur (tek kaynak, çift sayım yok);
// mod, usage_records.run_id = run_modes.request_id birleşimiyle bulunur.
import { randomUUID } from 'node:crypto'
import type { Db } from './db'
import type { GuardEventView, ModeCostRow, ModeSource, ModeUsageReport, OperatingMode, RunModeRecord } from '@shared/mode-types'

type Row = Record<string, unknown>
const MODES = new Set(['manual', 'intelligent', 'free'])
const asMode = (v: unknown): OperatingMode | null => (typeof v === 'string' && MODES.has(v) ? (v as OperatingMode) : null)

const toEvent = (r: Row): GuardEventView => ({
  id: r.id as string,
  at: r.at as number,
  requestId: (r.request_id as string | null) ?? null,
  sessionId: (r.session_id as string | null) ?? null,
  agentId: (r.agent_id as string | null) ?? null,
  kind: r.kind as GuardEventView['kind'],
  stage: r.stage as GuardEventView['stage'],
  providerId: (r.provider_id as string | null) ?? null,
  modelId: (r.model_id as string | null) ?? null,
  endpoint: (r.endpoint as string | null) ?? null,
  reason: r.reason as string,
  verdict: r.verdict as GuardEventView['verdict']
})

/** Bilinen maliyetlerin toplamı; maliyeti bilinmeyen kayıtlar ayrıca sayılır (UNKNOWN), sıfır gibi gösterilmez */
const COST = `COALESCE(u.cost_usd, 0)`
const UNKNOWN = `CASE WHEN u.cost_usd IS NULL AND u.cost_source NOT IN ('local','cache') THEN 1 ELSE 0 END`

export class ModeRepo {
  constructor(private readonly db: Db) {}

  // ---- görev başına mod ----
  setRunMode(r: RunModeRecord): void {
    this.db
      .prepare('INSERT OR REPLACE INTO run_modes (request_id, session_id, project_id, mode, source, created_at) VALUES (?,?,?,?,?,?)')
      .run(r.requestId, r.sessionId, r.projectId, r.mode, r.source, r.createdAt)
  }

  runMode(requestId: string): RunModeRecord | null {
    const r = this.db.prepare('SELECT * FROM run_modes WHERE request_id = ?').get(requestId) as Row | undefined
    return r
      ? { requestId: r.request_id as string, sessionId: (r.session_id as string | null) ?? null, projectId: (r.project_id as string | null) ?? null, mode: r.mode as OperatingMode, source: r.source as ModeSource, createdAt: r.created_at as number }
      : null
  }

  /** request id → mod (Ajan Yönetim Merkezi) */
  modesFor(requestIds: string[]): Map<string, OperatingMode> {
    const out = new Map<string, OperatingMode>()
    const ids = [...new Set(requestIds)]
    for (let i = 0; i < ids.length; i += 400) {
      const part = ids.slice(i, i + 400)
      const rows = this.db.prepare(`SELECT request_id, mode FROM run_modes WHERE request_id IN (${part.map(() => '?').join(',')})`).all(...part) as Row[]
      for (const r of rows) out.set(r.request_id as string, r.mode as OperatingMode)
    }
    return out
  }

  /** Ajan → kullanım kayıtlarında görünen (gerçekten çağrılan) modeller ve çağrı sayıları */
  usedModelsByAgents(agentIds: string[]): Map<string, Array<{ providerId: string; modelId: string; calls: number }>> {
    const out = new Map<string, Array<{ providerId: string; modelId: string; calls: number }>>()
    const ids = [...new Set(agentIds)]
    for (let i = 0; i < ids.length; i += 400) {
      const part = ids.slice(i, i + 400)
      const rows = this.db
        .prepare(`SELECT agent_id, provider_id, model_id, COUNT(*) AS n FROM usage_records WHERE agent_id IN (${part.map(() => '?').join(',')}) GROUP BY agent_id, provider_id, model_id ORDER BY n DESC`)
        .all(...part) as Row[]
      for (const r of rows) {
        const list = out.get(r.agent_id as string) ?? []
        list.push({ providerId: r.provider_id as string, modelId: r.model_id as string, calls: Number(r.n) })
        out.set(r.agent_id as string, list)
      }
    }
    return out
  }

  // ---- oturum / proje tercihi ----
  sessionMode(sessionId: string): OperatingMode | null {
    const r = this.db.prepare('SELECT operating_mode FROM sessions WHERE id = ?').get(sessionId) as Row | undefined
    return asMode(r?.operating_mode)
  }

  setSessionMode(sessionId: string, mode: OperatingMode | null): void {
    const res = this.db.prepare('UPDATE sessions SET operating_mode = ? WHERE id = ?').run(mode, sessionId)
    if (res.changes === 0) throw Object.assign(new Error('Oturum bulunamadı'), { code: 'NOT_FOUND' })
  }

  projectMode(projectId: string): OperatingMode | null {
    const r = this.db.prepare('SELECT operating_mode FROM projects WHERE id = ?').get(projectId) as Row | undefined
    return asMode(r?.operating_mode)
  }

  setProjectMode(projectId: string, mode: OperatingMode | null): void {
    const res = this.db.prepare('UPDATE projects SET operating_mode = ? WHERE id = ?').run(mode, projectId)
    if (res.changes === 0) throw Object.assign(new Error('Proje bulunamadı'), { code: 'NOT_FOUND' })
  }

  // ---- Free Mode güvenlik olayları ----
  addGuardEvent(e: Omit<GuardEventView, 'id' | 'at'> & { at?: number }): GuardEventView {
    const ev: GuardEventView = { ...e, id: randomUUID(), at: e.at ?? Date.now() }
    this.db
      .prepare('INSERT INTO cost_guard_events (id, at, request_id, session_id, agent_id, kind, stage, provider_id, model_id, endpoint, reason, verdict) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)')
      .run(ev.id, ev.at, ev.requestId, ev.sessionId, ev.agentId, ev.kind, ev.stage, ev.providerId, ev.modelId, ev.endpoint, ev.reason.slice(0, 1000), ev.verdict)
    return ev
  }

  guardEvents(f: { requestId?: string; sessionId?: string; limit?: number } = {}): GuardEventView[] {
    const where: string[] = []
    const args: Array<string | number> = []
    if (f.requestId) {
      where.push('request_id = ?')
      args.push(f.requestId)
    }
    if (f.sessionId) {
      where.push('session_id = ?')
      args.push(f.sessionId)
    }
    const sql = `SELECT * FROM cost_guard_events ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY at DESC LIMIT ?`
    return (this.db.prepare(sql).all(...args, f.limit ?? 100) as Row[]).map(toEvent)
  }

  // ---- mod bazında kullanım / maliyet ----
  report(f: { since?: number; projectId?: string } = {}): ModeUsageReport {
    const where: string[] = []
    const args: Array<string | number> = []
    if (f.since) {
      where.push('u.requested_at >= ?')
      args.push(f.since)
    }
    if (f.projectId) {
      where.push('u.project_id = ?')
      args.push(f.projectId)
    }
    const w = where.length ? `WHERE ${where.join(' AND ')}` : ''
    const from = `FROM usage_records u LEFT JOIN run_modes m ON m.request_id = u.run_id ${w}`
    const modeOf = (v: unknown): OperatingMode | 'unknown' => asMode(v) ?? 'unknown'
    const byMode = (
      this.db
        .prepare(
          `SELECT m.mode AS mode, COUNT(DISTINCT u.run_id) AS tasks, COUNT(*) AS calls, SUM(CASE WHEN u.locality='local' THEN 1 ELSE 0 END) AS local_calls,
             COALESCE(SUM(u.input_tokens),0) AS input, COALESCE(SUM(u.output_tokens),0) AS output, COALESCE(SUM(${COST}),0) AS cost, SUM(${UNKNOWN}) AS unknown
           ${from} GROUP BY m.mode`
        )
        .all(...args) as Row[]
    ).map(
      (r): ModeCostRow => ({
        mode: modeOf(r.mode),
        tasks: Number(r.tasks ?? 0),
        calls: Number(r.calls ?? 0),
        localCalls: Number(r.local_calls ?? 0),
        inputTokens: Number(r.input ?? 0),
        outputTokens: Number(r.output ?? 0),
        costUsd: Number(r.cost ?? 0),
        unknownCostCalls: Number(r.unknown ?? 0)
      })
    )
    // Her mod için satır (kullanım yoksa sıfır görev): arayüz üç modu her zaman ayrı gösterir
    for (const mode of ['manual', 'intelligent', 'free'] as const) {
      if (!byMode.some((r) => r.mode === mode)) byMode.push({ mode, tasks: 0, calls: 0, localCalls: 0, inputTokens: 0, outputTokens: 0, costUsd: 0, unknownCostCalls: 0 })
    }
    const byModel = (
      this.db
        .prepare(
          `SELECT m.mode AS mode, u.provider_id AS p, u.model_id AS mid, COUNT(*) AS calls, COALESCE(SUM(u.input_tokens),0) AS input, COALESCE(SUM(u.output_tokens),0) AS output,
             COALESCE(SUM(${COST}),0) AS cost, SUM(${UNKNOWN}) AS unknown ${from} GROUP BY m.mode, u.provider_id, u.model_id ORDER BY calls DESC LIMIT 200`
        )
        .all(...args) as Row[]
    ).map((r) => ({
      mode: modeOf(r.mode),
      providerId: r.p as string,
      modelId: r.mid as string,
      calls: Number(r.calls),
      inputTokens: Number(r.input),
      outputTokens: Number(r.output),
      costUsd: Number(r.cost),
      unknownCostCalls: Number(r.unknown ?? 0)
    }))
    const byProvider = (
      this.db
        .prepare(`SELECT m.mode AS mode, u.provider_id AS p, COUNT(*) AS calls, COALESCE(SUM(${COST}),0) AS cost, SUM(${UNKNOWN}) AS unknown ${from} GROUP BY m.mode, u.provider_id ORDER BY cost DESC`)
        .all(...args) as Row[]
    ).map((r) => ({ mode: modeOf(r.mode), providerId: r.p as string, calls: Number(r.calls), costUsd: Number(r.cost), unknownCostCalls: Number(r.unknown ?? 0) }))
    const byTask = (
      this.db
        .prepare(
          `SELECT m.request_id AS rid, m.mode AS mode, m.session_id AS sid, m.created_at AS at, COUNT(u.id) AS calls, COALESCE(SUM(${COST}),0) AS cost, COALESCE(SUM(${UNKNOWN}),0) AS unknown
           FROM run_modes m LEFT JOIN usage_records u ON u.run_id = m.request_id ${f.projectId ? 'WHERE m.project_id = ?' : ''} GROUP BY m.request_id ORDER BY m.created_at DESC LIMIT 50`
        )
        .all(...(f.projectId ? [f.projectId] : [])) as Row[]
    ).map((r) => ({
      requestId: r.rid as string,
      mode: r.mode as OperatingMode,
      sessionId: (r.sid as string | null) ?? null,
      createdAt: r.at as number,
      calls: Number(r.calls),
      costUsd: Number(r.cost),
      unknownCostCalls: Number(r.unknown)
    }))
    const g = this.db.prepare(`SELECT SUM(CASE WHEN verdict='blocked' THEN 1 ELSE 0 END) AS b, SUM(CASE WHEN verdict='violation' THEN 1 ELSE 0 END) AS v FROM cost_guard_events`).get() as Row
    const free = byMode.find((r) => r.mode === 'free')!
    return {
      byMode: byMode.sort((a, b) => ['manual', 'intelligent', 'free', 'unknown'].indexOf(a.mode) - ['manual', 'intelligent', 'free', 'unknown'].indexOf(b.mode)),
      byModel,
      byProvider,
      byTask,
      blocked: Number(g.b ?? 0),
      violations: Number(g.v ?? 0),
      freeApiCostUsd: free.costUsd,
      recentGuardEvents: this.guardEvents({ limit: 20 })
    }
  }
}
