// ProjectMemoryService: proje hafızası çekirdeğini (src/main/projectMemory) ajan ve proje yaşam döngüsüne bağlar.
//
//   onProjectAdded   → boş klasörse minimal iskelet (AGENTS.md, CODEPARTNER.md, .codepartner/MEMORY.md), değilse tarama
//   onProjectOpened  → talimat/mimari/doküman taraması; sonuç bellekte + uygulama veri klasöründe önbellekli (imza ile)
//   buildContext     → modele göre bütçeli, katmanlı bağlam (ContextBuilder; dosya hash önbellekli)
//   beginTask/completeTask → görev başı git anlık görüntüsü; bitişte gerçek diff + test sonuçlarından öneriler (moda göre)
//   writeHandoff     → bağlam sınırına yaklaşılınca HANDOFF.md kaydı
//   mirrorMemorySave → memory_save aracıyla kaydedilen bilgi .codepartner/MEMORY.md'ye de yazılır (model/oturumdan bağımsız)
//
// Hiçbir yöntem model çağrısı veya ağ erişimi yapmaz (git yalnızca yerel, salt okunur komutlarla çalışır) — local-only
// modunda da güvenle kullanılabilir. Proje klasörüne yalnızca iskelet ve moda göre izin verilen hafıza yazımları yapılır.
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import type { MemoryItem, ProjectMemorySettings } from '@shared/types'
import { MEMORY_DIR, createProjectMemory, redactSecrets, type ChangeResult, type MemoryChange, type ProjectMemory } from '../../projectMemory'
import {
  EMPTY_DIFF,
  defaultGit,
  extractTestRuns,
  gitSnapshot,
  handoffChange,
  planCompletion,
  taskDiff,
  type CommandRecord,
  type DiffFile,
  type GitRunner,
  type GitSnapshot,
  type HandoffInput,
  type TaskDiff,
  type TestRun
} from './completion'
import { ContextBuilder, MEMORY_SAVE_SOURCE, type BuildContextInput, type BuiltContext } from './context-builder'
import { SCAN_VERSION, isEmptyProject, scaffoldProject, scanFingerprint, scanProject, scanSummary, type ProjectScan, type ScaffoldResult } from './scan'
import { normKey, oneLine } from './text'

export interface ProjectMemoryServiceOptions {
  settings: () => ProjectMemorySettings
  /** Tarama önbelleği klasörü (uygulama veri klasörü; proje klasörüne yazılmaz). null: yalnızca bellek */
  cacheDir?: string | null
  now?: () => Date
  git?: GitRunner
  log?: { warn(msg: string): void }
}

export interface TaskBaseline {
  root: string
  startedAt: number
  git: GitSnapshot | null
}

export interface CompletionReport {
  status: 'skipped' | 'noop' | 'done'
  reason?: string
  diff: TaskDiff
  tests: TestRun[]
  results: ChangeResult[]
  notes: string[]
}

export interface ProjectAddedResult {
  kind: 'scaffolded' | 'scanned' | 'skipped'
  scaffold?: ScaffoldResult
  scan?: ProjectScan | null
}

interface Entry {
  mem: ProjectMemory
  builder: ContextBuilder
  scan: ProjectScan | null
}

const MAX_PROJECTS = 32
const INSTRUCTION_PREFIX = 'Kullanıcı tercihi/talimatı: '

export class ProjectMemoryService {
  private readonly entries = new Map<string, Entry>()

  constructor(private readonly o: ProjectMemoryServiceOptions) {}

  get settings(): ProjectMemorySettings {
    return this.o.settings()
  }

  enabled(): boolean {
    return this.o.settings().enabled
  }

  private now(): Date {
    return this.o.now ? this.o.now() : new Date()
  }

  private entry(root: string): Entry | null {
    let key: string
    try {
      key = realpathSync.native(root)
    } catch {
      return null
    }
    const s = this.o.settings()
    let e = this.entries.get(key)
    if (!e) {
      const mem = createProjectMemory(key, { mode: s.mode, ...(this.o.now ? { now: this.o.now } : {}) })
      e = { mem, builder: new ContextBuilder(mem), scan: null }
      this.entries.set(key, e)
      if (this.entries.size > MAX_PROJECTS) this.entries.delete(this.entries.keys().next().value!)
    }
    // Mod ayarı her erişimde eşitlenir (ayar değişince yeni yazımlar yeni moda uyar)
    if (e.mem.mode !== s.mode) e.mem.setMode(s.mode)
    return e
  }

  /** Projenin ProjectMemory örneği (kapalıysa null). T4 paneli de aynı örneği kullanmalıdır. */
  memoryFor(root: string): ProjectMemory | null {
    return this.enabled() ? (this.entry(root)?.mem ?? null) : null
  }

  // ---------------------------------------------------------------- proje yaşam döngüsü

  /** Proje eklendiğinde: boş klasör → iskelet; dolu klasör → tarama. Mevcut dosyalara dokunmaz. */
  onProjectAdded(root: string, opts: { general?: boolean } = {}): ProjectAddedResult {
    if (!this.enabled()) return { kind: 'skipped' }
    const e = this.entry(root)
    if (!e) return { kind: 'skipped' }
    if (!opts.general && this.o.settings().scaffoldNewProjects && isEmptyProject(e.mem.root)) {
      const scaffold = scaffoldProject(e.mem, this.now())
      e.builder.invalidate()
      return { kind: 'scaffolded', scaffold, scan: this.onProjectOpened(root) }
    }
    return { kind: 'scanned', scan: this.onProjectOpened(root) }
  }

  /** Proje açıldığında talimat/mimari/doküman taraması (imza değişmediyse önbellekten; dosya içeriği okunmaz) */
  onProjectOpened(root: string): ProjectScan | null {
    if (!this.enabled()) return null
    const e = this.entry(root)
    if (!e) return null
    const fp = scanFingerprint(e.mem.root)
    if (e.scan?.fingerprint === fp) return e.scan
    const disk = this.readScanCache(e.mem.root)
    if (disk && disk.version === SCAN_VERSION && disk.fingerprint === fp && disk.root === e.mem.root) {
      e.scan = disk
      return disk
    }
    const scan = scanProject(e.mem, this.now())
    e.scan = scan
    this.writeScanCache(scan)
    return scan
  }

  private scanCachePath(root: string): string | null {
    if (!this.o.cacheDir) return null
    return path.join(this.o.cacheDir, `scan-${createHash('sha256').update(root.toLowerCase()).digest('hex').slice(0, 24)}.json`)
  }

  private readScanCache(root: string): ProjectScan | null {
    const p = this.scanCachePath(root)
    if (!p) return null
    try {
      return JSON.parse(readFileSync(p, 'utf8')) as ProjectScan
    } catch {
      return null
    }
  }

  private writeScanCache(scan: ProjectScan): void {
    const p = this.scanCachePath(scan.root)
    if (!p) return
    try {
      mkdirSync(path.dirname(p), { recursive: true })
      writeFileSync(p, JSON.stringify(scan), 'utf8')
    } catch (err) {
      this.o.log?.warn(`proje taraması önbelleğe yazılamadı: ${err instanceof Error ? err.message : String(err)}`)
    }
  }

  // ---------------------------------------------------------------- bağlam

  /** Model kapasitesine göre bütçeli, katmanlı proje bağlamı (kapalıysa null) */
  buildContext(root: string, input: Omit<BuildContextInput, 'summary'> = {}): BuiltContext | null {
    if (!this.enabled()) return null
    const e = this.entry(root)
    if (!e) return null
    let scan: ProjectScan | null = null
    try {
      scan = this.onProjectOpened(root)
    } catch (err) {
      this.o.log?.warn(`proje taraması yapılamadı: ${err instanceof Error ? err.message : String(err)}`)
    }
    return e.builder.build({ ...input, summary: scan ? scanSummary(scan) : null })
  }

  /** Bağlam oluşturucu istatistikleri (testler ve tanılama) */
  builderStats(root: string): ContextBuilder['stats'] | null {
    return this.entry(root)?.builder.stats ?? null
  }

  // ---------------------------------------------------------------- memory_save → dosya

  /** memory_save ile kaydedilen bilgi dosya tabanlı hafızaya da yazılır (doğrulanmadığı için "varsayım") */
  mirrorMemorySave(root: string, kind: 'fact' | 'instruction', content: string): ChangeResult | null {
    if (!this.enabled()) return null
    const e = this.entry(root)
    if (!e) return null
    const text = kind === 'instruction' ? `${INSTRUCTION_PREFIX}${content}` : content
    return e.mem.propose([{ type: 'add', kind: 'MEMORY', entry: { text, status: 'assumption', source: MEMORY_SAVE_SOURCE } }], { reason: 'memory_save', actor: 'agent' })
  }

  /**
   * Veritabanı hafızasından, dosya hafızasında zaten bulunan (yansıtılmış) kayıtları çıkarır — istemde tekrar olmasın.
   * contextText verilirse yalnızca o bağlam metninde GERÇEKTEN yer alan kayıtlar çıkarılır: bütçe nedeniyle bağlama
   * girmeyen yansıtılmış kayıt veritabanı bölümünde kalır (bilgi istemden kaybolmaz).
   */
  filterMirrored(root: string, items: MemoryItem[], contextText?: string): MemoryItem[] {
    if (!this.enabled() || !items.length) return items
    const e = this.entry(root)
    if (!e) return items
    let entries: Array<{ text: string; status: string }>
    try {
      entries = e.mem.read('MEMORY').entries
    } catch {
      return items
    }
    entries = entries.filter((x) => x.status !== 'deprecated')
    if (!entries.length) return items
    const ctx = contextText === undefined ? null : normKey(contextText)
    const keys = new Set(entries.map((x) => normKey(x.text)).filter((k) => k && (ctx === null || ctx.includes(k))))
    if (!keys.size) return items
    // Dosya kopyası maskelenmiş olabilir: ham içerik maskelenmiş haliyle de karşılaştırılır (çift giriş olmasın)
    const variants = (c: string): string[] => {
      const red = redactSecrets(c).text
      return [c, red, `${INSTRUCTION_PREFIX}${c}`, `${INSTRUCTION_PREFIX}${red}`]
    }
    return items.filter((m) => !variants(m.content).some((v) => keys.has(normKey(v))))
  }

  // ---------------------------------------------------------------- görev yaşam döngüsü

  /** Görev başı: git anlık görüntüsü (görev öncesi değişiklikler göreve yazılmasın diye). Kapalı/salt okunur → null */
  async beginTask(root: string): Promise<TaskBaseline | null> {
    const s = this.o.settings()
    if (!s.enabled || !s.autoUpdate || s.mode === 'read_only') return null
    const e = this.entry(root)
    if (!e) return null
    const git = await gitSnapshot(e.mem.root, this.o.git ?? defaultGit).catch(() => null)
    return { root: e.mem.root, startedAt: Date.now(), git }
  }

  /**
   * Görev bitişi: gerçek git diff + test sonuçları → öneriler. Düşük riskli eklemeler ve mevcut kayıtlara dokunan
   * değişiklikler ayrı önerilir (biri onaya düşse de diğeri moda göre uygulanabilsin). Değişiklik yoksa dosya yazılmaz.
   */
  async completeTask(
    baseline: TaskBaseline | null,
    input: {
      task: string
      status: 'completed' | 'failed' | 'cancelled'
      failure: string | null
      runId: string
      commands: CommandRecord[]
      /** git yoksa yedek kaynak: CodePartner araçlarının kaydettiği dosya değişiklikleri */
      fileChanges?: Array<{ path: string; op: string; additions: number; deletions: number; createdAt: number }>
    }
  ): Promise<CompletionReport> {
    const empty: CompletionReport = { status: 'skipped', diff: EMPTY_DIFF, tests: [], results: [], notes: [] }
    const s = this.o.settings()
    if (!baseline) return { ...empty, reason: 'görev başı kaydı yok' }
    if (!s.enabled || !s.autoUpdate) return { ...empty, reason: 'ayarla kapalı' }
    if (s.mode === 'read_only') return { ...empty, reason: 'salt okunur mod' }
    const e = this.entry(baseline.root)
    if (!e) return { ...empty, reason: 'proje klasörü yok' }

    let diff = await taskDiff(baseline.root, baseline.git, this.o.git ?? defaultGit).catch((err: unknown) => {
      this.o.log?.warn(`git diff alınamadı: ${err instanceof Error ? err.message : String(err)}`)
      return EMPTY_DIFF
    })
    if (diff.source === 'none' && input.fileChanges?.length) diff = diffFromFileChanges(input.fileChanges, baseline.startedAt)
    // Proje hafızasının kendi yazımları (memory_save yansıtması, HANDOFF, .codepartner/*) görev değişikliği sayılmaz;
    // aksi halde yalnızca hafıza yazan görev TASKS kaydı üretir ve no-op olmaz
    diff = withoutMemoryWrites(diff, e.mem, baseline.startedAt)
    const tests = extractTestRuns(input.commands, baseline.startedAt)
    const plan = planCompletion({
      task: input.task,
      status: input.status,
      failure: input.failure,
      diff,
      tests,
      runId: input.runId,
      knownIssues: e.mem.read('KNOWN_ISSUES').entries
    })
    const results: ChangeResult[] = []
    const reason = `Görev ${input.status === 'completed' ? 'tamamlandı' : input.status === 'cancelled' ? 'iptal edildi' : 'başarısız'}: ${oneLine(input.task, 80)}`
    if (plan.additions.length) results.push(e.mem.propose(plan.additions, { reason, actor: 'agent' }))
    // Aynı kayda aynı durum değişikliği zaten onay bekliyorsa yeniden önerilmez (kuyrukta yinelenen öneri birikmesin)
    const pendingKeys = new Set(
      e.mem
        .listProposals('pending')
        .flatMap((p) => p.changes)
        .filter((c): c is Extract<MemoryChange, { type: 'update' }> => c.type === 'update')
        .map((c) => `${c.kind}:${c.id}:${c.patch.status ?? ''}`)
    )
    const revisions = plan.revisions.filter((c) => c.type !== 'update' || !pendingKeys.has(`${c.kind}:${c.id}:${c.patch.status ?? ''}`))
    if (revisions.length) results.push(e.mem.propose(revisions, { reason: `${reason} (mevcut kayıt güncellemesi)`, actor: 'agent' }))
    else if (plan.revisions.length) plan.notes.push('Mevcut kayıt güncellemesi zaten onay bekliyor; yeniden önerilmedi')
    const wrote = results.some((r) => r.status === 'applied' || r.status === 'queued')
    return { status: wrote ? 'done' : 'noop', diff, tests, results, notes: plan.notes }
  }

  /** Bağlam sınırına yaklaşıldığında HANDOFF.md'ye devir kaydı (moda göre uygulanır/kuyruğa alınır) */
  writeHandoff(root: string, h: HandoffInput): ChangeResult | null {
    const s = this.o.settings()
    if (!s.enabled || s.handoffRatio <= 0 || s.mode === 'read_only') return null
    const e = this.entry(root)
    if (!e) return null
    return e.mem.propose([handoffChange(h)], { reason: 'Bağlam sınırına yaklaşıldı (devir notu)', actor: 'agent' })
  }
}

/**
 * Görev farkından proje hafızasının kendi yazımlarını çıkarır: .codepartner/ altındaki her şey ve bu görev sırasında
 * hafıza tarafından yazılmış eşlenmiş belgeler (ör. docs/ARCHITECTURE.md) — yalnızca güncel içerik hafızanın yazdığı
 * içerikle aynıysa (kullanıcı/ajan sonradan düzenlediyse görev değişikliği olarak kalır).
 */
function withoutMemoryWrites(diff: TaskDiff, mem: ProjectMemory, since: number): TaskDiff {
  if (!diff.files.length) return diff
  const isOwn = (p: string): boolean => p === MEMORY_DIR || p.startsWith(`${MEMORY_DIR}/`)
  const written = new Map<string, string | null>()
  try {
    for (const h of mem.history(200)) {
      if (Date.parse(h.at) < since) break
      const rec = mem.getChange(h.id)
      for (const f of rec?.files ?? []) if (!written.has(f.path)) written.set(f.path, f.afterHash)
    }
  } catch {
    /* geçmiş okunamazsa yalnızca .codepartner/ çıkarılır */
  }
  const files = diff.files.filter((f) => {
    if (isOwn(f.path)) return false
    if (!written.has(f.path)) return true
    let cur: string | null = null
    try {
      cur = createHash('sha256').update(readFileSync(path.join(mem.root, f.path), 'utf8')).digest('hex')
    } catch {
      cur = null
    }
    return cur !== written.get(f.path)
  })
  if (files.length === diff.files.length) return diff
  const newDirs = diff.newDirs.filter((d) => !isOwn(d) && files.some((f) => f.path.startsWith(`${d}/`)))
  return { ...diff, files, newDirs }
}

/** git kullanılamadığında: bu görevde CodePartner araçlarının kaydettiği değişiklikler */
function diffFromFileChanges(list: Array<{ path: string; op: string; additions: number; deletions: number; createdAt: number }>, since: number): TaskDiff {
  const map = new Map<string, DiffFile>()
  for (const c of list) {
    if (c.createdAt < since) continue
    const prev = map.get(c.path)
    const status: DiffFile['status'] = c.op === 'create' ? 'added' : c.op === 'delete' ? 'deleted' : c.op === 'rename' ? 'renamed' : 'modified'
    map.set(c.path, { path: c.path, status: prev?.status === 'added' && status !== 'deleted' ? 'added' : status, additions: (prev?.additions ?? 0) + c.additions, deletions: (prev?.deletions ?? 0) + c.deletions })
  }
  return { ...EMPTY_DIFF, source: map.size ? 'codepartner' : 'none', files: [...map.values()].sort((a, b) => a.path.localeCompare(b.path)) }
}
