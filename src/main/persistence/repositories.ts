import { createHash, randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { diffLines } from 'diff'
import type {
  Checkpoint,
  CustomModelSpec,
  CustomProvider,
  FileChange,
  FileChangeDetail,
  McpServerConfig,
  MemoryItem,
  Message,
  MessageMeta,
  MessageRole,
  PermissionHistoryItem,
  PermissionMode,
  PermissionRule,
  Project,
  ProjectSettings,
  Session,
  SubagentRole,
  ToolStatus
} from '@shared/types'
import { transaction, type Db } from './db'
import { AgentEventRepo, AgentRepo, BudgetRepo, CommandLogRepo, PricingRepo, UsageRepo } from './agent-repos'
import { OrchestrationRepo } from './orchestration-repo'
import { RoutingDecisionRepo } from './routing-repo'
import { ModeRepo } from './mode-repo'
import { ContextCache } from '../agent/context-cache'
import { ResponseCache } from '../agent/response-cache'

type Row = Record<string, unknown>

export const DEFAULT_PROJECT_SETTINGS: ProjectSettings = { defaultMode: null, autoCheckpoint: true, deniedPaths: [] }

function parseProjectSettings(raw: unknown): ProjectSettings {
  if (typeof raw !== 'string') return { ...DEFAULT_PROJECT_SETTINGS }
  try {
    const v = JSON.parse(raw) as Partial<ProjectSettings>
    return {
      defaultMode: v.defaultMode === 'ask' || v.defaultMode === 'auto' || v.defaultMode === 'bypass' ? v.defaultMode : null,
      autoCheckpoint: typeof v.autoCheckpoint === 'boolean' ? v.autoCheckpoint : true,
      deniedPaths: Array.isArray(v.deniedPaths) ? v.deniedPaths.filter((x): x is string => typeof x === 'string') : []
    }
  } catch {
    return { ...DEFAULT_PROJECT_SETTINGS }
  }
}

const toProject = (r: Row): Project => ({
  id: r.id as string,
  name: r.name as string,
  path: r.path as string,
  pinned: r.pinned === 1,
  createdAt: r.created_at as number,
  lastOpenedAt: r.last_opened_at as number,
  settings: parseProjectSettings(r.settings)
})

const toSession = (r: Row): Session => ({
  id: r.id as string,
  projectId: (r.project_id as string | null) ?? null,
  title: r.title as string,
  providerId: (r.provider_id as string | null) ?? null,
  modelId: (r.model_id as string | null) ?? null,
  permissionMode: (r.permission_mode as PermissionMode | null) ?? null,
  parentId: (r.parent_id as string | null) ?? null,
  agentRole: (r.agent_role as SubagentRole | null) ?? null,
  forkedFromSessionId: (r.forked_from_session_id as string | null) ?? null,
  forkedFromMessageId: (r.forked_from_message_id as string | null) ?? null,
  pinnedAt: (r.pinned_at as number | null) ?? null,
  archivedAt: (r.archived_at as number | null) ?? null,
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

  updateSettings(id: string, settings: ProjectSettings): Project {
    this.get(id)
    this.db.prepare('UPDATE projects SET settings = ? WHERE id = ?').run(JSON.stringify(settings), id)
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

  /** Tüm klasörlerin (arşivlenmemiş, üst düzey) oturumları — kenar çubuğu "Tümü" görünümü */
  listAll(limit = 400): Session[] {
    return (
      this.db.prepare('SELECT * FROM sessions WHERE parent_id IS NULL AND archived_at IS NULL AND project_id IS NOT NULL ORDER BY updated_at DESC LIMIT ?').all(limit) as Row[]
    ).map(toSession)
  }

  listByProject(projectId: string): Session[] {
    return (
      this.db.prepare('SELECT * FROM sessions WHERE project_id = ? AND parent_id IS NULL ORDER BY updated_at DESC').all(projectId) as Row[]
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

  /** Alt ajan oturumu: ana oturumun projesi, modeli ve izin modunu devralır; kenar çubuğunda listelenmez */
  createChild(parentId: string, role: SubagentRole, title: string): Session {
    const p = this.get(parentId)
    const id = randomUUID()
    const now = Date.now()
    this.db
      .prepare(
        'INSERT INTO sessions (id, project_id, title, provider_id, model_id, permission_mode, parent_id, agent_role, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
      )
      .run(id, p.projectId, title, p.providerId, p.modelId, p.permissionMode, parentId, role, now, now)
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

  setMode(id: string, mode: PermissionMode | null): Session {
    this.get(id)
    this.db.prepare('UPDATE sessions SET permission_mode = ? WHERE id = ?').run(mode, id)
    return this.get(id)
  }

  touch(id: string): void {
    this.db.prepare('UPDATE sessions SET updated_at = ? WHERE id = ?').run(Date.now(), id)
  }

  setPinned(id: string, pinned: boolean): Session {
    this.get(id)
    this.db.prepare('UPDATE sessions SET pinned_at = ? WHERE id = ?').run(pinned ? Date.now() : null, id)
    return this.get(id)
  }

  setArchived(id: string, archived: boolean): Session {
    this.get(id)
    // Arşivlenen oturum sabit kalmaz
    this.db.prepare('UPDATE sessions SET archived_at = ?, pinned_at = CASE WHEN ? THEN NULL ELSE pinned_at END WHERE id = ?').run(archived ? Date.now() : null, archived ? 1 : 0, id)
    return this.get(id)
  }

  /**
   * Oturumu dallandırır: mesajlar (araç çağrıları/sonuçları dahil) `uptoMessageId`'ye kadar (null → tamamı) yeni
   * oturuma kopyalanır; model ve izin modu devralınır. Kesim noktası araç çağrısı yapan bir asistan mesajıysa ait araç
   * sonuçları da alınır (geçerli konuşma). Kullanım/maliyet kayıtları, ajan kayıtları, checkpoint'ler ve değişiklik
   * günlüğü kopyalanmaz (çift sayım olmaz). Diskteki dosyalar dallanmaz: iki oturum aynı proje klasöründe çalışır.
   */
  fork(sourceId: string, uptoMessageId: string | null, title?: string): { session: Session; copied: number } {
    const src = this.get(sourceId)
    if (src.parentId) throw new Error('Alt ajan oturumu dallandırılamaz')
    const all = (this.db.prepare('SELECT * FROM messages WHERE session_id = ? ORDER BY created_at, rowid').all(sourceId) as Row[]).map(toMessage)
    let end = all.length - 1
    if (uptoMessageId) {
      end = all.findIndex((m) => m.id === uptoMessageId)
      if (end < 0) throw new NotFoundError('Dallandırılacak mesaj bu oturumda bulunamadı')
      const calls = new Set((all[end]!.meta?.toolCalls ?? []).map((c) => c.id))
      while (calls.size && end + 1 < all.length && all[end + 1]!.role === 'tool' && calls.has(all[end + 1]!.meta?.toolCallId ?? '')) end++
    }
    const msgs = all.slice(0, end + 1)
    const id = randomUUID()
    const now = Date.now()
    const name = (title ?? `${src.title} (dal)`).slice(0, 200)
    transaction(this.db, () => {
      this.db
        .prepare(
          'INSERT INTO sessions (id, project_id, title, provider_id, model_id, permission_mode, forked_from_session_id, forked_from_message_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
        )
        // "İzinleri atla" (bypass) açık onayla verilir; dala devredilmez, proje varsayılanına döner
        .run(id, src.projectId, name, src.providerId, src.modelId, src.permissionMode === 'bypass' ? null : src.permissionMode, sourceId, uptoMessageId, now, now)
      const map = new Map<string, string>()
      for (const m of msgs) map.set(m.id, randomUUID())
      const ins = this.db.prepare('INSERT INTO messages (id, session_id, role, content, meta, created_at) VALUES (?, ?, ?, ?, ?, ?)')
      for (const m of msgs) {
        let meta = m.meta
        // Sıkıştırma özeti kaynak oturumdaki mesaj kimliğine bağlıdır; yeni kimliğe çevrilir
        if (meta?.summary) meta = { ...meta, summary: { ...meta.summary, upTo: map.get(meta.summary.upTo) ?? meta.summary.upTo } }
        ins.run(map.get(m.id)!, id, m.role, m.content, meta ? JSON.stringify(meta) : null, m.createdAt)
      }
    })
    return { session: this.get(id), copied: msgs.length }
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

  /** Mesajın meta alanını değiştirir (içerik değişmez) */
  setMeta(id: string, meta: MessageMeta | null): void {
    this.db.prepare('UPDATE messages SET meta = ? WHERE id = ?').run(meta ? JSON.stringify(meta) : null, id)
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
  parentId: string | null
  agentRole: SubagentRole | null
  childSessionId: string | null
  /** Çağrıyı yapan ajan (Aşama 9.0; eski kayıtlarda null) */
  agentId: string | null
}

export class ToolCallRepo {
  constructor(private readonly db: Db) {}

  create(r: {
    id: string
    sessionId: string
    messageId: string | null
    tool: string
    args: string
    status: ToolStatus
    parentId?: string | null
    agentRole?: SubagentRole | null
    agentId?: string | null
  }): void {
    this.db
      .prepare('INSERT INTO tool_calls (id, session_id, message_id, tool, args, status, parent_id, agent_role, agent_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(r.id, r.sessionId, r.messageId, r.tool, r.args, r.status, r.parentId ?? null, r.agentRole ?? null, r.agentId ?? null, Date.now())
  }

  setChildSession(id: string, childSessionId: string, role: SubagentRole): void {
    this.db.prepare('UPDATE tool_calls SET child_session_id = ?, agent_role = ? WHERE id = ?').run(childSessionId, role, id)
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
    return (this.db.prepare('SELECT * FROM tool_calls WHERE session_id = ? ORDER BY created_at, rowid').all(sessionId) as Row[]).map(toToolCall)
  }

  listByAgent(agentId: string): ToolCallRecord[] {
    return (this.db.prepare('SELECT * FROM tool_calls WHERE agent_id = ? ORDER BY created_at, rowid').all(agentId) as Row[]).map(toToolCall)
  }

  /** Performans hesabı için birden çok ajanın çağrıları (çıktı hariç) */
  listByAgents(agentIds: string[]): Array<{ agentId: string; tool: string; status: ToolStatus; args: string }> {
    const out: Array<{ agentId: string; tool: string; status: ToolStatus; args: string }> = []
    for (let i = 0; i < agentIds.length; i += 200) {
      const chunk = agentIds.slice(i, i + 200)
      if (!chunk.length) continue
      const rows = this.db.prepare(`SELECT agent_id, tool, status, args FROM tool_calls WHERE agent_id IN (${chunk.map(() => '?').join(',')})`).all(...chunk) as Row[]
      for (const r of rows) out.push({ agentId: r.agent_id as string, tool: r.tool as string, status: r.status as ToolStatus, args: r.args as string })
    }
    return out
  }
}

const toToolCall = (r: Row): ToolCallRecord => ({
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
      createdAt: r.created_at as number,
      parentId: (r.parent_id as string | null) ?? null,
      agentRole: (r.agent_role as SubagentRole | null) ?? null,
      childSessionId: (r.child_session_id as string | null) ?? null,
      agentId: (r.agent_id as string | null) ?? null
})

// ---------- Dosya değişiklik günlüğü ----------
/** Bu boyutun üzerindeki içerikler günlüğe yazılmaz (araçların okuma sınırıyla aynı) */
export const MAX_LOGGED_TEXT = 5 * 1024 * 1024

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
  deletions: (r.deletions as number) ?? 0,
  revertedAt: (r.reverted_at as number | null) ?? null,
  revertible:
    r.op === 'rename' || r.op === 'create' ? true : r.before_text !== null || (typeof r.before_blob === 'string' && r.before_blob.length > 0)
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
    /** İkili dosyalar için yedek dosyanın yolu */
    beforeBlob?: string | null
    /** Değişikliği yapan ajan (9.7) */
    agentId?: string | null
  }): FileChange {
    const id = randomUUID()
    const fit = (t: string | null): string | null => (t !== null && t.length > MAX_LOGGED_TEXT ? null : t)
    // Önceki/yeni içerik özeti: metin için içeriğin, ikili silmede yedek dosyanın SHA-256'sı; yoksa NULL
    const sha = (t: string | null): string | null => (t === null ? null : createHash('sha256').update(t, 'utf8').digest('hex'))
    let beforeHash = sha(c.before)
    if (beforeHash === null && c.beforeBlob) {
      try {
        beforeHash = createHash('sha256').update(readFileSync(c.beforeBlob)).digest('hex')
      } catch {
        beforeHash = null
      }
    }
    this.db
      .prepare(
        'INSERT INTO file_changes (id, session_id, tool_call_id, project_id, path, new_path, op, before_text, after_text, before_blob, created_at, agent_id, before_hash, after_hash) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
      )
      .run(id, c.sessionId, c.toolCallId, c.projectId, c.path, c.newPath ?? null, c.op, fit(c.before), fit(c.after), c.beforeBlob ?? null, Date.now(), c.agentId ?? null, beforeHash, sha(c.after))
    return this.get(id)
  }

  /** Denetim görünümü: ajan, oturum, yol, önceki/yeni özet, zaman, işlem */
  auditByAgent(agentId: string): Array<{ id: string; sessionId: string | null; agentId: string; path: string; newPath: string | null; op: FileChange['op']; beforeHash: string | null; afterHash: string | null; createdAt: number; toolCallId: string | null }> {
    return (this.db.prepare('SELECT id, session_id, agent_id, path, new_path, op, before_hash, after_hash, created_at, tool_call_id FROM file_changes WHERE agent_id = ? ORDER BY created_at, rowid').all(agentId) as Row[]).map((r) => ({
      id: r.id as string,
      sessionId: (r.session_id as string | null) ?? null,
      agentId: r.agent_id as string,
      path: r.path as string,
      newPath: (r.new_path as string | null) ?? null,
      op: r.op as FileChange['op'],
      beforeHash: (r.before_hash as string | null) ?? null,
      afterHash: (r.after_hash as string | null) ?? null,
      createdAt: r.created_at as number,
      toolCallId: (r.tool_call_id as string | null) ?? null
    }))
  }

  /** Geri alma için ham kayıt (yedek yolu dahil) */
  raw(id: string): FileChangeDetail & { beforeBlob: string | null } {
    const d = this.detail(id)
    const r = this.db.prepare('SELECT before_blob FROM file_changes WHERE id = ?').get(id) as { before_blob: string | null }
    return { ...d, beforeBlob: r.before_blob }
  }

  markReverted(id: string): FileChange {
    this.db.prepare('UPDATE file_changes SET reverted_at = ? WHERE id = ?').run(Date.now(), id)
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

// ---------- İzin kuralları ----------
const toRule = (r: Row): PermissionRule => ({
  id: r.id as string,
  scope: r.scope as PermissionRule['scope'],
  scopeId: (r.scope_id as string | null) ?? null,
  tool: r.tool as string,
  pattern: (r.pattern as string | null) ?? null,
  effect: r.effect as PermissionRule['effect'],
  createdAt: r.created_at as number
})

export class PermissionRuleRepo {
  constructor(private readonly db: Db) {}

  add(r: Omit<PermissionRule, 'id' | 'createdAt'>): PermissionRule {
    // Aynı kural varsa yenisini ekleme
    const dup = this.db
      .prepare('SELECT * FROM permission_rules WHERE scope = ? AND scope_id IS ? AND tool = ? AND pattern IS ? AND effect = ?')
      .get(r.scope, r.scopeId, r.tool, r.pattern, r.effect) as Row | undefined
    if (dup) return toRule(dup)
    const id = randomUUID()
    this.db
      .prepare('INSERT INTO permission_rules (id, scope, scope_id, tool, pattern, effect, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(id, r.scope, r.scopeId, r.tool, r.pattern, r.effect, Date.now())
    return toRule(this.db.prepare('SELECT * FROM permission_rules WHERE id = ?').get(id) as Row)
  }

  remove(id: string): void {
    this.db.prepare('DELETE FROM permission_rules WHERE id = ?').run(id)
  }

  /** Bir oturum için geçerli kurallar: genel + proje + oturum */
  applicable(projectId: string | null, sessionId: string | null): PermissionRule[] {
    return (
      this.db
        .prepare(
          `SELECT * FROM permission_rules WHERE scope = 'global'
           OR (scope = 'project' AND scope_id = ?) OR (scope = 'session' AND scope_id = ?) ORDER BY created_at`
        )
        .all(projectId, sessionId) as Row[]
    ).map(toRule)
  }

  list(): PermissionRule[] {
    return (this.db.prepare('SELECT * FROM permission_rules ORDER BY scope, created_at').all() as Row[]).map(toRule)
  }

  clear(): void {
    this.db.exec('DELETE FROM permission_rules')
  }
}

// ---------- Checkpoint'ler ----------
const toCheckpoint = (r: Row): Checkpoint => ({
  id: r.id as string,
  projectId: r.project_id as string,
  sessionId: (r.session_id as string | null) ?? null,
  kind: 'git',
  ref: r.ref as string,
  label: r.label as string,
  createdAt: r.created_at as number
})

export class CheckpointRepo {
  constructor(private readonly db: Db) {}

  add(c: { id?: string; projectId: string; sessionId: string | null; ref: string; label: string }): Checkpoint {
    const id = c.id ?? randomUUID()
    this.db
      .prepare("INSERT INTO checkpoints (id, project_id, session_id, kind, ref, label, created_at) VALUES (?, ?, ?, 'git', ?, ?, ?)")
      .run(id, c.projectId, c.sessionId, c.ref, c.label, Date.now())
    return this.get(id)
  }

  get(id: string): Checkpoint {
    const r = this.db.prepare('SELECT * FROM checkpoints WHERE id = ?').get(id) as Row | undefined
    if (!r) throw new NotFoundError('Checkpoint bulunamadı')
    return toCheckpoint(r)
  }

  listByProject(projectId: string, limit = 100): Checkpoint[] {
    return (this.db.prepare('SELECT * FROM checkpoints WHERE project_id = ? ORDER BY created_at DESC, rowid DESC LIMIT ?').all(projectId, limit) as Row[]).map(
      toCheckpoint
    )
  }
}

// ---------- Özel sağlayıcılar ----------
export type CustomProviderRecord = Omit<CustomProvider, 'hasKey'>

export class CustomProviderRepo {
  constructor(private readonly db: Db) {}

  private map(r: Row): CustomProviderRecord {
    let models: CustomModelSpec[] = []
    try {
      models = (JSON.parse(r.config as string) as { models?: CustomModelSpec[] }).models ?? []
    } catch {
      models = []
    }
    return {
      id: r.id as string,
      name: r.name as string,
      baseUrl: r.base_url as string,
      locality: r.locality as 'local' | 'cloud',
      enabled: r.enabled === 1,
      models,
      createdAt: r.created_at as number
    }
  }

  list(): CustomProviderRecord[] {
    return (this.db.prepare('SELECT * FROM model_providers ORDER BY created_at').all() as Row[]).map((r) => this.map(r))
  }

  get(id: string): CustomProviderRecord {
    const r = this.db.prepare('SELECT * FROM model_providers WHERE id = ?').get(id) as Row | undefined
    if (!r) throw new NotFoundError('Sağlayıcı bulunamadı')
    return this.map(r)
  }

  save(p: Omit<CustomProviderRecord, 'createdAt' | 'id'> & { id?: string }): CustomProviderRecord {
    const id = p.id ?? `custom:${randomUUID()}`
    const config = JSON.stringify({ models: p.models })
    const exists = this.db.prepare('SELECT 1 FROM model_providers WHERE id = ?').get(id)
    if (exists) {
      this.db
        .prepare('UPDATE model_providers SET name = ?, base_url = ?, locality = ?, enabled = ?, config = ? WHERE id = ?')
        .run(p.name, p.baseUrl, p.locality, p.enabled ? 1 : 0, config, id)
    } else {
      this.db
        .prepare("INSERT INTO model_providers (id, kind, name, base_url, locality, enabled, config, created_at) VALUES (?, 'custom', ?, ?, ?, ?, ?, ?)")
        .run(id, p.name, p.baseUrl, p.locality, p.enabled ? 1 : 0, config, Date.now())
    }
    return this.get(id)
  }

  remove(id: string): void {
    this.db.prepare('DELETE FROM model_providers WHERE id = ?').run(id)
  }
}

// ---------- Proje hafızası ----------
const toMemory = (r: Row): MemoryItem => ({
  id: r.id as string,
  projectId: r.project_id as string,
  kind: r.kind as MemoryItem['kind'],
  content: r.content as string,
  source: r.source as MemoryItem['source'],
  sessionId: (r.session_id as string | null) ?? null,
  createdAt: r.created_at as number,
  updatedAt: r.updated_at as number
})

export class MemoryRepo {
  constructor(private readonly db: Db) {}

  list(projectId: string, kinds?: MemoryItem['kind'][]): MemoryItem[] {
    const rows = this.db.prepare('SELECT * FROM project_memory WHERE project_id = ? ORDER BY updated_at DESC').all(projectId) as Row[]
    const all = rows.map(toMemory)
    return kinds ? all.filter((m) => kinds.includes(m.kind)) : all
  }

  get(id: string): MemoryItem {
    const r = this.db.prepare('SELECT * FROM project_memory WHERE id = ?').get(id) as Row | undefined
    if (!r) throw new NotFoundError('Hafıza kaydı bulunamadı')
    return toMemory(r)
  }

  add(m: { projectId: string; kind: MemoryItem['kind']; content: string; source: MemoryItem['source']; sessionId?: string | null }): MemoryItem {
    const id = randomUUID()
    const now = Date.now()
    this.db
      .prepare('INSERT INTO project_memory (id, project_id, kind, content, source, session_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run(id, m.projectId, m.kind, m.content, m.source, m.sessionId ?? null, now, now)
    return this.get(id)
  }

  update(id: string, content: string): MemoryItem {
    this.get(id)
    this.db.prepare('UPDATE project_memory SET content = ?, updated_at = ? WHERE id = ?').run(content, Date.now(), id)
    return this.get(id)
  }

  remove(id: string): void {
    this.db.prepare('DELETE FROM project_memory WHERE id = ?').run(id)
  }
}

// ---------- MCP sunucuları ----------
export type McpServerRecord = Omit<McpServerConfig, 'secretKeys'>

const toMcp = (r: Row): McpServerRecord => {
  let args: string[] = []
  try {
    args = JSON.parse(r.args as string) as string[]
  } catch {
    args = []
  }
  return {
    id: r.id as string,
    name: r.name as string,
    transport: r.transport as McpServerRecord['transport'],
    command: (r.command as string | null) ?? null,
    args,
    url: (r.url as string | null) ?? null,
    enabled: r.enabled === 1,
    createdAt: r.created_at as number
  }
}

export class McpServerRepo {
  constructor(private readonly db: Db) {}

  list(): McpServerRecord[] {
    return (this.db.prepare('SELECT * FROM mcp_servers ORDER BY created_at').all() as Row[]).map(toMcp)
  }

  get(id: string): McpServerRecord {
    const r = this.db.prepare('SELECT * FROM mcp_servers WHERE id = ?').get(id) as Row | undefined
    if (!r) throw new NotFoundError('MCP sunucusu bulunamadı')
    return toMcp(r)
  }

  save(s: Omit<McpServerRecord, 'id' | 'createdAt'> & { id?: string }): McpServerRecord {
    const id = s.id ?? randomUUID()
    const exists = this.db.prepare('SELECT 1 FROM mcp_servers WHERE id = ?').get(id)
    const dup = this.db.prepare('SELECT id FROM mcp_servers WHERE lower(name) = lower(?) AND id != ?').get(s.name, id)
    if (dup) throw new Error(`Bu adla bir MCP sunucusu zaten var: ${s.name}`)
    if (exists) {
      this.db
        .prepare('UPDATE mcp_servers SET name = ?, transport = ?, command = ?, args = ?, url = ?, enabled = ? WHERE id = ?')
        .run(s.name, s.transport, s.command, JSON.stringify(s.args), s.url, s.enabled ? 1 : 0, id)
    } else {
      this.db
        .prepare('INSERT INTO mcp_servers (id, name, transport, command, args, url, enabled, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
        .run(id, s.name, s.transport, s.command, JSON.stringify(s.args), s.url, s.enabled ? 1 : 0, Date.now())
    }
    return this.get(id)
  }

  remove(id: string): void {
    this.db.prepare('DELETE FROM mcp_servers WHERE id = ?').run(id)
  }
}

export function permissionHistory(db: Db, limit: number): PermissionHistoryItem[] {
  return (
    db
      .prepare(
        `SELECT t.id, t.tool, t.args, t.status, t.decision, t.created_at, s.title AS session_title, COALESCE(p.name, '') AS project_name
         FROM tool_calls t JOIN sessions s ON s.id = t.session_id LEFT JOIN projects p ON p.id = s.project_id
         WHERE t.decision IS NOT NULL OR t.status = 'denied'
         ORDER BY t.created_at DESC LIMIT ?`
      )
      .all(limit) as Row[]
  ).map((r) => ({
    id: r.id as string,
    tool: r.tool as string,
    args: r.args as string,
    status: r.status as ToolStatus,
    decision: (r.decision as string | null) ?? null,
    createdAt: r.created_at as number,
    sessionTitle: r.session_title as string,
    projectName: r.project_name as string
  }))
}

export interface Repos {
  projects: ProjectRepo
  sessions: SessionRepo
  messages: MessageRepo
  kv: KeyValueRepo
  toolCalls: ToolCallRepo
  fileChanges: FileChangeRepo
  rules: PermissionRuleRepo
  checkpoints: CheckpointRepo
  customProviders: CustomProviderRepo
  memory: MemoryRepo
  mcpServers: McpServerRepo
  agents: AgentRepo
  orchestrations: OrchestrationRepo
  routing: RoutingDecisionRepo
  modes: ModeRepo
  agentEvents: AgentEventRepo
  usage: UsageRepo
  pricing: PricingRepo
  budgets: BudgetRepo
  contextCache: ContextCache
  responseCache: ResponseCache
  commands: CommandLogRepo
  history(limit: number): PermissionHistoryItem[]
}

export function createRepos(db: Db): Repos {
  return {
    projects: new ProjectRepo(db),
    sessions: new SessionRepo(db),
    messages: new MessageRepo(db),
    kv: new KeyValueRepo(db),
    toolCalls: new ToolCallRepo(db),
    fileChanges: new FileChangeRepo(db),
    rules: new PermissionRuleRepo(db),
    checkpoints: new CheckpointRepo(db),
    customProviders: new CustomProviderRepo(db),
    memory: new MemoryRepo(db),
    mcpServers: new McpServerRepo(db),
    agents: new AgentRepo(db),
    orchestrations: new OrchestrationRepo(db),
    routing: new RoutingDecisionRepo(db),
    modes: new ModeRepo(db),
    agentEvents: new AgentEventRepo(db),
    usage: new UsageRepo(db),
    pricing: new PricingRepo(db),
    budgets: new BudgetRepo(db),
    contextCache: new ContextCache(db),
    responseCache: new ResponseCache(db),
    commands: new CommandLogRepo(db),
    history: (limit) => permissionHistory(db, limit)
  }
}
