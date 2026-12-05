// Proje Hafızası paneli (T4) için main tarafı köprü. Electron'a bağımlı değildir (testlerde doğrudan kullanılır).
//
// Çekirdeğe (src/main/projectMemory) yalnızca public API üzerinden erişir ve çekirdek dosyalarını değiştirmez:
//   - kayıt düzenlemeleri, öneri onay/red ve çekirdek geçmişinin geri alınması → ProjectMemory API'si
//   - talimat/hafıza dosyalarının ham düzenlemesi (çekirdekte karşılığı yok) → bu modülün kendi düzenleme günlüğü
//     (uygulama veri klasöründe; proje klasörüne yazılmaz) ve geri alma desteği
// Kritik değişiklikler `confirmed: true` olmadan uygulanmaz (PM_CONFIRM_REQUIRED); UI onay diyaloğu gösterir.
import { createHash, randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import {
  CRITICAL_CHANGE_RULES,
  MEDIUM_CHANGE_RULES,
  MEMORY_KINDS,
  containsSecret,
  parseDocument,
  sanitizeInstructionText,
  type ChangeResult,
  type Conflict,
  type MemoryChange,
  type MemoryKind,
  type Proposal,
  type ProjectMemory,
  type StaleFinding
} from '../projectMemory'
import { resolveWithinRoot } from '../security/paths'
import { mt } from '../agent/orchestrator/i18n'
import type { ProjectMemoryMode } from '@shared/types'
import {
  PM_CONFIRM_REQUIRED,
  PM_READ_ONLY,
  PM_STALE_BASE,
  type PMActionResult,
  type PMChange,
  type PMChangesPreview,
  type PMConflict,
  type PMFileContent,
  type PMFileDiff,
  type PMFilePreview,
  type PMHistoryDetail,
  type PMHistoryItem,
  type PMKind,
  type PMOverview,
  type PMProposal,
  type PMRisk,
  type PMStale
} from '@shared/project-memory-types'
import { lineDelta } from '@shared/project-memory-view'

// Paylaşılan tiplerin çekirdekle aynı kümeyi tanımladığı derleme anında denetlenir
const _kindsMatch: readonly PMKind[] = MEMORY_KINDS
const _changeMatch = (c: PMChange): MemoryChange => c
const _changeMatchBack = (c: MemoryChange): PMChange => c
void _kindsMatch
void _changeMatch
void _changeMatchBack

const MAX_EDIT_BYTES = 512 * 1024
const MAX_EDIT_RECORDS = 100
const STATE_PREFIX = '.codepartner/.state'

export interface ProjectMemoryPanelDeps {
  /** Projenin ProjectMemory örneği (hafıza kapalıysa null) — ajanla aynı örnek kullanılmalı */
  memoryFor(root: string): ProjectMemory | null
  /** Ayarlardaki mod (hafıza kapalıyken de gösterilir) */
  mode(): ProjectMemoryMode
  /** Ham düzenleme günlüğü klasörü (null: yalnızca bellek) */
  editLogDir: string | null
  now?: () => Date
}

interface EditRecord {
  id: string
  at: string
  path: string
  reason: string
  before: string | null
  after: string | null
  beforeHash: string | null
  afterHash: string | null
  undoOf?: string
  undoneBy?: string
}

interface Target {
  path: string
  role: 'instruction' | 'memory'
  kind: MemoryKind | null
  instructionRole: string | null
}

export class PanelError extends Error {
  constructor(
    readonly code: string,
    message: string
  ) {
    super(message)
  }
}

const sha = (s: string | null): string | null => (s === null ? null : createHash('sha256').update(s, 'utf8').digest('hex'))

function readText(abs: string): string | null {
  try {
    return readFileSync(abs, 'utf8')
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw e
  }
}

function atomicWrite(abs: string, content: string): void {
  mkdirSync(path.dirname(abs), { recursive: true })
  const tmp = `${abs}.cp-${randomBytes(4).toString('hex')}.tmp`
  writeFileSync(tmp, content, 'utf8')
  try {
    renameSync(tmp, abs)
  } catch (e) {
    rmSync(tmp, { force: true })
    throw e
  }
}

const toPosix = (p: string): string => p.split(path.sep).join('/')

function mapResult(r: ChangeResult): PMActionResult {
  return { status: r.status, risk: r.risk, changeId: r.changeId ?? null, proposalId: r.proposalId ?? null, warnings: r.warnings, errors: r.errors }
}

function mapProposal(p: Proposal): PMProposal {
  return {
    id: p.id,
    createdAt: p.createdAt,
    status: p.status,
    changes: p.changes,
    reason: p.meta.reason ?? '',
    actor: p.meta.actor ?? 'agent',
    risk: p.risk,
    preview: p.preview,
    mergeSuggestion: p.mergeSuggestion ?? null,
    warnings: p.warnings,
    errors: p.errors ?? []
  }
}

function mapConflict(c: Conflict): PMConflict {
  return {
    type: c.type,
    topic: c.topic,
    message: c.message,
    sides: c.sides.map((s) => ({ value: s.value, source: s.source, text: s.text, ...(s.id ? { id: s.id } : {}) })),
    winner: c.winner ? { value: c.winner.value, source: c.winner.source } : null
  }
}

function mapStale(s: StaleFinding): PMStale {
  return { reason: s.reason, source: s.source, text: s.text, detail: s.detail, ...(s.id ? { id: s.id } : {}), ...(s.kind ? { kind: s.kind } : {}) }
}

const ORDER = { low: 0, medium: 1, critical: 2 } as const
class Risk {
  level: PMRisk['level'] = 'low'
  readonly reasons: string[] = []
  raise(level: PMRisk['level'], reason: string): void {
    if (ORDER[level] > ORDER[this.level]) this.level = level
    if (!this.reasons.includes(reason)) this.reasons.push(reason)
  }
  result(): PMRisk {
    return { level: this.level, reasons: [...this.reasons] }
  }
}

export class ProjectMemoryPanel {
  private readonly memLogs = new Map<string, EditRecord[]>()

  constructor(private readonly d: ProjectMemoryPanelDeps) {}

  private now(): Date {
    return this.d.now ? this.d.now() : new Date()
  }

  private mem(root: string): ProjectMemory {
    const m = this.d.memoryFor(root)
    if (!m) throw new PanelError(PM_READ_ONLY, mt('mm2.pmPanel.disabled'))
    return m
  }

  private writable(root: string): ProjectMemory {
    const m = this.mem(root)
    if (m.mode === 'read_only') throw new PanelError(PM_READ_ONLY, mt('mm2.pmPanel.readOnly'))
    return m
  }

  // ------------------------------------------------------------ genel görünüm

  overview(root: string): PMOverview {
    const mode = this.d.mode()
    const m = this.d.memoryFor(root)
    const empty: PMOverview = {
      enabled: false,
      mode,
      root,
      instructions: [],
      instructionWarnings: [],
      duplicates: 0,
      documents: [],
      proposals: [],
      history: [],
      conflicts: [],
      stale: [],
      external: [],
      rules: { critical: [...CRITICAL_CHANGE_RULES], medium: [...MEDIUM_CHANGE_RULES] }
    }
    if (!m) return empty
    const warnings: string[] = []
    const safe = <T>(label: string, fn: () => T, fallback: T): T => {
      try {
        return fn()
      } catch (e) {
        warnings.push(`${label}: ${e instanceof Error ? e.message : String(e)}`)
        return fallback
      }
    }
    const bundle = safe(mt('mm2.pmPanel.label.discovery'), () => m.instructions({ includeContext: true }), null)
    const analysis = safe(mt('mm2.pmPanel.label.analysis'), () => m.analyze(), { conflicts: [], stale: [] })
    const conflicts = [...analysis.conflicts, ...(bundle?.conflicts ?? [])]
    const seen = new Set<string>()
    return {
      ...empty,
      enabled: true,
      mode: m.mode,
      root: m.root,
      instructions: (bundle?.sources ?? []).map((s) => ({
        path: s.path,
        role: s.role,
        priority: s.priority,
        size: s.size,
        mtimeMs: s.mtimeMs,
        truncated: s.truncated,
        aliasOf: s.aliasOf ?? null,
        injections: s.injections.filter((f) => f.type !== 'hidden-content').map((f) => ({ type: f.type, line: f.line, excerpt: f.excerpt })),
        secretsRedacted: s.secretsRedacted
      })),
      instructionWarnings: [...(bundle?.warnings ?? []), ...warnings],
      duplicates: bundle?.duplicates.length ?? 0,
      documents: safe(
        mt('mm2.pmPanel.label.documents'),
        () =>
          MEMORY_KINDS.map((k) => {
            const v = m.read(k)
            return { kind: v.kind, path: v.path, exists: v.exists, mapped: v.mapped, managed: v.managed, malformed: v.malformed, freeText: v.freeText, entries: v.entries, externalChange: v.externalChange }
          }),
        []
      ),
      proposals: safe(mt('mm2.pmPanel.label.proposals'), () => m.listProposals().filter((p) => p.status === 'pending' || p.status === 'conflict').map(mapProposal), []),
      history: safe(mt('mm2.pmPanel.label.history'), () => this.history(m), []),
      conflicts: conflicts
        .filter((c) => {
          const k = `${c.topic}|${c.message}`
          if (seen.has(k)) return false
          seen.add(k)
          return true
        })
        .map(mapConflict),
      stale: analysis.stale.map(mapStale),
      external: safe(mt('mm2.pmPanel.label.external'), () => m.checkExternalChanges(), [])
    }
  }

  private history(m: ProjectMemory): PMHistoryItem[] {
    const core: PMHistoryItem[] = m.history(100).map((h) => ({
      id: h.id,
      origin: 'memory',
      at: h.at,
      reason: h.reason,
      actor: h.actor,
      paths: h.paths,
      undoOf: h.undoOf ?? null,
      undoneBy: h.undoneBy ?? null
    }))
    const edits: PMHistoryItem[] = this.loadLog(m.root).map((r) => ({
      id: r.id,
      origin: 'editor',
      at: r.at,
      reason: r.reason,
      actor: 'user',
      paths: [r.path],
      undoOf: r.undoOf ?? null,
      undoneBy: r.undoneBy ?? null
    }))
    return [...core, ...edits].sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0))
  }

  // ------------------------------------------------------------ hedef dosyalar

  /** Panelden okunabilen/düzenlenebilen dosyalar: keşfedilen talimat/bağlam dosyaları + hafıza belgeleri */
  private resolveTarget(m: ProjectMemory, rel: string): Target {
    const abs = resolveWithinRoot(m.root, rel)
    const norm = toPosix(path.relative(m.root, abs))
    if (!norm || norm.startsWith('..')) throw new PanelError('INVALID_INPUT', mt('mm2.pmPanel.invalidPath'))
    if (norm.toLowerCase().startsWith(STATE_PREFIX)) throw new PanelError('INVALID_INPUT', mt('mm2.pmPanel.stateFiles'))
    const key = norm.toLowerCase()
    for (const k of MEMORY_KINDS) {
      const loc = m.locate(k)
      if (loc.path.toLowerCase() === key) return { path: loc.path, role: 'memory', kind: k, instructionRole: null }
    }
    const src = m.instructions({ includeContext: true }).sources.find((s) => s.path.toLowerCase() === key)
    if (src) return { path: src.path, role: 'instruction', kind: null, instructionRole: src.role }
    throw new PanelError('INVALID_INPUT', mt('mm2.pmPanel.notEditable', { path: norm }))
  }

  readFile(root: string, rel: string): PMFileContent {
    const m = this.mem(root)
    const t = this.resolveTarget(m, rel)
    const raw = readText(resolveWithinRoot(m.root, t.path))
    if (raw !== null && Buffer.byteLength(raw) > MAX_EDIT_BYTES) throw new PanelError('INVALID_INPUT', mt('mm2.pmPanel.tooLargeToOpen', { path: t.path }))
    return { path: t.path, content: raw ?? '', hash: sha(raw), exists: raw !== null, role: t.role, memoryKind: t.kind }
  }

  /** Ham düzenlemenin risk değerlendirmesi (main tarafında da uygulanır; UI yalnızca gösterir) */
  private assessRaw(t: Target, before: string | null, after: string): PMRisk {
    const risk = new Risk()
    if (t.role === 'memory' && t.kind) {
      const b = parseDocument(t.kind, before)
      const a = parseDocument(t.kind, after)
      if (a.malformed) risk.raise('critical', mt('mm2.pmPanel.risk.malformed'))
      if (b.blockBody !== null && a.blockBody === null) {
        risk.raise('critical', mt('mm2.pmPanel.risk.blockRemoved'))
      } else if (b.blockBody !== null && a.blockBody !== null && b.blockBody !== a.blockBody) {
        const next = new Map(a.model.entries.map((e) => [e.id, e]))
        const removed = b.model.entries.filter((e) => !next.has(e.id))
        if (removed.length) risk.raise('critical', mt('mm2.pmPanel.risk.entriesRemoved', { n: removed.length }))
        const changedVerified = b.model.entries.filter((e) => {
          const n = next.get(e.id)
          return e.status === 'verified' && n && (n.text !== e.text || n.status !== e.status || n.source !== e.source)
        })
        if (changedVerified.length) risk.raise('critical', mt('mm2.pmPanel.risk.verifiedChanged', { n: changedVerified.length }))
        risk.raise('medium', mt('mm2.pmPanel.risk.blockEdited'))
      }
    } else if (t.instructionRole !== 'context') {
      if (before !== null && before.trim() && !after.trim()) risk.raise('critical', mt('mm2.pmPanel.risk.allDeleted'))
      else if (before) {
        const total = before.replace(/\r\n?/g, '\n').split('\n').filter((l) => l.trim()).length
        const { removed } = lineDelta(before, after)
        if (total >= 6 && removed > Math.max(10, Math.floor(total / 2))) risk.raise('critical', mt('mm2.pmPanel.risk.mostDeleted', { removed, total }))
      }
    }
    const serious = (s: string | null): number => (s ? sanitizeInstructionText(s).findings.filter((f) => f.type !== 'hidden-content').length : 0)
    if (serious(after) > serious(before)) risk.raise('critical', mt('mm2.pmPanel.risk.injection'))
    if (containsSecret(after) && !(before !== null && containsSecret(before))) risk.raise('critical', mt('mm2.pmPanel.risk.secret'))
    return risk.result()
  }

  previewFile(root: string, rel: string, content: string): PMFilePreview {
    const m = this.mem(root)
    const t = this.resolveTarget(m, rel)
    const before = readText(resolveWithinRoot(m.root, t.path))
    return { path: t.path, risk: this.assessRaw(t, before, content), before, after: content, noop: before === content }
  }

  writeFile(root: string, rel: string, content: string, opts: { baseHash?: string | null; confirmed?: boolean; reason?: string } = {}): PMActionResult {
    const m = this.writable(root)
    const t = this.resolveTarget(m, rel)
    if (Buffer.byteLength(content) > MAX_EDIT_BYTES) throw new PanelError('INVALID_INPUT', mt('mm2.pmPanel.contentTooLarge'))
    const abs = resolveWithinRoot(m.root, t.path)
    const before = readText(abs)
    if (opts.baseHash !== undefined && sha(before) !== opts.baseHash) {
      throw new PanelError(PM_STALE_BASE, mt('mm2.pmPanel.staleBase', { path: t.path }))
    }
    const risk = this.assessRaw(t, before, content)
    if (before === content) return { status: 'noop', risk, changeId: null, proposalId: null, warnings: [], errors: [] }
    if (risk.level === 'critical' && !opts.confirmed) throw new PanelError(PM_CONFIRM_REQUIRED, mt('mm2.pmPanel.criticalConfirm', { why: risk.reasons.join('; ') }))
    atomicWrite(abs, content)
    const rec = this.appendLog(m.root, { path: t.path, reason: opts.reason ?? `${t.path} elle düzenlendi`, before, after: content })
    // Kullanıcının bilinçli düzenlemesi yeni temel kabul edilir (sonraki ajan yazımları "dış değişiklik" sanmasın)
    m.acceptExternal(t.path)
    return { status: 'applied', risk, changeId: rec.id, proposalId: null, warnings: [], errors: [] }
  }

  // ------------------------------------------------------------ kayıt düzenleme ve öneriler

  previewChanges(root: string, changes: PMChange[]): PMChangesPreview {
    const m = this.mem(root)
    const p = m.preview(changes)
    return {
      risk: p.risk,
      decision: p.decision,
      files: p.files.filter((f) => !f.noop).map((f) => ({ path: f.path, before: f.before, after: f.after })),
      warnings: p.warnings,
      errors: p.errors
    }
  }

  /**
   * Kullanıcının panelden yaptığı kayıt değişikliği. Kullanıcı bu işlemin onaylayıcısıdır: moda göre kuyruğa düşse
   * bile hemen onaylanır. Kritik değişiklikler `confirmed` olmadan uygulanmaz.
   */
  applyChanges(root: string, changes: PMChange[], opts: { reason?: string; confirmed?: boolean } = {}): PMActionResult {
    const m = this.writable(root)
    const p = m.preview(changes)
    if (p.errors.length) return { status: 'blocked', risk: p.risk, changeId: null, proposalId: null, warnings: p.warnings, errors: p.errors }
    if (p.risk.level === 'critical' && !opts.confirmed) throw new PanelError(PM_CONFIRM_REQUIRED, mt('mm2.pmPanel.criticalConfirm', { why: p.risk.reasons.join('; ') }))
    const r = m.propose(changes, { actor: 'user', reason: opts.reason ?? 'Panelden düzenleme' })
    if (r.status === 'queued' && r.proposalId) return mapResult(m.approve(r.proposalId, { actor: 'user' }))
    return mapResult(r)
  }

  approve(root: string, id: string, opts: { force?: boolean; confirmed?: boolean } = {}): PMActionResult {
    const m = this.writable(root)
    const prop = m.getProposal(id)
    if (!prop) throw new PanelError('NOT_FOUND', mt('mm2.pmPanel.proposalNotFound'))
    // prop.risk, çekirdekte diskteki güncel duruma göre yeniden hesaplanır (saklanan değer yalnızca yükseltebilir)
    if ((prop.risk.level === 'critical' || opts.force) && !opts.confirmed) {
      const why = opts.force ? mt('mm2.pmPanel.mergedApplied') : prop.risk.reasons.join('; ')
      throw new PanelError(PM_CONFIRM_REQUIRED, mt('mm2.pmPanel.criticalConfirm', { why }))
    }
    return mapResult(m.approve(id, { actor: 'user', ...(opts.force ? { force: true } : {}) }))
  }

  reject(root: string, id: string): boolean {
    return this.writable(root).reject(id)
  }

  /** Öneriyi düzenleyip uygular: düzenlenmiş değişiklikler kullanıcı adına uygulanır, özgün öneri reddedilir */
  editProposal(root: string, id: string, changes: PMChange[], opts: { confirmed?: boolean } = {}): PMActionResult {
    const m = this.writable(root)
    const prop = m.getProposal(id)
    if (!prop || (prop.status !== 'pending' && prop.status !== 'conflict')) throw new PanelError('NOT_FOUND', mt('mm2.pmPanel.proposalGone'))
    if (!changes.length) {
      m.reject(id)
      return { status: 'noop', risk: { level: 'low', reasons: [] }, changeId: null, proposalId: id, warnings: [mt('mm2.pmPanel.allRemoved')], errors: [] }
    }
    const r = this.applyChanges(root, changes, { reason: `${prop.meta.reason ?? 'Öneri'} (kullanıcı düzenledi)`, ...(opts.confirmed ? { confirmed: true } : {}) })
    if (r.status === 'applied' || r.status === 'noop') m.reject(id)
    return { ...r, proposalId: id }
  }

  // ------------------------------------------------------------ geçmiş ve geri alma

  historyDetail(root: string, id: string): PMHistoryDetail {
    const m = this.mem(root)
    if (id.startsWith('u-')) {
      const r = this.loadLog(m.root).find((x) => x.id === id)
      if (!r) throw new PanelError('NOT_FOUND', mt('mm2.pmPanel.historyNotFound'))
      return { id: r.id, origin: 'editor', at: r.at, reason: r.reason, actor: 'user', paths: [r.path], undoOf: r.undoOf ?? null, undoneBy: r.undoneBy ?? null, files: [{ path: r.path, before: r.before, after: r.after }] }
    }
    const r = m.getChange(id)
    if (!r) throw new PanelError('NOT_FOUND', mt('mm2.pmPanel.historyNotFound'))
    return {
      id: r.id,
      origin: 'memory',
      at: r.at,
      reason: r.reason,
      actor: r.actor,
      paths: r.files.map((f) => f.path),
      undoOf: r.undoOf ?? null,
      undoneBy: r.undoneBy ?? null,
      files: r.files.map((f) => ({ path: f.path, before: f.before, after: f.after }))
    }
  }

  /** Geri alma; dosya sonradan değiştiyse status=conflict döner (force ile zorlanabilir) */
  undo(root: string, id: string, opts: { force?: boolean; confirmed?: boolean } = {}): PMActionResult {
    const m = this.writable(root)
    // Geri alma her zaman kritiktir: kullanıcı, gerçek kayıttan üretilen farkı gördükten sonra onaylamalıdır
    if (!opts.confirmed) {
      const paths = id.startsWith('u-') ? (this.loadLog(m.root).find((x) => x.id === id)?.path ?? '') : (m.getChange(id)?.files.map((f) => f.path).join(', ') ?? '')
      if (!paths) throw new PanelError('NOT_FOUND', mt('mm2.pmPanel.historyNotFound'))
      throw new PanelError(PM_CONFIRM_REQUIRED, mt('mm2.pmPanel.undoConfirm', { paths }))
    }
    if (!id.startsWith('u-')) return mapResult(m.undo(id, { actor: 'user', ...(opts.force ? { force: true } : {}) }))
    const log = this.loadLog(m.root)
    const rec = log.find((x) => x.id === id)
    const risk: PMRisk = { level: 'critical', reasons: [mt('mm2.pmPanel.undoReason')] }
    const res = (status: PMActionResult['status'], errors: string[] = [], changeId: string | null = null): PMActionResult => ({ status, risk, changeId, proposalId: null, warnings: [], errors })
    if (!rec) return res('blocked', [mt('mm2.pmPanel.historyNotFound')])
    if (rec.undoneBy) return res('blocked', [mt('mm2.pmPanel.alreadyUndone', { id: rec.undoneBy })])
    // Günlük kaydındaki yol da panelin düzenleyebileceği hedeflerle sınırlıdır
    const abs = resolveWithinRoot(m.root, this.resolveTarget(m, rec.path).path)
    const cur = readText(abs)
    if (sha(cur) !== rec.afterHash && !opts.force) return res('conflict', [mt('mm2.pmPanel.changedSince', { path: rec.path })])
    if (rec.before === null) rmSync(abs, { force: true })
    else atomicWrite(abs, rec.before)
    const undoRec = this.appendLog(m.root, { path: rec.path, reason: `Geri alma: ${rec.reason}`, before: cur, after: rec.before, undoOf: rec.id })
    this.updateLog(m.root, (l) => l.map((x) => (x.id === rec.id ? { ...x, undoneBy: undoRec.id } : x)))
    m.acceptExternal(rec.path)
    return res('applied', [], undoRec.id)
  }

  // ------------------------------------------------------------ dış değişiklikler

  /** CodePartner'ın son yazdığı içerik ile diskteki güncel içerik */
  externalDiff(root: string, rel: string): PMFileDiff {
    const m = this.mem(root)
    const t = this.resolveTarget(m, rel)
    const current = readText(resolveWithinRoot(m.root, t.path))
    let known: string | null = null
    for (const h of m.history(200)) {
      if (!h.paths.includes(t.path)) continue
      const rec = m.getChange(h.id)
      const f = rec?.files.find((x) => x.path === t.path)
      if (f) {
        known = f.after
        break
      }
    }
    return { path: t.path, before: known, after: current }
  }

  acceptExternal(root: string, rel: string): boolean {
    const m = this.writable(root)
    return m.acceptExternal(this.resolveTarget(m, rel).path)
  }

  // ------------------------------------------------------------ ham düzenleme günlüğü

  private logFile(root: string): string | null {
    if (!this.d.editLogDir) return null
    return path.join(this.d.editLogDir, `${createHash('sha256').update(root.toLowerCase()).digest('hex').slice(0, 24)}.json`)
  }

  private loadLog(root: string): EditRecord[] {
    const file = this.logFile(root)
    if (!file) return this.memLogs.get(root) ?? []
    if (!existsSync(file)) return []
    try {
      const parsed = JSON.parse(readFileSync(file, 'utf8')) as { records?: EditRecord[] }
      return Array.isArray(parsed.records) ? parsed.records : []
    } catch {
      return []
    }
  }

  private updateLog(root: string, fn: (l: EditRecord[]) => EditRecord[]): void {
    const next = fn(this.loadLog(root)).slice(-MAX_EDIT_RECORDS)
    const file = this.logFile(root)
    if (!file) this.memLogs.set(root, next)
    else atomicWrite(file, JSON.stringify({ version: 1, root, records: next }))
  }

  private appendLog(root: string, r: { path: string; reason: string; before: string | null; after: string | null; undoOf?: string }): EditRecord {
    const now = this.now()
    const rec: EditRecord = {
      id: `u-${now.getTime().toString(36)}-${randomBytes(3).toString('hex')}`,
      at: now.toISOString(),
      path: r.path,
      reason: r.reason,
      before: r.before,
      after: r.after,
      beforeHash: sha(r.before),
      afterHash: sha(r.after),
      ...(r.undoOf ? { undoOf: r.undoOf } : {})
    }
    this.updateLog(root, (l) => [...l, rec])
    return rec
  }
}
