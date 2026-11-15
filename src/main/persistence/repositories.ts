import { randomUUID } from 'node:crypto'
import { diffLines } from 'diff'
import type { FileChange, FileChangeDetail, Message, MessageMeta, MessageRole, Project, Session, ToolStatus } from '@shared/types'
import { transaction, type Db } from './db'

type Row = Record<string, unknown>

const toProject = (r: Row): Project => ({
  id: r.id as string,
  name: r.name as string,
  path: r.path as string,
  pinned: r.pinned === 1,
  createdAt: r.created_at as number,
  lastOpenedAt: r.last_opened_at as number
})

const toSession = (r: Row): Session => ({
  id: r.id as string,
  projectId: (r.project_id as string | null) ?? null,
  title: r.title as string,
  providerId: (r.provider_id as string | null) ?? null,
  modelId: (r.model_id as string | null) ?? null,
  createdAt: r.created_at as number,
  updatedAt: r.updated_at as number
})

function parseMeta(raw: unknown): MessageMeta | null {
  if (typeof raw !== 'string') return null
  try {
    return JSON.parse(raw) as MessageMeta
  } catch {
    return null
  }
}

const toMessage = (r: Row): Message => ({
  id: r.id as string,
  sessionId: r.session_id as string,
  role: r.role as MessageRole,
  content: r.content as string,
  meta: parseMeta(r.meta),
  createdAt: r.created_at as number
})

export class NotFoundError extends Error {
  readonly code = 'NOT_FOUND'
}

export class ProjectRepo {
  constructor(private readonly db: Db) {}

  list(): Project[] {
    return (this.db.prepare('SELECT * FROM projects ORDER BY pinned DESC, last_opened_at DESC').all() as Row[]).map(
      toProject
    )
  }

  get(id: string): Project {
    const r = this.db.prepare('SELECT * FROM projects WHERE id = ?').get(id) as Row | undefined
    if (!r) throw new NotFoundError('Proje bulunamadı')
    return toProject(r)
  }

  findByPath(path: string): Project | null {
    const r = this.db.prepare('SELECT * FROM projects WHERE lower(path) = lower(?)').get(path) as Row | undefined
    return r ? toProject(r) : null
  }

  /** Aynı yol zaten kayıtlıysa onu "açılmış" olarak işaretleyip döndürür. */
  upsert(name: string, path: string): Project {
    const existing = this.findByPath(path)
    const now = Date.now()
    if (existing) {
      this.db.prepare('UPDATE projects SET last_opened_at = ? WHERE id = ?').run(now, existing.id)
      return this.get(existing.id)
    }
    const id = randomUUID()
    this.db
      .prepare('INSERT INTO projects (id, name, path, pinned, created_at, last_opened_at) VALUES (?, ?, ?, 0, ?, ?)')
      .run(id, name, path, now, now)
    return this.get(id)
  }

  touch(id: string): Project {
    this.get(id)
    this.db.prepare('UPDATE projects SET last_opened_at = ? WHERE id = ?').run(Date.now(), id)
    return this.get(id)
  }

  setPinned(id: string, pinned: boolean): Project {
    this.get(id)
    this.db.prepare('UPDATE projects SET pinned = ? WHERE id = ?').run(pinned ? 1 : 0, id)
    return this.get(id)
  }

  remove(id: string): void {
    this.db.prepare('DELETE FROM projects WHERE id = ?').run(id)
  }
}

export class SessionRepo {
  constructor(private readonly db: Db) {}

  listByProject(projectId: string): Session[] {
    return (
      this.db.prepare('SELECT * FROM sessions WHERE project_id = ? ORDER BY updated_at DESC').all(projectId) as Row[]
    ).map(toSession)
  }

  get(id: string): Session {
    const r = this.db.prepare('SELECT * FROM sessions WHERE id = ?').get(id) as Row | undefined
    if (!r) throw new NotFoundError('Oturum bulunamadı')
    return toSession(r)
  }

  create(projectId: string | null, title: string, providerId: string | null, modelId: string | null): Session {
    const id = randomUUID()
    const now = Date.now()
    this.db
      .prepare(
        'INSERT INTO sessions (id, project_id, title, provider_id, model_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
      )
      .run(id, projectId, title, providerId, modelId, now, now)
    return this.get(id)
  }

  rename(id: string, title: string): Session {
    this.get(id)
    this.db.prepare('UPDATE sessions SET title = ?, updated_at = ? WHERE id = ?').run(title, Date.now(), id)
    return this.get(id)
  }

  setModel(id: string, providerId: string, modelId: string): Session {
    this.get(id)
    this.db
      .prepare('UPDATE sessions SET provider_id = ?, model_id = ?, updated_at = ? WHERE id = ?')
      .run(providerId, modelId, Date.now(), id)
    return this.get(id)
  }

  touch(id: string): void {
    this.db.prepare('UPDATE sessions SET updated_at = ? WHERE id = ?').run(Date.now(), id)
  }

  remove(id: string): void {
    this.db.prepare('DELETE FROM sessions WHERE id = ?').run(id)
  }
}

export class MessageRepo {
  constructor(private readonly db: Db) {}

  list(sessionId: string): Message[] {
    return (
      this.db.prepare('SELECT * FROM messages WHERE session_id = ? ORDER BY created_at, rowid').all(sessionId) as Row[]
    ).map(toMessage)
  }

  add(sessionId: string, role: MessageRole, content: string, meta: MessageMeta | null = null): Message {
    const id = randomUUID()
    const now = Date.now()
    transaction(this.db, () => {
      this.db
        .prepare('INSERT INTO messages (id, session_id, role, content, meta, created_at) VALUES (?, ?, ?, ?, ?, ?)')
        .run(id, sessionId, role, content, meta ? JSON.stringify(meta) : null, now)
      this.db.prepare('UPDATE sessions SET updated_at = ? WHERE id = ?').run(now, sessionId)
    })
    return toMessage(this.db.prepare('SELECT * FROM messages WHERE id = ?').get(id) as Row)
  }
}

export class KeyValueRepo {
  constructor(private readonly db: Db) {}

  get<T>(key: string): T | undefined {
    const r = this.db.prepare('SELECT value FROM app_settings WHERE key = ?').get(key) as { value: string } | undefined
    if (!r) return undefined
    try {
      return JSON.parse(r.value) as T
    } catch {
      return undefined
    }
  }

  set(key: string, value: unknown): void {
    this.db
      .prepare('INSERT INTO app_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
      .run(key, JSON.stringify(value))
  }
}

// ---------- Araç çağrıları (denetim kaydı) ----------
export interface ToolCallRecord {
  id: string
  sessionId: string
  messageId: string | null
  tool: string
  args: string
  status: ToolStatus
  decision: string | null
  output: string | null
  isError: boolean
  durationMs: number | null
  createdAt: number
}

export class ToolCallRepo {
  constructor(private readonly db: Db) {}

  create(r: { id: string; sessionId: string; messageId: string | null; tool: string; args: string; status: ToolStatus }): void {
    this.db
      .prepare('INSERT INTO tool_calls (id, session_id, message_id, tool, args, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(r.id, r.sessionId, r.messageId, r.tool, r.args, r.status, Date.now())
  }

  update(id: string, p: { status: ToolStatus; decision?: string; output?: string; isError?: boolean; durationMs?: number }): void {
    this.db
      .prepare(
        `UPDATE tool_calls SET status = ?, decision = COALESCE(?, decision), output = COALESCE(?, output),
         is_error = COALESCE(?, is_error), duration_ms = COALESCE(?, duration_ms),
         finished_at = CASE WHEN ? IN ('done','error','denied','cancelled') THEN ? ELSE finished_at END WHERE id = ?`
      )
      .run(
        p.status,
        p.decision ?? null,
        p.output ?? null,
        p.isError === undefined ? null : p.isError ? 1 : 0,
        p.durationMs ?? null,
        p.status,
        Date.now(),
        id
      )
  }

  listBySession(sessionId: string): ToolCallRecord[] {
    return (this.db.prepare('SELECT * FROM tool_calls WHERE session_id = ? ORDER BY created_at, rowid').all(sessionId) as Row[]).map((r) => ({
      id: r.id as string,
      sessionId: r.session_id as string,
      messageId: (r.message_id as string | null) ?? null,
      tool: r.tool as string,
      args: r.args as string,
      status: r.status as ToolStatus,
      decision: (r.decision as string | null) ?? null,
      output: (r.output as string | null) ?? null,
      isError: r.is_error === 1,
      durationMs: (r.duration_ms as number | null) ?? null,
      createdAt: r.created_at as number
    }))
  }
}

// ---------- Dosya değişiklik günlüğü ----------
/** Bu boyutun üzerindeki içerikler günlüğe yazılmaz (yalnızca kayıt tutulur) */
export const MAX_LOGGED_TEXT = 2 * 1024 * 1024

function countLines(before: string | null, after: string | null): { additions: number; deletions: number } {
  if (before === null && after === null) return { additions: 0, deletions: 0 }
  const parts = diffLines(before ?? '', after ?? '')
  let additions = 0
  let deletions = 0
  for (const p of parts) {
    if (p.added) additions += p.count ?? 0
    else if (p.removed) deletions += p.count ?? 0
  }
  return { additions, deletions }
}

const toFileChange = (r: Row): FileChange => ({
  id: r.id as string,
  sessionId: (r.session_id as string | null) ?? null,
  toolCallId: (r.tool_call_id as string | null) ?? null,
  projectId: r.project_id as string,
  path: r.path as string,
  newPath: (r.new_path as string | null) ?? null,
  op: r.op as FileChange['op'],
  createdAt: r.created_at as number,
  additions: (r.additions as number) ?? 0,
  deletions: (r.deletions as number) ?? 0
})

export class FileChangeRepo {
  private readonly stats = new Map<string, { additions: number; deletions: number }>()
  constructor(private readonly db: Db) {}

  add(c: {
    sessionId: string | null
    toolCallId: string | null
    projectId: string
    path: string
    newPath?: string | null
    op: FileChange['op']
    before: string | null
    after: string | null
  }): FileChange {
    const id = randomUUID()
    const fit = (t: string | null): string | null => (t !== null && t.length > MAX_LOGGED_TEXT ? null : t)
    this.db
      .prepare(
        'INSERT INTO file_changes (id, session_id, tool_call_id, project_id, path, new_path, op, before_text, after_text, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
      )
      .run(id, c.sessionId, c.toolCallId, c.projectId, c.path, c.newPath ?? null, c.op, fit(c.before), fit(c.after), Date.now())
    return this.get(id)
  }

  private withStats(r: Row): FileChange {
    const id = r.id as string
    let s = this.stats.get(id)
    if (!s) {
      s = countLines((r.before_text as string | null) ?? null, (r.after_text as string | null) ?? null)
      this.stats.set(id, s)
    }
    return toFileChange({ ...r, ...s })
  }

  get(id: string): FileChange {
    const r = this.db.prepare('SELECT * FROM file_changes WHERE id = ?').get(id) as Row | undefined
    if (!r) throw new NotFoundError('Değişiklik kaydı bulunamadı')
    return this.withStats(r)
  }

  detail(id: string): FileChangeDetail {
    const r = this.db.prepare('SELECT * FROM file_changes WHERE id = ?').get(id) as Row | undefined
    if (!r) throw new NotFoundError('Değişiklik kaydı bulunamadı')
    return { ...this.withStats(r), before: (r.before_text as string | null) ?? null, after: (r.after_text as string | null) ?? null }
  }

  listBySession(sessionId: string): FileChange[] {
    return (this.db.prepare('SELECT * FROM file_changes WHERE session_id = ? ORDER BY created_at, rowid').all(sessionId) as Row[]).map((r) =>
      this.withStats(r)
    )
  }
}

export interface Repos {
  projects: ProjectRepo
  sessions: SessionRepo
  messages: MessageRepo
  kv: KeyValueRepo
  toolCalls: ToolCallRepo
  fileChanges: FileChangeRepo
}

export function createRepos(db: Db): Repos {
  return {
    projects: new ProjectRepo(db),
    sessions: new SessionRepo(db),
    messages: new MessageRepo(db),
    kv: new KeyValueRepo(db),
    toolCalls: new ToolCallRepo(db),
    fileChanges: new FileChangeRepo(db)
  }
}
