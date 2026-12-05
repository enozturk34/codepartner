// ProjectMemory: .codepartner/ deposu, öneri kuyruğu, değişiklik geçmişi ve geri alma.
//
// Disk düzeni (yalnızca gerektiğinde oluşturulur):
//   .codepartner/MEMORY.md, ARCHITECTURE.md, …        → depoya girer (deterministik Markdown)
//   .codepartner/.gitignore                           → ".state/" (yerel durum depoya girmez)
//   .codepartner/.state/state.json                    → son bilinen hash/mtime (dış değişiklik tespiti)
//   .codepartner/.state/proposals.json                → öneri kuyruğu
//   .codepartner/.state/history/index.json + <id>.json → geçmiş ve geri alma anlık görüntüleri
//
// Aynı amaçlı mevcut belge varsa (ör. docs/ARCHITECTURE.md) yeni dosya açılmaz; o belgenin sonuna
// yönetilen blok eklenir ve kullanıcı içeriğine dokunulmaz.
import { randomBytes } from 'node:crypto'
import { realpathSync } from 'node:fs'
import path from 'node:path'
import { PathSecurityError, resolveWithinRoot } from '../security/paths'
import { detectConflicts, detectStale, type Conflict, type Statement, type StaleFinding } from './conflicts'
import {
  blockHash,
  cleanField,
  entryId,
  escapeMarkers,
  modelsEqual,
  normalizeText,
  parseDocument,
  renderDocument,
  type BlockModel
} from './document'
import { loadInstructions, mergeInstructions, type DiscoverOptions, type InstructionBundle } from './discovery'
import {
  atomicWriteFileSync,
  hasSymlinkSegment,
  readTextIfExists,
  readTextIfSmall,
  removeFileIfExists,
  resolveCaseInsensitive,
  sha256,
  stableStringify,
  statInfo
} from './fsutil'
import { decide, RiskBuilder } from './policy'
import { redactSecrets } from './secrets'
import { sanitizeInstructionText, UNTRUSTED_PREAMBLE, wrapUntrusted } from './sanitize'
import {
  DEFAULT_MEMORY_MODE,
  MEMORY_KINDS,
  MEMORY_MODES,
  type ChangeMeta,
  type ChangeResult,
  type ChangeStatus,
  type ExternalChange,
  type ExternalChangeReport,
  type FilePlan,
  type HistoryFile,
  type HistoryRecord,
  type HistorySummary,
  type MemoryChange,
  type MemoryEntry,
  type MemoryKind,
  type MemoryMode,
  type Proposal,
  type ProposalPreview,
  type ProposalStatus,
  type RiskAssessment
} from './types'

export const MEMORY_DIR = '.codepartner'
const STATE_DIR = `${MEMORY_DIR}/.state`
const STATE_FILE = `${STATE_DIR}/state.json`
const PROPOSALS_FILE = `${STATE_DIR}/proposals.json`
const HISTORY_DIR = `${STATE_DIR}/history`
const HISTORY_INDEX = `${HISTORY_DIR}/index.json`
const GITIGNORE = `${MEMORY_DIR}/.gitignore`
const GITIGNORE_CONTENT = '# CodePartner yerel durumu (geçmiş, öneri kuyruğu, hash kayıtları) depoya eklenmez\n.state/\n'

/** Aynı amaçlı mevcut belgeler (büyük/küçük harf duyarsız; ilk bulunan kullanılır) */
export const DOCUMENT_MAPPINGS: Record<MemoryKind, readonly string[]> = {
  MEMORY: [],
  ARCHITECTURE: ['ARCHITECTURE.md', 'docs/ARCHITECTURE.md'],
  DECISIONS: ['DECISIONS.md', 'docs/DECISIONS.md'],
  TASKS: ['TASKS.md', 'docs/TASKS.md'],
  KNOWN_ISSUES: ['KNOWN_ISSUES.md', 'docs/KNOWN_ISSUES.md', 'docs/known-issues.md'],
  LESSONS_LEARNED: ['LESSONS_LEARNED.md', 'docs/LESSONS_LEARNED.md', 'docs/lessons-learned.md'],
  HANDOFF: ['HANDOFF.md', 'docs/HANDOFF.md']
}

const MAX_ENTRY_CHARS = 2_000
const MAX_BLOCK_CHARS = 20_000
const MAX_FILE_BYTES = 512 * 1024
const BULK_THRESHOLD = 20
const FREE_TEXT_LOW_RISK: ReadonlySet<MemoryKind> = new Set(['HANDOFF', 'TASKS'])
const RESOLVED_PROPOSALS_KEPT = 200
/** Bekleyen (pending/conflict) öneri üst sınırı; aşılırsa en eskiler otomatik kapatılır */
const MAX_OPEN_PROPOSALS = 100
/** Yerel durum dosyaları (.state/*.json) için okuma sınırı */
const MAX_STATE_BYTES = 8 * 1024 * 1024

/** Geçmiş kaydı kimliği biçimi (genId('c', …)); dosyadan okunan her kimlik buna uymalı */
export const CHANGE_ID_RE = /^c-[a-z0-9]+-[a-f0-9]+$/
export const PROPOSAL_ID_RE = /^p-[a-z0-9]+-[a-f0-9]+$/

const KIND_FILE_RE = new RegExp(`^\\.codepartner/(${MEMORY_KINDS.join('|')})\\.md$`, 'i')

/**
 * Hafıza sisteminin yazabileceği tek yollar: `.codepartner/<TÜR>.md` ve aynı amaçlı eşlenmiş belgeler
 * (DOCUMENT_MAPPINGS). Geçmiş/durum kayıtları dosyadan okunduğu için kayıttaki her yol buna karşı denetlenir.
 */
export function isMemoryDocPath(rel: unknown): rel is string {
  if (typeof rel !== 'string' || !rel || rel.includes('\\') || rel.includes('\0')) return false
  if (rel.split('/').some((s) => s === '..' || s === '.' || s === '')) return false
  if (KIND_FILE_RE.test(rel)) return true
  const low = rel.toLowerCase()
  return MEMORY_KINDS.some((k) => DOCUMENT_MAPPINGS[k].some((m) => m.toLowerCase() === low))
}

export interface ProjectMemoryOptions {
  mode?: MemoryMode
  /** Test ve deterministik tarih için saat kaynağı */
  now?: () => Date
  /** Saklanacak en fazla geçmiş kaydı (varsayılan 200) */
  maxHistory?: number
  /** Gizli veri bulunursa: maskele (varsayılan) veya değişikliği reddet */
  secretPolicy?: 'redact' | 'reject'
  assumptionMaxAgeDays?: number
}

export interface DocumentLocation {
  kind: MemoryKind
  path: string
  exists: boolean
  /** .codepartner dışındaki mevcut kullanıcı belgesine eşlendi */
  mapped: boolean
}

export interface DocumentView extends DocumentLocation {
  entries: MemoryEntry[]
  freeText: string
  /** Yönetilen blok var mı */
  managed: boolean
  malformed: boolean
  hash: string | null
  externalChange: ExternalChange
}

export interface AnalysisResult {
  conflicts: Conflict[]
  stale: StaleFinding[]
}

export interface ContextResult {
  text: string
  instructions: InstructionBundle
  warnings: string[]
}

interface FileState {
  hash: string
  mtimeMs: number
  size: number
  blockHash: string | null
}

interface StateFile {
  version: 1
  files: Record<string, FileState>
}

interface PlanError {
  code: 'conflict' | 'invalid' | 'secret'
  message: string
}

interface Plan {
  files: FilePlan[]
  risk: RiskAssessment
  warnings: string[]
  errors: PlanError[]
}

export class MemoryError extends Error {
  constructor(
    readonly code: 'read-only' | 'not-found' | 'invalid',
    message: string
  ) {
    super(message)
  }
}

function genId(prefix: string, now: Date): string {
  return `${prefix}-${now.getTime().toString(36)}-${randomBytes(3).toString('hex')}`
}

function cloneModel(m: BlockModel): BlockModel {
  return { freeText: m.freeText, entries: m.entries.map((e) => ({ ...e })) }
}

const redactStr = <T>(v: T): T => (typeof v === 'string' ? (redactSecrets(v).text as T) : v)

/**
 * Diske yazılan yerel durum (öneri kuyruğu, geçmiş) için değişikliklerin maskelenmiş kopyası.
 * Planlama aynı maskelemeyi zaten uyguladığı için onayda üretilen içerik değişmez (yer tutucular yeniden maskelenmez).
 */
function redactChanges(changes: readonly MemoryChange[]): MemoryChange[] {
  const copy = JSON.parse(JSON.stringify(changes)) as MemoryChange[]
  for (const c of copy) {
    if (!c || typeof c !== 'object') continue
    if (c.type === 'add' && c.entry) {
      c.entry.text = redactStr(c.entry.text)
      if (c.entry.source !== undefined) c.entry.source = redactStr(c.entry.source)
      if (c.entry.topic !== undefined) c.entry.topic = redactStr(c.entry.topic)
    } else if (c.type === 'update' && c.patch) {
      if (c.patch.text !== undefined) c.patch.text = redactStr(c.patch.text)
      if (c.patch.source !== undefined) c.patch.source = redactStr(c.patch.source)
      if (c.patch.topic !== undefined) c.patch.topic = redactStr(c.patch.topic)
    } else if (c.type === 'replaceBlock') {
      c.content = redactStr(c.content)
      c.source = redactStr(c.source)
    }
  }
  return copy
}

/** Geçmiş/öneri meta verisi (görev metninden türetilen gerekçe dahil) maskelenerek saklanır */
function redactMeta(meta: ChangeMeta): ChangeMeta {
  return { ...meta, ...(meta.reason !== undefined ? { reason: redactStr(meta.reason) } : {}), ...(meta.actor !== undefined ? { actor: redactStr(meta.actor) } : {}) }
}

export class ProjectMemory {
  readonly root: string
  private _mode: MemoryMode
  private readonly now: () => Date
  private readonly maxHistory: number
  private readonly secretPolicy: 'redact' | 'reject'
  private readonly assumptionMaxAgeDays: number

  constructor(root: string, opts: ProjectMemoryOptions = {}) {
    this.root = realpathSync.native(root)
    this._mode = opts.mode ?? DEFAULT_MEMORY_MODE
    this.now = opts.now ?? (() => new Date())
    this.maxHistory = Math.max(1, opts.maxHistory ?? 200)
    this.secretPolicy = opts.secretPolicy ?? 'redact'
    this.assumptionMaxAgeDays = opts.assumptionMaxAgeDays ?? 30
  }

  // ---------------------------------------------------------------- mod

  get mode(): MemoryMode {
    return this._mode
  }

  setMode(mode: MemoryMode): void {
    if (!MEMORY_MODES.includes(mode)) throw new MemoryError('invalid', `Geçersiz mod: ${String(mode)}`)
    this._mode = mode
  }

  // ---------------------------------------------------------------- konumlar ve okuma

  private abs(rel: string): string {
    // Sembolik bağlantılı hafıza dosyası/klasörü reddedilir: aksi halde ör. .codepartner/.state → proje dışı veya
    // .codepartner/MEMORY.md → ../AGENTS.md bağlantısıyla dışarıya ya da kullanıcı talimat dosyasına yazılabilirdi.
    if (hasSymlinkSegment(this.root, rel)) throw new PathSecurityError(`Sembolik bağlantı/junction içeren hafıza yolu reddedildi: ${rel}`)
    return resolveWithinRoot(this.root, rel)
  }

  /** .codepartner/ altındaki yerel durum dosyaları için güvenli mutlak yol */
  private internalAbs(rel: string): string {
    if (!rel.startsWith(`${MEMORY_DIR}/`)) throw new PathSecurityError(`Hafıza dizini dışı yerel durum yolu: ${rel}`)
    return this.abs(rel)
  }

  /** Doğrulanmış yoldan boyut sınırlı okuma; yol reddedilirse veya dosya çok büyükse null */
  private safeRead(rel: string, maxBytes: number): string | null {
    try {
      return readTextIfSmall(this.abs(rel), maxBytes)
    } catch {
      return null
    }
  }

  private today(): string {
    // Yerel takvim günü (kullanıcının gördüğü tarih); UTC kullanılırsa gece yarısı civarında bir gün kayar
    const d = this.now()
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
  }

  locate(kind: MemoryKind): DocumentLocation {
    this.assertKind(kind)
    const own = resolveCaseInsensitive(this.root, `${MEMORY_DIR}/${kind}.md`)
    if (own) return { kind, path: own, exists: true, mapped: false }
    for (const cand of DOCUMENT_MAPPINGS[kind]) {
      const found = resolveCaseInsensitive(this.root, cand)
      if (found) return { kind, path: found, exists: true, mapped: true }
    }
    return { kind, path: `${MEMORY_DIR}/${kind}.md`, exists: false, mapped: false }
  }

  read(kind: MemoryKind): DocumentView {
    const loc = this.locate(kind)
    const raw = loc.exists ? this.safeRead(loc.path, MAX_FILE_BYTES) : null
    const doc = parseDocument(kind, raw)
    return {
      ...loc,
      entries: doc.model.entries,
      freeText: doc.model.freeText,
      managed: doc.blockBody !== null,
      malformed: doc.malformed,
      hash: raw === null ? null : sha256(raw),
      externalChange: this.externalState(loc.path, raw, blockHash(doc))
    }
  }

  readAll(): DocumentView[] {
    return MEMORY_KINDS.map((k) => this.read(k)).filter((d) => d.exists)
  }

  // ---------------------------------------------------------------- planlama

  private assertKind(kind: MemoryKind): void {
    if (!MEMORY_KINDS.includes(kind)) throw new MemoryError('invalid', `Geçersiz belge türü: ${String(kind)}`)
  }

  private prepareText(input: string, multiline: boolean, field: string, ctx: { risk: RiskBuilder; warnings: string[]; errors: PlanError[] }): string {
    if (typeof input !== 'string') {
      ctx.errors.push({ code: 'invalid', message: `${field} metin olmalı` })
      return ''
    }
    let text = multiline ? input.replace(/\r\n?/g, '\n').trim() : input.replace(/\s+/g, ' ').trim()
    const red = redactSecrets(text)
    if (red.findings.length) {
      const types = [...new Set(red.findings.map((f) => f.type))].join(', ')
      if (this.secretPolicy === 'reject') {
        ctx.errors.push({ code: 'secret', message: `${field} gizli veri içeriyor (${types}); yazılmadı` })
      } else {
        ctx.warnings.push(`${field}: ${red.findings.length} gizli veri maskelendi (${types})`)
        ctx.risk.raise('medium', 'Gizli veri maskelenerek yazılıyor')
      }
      text = red.text
    }
    const san = sanitizeInstructionText(text)
    const serious = san.findings.filter((f) => f.type !== 'hidden-content')
    if (serious.length) {
      ctx.risk.raise('critical', `Talimat benzeri yetki/izin talebi içeren metin (${[...new Set(serious.map((f) => f.type))].join(', ')})`)
      ctx.warnings.push(`${field}: şüpheli talimat ifadesi bulundu; onay gerekir`)
    }
    const max = multiline ? MAX_BLOCK_CHARS : MAX_ENTRY_CHARS
    if (text.length > max) {
      text = text.slice(0, max)
      ctx.warnings.push(`${field} ${max} karakterle sınırlandı`)
    }
    return multiline ? escapeMarkers(text) : cleanField(text)
  }

  private plan(changes: readonly MemoryChange[]): Plan {
    const risk = new RiskBuilder()
    const warnings: string[] = []
    const errors: PlanError[] = []
    const ctx = { risk, warnings, errors }
    if (!Array.isArray(changes) || changes.length === 0) {
      return { files: [], risk: risk.result(), warnings, errors: [{ code: 'invalid', message: 'Değişiklik listesi boş' }] }
    }
    if (changes.length > BULK_THRESHOLD) risk.raise('critical', `Toplu değişiklik (${changes.length} işlem)`)
    const byKind = new Map<MemoryKind, MemoryChange[]>()
    for (const c of changes) {
      if (!c || !MEMORY_KINDS.includes(c.kind)) {
        errors.push({ code: 'invalid', message: `Geçersiz belge türü: ${String(c?.kind)}` })
        continue
      }
      byKind.set(c.kind, [...(byKind.get(c.kind) ?? []), c])
    }
    const state = this.loadState()
    const files: FilePlan[] = []
    const today = this.today()

    for (const [kind, list] of byKind) {
      const loc = this.locate(kind)
      let abs: string
      try {
        abs = this.abs(loc.path)
      } catch (e) {
        errors.push({ code: 'invalid', message: `${loc.path}: ${(e as Error).message}` })
        continue
      }
      const size = loc.exists ? (statInfo(abs)?.size ?? 0) : 0
      if (size > MAX_FILE_BYTES) {
        errors.push({ code: 'invalid', message: `${loc.path} çok büyük; yazım reddedildi` })
        continue
      }
      const raw = loc.exists ? readTextIfExists(abs) : null
      if (raw !== null && Buffer.byteLength(raw) > MAX_FILE_BYTES) {
        errors.push({ code: 'invalid', message: `${loc.path} çok büyük; yazım reddedildi` })
        continue
      }
      const doc = parseDocument(kind, raw)
      if (doc.malformed) {
        errors.push({ code: 'conflict', message: `${loc.path}: yönetilen blok işaretleri bozuk (begin/end eşleşmiyor); elle düzeltilmeli` })
        continue
      }
      const ext = this.externalState(loc.path, raw, blockHash(doc))
      const model = cloneModel(doc.model)
      const label = (c: MemoryChange): string => `${kind}/${c.type}`

      for (const c of list) {
        switch (c.type) {
          case 'add': {
            if (!c.entry || typeof c.entry.text !== 'string') {
              errors.push({ code: 'invalid', message: `${label(c)}: kayıt metni eksik` })
              break
            }
            const text = this.prepareText(c.entry.text, false, `${kind} kaydı`, ctx)
            if (!text) {
              errors.push({ code: 'invalid', message: `${label(c)}: kayıt metni boş` })
              break
            }
            const source = this.prepareText(c.entry.source ?? '', false, `${kind} kaynağı`, ctx) || 'bilinmiyor'
            const id = entryId(kind, text)
            const norm = normalizeText(text)
            const status = c.entry.status ?? 'assumption'
            if (!['verified', 'assumption', 'deprecated'].includes(status)) {
              errors.push({ code: 'invalid', message: `${label(c)}: geçersiz durum ${String(status)}` })
              break
            }
            const existingIdx = model.entries.findIndex((e) => e.id === id || normalizeText(e.text) === norm)
            if (existingIdx >= 0) {
              const ex = model.entries[existingIdx]!
              // "Geçersiz" işaretlenmiş kayıt yeniden geçerli hale geldiyse (ör. düzelen test yeniden bozuldu) yeniden etkinleştirilir
              if (ex.status === 'deprecated' && status !== 'deprecated') {
                model.entries[existingIdx] = { ...ex, status, source, date: today }
                risk.raise('medium', 'Geçersiz işaretlenmiş kayıt yeniden etkinleştiriliyor')
              }
              break // aksi halde tekrar: no-op
            }
            const date = c.entry.date && /^\d{4}-\d{2}-\d{2}$/.test(c.entry.date) ? c.entry.date : today
            // Konu da maskelenir/sanitize edilir (ör. başarısız test komutu "API_KEY=… npm test" konusu)
            const topic = c.entry.topic ? this.prepareText(c.entry.topic, false, `${kind} konusu`, ctx) : ''
            model.entries.push({ id, text, status, source, date, ...(topic ? { topic } : {}) })
            break
          }
          case 'update': {
            const idx = model.entries.findIndex((e) => e.id === c.id)
            const cur = model.entries[idx]
            if (!cur) {
              errors.push({ code: 'conflict', message: `${label(c)}: ${String(c.id)} kaydı bulunamadı (silinmiş veya dışarıdan değiştirilmiş olabilir)` })
              break
            }
            const p = c.patch ?? {}
            const next: MemoryEntry = { ...cur }
            if (p.text !== undefined) next.text = this.prepareText(p.text, false, `${kind} kaydı`, ctx) || cur.text
            if (p.source !== undefined) next.source = this.prepareText(p.source, false, `${kind} kaynağı`, ctx) || cur.source
            if (p.status !== undefined) {
              if (!['verified', 'assumption', 'deprecated'].includes(p.status)) {
                errors.push({ code: 'invalid', message: `${label(c)}: geçersiz durum ${String(p.status)}` })
                break
              }
              next.status = p.status
            }
            if (p.topic !== undefined) {
              const t = this.prepareText(p.topic, false, `${kind} konusu`, ctx)
              if (t) next.topic = t
              else delete next.topic
            }
            const changed = next.text !== cur.text || next.status !== cur.status || next.source !== cur.source || next.topic !== cur.topic
            if (!changed) break
            if (next.text !== cur.text || next.status !== cur.status) next.date = today
            if (cur.status === 'verified') risk.raise('critical', 'Doğrulanmış kayıt değiştiriliyor')
            else risk.raise('medium', 'Mevcut kayıt güncelleniyor')
            model.entries[idx] = next
            break
          }
          case 'remove': {
            const idx = model.entries.findIndex((e) => e.id === c.id)
            if (idx < 0) {
              errors.push({ code: 'conflict', message: `${label(c)}: ${String(c.id)} kaydı bulunamadı` })
              break
            }
            model.entries.splice(idx, 1)
            risk.raise('critical', 'Kayıt siliniyor')
            break
          }
          case 'replaceBlock': {
            const content = this.prepareText(c.content ?? '', true, `${kind} metni`, ctx)
            if (content === model.freeText) break
            if (model.freeText && !FREE_TEXT_LOW_RISK.has(kind)) risk.raise('medium', 'Yönetilen serbest metin değiştiriliyor')
            model.freeText = content
            break
          }
          default:
            errors.push({ code: 'invalid', message: `Bilinmeyen değişiklik türü: ${String((c as { type?: unknown }).type)}` })
        }
      }

      const changed = !modelsEqual(doc.model, model)
      if (changed) {
        if (ext === 'block') risk.raise('critical', `${loc.path}: yönetilen blok CodePartner dışında düzenlenmiş`)
        if (ext === 'deleted') risk.raise('critical', `${loc.path}: daha önce yazılan dosya silinmiş`)
        if (raw !== null && doc.blockBody === null && state.files[loc.path]) risk.raise('critical', `${loc.path}: yönetilen blok kullanıcı tarafından kaldırılmış`)
        if (loc.mapped) risk.raise('medium', `${loc.path}: mevcut kullanıcı belgesine yazılıyor`)
        else if (raw !== null && doc.blockBody === null) risk.raise('medium', `${loc.path}: yönetilen bloğu olmayan mevcut dosyaya blok ekleniyor`)
        if (ext === 'outside-block') warnings.push(`${loc.path}: blok dışı içerik dışarıdan değişmiş; kullanıcı içeriği korunarak yazılacak`)
      }
      const after = changed ? renderDocument(kind, doc, model, raw === null) : (raw ?? '')
      files.push({
        kind,
        path: loc.path,
        mapped: loc.mapped,
        before: raw,
        after,
        beforeHash: raw === null ? null : sha256(raw),
        afterHash: sha256(after),
        noop: !changed,
        externalChange: ext
      })
    }
    return { files, risk: risk.result(), warnings, errors }
  }

  /** Değişiklikleri yazmadan önizler (diff için before/after) */
  preview(changes: readonly MemoryChange[]): { files: FilePlan[]; risk: RiskAssessment; warnings: string[]; errors: string[]; decision: ReturnType<typeof decide> } {
    const p = this.plan(changes)
    return { files: p.files, risk: p.risk, warnings: p.warnings, errors: p.errors.map((e) => e.message), decision: decide(this._mode, p.risk.level) }
  }

  private result(status: ChangeStatus, p: Plan, extra: Partial<ChangeResult> = {}): ChangeResult {
    return {
      status,
      risk: p.risk,
      files: p.files.map(({ kind, path: fp, mapped, noop, externalChange }) => ({ kind, path: fp, mapped, noop, externalChange })),
      warnings: p.warnings,
      errors: p.errors.map((e) => e.message),
      ...extra
    }
  }

  /**
   * Ana giriş noktası: değişiklikleri moda ve riske göre uygular, kuyruğa alır veya engeller.
   * Değişmeyen içerik için diske hiç dokunmaz (status=noop).
   */
  propose(changes: readonly MemoryChange[], meta: ChangeMeta = {}): ChangeResult {
    const p = this.plan(changes)
    if (p.errors.length) return this.result(p.errors.some((e) => e.code === 'conflict') ? 'conflict' : 'blocked', p)
    if (p.files.every((f) => f.noop)) return this.result('noop', p)
    const decision = decide(this._mode, p.risk.level)
    if (decision === 'block') return this.result('blocked', p, { errors: ['Salt okunur mod: proje hafızasına yazılmaz'] })
    if (decision === 'queue') {
      const proposal = this.enqueue(changes, meta, p)
      return this.result('queued', p, { proposalId: proposal.id })
    }
    const changeId = this.commit(
      p.files.filter((f) => !f.noop).map((f) => ({ path: f.path, after: f.after })),
      meta
    )
    return this.result('applied', p, { changeId })
  }

  // ---------------------------------------------------------------- yazım, durum, geçmiş

  private loadJson<T>(rel: string, fallback: T): T {
    const raw = this.safeRead(rel, MAX_STATE_BYTES)
    if (raw === null) return fallback
    try {
      return JSON.parse(raw) as T
    } catch {
      return fallback
    }
  }

  private writeInternal(rel: string, content: string): void {
    const gi = this.internalAbs(GITIGNORE)
    if (readTextIfExists(gi) === null) atomicWriteFileSync(gi, GITIGNORE_CONTENT)
    const abs = this.internalAbs(rel)
    if (readTextIfExists(abs) === content) return
    atomicWriteFileSync(abs, content)
  }

  private loadState(): StateFile {
    const s = this.loadJson<StateFile>(STATE_FILE, { version: 1, files: {} })
    if (!s || typeof s.files !== 'object' || s.files === null) return { version: 1, files: {} }
    // Durum dosyası depodan gelebilir: yalnızca hafıza belgesi yolları dikkate alınır
    const files: Record<string, FileState> = {}
    for (const [rel, st] of Object.entries(s.files)) if (isMemoryDocPath(rel) && st && typeof st === 'object') files[rel] = st
    return { version: 1, files }
  }

  private externalState(rel: string, raw: string | null, bh: string | null): ExternalChange {
    const st = this.loadState().files[rel]
    if (!st) return 'none'
    if (raw === null) return 'deleted'
    if (sha256(raw) === st.hash) return 'none'
    return bh === st.blockHash ? 'outside-block' : 'block'
  }

  private recordState(state: StateFile, rel: string, content: string | null, kind: MemoryKind | null): void {
    if (content === null) {
      delete state.files[rel]
      return
    }
    let st: ReturnType<typeof statInfo> = null
    try {
      st = statInfo(this.abs(rel))
    } catch {
      st = null
    }
    state.files[rel] = {
      hash: sha256(content),
      mtimeMs: st?.mtimeMs ?? 0,
      size: st?.size ?? Buffer.byteLength(content),
      blockHash: kind ? blockHash(parseDocument(kind, content)) : null
    }
  }

  private kindOf(rel: string): MemoryKind | null {
    const raw = this.safeRead(rel, MAX_FILE_BYTES)
    const marked = raw ? /<!-- codepartner:begin ([A-Z_]+) -->/.exec(raw)?.[1] : undefined
    if (marked && (MEMORY_KINDS as readonly string[]).includes(marked)) return marked as MemoryKind
    const base = path.basename(rel).replace(/\.md$/i, '').toUpperCase().replace(/-/g, '_')
    if ((MEMORY_KINDS as readonly string[]).includes(base)) return base as MemoryKind
    for (const k of MEMORY_KINDS) if (DOCUMENT_MAPPINGS[k].some((m) => m.toLowerCase() === rel.toLowerCase())) return k
    return null
  }

  /**
   * Dosyaları atomik yazar; biri başarısız olursa öncekileri geri yükler. Geçmiş kaydı oluşturur.
   * after=null dosyayı siler (oluşturma işleminin geri alınması).
   */
  private commit(writes: Array<{ path: string; after: string | null }>, meta: ChangeMeta, undoOf?: string): string {
    const now = this.now()
    const id = genId('c', now)
    const done: HistoryFile[] = []
    for (const w of writes) {
      if (!isMemoryDocPath(w.path)) throw new PathSecurityError(`Hafıza belgesi olmayan yola yazım reddedildi: ${String(w.path)}`)
    }
    // Yerel durum yolları belgeler yazılmadan önce doğrulanır (ör. .state bir junction ise hiçbir şey yazılmaz)
    this.internalAbs(STATE_FILE)
    this.internalAbs(HISTORY_INDEX)
    try {
      for (const w of writes) {
        const abs = this.abs(w.path)
        const before = readTextIfExists(abs)
        if (w.after === null) removeFileIfExists(abs)
        else atomicWriteFileSync(abs, w.after)
        done.push({ path: w.path, before, after: w.after, beforeHash: before === null ? null : sha256(before), afterHash: w.after === null ? null : sha256(w.after) })
      }
    } catch (e) {
      for (const f of done.reverse()) {
        try {
          const abs = this.abs(f.path)
          if (f.before === null) removeFileIfExists(abs)
          else atomicWriteFileSync(abs, f.before)
        } catch {
          /* en iyi çaba */
        }
      }
      throw e
    }
    const state = this.loadState()
    for (const f of done) this.recordState(state, f.path, f.after, this.kindOf(f.path))
    this.writeInternal(STATE_FILE, stableStringify(state))

    const safeMeta = redactMeta(meta)
    const record: HistoryRecord = {
      id,
      at: now.toISOString(),
      reason: safeMeta.reason ?? (undoOf ? `Geri alma: ${undoOf}` : ''),
      actor: safeMeta.actor ?? 'agent',
      files: done,
      ...(undoOf ? { undoOf } : {})
    }
    this.writeInternal(`${HISTORY_DIR}/${id}.json`, stableStringify(record))
    const index = this.loadHistoryIndex()
    index.push(this.summarize(record))
    while (index.length > this.maxHistory) {
      const old = index.shift()
      if (old && CHANGE_ID_RE.test(old.id)) removeFileIfExists(this.internalAbs(`${HISTORY_DIR}/${old.id}.json`))
    }
    this.writeInternal(HISTORY_INDEX, stableStringify({ version: 1, records: index }))
    return id
  }

  private summarize(r: HistoryRecord): HistorySummary {
    const { files, ...rest } = r
    return { ...rest, paths: files.map((f) => f.path) }
  }

  private loadHistoryIndex(): HistorySummary[] {
    const idx = this.loadJson<{ records?: HistorySummary[] }>(HISTORY_INDEX, { records: [] })
    if (!Array.isArray(idx.records)) return []
    // Dosyadan okunan kimlikler dosya adı olarak kullanıldığı için biçimleri doğrulanır (yol geçişi engeli)
    return idx.records.filter((r) => r && typeof r === 'object' && typeof r.id === 'string' && CHANGE_ID_RE.test(r.id))
  }

  /** Yeni → eski sıralı geçmiş özeti */
  history(limit = 50): HistorySummary[] {
    return this.loadHistoryIndex().slice(-limit).reverse()
  }

  getChange(id: string): HistoryRecord | null {
    if (typeof id !== 'string' || !CHANGE_ID_RE.test(id)) return null
    const rec = this.loadJson<HistoryRecord | null>(`${HISTORY_DIR}/${id}.json`, null)
    if (!rec || typeof rec !== 'object' || rec.id !== id || !Array.isArray(rec.files)) return null
    // Kayıt içeriği de doğrulanır: geri alma yalnızca hafıza belgelerine yazabilir (.git/, kaynak kod vb. değil)
    if (!rec.files.every((f) => f && typeof f === 'object' && isMemoryDocPath(f.path))) return null
    if (rec.undoneBy !== undefined && !(typeof rec.undoneBy === 'string' && CHANGE_ID_RE.test(rec.undoneBy))) return null
    if (rec.undoOf !== undefined && !(typeof rec.undoOf === 'string' && CHANGE_ID_RE.test(rec.undoOf))) return null
    return rec
  }

  /**
   * Bir değişikliği geri alır. Dosyalar o değişiklikten sonra dışarıdan (veya başka bir kayıtla)
   * değiştiyse varsayılan olarak reddeder (status=conflict); force=true ile yine de geri yükler.
   */
  undo(changeId: string, opts: { force?: boolean; actor?: string } = {}): ChangeResult {
    const empty: Plan = { files: [], risk: { level: 'critical', reasons: ['Geri alma'] }, warnings: [], errors: [] }
    if (this._mode === 'read_only') return this.result('blocked', empty, { errors: ['Salt okunur mod: geri alma yapılamaz'] })
    const rec = this.getChange(changeId)
    if (!rec) return this.result('blocked', empty, { errors: [`Geçmiş kaydı bulunamadı: ${changeId}`] })
    if (rec.undoneBy) return this.result('blocked', empty, { errors: [`Bu değişiklik zaten geri alındı (${rec.undoneBy})`] })
    const conflicts: string[] = []
    const files: FilePlan[] = []
    for (const f of rec.files) {
      const cur = readTextIfExists(this.abs(f.path))
      const curHash = cur === null ? null : sha256(cur)
      if (curHash !== f.afterHash) conflicts.push(`${f.path} bu değişiklikten sonra yeniden değişmiş`)
      const kind = this.kindOf(f.path) ?? 'MEMORY'
      files.push({
        kind,
        path: f.path,
        mapped: !f.path.startsWith(`${MEMORY_DIR}/`),
        before: cur,
        after: f.before ?? '',
        beforeHash: curHash,
        afterHash: f.beforeHash ?? sha256(''),
        noop: curHash === f.beforeHash,
        externalChange: curHash === f.afterHash ? 'none' : 'block'
      })
    }
    const plan: Plan = { ...empty, files }
    if (conflicts.length && !opts.force) return this.result('conflict', plan, { errors: conflicts })
    const newId = this.commit(
      rec.files.filter((f, i) => !files[i]!.noop).map((f) => ({ path: f.path, after: f.before })),
      { actor: opts.actor ?? 'user', reason: `Geri alma: ${rec.reason || rec.id}` },
      rec.id
    )
    rec.undoneBy = newId
    this.writeInternal(`${HISTORY_DIR}/${rec.id}.json`, stableStringify(rec))
    const index = this.loadHistoryIndex().map((r) => (r.id === rec.id ? { ...r, undoneBy: newId } : r))
    this.writeInternal(HISTORY_INDEX, stableStringify({ version: 1, records: index }))
    return this.result('applied', plan, { changeId: newId, warnings: conflicts.length ? conflicts.map((c) => `${c} (zorla geri alındı)`) : [] })
  }

  // ---------------------------------------------------------------- öneri kuyruğu

  private loadProposals(): Proposal[] {
    const p = this.loadJson<{ proposals?: Proposal[] }>(PROPOSALS_FILE, { proposals: [] })
    if (!Array.isArray(p.proposals)) return []
    return p.proposals.filter(
      (x) => x && typeof x === 'object' && typeof x.id === 'string' && PROPOSAL_ID_RE.test(x.id) && Array.isArray(x.changes) && !!x.meta && typeof x.meta === 'object'
    )
  }

  private saveProposals(list: Proposal[]): void {
    let open = list.filter((p) => p.status === 'pending' || p.status === 'conflict')
    if (open.length > MAX_OPEN_PROPOSALS) {
      // Sınırsız büyümeyi engelle: en eski açık öneriler kapatılır (dosyalara dokunulmaz)
      const resolvedAt = this.now().toISOString()
      for (const p of open.slice(0, open.length - MAX_OPEN_PROPOSALS)) {
        p.status = 'rejected'
        p.resolvedAt = resolvedAt
        p.errors = ['Bekleyen öneri sınırı aşıldı; en eski öneri otomatik kapatıldı']
      }
      open = open.slice(-MAX_OPEN_PROPOSALS)
    }
    const closed = list.filter((p) => p.status !== 'pending' && p.status !== 'conflict').slice(-RESOLVED_PROPOSALS_KEPT)
    const keep = list.filter((p) => open.includes(p) || closed.includes(p))
    this.writeInternal(PROPOSALS_FILE, stableStringify({ version: 1, proposals: keep }))
  }

  private toPreview(files: readonly FilePlan[]): ProposalPreview[] {
    return files.filter((f) => !f.noop).map((f) => ({ path: f.path, before: f.before, after: f.after }))
  }

  private enqueue(changes: readonly MemoryChange[], meta: ChangeMeta, p: Plan): Proposal {
    const now = this.now()
    // Gizli veri öneri kuyruğuna (.state/proposals.json) ham olarak yazılmaz
    const safeChanges = redactChanges(changes)
    const list = this.loadProposals()
    // Aynı hedef içerik için bekleyen öneri zaten varsa yenisi eklenmez (her görev aynı revizyonu tekrar önermesin)
    const baseHashes = Object.fromEntries(p.files.map((f) => [f.path, f.beforeHash]))
    const sig = stableStringify(safeChanges)
    const dup = list.find(
      (x) => x.status === 'pending' && stableStringify(x.changes) === sig && stableStringify(x.baseHashes) === stableStringify(baseHashes)
    )
    if (dup) return dup
    const proposal: Proposal = {
      id: genId('p', now),
      createdAt: now.toISOString(),
      status: 'pending',
      changes: safeChanges,
      meta: redactMeta(meta),
      risk: p.risk,
      baseHashes,
      preview: this.toPreview(p.files),
      warnings: p.warnings
    }
    list.push(proposal)
    this.saveProposals(list)
    return proposal
  }

  /**
   * Açık bir önerinin risk ve önizlemesini diskteki güncel duruma göre yeniden hesaplar. proposals.json depodan veya
   * ajan araçlarıyla değiştirilebileceği için saklanan risk yalnızca yükseltebilir, düşüremez; önizleme her zaman
   * onayda gerçekten uygulanacak içeriktir.
   */
  private live(p: Proposal): Proposal {
    if (p.status !== 'pending' && p.status !== 'conflict') return p
    const plan = this.plan(p.changes)
    const order = { low: 0, medium: 1, critical: 2 } as const
    const storedLevel = p.risk && p.risk.level in order ? p.risk.level : 'low'
    const storedReasons = p.risk && Array.isArray(p.risk.reasons) ? p.risk.reasons.filter((r) => typeof r === 'string') : []
    const level = order[plan.risk.level] >= order[storedLevel] ? plan.risk.level : storedLevel
    const preview = this.toPreview(plan.files)
    return {
      ...p,
      risk: { level, reasons: [...new Set([...plan.risk.reasons, ...storedReasons])] },
      preview,
      ...(p.mergeSuggestion ? { mergeSuggestion: preview } : {}),
      warnings: plan.warnings,
      ...(plan.errors.length ? { errors: plan.errors.map((e) => e.message) } : {})
    }
  }

  listProposals(status?: ProposalStatus): Proposal[] {
    const all = this.loadProposals().map((p) => this.live(p))
    return status ? all.filter((p) => p.status === status) : all
  }

  getProposal(id: string): Proposal | null {
    const p = this.loadProposals().find((x) => x.id === id)
    return p ? this.live(p) : null
  }

  /**
   * Öneriyi onaylar. Öneriden sonra hedef dosya değiştiyse ezmez: değişiklikler güncel içeriğe
   * uygulanarak bir birleştirme önerisi (mergeSuggestion) üretilir ve status=conflict döner.
   * force=true bu birleştirilmiş sonucu uygular (dış düzenlemeler yine korunur).
   */
  approve(id: string, opts: { force?: boolean; actor?: string } = {}): ChangeResult {
    const list = this.loadProposals()
    const prop = list.find((p) => p.id === id)
    const none: Plan = { files: [], risk: { level: 'low', reasons: [] }, warnings: [], errors: [] }
    if (this._mode === 'read_only') return this.result('blocked', none, { errors: ['Salt okunur mod: öneri uygulanamaz'] })
    if (!prop) return this.result('blocked', none, { errors: [`Öneri bulunamadı: ${id}`] })
    if (prop.status !== 'pending' && prop.status !== 'conflict') return this.result('blocked', none, { errors: [`Öneri zaten sonuçlanmış (${prop.status})`] })

    const p = this.plan(prop.changes)
    const resolved = this.now().toISOString()
    if (p.errors.length) {
      prop.status = 'conflict'
      prop.errors = p.errors.map((e) => e.message)
      this.saveProposals(list)
      return this.result('conflict', p, { proposalId: id })
    }
    const baseChanged = p.files.some((f) => f.beforeHash !== (prop.baseHashes[f.path] ?? null))
    if (baseChanged && !opts.force) {
      prop.status = 'conflict'
      prop.mergeSuggestion = this.toPreview(p.files)
      prop.errors = ['Öneriden sonra hedef dosya değişti; birleştirme önerisini inceleyip force ile onaylayın']
      this.saveProposals(list)
      return this.result('conflict', p, { proposalId: id, errors: prop.errors })
    }
    if (p.files.every((f) => f.noop)) {
      prop.status = 'applied'
      prop.resolvedAt = resolved
      this.saveProposals(list)
      return this.result('noop', p, { proposalId: id })
    }
    const changeId = this.commit(
      p.files.filter((f) => !f.noop).map((f) => ({ path: f.path, after: f.after })),
      { reason: prop.meta.reason, actor: opts.actor ?? 'user' }
    )
    prop.status = 'applied'
    prop.changeId = changeId
    prop.resolvedAt = resolved
    delete prop.errors
    this.saveProposals(list)
    return this.result('applied', p, { proposalId: id, changeId })
  }

  reject(id: string): boolean {
    if (this._mode === 'read_only') return false
    const list = this.loadProposals()
    const prop = list.find((p) => p.id === id)
    if (!prop || (prop.status !== 'pending' && prop.status !== 'conflict')) return false
    prop.status = 'rejected'
    prop.resolvedAt = this.now().toISOString()
    this.saveProposals(list)
    return true
  }

  // ---------------------------------------------------------------- dış değişiklikler

  /** CodePartner'ın son yazımından sonra dışarıdan değişen/silinen hafıza dosyaları */
  checkExternalChanges(): ExternalChangeReport[] {
    const state = this.loadState()
    const out: ExternalChangeReport[] = []
    for (const rel of Object.keys(state.files).sort()) {
      const known = state.files[rel]!
      let abs: string
      try {
        abs = this.abs(rel)
      } catch {
        continue
      }
      const st = statInfo(abs)
      if (!st) {
        out.push({ path: rel, change: 'deleted' })
        continue
      }
      if (st.mtimeMs === known.mtimeMs && st.size === known.size) continue // hızlı yol
      const raw = readTextIfSmall(abs, MAX_FILE_BYTES)
      const kind = this.kindOf(rel)
      const ext = this.externalState(rel, raw, kind ? blockHash(parseDocument(kind, raw)) : null)
      if (ext !== 'none') out.push({ path: rel, change: ext })
    }
    return out
  }

  /** Dış değişikliği yeni temel kabul eder (içerik değişmez; yalnızca durum güncellenir) */
  acceptExternal(rel: string): boolean {
    if (this._mode === 'read_only') return false
    if (!isMemoryDocPath(rel)) return false
    const state = this.loadState()
    if (!state.files[rel]) return false
    const raw = this.safeRead(rel, MAX_FILE_BYTES)
    this.recordState(state, rel, raw, this.kindOf(rel))
    this.writeInternal(STATE_FILE, stableStringify(state))
    return true
  }

  // ---------------------------------------------------------------- analiz ve bağlam

  instructions(opts: DiscoverOptions & { maxTotalChars?: number } = {}): InstructionBundle {
    return loadInstructions(this.root, { ...opts, now: this.now() })
  }

  private memoryStatements(): Statement[] {
    return this.readAll().flatMap((d) =>
      d.entries.map((e) => ({ text: e.text, source: d.path, id: e.id, kind: d.kind, status: e.status, date: e.date, ...(e.topic ? { topic: e.topic } : {}) }))
    )
  }

  /** Hafıza kayıtları ve talimatlar arasında çelişki + eskimiş bilgi taraması */
  analyze(opts: { includeInstructions?: boolean } = {}): AnalysisResult {
    const mem = this.memoryStatements()
    const now = this.now()
    let instr: Statement[] = []
    let instrStale: StaleFinding[] = []
    if (opts.includeInstructions !== false) {
      const bundle = this.instructions({ includeContext: false })
      instrStale = bundle.stale
      instr = bundle.sources
        .filter((s) => !s.aliasOf)
        .flatMap((s) =>
          s.content
            .split(/\n\s*\n|\n(?=\s{0,3}[-*+]\s)/)
            .filter((c) => c.trim() && !/^#{1,6}\s/.test(c.trim()))
            .map((c) => ({ text: c, source: s.path, priority: s.priority }))
        )
    }
    // Talimat dosyaları (insan yazımı) hafızadaki kayıtlara göre önceliklidir
    const conflicts = detectConflicts([...instr, ...mem.map((m) => ({ ...m, priority: 0 }))]).filter(
      (c) => c.sides.some((s) => s.id) // en az bir taraf hafıza kaydı olmalı; saf talimat çelişkileri bundle.conflicts'te
    )
    const stale = [...detectStale(mem, { root: this.root, now, assumptionMaxAgeDays: this.assumptionMaxAgeDays }), ...instrStale]
    return { conflicts, stale }
  }

  /**
   * Ajan istemine eklenecek, etiketlenmiş ve sanitize edilmiş bağlam. Model çağrısı yapmaz, diske yazmaz.
   * Bütçe sırası: talimatlar → HANDOFF → KNOWN_ISSUES → DECISIONS → ARCHITECTURE → MEMORY → LESSONS_LEARNED → TASKS.
   */
  buildContext(opts: { maxChars?: number; includeInstructions?: boolean; scopeDir?: string; maxEntriesPerDoc?: number } = {}): ContextResult {
    const maxChars = opts.maxChars ?? 24_000
    const warnings: string[] = []
    const bundle =
      opts.includeInstructions === false
        ? mergeInstructions(this.root, [])
        : this.instructions({ ...(opts.scopeDir ? { scopeDir: opts.scopeDir } : {}), maxTotalChars: Math.floor(maxChars * 0.6) })
    warnings.push(...bundle.warnings)
    const parts: string[] = []
    if (opts.includeInstructions !== false && bundle.text) parts.push(bundle.text)
    let used = parts.join('\n\n').length
    const order: MemoryKind[] = ['HANDOFF', 'KNOWN_ISSUES', 'DECISIONS', 'ARCHITECTURE', 'MEMORY', 'LESSONS_LEARNED', 'TASKS']
    const memBlocks: string[] = []
    const maxEntries = opts.maxEntriesPerDoc ?? 40
    for (const kind of order) {
      const d = this.read(kind)
      if (!d.exists || (!d.entries.length && !d.freeText)) continue
      const lines: string[] = []
      if (d.freeText) lines.push(d.freeText)
      const active = d.entries.filter((e) => e.status !== 'deprecated').slice(-maxEntries)
      for (const e of active) lines.push(`- [${e.status === 'verified' ? 'doğrulanmış' : 'varsayım'}] ${e.text} (kaynak: ${e.source}, ${e.date})`)
      const san = sanitizeInstructionText(redactSecrets(lines.join('\n')).text)
      if (san.findings.some((f) => f.type !== 'hidden-content')) warnings.push(`${d.path}: şüpheli ifadeler etkisizleştirildi`)
      const block = wrapUntrusted('project_memory', { kind, source: d.path }, san.text)
      if (used + block.length > maxChars) {
        warnings.push(`${d.path} bağlam bütçesi nedeniyle eklenmedi`)
        continue
      }
      used += block.length
      memBlocks.push(block)
    }
    if (memBlocks.length) {
      const head = bundle.text ? '' : `${UNTRUSTED_PREAMBLE}\n`
      parts.push(`${head}Proje hafızası (".codepartner"): "varsayım" kayıtları doğrulanmadan kesin bilgi sayılmamalıdır.\n\n${memBlocks.join('\n\n')}`)
    }
    return { text: parts.join('\n\n'), instructions: bundle, warnings }
  }
}

export function createProjectMemory(root: string, opts?: ProjectMemoryOptions): ProjectMemory {
  return new ProjectMemory(root, opts)
}
