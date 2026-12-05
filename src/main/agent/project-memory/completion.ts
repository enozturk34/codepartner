// Görev tamamlama hattı: gerçek git diff'i ve test komutlarının sonuçlarından proje hafızası güncelleme önerileri.
//
// - Model çağrısı yoktur; öneriler kural tabanlıdır ve deterministiktir (aynı girdi → aynı kayıt kimliği → noop).
// - Gözlenen olgular (değişen dosyalar, çıkış kodları, package.json farkı) "doğrulanmış"; çıkarımlar (yeni klasörün amacı,
//   testi çalıştırılmamış/başarısız bir görevin tamamlandığı) "varsayım" olarak yazılır.
// - Görev başında alınan git anlık görüntüsü sayesinde görevden ÖNCE var olan commit edilmemiş değişiklikler göreve yazılmaz.
import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { redactSecrets, type MemoryChange, type MemoryEntry } from '../../projectMemory'
import { oneLine } from './text'

export type GitRunner = (args: string[], cwd: string) => Promise<{ code: number; stdout: string }>

export const defaultGit: GitRunner = (args, cwd) =>
  new Promise((resolve) => {
    execFile(
      'git',
      args,
      {
        cwd,
        timeout: 15_000,
        windowsHide: true,
        maxBuffer: 16 * 1024 * 1024,
        // Salt okunur: index kilidi alınmaz, kimlik bilgisi istenmez (ağ işlemi yapılmaz)
        env: { ...process.env, GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0', LC_ALL: 'C' }
      },
      (err, stdout) => {
        const code = err ? (typeof (err as { code?: unknown }).code === 'number' ? ((err as { code: number }).code) : 1) : 0
        resolve({ code, stdout: String(stdout ?? '') })
      }
    )
  })

const MAX_DIRTY = 3_000
const MAX_HASH_BYTES = 2 * 1024 * 1024

export interface GitSnapshot {
  ok: boolean
  head: string | null
  /** Repo köküne göre proje klasörü öneki ("" veya "alt/klasor/") */
  prefix: string
  /** Proje köküne göre yol → içerik hash'i (null: silinmiş) — yalnızca commit edilmemiş değişikliği olan dosyalar */
  dirty: Record<string, string | null>
  /** Proje köküne göre yol → porcelain XY durumu */
  status: Record<string, string>
  truncated: boolean
}

const NO_GIT: GitSnapshot = { ok: false, head: null, prefix: '', dirty: {}, status: {}, truncated: false }

function hashFile(abs: string): string | null {
  try {
    const st = statSync(abs)
    if (!st.isFile()) return st.isDirectory() ? 'dir' : null
    if (st.size > MAX_HASH_BYTES) return `big:${st.size}:${Math.floor(st.mtimeMs)}`
    return createHash('sha1').update(readFileSync(abs)).digest('hex')
  } catch {
    return null
  }
}

/** Çalışma ağacının commit edilmemiş değişikliklerinin anlık görüntüsü (yalnızca okuma) */
export async function gitSnapshot(root: string, git: GitRunner = defaultGit): Promise<GitSnapshot> {
  const rp = await git(['rev-parse', '--is-inside-work-tree', '--show-prefix'], root)
  const lines = rp.stdout.split(/\r?\n/)
  if (rp.code !== 0 || lines[0]?.trim() !== 'true') return NO_GIT
  const prefix = (lines[1] ?? '').trim()
  const headR = await git(['rev-parse', '--verify', '-q', 'HEAD'], root)
  const head = headR.code === 0 && headR.stdout.trim() ? headR.stdout.trim() : null
  const st = await git(['-c', 'core.quotepath=false', 'status', '--porcelain=v1', '-z', '--untracked-files=all', '--', '.'], root)
  if (st.code !== 0) return NO_GIT
  const dirty: Record<string, string | null> = {}
  const status: Record<string, string> = {}
  const tokens = st.stdout.split('\0')
  let n = 0
  let truncated = false
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i]!
    if (t.length < 4) continue
    const xy = t.slice(0, 2)
    const full = t.slice(3)
    if (xy[0] === 'R' || xy[0] === 'C') i++ // -z: eski yol ayrı token
    if (prefix && !full.startsWith(prefix)) continue
    const rel = full.slice(prefix.length).replace(/\/$/, '')
    if (!rel) continue
    if (++n > MAX_DIRTY) {
      truncated = true
      break
    }
    status[rel] = xy
    dirty[rel] = hashFile(path.join(root, rel))
  }
  return { ok: true, head, prefix, dirty, status, truncated }
}

export interface DiffFile {
  path: string
  status: 'added' | 'modified' | 'deleted' | 'renamed'
  additions: number
  deletions: number
}

export interface TaskDiff {
  source: 'git' | 'codepartner' | 'none'
  files: DiffFile[]
  /** Bu görevde eklenen (HEAD'de olmayan) en üst klasörler */
  newDirs: string[]
  /** package.json bağımlılık farkı ("+ad@sürüm" / "-ad" / "~ad@eski→yeni") */
  dependencyChanges: string[]
  /** Görev sırasında commit atıldı mı */
  committed: boolean
  truncated: boolean
}

export const EMPTY_DIFF: TaskDiff = { source: 'none', files: [], newDirs: [], dependencyChanges: [], committed: false, truncated: false }

function statusOf(xy: string | undefined): DiffFile['status'] {
  if (!xy) return 'modified'
  if (xy === '??' || xy.includes('A')) return 'added'
  if (xy.includes('D')) return 'deleted'
  if (xy.includes('R')) return 'renamed'
  return 'modified'
}

function countLines(abs: string): number {
  try {
    const st = statSync(abs)
    if (!st.isFile() || st.size > MAX_HASH_BYTES) return 0
    const t = readFileSync(abs, 'utf8')
    if (t.includes('\0')) return 0
    return t ? t.split('\n').length - (t.endsWith('\n') ? 1 : 0) : 0
  } catch {
    return 0
  }
}

type DepMap = Record<string, string>

function depsOf(json: string | null): DepMap {
  if (!json) return {}
  try {
    const p = JSON.parse(json) as Record<string, unknown>
    const out: DepMap = {}
    for (const sec of ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies']) {
      const d = p[sec]
      if (d && typeof d === 'object') for (const [k, v] of Object.entries(d as Record<string, unknown>)) if (typeof v === 'string') out[k] = v
    }
    return out
  } catch {
    return {}
  }
}

/** İki package.json içeriği arasındaki bağımlılık farkı */
export function dependencyDiff(before: string | null, after: string | null): string[] {
  const a = depsOf(before)
  const b = depsOf(after)
  const out: string[] = []
  for (const k of Object.keys(b).sort()) {
    if (!(k in a)) out.push(`+${k}@${b[k]}`)
    else if (a[k] !== b[k]) out.push(`~${k}@${a[k]}→${b[k]}`)
  }
  for (const k of Object.keys(a).sort()) if (!(k in b)) out.push(`-${k}`)
  return out.slice(0, 15)
}

/** Görev başı anlık görüntüsüne göre bu görevin gerçek değişiklikleri (git) */
export async function taskDiff(root: string, before: GitSnapshot | null, git: GitRunner = defaultGit): Promise<TaskDiff> {
  if (!before?.ok) return EMPTY_DIFF
  const after = await gitSnapshot(root, git)
  if (!after.ok) return EMPTY_DIFF
  const changed = new Set<string>()
  for (const p of new Set([...Object.keys(before.dirty), ...Object.keys(after.dirty)])) {
    if (before.dirty[p] !== after.dirty[p]) changed.add(p)
  }
  const committed = !!before.head && !!after.head && before.head !== after.head
  const committedStatus = new Map<string, DiffFile['status']>()
  if (committed) {
    const ns = await git(['-c', 'core.quotepath=false', 'diff', '--name-status', '-z', '--relative', before.head!, after.head!, '--', '.'], root)
    const t = ns.stdout.split('\0')
    for (let i = 0; i < t.length; i++) {
      const code = t[i]
      if (!code) continue
      if (code.startsWith('R') || code.startsWith('C')) {
        const np = t[i + 2]
        i += 2
        if (np) (changed.add(np), committedStatus.set(np, 'renamed'))
        continue
      }
      const p = t[++i]
      if (!p) continue
      changed.add(p)
      committedStatus.set(p, code === 'A' ? 'added' : code === 'D' ? 'deleted' : 'modified')
    }
  }
  if (!changed.size) return { ...EMPTY_DIFF, source: 'git', committed, truncated: before.truncated || after.truncated }

  const base = committed ? before.head! : after.head
  const numstat = new Map<string, { a: number; d: number }>()
  if (base) {
    const list = [...changed]
    for (let i = 0; i < list.length; i += 200) {
      const r = await git(['-c', 'core.quotepath=false', 'diff', '--numstat', '-z', '--relative', base, '--', ...list.slice(i, i + 200)], root)
      const t = r.stdout.split('\0')
      for (let j = 0; j < t.length; j++) {
        const m = /^(\d+|-)\t(\d+|-)\t(.*)$/.exec(t[j] ?? '')
        if (!m) continue
        let p = m[3]!
        if (!p) {
          // yeniden adlandırma: boş yol, ardından eski ve yeni yol
          p = t[j + 2] ?? ''
          j += 2
        }
        if (p) numstat.set(p, { a: m[1] === '-' ? 0 : Number(m[1]), d: m[2] === '-' ? 0 : Number(m[2]) })
      }
    }
  }
  const files: DiffFile[] = [...changed].sort().map((p) => {
    const xy = after.status[p]
    // Şu an temiz olan yol: görevde commit edildi (name-status) ya da görev öncesi değişiklik geri alındı
    const status = xy ? statusOf(xy) : (committedStatus.get(p) ?? 'modified')
    const ns = numstat.get(p)
    return {
      path: p,
      status,
      additions: ns ? ns.a : status === 'added' ? countLines(path.join(root, p)) : 0,
      deletions: ns ? ns.d : 0
    }
  })

  // HEAD'de (görev başındaki) bulunmayan en üst klasörler
  const newDirs: string[] = []
  const added = files.filter((f) => f.status === 'added').map((f) => f.path)
  const dirsChecked = new Map<string, boolean>()
  const existsAtBase = async (dir: string): Promise<boolean> => {
    if (dirsChecked.has(dir)) return dirsChecked.get(dir)!
    const ref = before.head
    const ok = ref ? (await git(['ls-tree', '-d', '--name-only', ref, '--', dir], root)).stdout.trim().length > 0 : false
    dirsChecked.set(dir, ok)
    return ok
  }
  for (const f of added) {
    if (newDirs.length >= 8 || dirsChecked.size >= 40) break
    const segs = f.split('/').slice(0, -1)
    for (let i = 1; i <= segs.length; i++) {
      const dir = segs.slice(0, i).join('/')
      if (newDirs.some((d) => dir === d || dir.startsWith(`${d}/`))) break
      if (!(await existsAtBase(dir))) {
        newDirs.push(dir)
        break
      }
    }
  }

  let dependencyChanges: string[] = []
  const pkg = files.find((f) => f.path.toLowerCase() === 'package.json')
  if (pkg) {
    const old = before.head ? await git(['show', `${before.head}:${before.prefix}${pkg.path}`], root) : { code: 1, stdout: '' }
    let cur: string | null = null
    try {
      cur = readFileSync(path.join(root, pkg.path), 'utf8')
    } catch {
      cur = null
    }
    // Görev öncesinde de commit edilmemiş package.json değişikliği varsa karşılaştırma tabanı yine HEAD'dir;
    // bu durumda fark görev öncesi değişiklikleri de içerebilir → çağıran "varsayım" olarak işaretler
    dependencyChanges = dependencyDiff(old.code === 0 ? old.stdout : null, cur)
  }
  return { source: 'git', files, newDirs, dependencyChanges, committed, truncated: before.truncated || after.truncated }
}

// ---------------------------------------------------------------- test sonuçları

export interface CommandRecord {
  tool: string
  command: string
  exitCode: number | null
  timedOut: boolean
  cancelled: boolean
  output: string | null
  startedAt: number
}

export interface TestRun {
  command: string
  passed: boolean
  exitCode: number | null
  timedOut: boolean
  summary: string | null
  startedAt: number
}

// Araç adından sonra boşluk/son/ayraç gelmeli: "cat jest.config.js" test komutu sayılmaz
const END = '(?=$|[\\s;&|)])'
const TEST_CMD = new RegExp(
  `(^|[\\s;&|(])((npm|pnpm|yarn|bun)(\\s+run)?\\s+(test|tests|test:\\S+)${END}|npx\\s+(vitest|jest|mocha|playwright\\s+test|ava|tap)${END}|(vitest|jest|mocha|pytest|phpunit|rspec|ctest)${END}|python3?\\s+-m\\s+(pytest|unittest)${END}|(go|cargo|dotnet|mvn|gradle|\\.\\/gradlew|gradlew|swift|mix|deno|bun)\\s+test${END}|make\\s+(test|check)${END})`,
  'i'
)

export function isTestCommand(cmd: string): boolean {
  return TEST_CMD.test(cmd)
}

function testSummary(out: string | null): string | null {
  if (!out) return null
  const tail = out.slice(-4000)
  const counts: string[] = []
  for (const word of ['passed', 'failed', 'skipped']) {
    const all = [...tail.matchAll(new RegExp(`(\\d+)\\s+${word}`, 'gi'))]
    const last = all.at(-1)
    if (last) counts.push(`${last[1]} ${word}`)
  }
  return counts.length ? counts.join(', ') : null
}

/** Görev sırasında çalıştırılan test komutları; aynı komutun yalnızca SON çalıştırması (son durum) */
export function extractTestRuns(cmds: readonly CommandRecord[], since: number): TestRun[] {
  const last = new Map<string, TestRun>()
  for (const c of [...cmds].sort((a, b) => a.startedAt - b.startedAt)) {
    if (c.tool !== 'run_command' || c.startedAt < since || c.cancelled || !isTestCommand(c.command)) continue
    const command = oneLine(c.command, 160)
    last.set(command, {
      command,
      passed: c.exitCode === 0 && !c.timedOut,
      exitCode: c.exitCode,
      timedOut: c.timedOut,
      summary: testSummary(c.output),
      startedAt: c.startedAt
    })
  }
  return [...last.values()]
}

// ---------------------------------------------------------------- öneri üretimi

export interface CompletionInput {
  task: string
  status: 'completed' | 'failed' | 'cancelled'
  failure: string | null
  diff: TaskDiff
  tests: TestRun[]
  runId: string
  /** Mevcut KNOWN_ISSUES kayıtları (düzelen test sorunlarını "geçersiz" önermek için) */
  knownIssues?: readonly MemoryEntry[]
}

export interface CompletionPlan {
  /** Düşük riskli eklemeler (moda göre doğrudan uygulanabilir) */
  additions: MemoryChange[]
  /** Mevcut kayıtlara dokunan değişiklikler (moda göre onaya düşer) */
  revisions: MemoryChange[]
  notes: string[]
}

function filesLine(files: DiffFile[], max = 6): string {
  const a = files.reduce((n, f) => n + f.additions, 0)
  const d = files.reduce((n, f) => n + f.deletions, 0)
  const names = files.slice(0, max).map((f) => f.path)
  return `${files.length} dosya (+${a} −${d}): ${names.join(', ')}${files.length > max ? ` (+${files.length - max})` : ''}`
}

const testText = (t: TestRun): string => `\`${t.command}\``

/**
 * Görev sonucundan hafıza değişiklikleri (saf fonksiyon).
 * Hiçbir dosya değişmediyse, test çalıştırılmadıysa ve görev başarıyla bittiyse boş döner (salt soru-cevap görevleri iz bırakmaz).
 */
export function planCompletion(i: CompletionInput): CompletionPlan {
  const additions: MemoryChange[] = []
  const revisions: MemoryChange[] = []
  const notes: string[] = []
  // Sırlar kısaltmadan ÖNCE maskelenir: kısaltma anahtar sözcüğü (ör. "şifre:") kesip değeri açıkta bırakabilir
  const task = oneLine(redactSecrets(i.task || '(görev metni yok)').text, 140)
  const src = `görev:${i.runId.slice(0, 8)}`
  const gitSrc = i.diff.source === 'git' ? 'git diff' : i.diff.source === 'codepartner' ? 'CodePartner değişiklik kaydı' : 'görev kaydı'
  const files = i.diff.files
  const tests = i.tests
  const testsOk = tests.length > 0 && tests.every((t) => t.passed)
  const failedTests = tests.filter((t) => !t.passed)

  if (!files.length && !tests.length && i.status === 'completed') {
    notes.push('Dosya değişikliği veya test çalıştırması yok; hafıza güncellenmedi')
    return { additions, revisions, notes }
  }

  // 1) Görev kaydı (TASKS)
  if (i.status === 'completed') {
    if (files.length) {
      const verified = testsOk
      additions.push({
        type: 'add',
        kind: 'TASKS',
        entry: {
          text: `Tamamlandı: "${task}" — ${filesLine(files)}${verified ? `; testler geçti (${tests.map(testText).join(', ')})` : failedTests.length ? '; testler BAŞARISIZ' : '; test çalıştırılmadı, doğrulanmadı'}`,
          status: verified ? 'verified' : 'assumption',
          source: `${src}, ${gitSrc}`
        }
      })
    }
  } else {
    const why = i.status === 'cancelled' ? 'iptal edildi' : `hata: ${oneLine(i.failure ?? 'bilinmiyor', 200)}`
    additions.push({
      type: 'add',
      kind: 'TASKS',
      entry: {
        text: `Yarım kaldı (${why}): "${task}"${files.length ? ` — değişen ${filesLine(files)}` : ' — dosya değişikliği yok'}`,
        status: 'verified',
        source: `${src}, ${gitSrc}`
      }
    })
    if (i.status === 'failed' && i.failure) {
      additions.push({
        type: 'add',
        kind: 'KNOWN_ISSUES',
        entry: { text: `Görev başarısız oldu: ${oneLine(redactSecrets(i.failure).text, 300)} (görev: "${oneLine(task, 80)}")`, status: 'verified', source: src }
      })
    }
  }

  // 2) Test sonuçları
  for (const t of failedTests) {
    additions.push({
      type: 'add',
      kind: 'KNOWN_ISSUES',
      entry: {
        text: `Test başarısız: ${testText(t)} (${t.timedOut ? 'zaman aşımı' : `çıkış kodu ${t.exitCode ?? '?'}`})`,
        status: 'verified',
        source: `${src}, test çıktısı`,
        topic: `test:${t.command.toLowerCase()}`
      }
    })
  }
  for (const t of tests.filter((x) => x.passed)) {
    additions.push({
      type: 'add',
      kind: 'MEMORY',
      entry: { text: `Test komutu: ${testText(t)} (çıkış kodu 0 ile çalıştı)`, status: 'verified', source: `${src}, test çıktısı` }
    })
    // Daha önce kaydedilmiş "Test başarısız: <aynı komut>" sorunları artık geçerli değil → onaylı güncelleme önerisi
    for (const e of i.knownIssues ?? []) {
      if (e.status !== 'deprecated' && e.text.startsWith(`Test başarısız: ${testText(t)}`)) {
        revisions.push({ type: 'update', kind: 'KNOWN_ISSUES', id: e.id, patch: { status: 'deprecated', source: `${e.source}; ${src}: test artık geçiyor` } })
      }
    }
  }

  // 3) Yapı ve bağımlılık değişiklikleri
  for (const d of i.diff.newDirs) {
    additions.push({
      type: 'add',
      kind: 'ARCHITECTURE',
      entry: { text: `Yeni klasör: ${d}/ ("${oneLine(task, 80)}" görevinde eklendi; amacı ve yapıdaki yeri doğrulanmadı)`, status: 'assumption', source: `${src}, ${gitSrc}` }
    })
  }
  if (i.diff.dependencyChanges.length) {
    additions.push({
      type: 'add',
      kind: 'MEMORY',
      entry: {
        text: `package.json bağımlılık değişikliği: ${i.diff.dependencyChanges.join(', ')}`,
        // HEAD'e göre fark: görevden önce de commit edilmemiş package.json değişikliği olabilir
        status: 'assumption',
        source: `${src}, ${gitSrc}`
      }
    })
  }
  if (i.diff.truncated) notes.push('Çalışma ağacında çok fazla değişiklik var; liste kısaltıldı')
  return { additions, revisions, notes }
}

// ---------------------------------------------------------------- devir notu (bağlam sınırı)

export interface HandoffInput {
  task: string
  sessionId: string
  usedRatio: number
  plan: ReadonlyArray<{ title: string; status: 'pending' | 'in_progress' | 'done' }>
  changedFiles: string[]
  lastTests: TestRun[]
}

/** Bağlam sınırına yaklaşıldığında HANDOFF.md'ye eklenecek kayıt (deterministik; model çağrısı yok) */
export function handoffChange(h: HandoffInput): MemoryChange {
  const plan = h.plan.length
    ? ` Plan: ${h.plan.slice(0, 8).map((s) => `${s.status === 'done' ? '[x]' : s.status === 'in_progress' ? '[~]' : '[ ]'} ${oneLine(s.title, 60)}`).join('; ')}.`
    : ''
  const files = h.changedFiles.length ? ` Değişen dosyalar: ${h.changedFiles.slice(0, 10).join(', ')}${h.changedFiles.length > 10 ? ` (+${h.changedFiles.length - 10})` : ''}.` : ''
  const tests = h.lastTests.length ? ` Son testler: ${h.lastTests.map((t) => `${testText(t)} ${t.passed ? 'geçti' : 'başarısız'}`).join(', ')}.` : ''
  return {
    type: 'add',
    kind: 'HANDOFF',
    entry: {
      text: `Bağlam sınırına yaklaşıldı (%${Math.round(h.usedRatio * 100)}, oturum ${h.sessionId.slice(0, 8)}): görev "${oneLine(redactSecrets(h.task).text, 120)}" sürüyor.${plan}${files}${tests} Sonraki ajan bu durumdan devam etmeli; tamamlanmamış adımlar doğrulanmadı.`,
      status: 'verified',
      source: `oturum:${h.sessionId.slice(0, 8)}`
    }
  }
}
