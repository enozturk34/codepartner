// Proje açılış taraması (talimat, mimari, dokümantasyon, yığın) ve yeni proje iskeleti.
// Model çağrısı ve ağ erişimi yoktur. Tarama proje klasörüne YAZMAZ; sonuç bellekte ve (verilirse) uygulama
// veri klasöründe önbelleğe alınır. İskelet yalnızca boş klasörde ve yalnızca var olmayan dosyaları oluşturur.
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { redactSecrets, sanitizeInstructionText, type ProjectMemory } from '../../projectMemory'
import { instructionCandidates } from './context-builder'

export const SCAN_VERSION = 1

export interface ProjectScan {
  version: typeof SCAN_VERSION
  root: string
  fingerprint: string
  scannedAt: string
  stack: string[]
  packageManager: string | null
  scripts: Record<string, string>
  instructionFiles: string[]
  architectureDocs: string[]
  docs: { count: number; files: string[] }
  topLevel: string[]
  memoryFiles: string[]
  conflicts: string[]
  stale: string[]
  warnings: string[]
}

const IGNORED_TOP = new Set(['node_modules', '.git', 'dist', 'out', 'build', '.next', 'target', 'bin', 'obj', '.venv', 'venv', '__pycache__', 'coverage', '.idea', '.vscode'])
const INSTRUCTION_NAMES = /^(codepartner|agents|claude|gemini)\.md$|^\.cursorrules$|^\.windsurfrules$|copilot-instructions\.md$|^\.cursor\/rules\//i
const STACK_MARKERS: Array<[RegExp, string]> = [
  [/^package\.json$/i, 'Node.js'],
  [/^tsconfig(\..+)?\.json$/i, 'TypeScript'],
  [/^(pyproject\.toml|requirements\.txt|setup\.py|pipfile)$/i, 'Python'],
  [/^cargo\.toml$/i, 'Rust'],
  [/^go\.mod$/i, 'Go'],
  [/\.(csproj|sln|fsproj)$/i, '.NET'],
  [/^(pom\.xml|build\.gradle(\.kts)?)$/i, 'JVM'],
  [/^composer\.json$/i, 'PHP'],
  [/^gemfile$/i, 'Ruby'],
  [/^deno\.jsonc?$/i, 'Deno'],
  [/^electron\.vite\.config\.(ts|js|mjs)$|^electron-builder\.ya?ml$/i, 'Electron']
]
const LOCKFILES: Array<[RegExp, string]> = [
  [/^pnpm-lock\.yaml$/i, 'pnpm'],
  [/^yarn\.lock$/i, 'yarn'],
  [/^bun\.lockb?$/i, 'bun'],
  [/^package-lock\.json$/i, 'npm'],
  [/^poetry\.lock$/i, 'poetry'],
  [/^uv\.lock$/i, 'uv'],
  [/^cargo\.lock$/i, 'cargo']
]
const SCRIPT_KEYS = ['test', 'build', 'lint', 'typecheck', 'dev', 'start', 'format']
/** Yeni proje sayılmasını engellemeyen girdiler */
const EMPTY_OK = new Set(['.git', '.ds_store', 'desktop.ini', 'thumbs.db', '.gitkeep'])

function listDir(abs: string): string[] {
  try {
    return readdirSync(abs).sort()
  } catch {
    return []
  }
}

function sig(abs: string): string {
  try {
    const s = statSync(abs)
    return `${s.size}:${Math.floor(s.mtimeMs)}`
  } catch {
    return '-'
  }
}

function clean(s: string, max: number): string {
  const t = sanitizeInstructionText(redactSecrets(s).text).text.replace(/\s+/g, ' ').trim()
  return t.length > max ? `${t.slice(0, max - 1)}…` : t
}

/**
 * Tarama imzası: kök listesi + talimat/doküman adaylarının ve yığın dosyalarının boyut/mtime'ı + .codepartner listesi.
 * Yalnızca dizin listeleme ve stat; içerik okunmaz.
 */
export function scanFingerprint(root: string): string {
  const top = listDir(root)
  const parts: string[] = [`v${SCAN_VERSION}`, top.join('/')]
  for (const c of instructionCandidates(root)) parts.push(`${c}=${sig(path.join(root, c))}`)
  for (const n of top) if (STACK_MARKERS.some(([re]) => re.test(n)) || LOCKFILES.some(([re]) => re.test(n))) parts.push(`${n}=${sig(path.join(root, n))}`)
  const cp = top.find((n) => n.toLowerCase() === '.codepartner')
  if (cp) for (const n of listDir(path.join(root, cp))) parts.push(`${cp}/${n}=${sig(path.join(root, cp, n))}`)
  return createHash('sha256').update(parts.join('\n')).digest('hex').slice(0, 32)
}

/** Proje taraması: model çağrısı yok, diske yazmaz */
export function scanProject(mem: ProjectMemory, now: Date = new Date()): ProjectScan {
  const root = mem.root
  const top = listDir(root)
  const warnings: string[] = []
  const stack = [...new Set(top.flatMap((n) => STACK_MARKERS.filter(([re]) => re.test(n)).map(([, s]) => s)))]
  const lock = LOCKFILES.find(([re]) => top.some((n) => re.test(n)))
  let packageManager = lock ? lock[1] : null
  const scripts: Record<string, string> = {}
  const pkgName = top.find((n) => n.toLowerCase() === 'package.json')
  if (pkgName) {
    try {
      const pkg = JSON.parse(readFileSync(path.join(root, pkgName), 'utf8')) as { scripts?: Record<string, unknown>; packageManager?: unknown }
      for (const k of SCRIPT_KEYS) {
        const v = pkg.scripts?.[k]
        if (typeof v === 'string' && v.trim()) scripts[k] = clean(v, 120)
      }
      if (!packageManager && typeof pkg.packageManager === 'string') packageManager = clean(pkg.packageManager.split('@')[0] ?? '', 20) || null
      if (!packageManager) packageManager = 'npm'
    } catch {
      warnings.push('package.json okunamadı veya geçersiz JSON')
    }
  }
  const cands = instructionCandidates(root)
  const instructionFiles = cands.filter((c) => INSTRUCTION_NAMES.test(c))
  const docsFiles = cands.filter((c) => /^docs\//i.test(c))
  const architectureDocs = [
    ...cands.filter((c) => /architecture|mimari|design|adr/i.test(c)),
    ...(['ARCHITECTURE', 'DECISIONS'] as const).map((k) => mem.locate(k)).filter((l) => l.exists).map((l) => l.path)
  ]
  const topLevel = top
    .filter((n) => !IGNORED_TOP.has(n.toLowerCase()) && !n.startsWith('.'))
    .filter((n) => {
      try {
        return statSync(path.join(root, n)).isDirectory()
      } catch {
        return false
      }
    })
    .slice(0, 30)
    .map((n) => `${n}/`)
  const memoryFiles = mem.readAll().map((d) => d.path)
  let conflicts: string[] = []
  let stale: string[] = []
  try {
    const a = mem.analyze()
    conflicts = a.conflicts.map((c) => clean(c.message, 240)).slice(0, 10)
    stale = a.stale.map((s) => clean(`${s.source}: ${s.detail}`, 240)).slice(0, 10)
  } catch (e) {
    warnings.push(`Çelişki/eskime analizi yapılamadı: ${(e as Error).message}`)
  }
  return {
    version: SCAN_VERSION,
    root,
    fingerprint: scanFingerprint(root),
    scannedAt: now.toISOString(),
    stack,
    packageManager,
    scripts,
    instructionFiles,
    architectureDocs: [...new Set(architectureDocs)],
    docs: { count: docsFiles.length, files: docsFiles.slice(0, 20) },
    topLevel,
    memoryFiles,
    conflicts,
    stale,
    warnings
  }
}

/** Bağlamın "Proje özeti" katmanı (kısa, deterministik) */
export function scanSummary(s: ProjectScan): string {
  const lines: string[] = []
  if (s.stack.length) lines.push(`- Yığın: ${s.stack.join(', ')}`)
  if (s.packageManager) lines.push(`- Paket yöneticisi: ${s.packageManager}`)
  const sc = Object.entries(s.scripts)
  if (sc.length) lines.push(`- Betikler (package.json): ${sc.map(([k, v]) => `${k}: \`${v}\``).join('; ')}`)
  if (s.instructionFiles.length) lines.push(`- Talimat dosyaları: ${s.instructionFiles.join(', ')}`)
  if (s.architectureDocs.length) lines.push(`- Mimari/karar belgeleri: ${s.architectureDocs.slice(0, 8).join(', ')}`)
  if (s.docs.count) lines.push(`- Belgeler: docs/ (${s.docs.count} dosya)`)
  if (s.topLevel.length) lines.push(`- Üst düzey klasörler: ${s.topLevel.join(', ')}`)
  if (s.memoryFiles.length) lines.push(`- Proje hafızası: ${s.memoryFiles.join(', ')}`)
  if (s.conflicts.length) lines.push(`- Hafıza/talimat çelişkileri (${s.conflicts.length}): ${s.conflicts.slice(0, 3).join(' | ')}`)
  if (s.stale.length) lines.push(`- Eskimiş olabilecek bilgiler (${s.stale.length}): ${s.stale.slice(0, 3).join(' | ')}`)
  return lines.join('\n')
}

/** Klasör boş mu (yalnızca .git ve sistem dosyaları varsa boş sayılır) */
export function isEmptyProject(root: string): boolean {
  return listDir(root).every((n) => EMPTY_OK.has(n.toLowerCase()))
}

export const AGENTS_TEMPLATE = [
  '# AGENTS.md',
  '',
  'Bu dosya, bu projede çalışan yapay zekâ kodlama ajanları için ortak talimatları içerir (CodePartner, Claude Code, Codex…).',
  '',
  '## Proje',
  '- Amaç: (doldurun)',
  '',
  '## Komutlar',
  '- Kurulum: (doldurun)',
  '- Test: (doldurun)',
  '- Derleme: (doldurun)',
  '',
  '## Kurallar',
  '- (doldurun)',
  ''
].join('\n')

export const CODEPARTNER_TEMPLATE = [
  '@AGENTS.md',
  '',
  "Ortak talimatlar için AGENTS.md dosyasına bakın. Yalnızca CodePartner'a özgü ek kuralları bu dosyaya yazın.",
  ''
].join('\n')

export interface ScaffoldResult {
  created: string[]
  skipped: string[]
  memory: 'applied' | 'queued' | 'noop' | 'blocked' | 'conflict' | 'skipped'
}

/** Dosyayı yalnızca yoksa oluşturur (büyük/küçük harf duyarsız denetim + 'wx' ile yarış güvenli) */
function createIfMissing(root: string, name: string, content: string): boolean {
  if (listDir(root).some((n) => n.toLowerCase() === name.toLowerCase())) return false
  try {
    writeFileSync(path.join(root, name), content, { encoding: 'utf8', flag: 'wx' })
    return true
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'EEXIST') return false
    throw e
  }
}

/**
 * Yeni (boş) proje iskeleti: minimal AGENTS.md + CODEPARTNER.md ve .codepartner/MEMORY.md (+ .gitignore, yerel durum).
 * Mevcut hiçbir dosyanın üzerine yazmaz. read_only: hiçbir şey; manual: talimat dosyaları oluşturulmaz, hafıza kaydı onaya düşer.
 */
export function scaffoldProject(mem: ProjectMemory, now: Date = new Date()): ScaffoldResult {
  const res: ScaffoldResult = { created: [], skipped: [], memory: 'skipped' }
  if (mem.mode === 'read_only') {
    res.skipped.push('AGENTS.md', 'CODEPARTNER.md', '.codepartner/MEMORY.md')
    return res
  }
  mkdirSync(mem.root, { recursive: true })
  if (mem.mode === 'manual') {
    res.skipped.push('AGENTS.md', 'CODEPARTNER.md')
  } else {
    for (const [name, content] of [
      ['AGENTS.md', AGENTS_TEMPLATE],
      ['CODEPARTNER.md', CODEPARTNER_TEMPLATE]
    ] as const) {
      if (createIfMissing(mem.root, name, content)) res.created.push(name)
      else res.skipped.push(name)
    }
  }
  const memLoc = mem.locate('MEMORY')
  if (memLoc.exists) {
    res.skipped.push(memLoc.path)
    res.memory = 'noop'
    return res
  }
  const day = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
  const r = mem.propose(
    [
      {
        type: 'replaceBlock',
        kind: 'MEMORY',
        content: `Proje CodePartner ile oluşturuldu (${day}). Kalıcı proje bilgileri (komutlar, kurallar, tercihler) bu dosyada tutulur; doğrulanmamış bilgiler "varsayım" olarak işaretlenir.`,
        source: 'codepartner:scaffold'
      }
    ],
    { reason: 'Yeni proje iskeleti', actor: 'codepartner' }
  )
  res.memory = r.status
  if (r.status === 'applied') res.created.push(...r.files.filter((f) => !f.noop).map((f) => f.path))
  return res
}
