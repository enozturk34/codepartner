// Talimat keşfi ve birleştirme.
//
// Öncelik (büyük olan kazanır; çelişkide kazanan taraf raporlanır):
//   CODEPARTNER.md (uygulamaya özel)  100
//   AGENTS.md (ortak kaynak)           90
//   CLAUDE.md                          60
//   GEMINI.md                          55
//   .github/copilot-instructions.md,
//   .cursorrules, .cursor/rules/*,
//   .windsurfrules                     50
//   README.md / docs/ / CHANGELOG.md   20 / 15 / 10  (yalnızca bağlam; talimat değildir)
// Alt klasördeki AGENTS.md/CODEPARTNER.md (scopeDir verilirse) her derinlik için +200 alır:
// hedefe en yakın dosya daha özgüldür.
//
// Birleştirme: kaynaklar öncelik sırasıyla işlenir; paragraf/madde düzeyinde normalize edilmiş
// tekrarlar yalnızca ilk (en yüksek öncelikli) yerde tutulur. Başka dosyaya yönlendiren kısa
// dosyalar ("@AGENTS.md", "AGENTS.md dosyasına bakın") ve birebir kopyalar takma ad sayılır.
import { readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { resolveWithinRoot } from '../security/paths'
import { detectConflicts, detectStale, type Conflict, type StaleFinding } from './conflicts'
import { normalizeText } from './document'
import { readHead, resolveCaseInsensitive, sha256, toPosix } from './fsutil'
import { redactSecrets } from './secrets'
import { sanitizeInstructionText, UNTRUSTED_PREAMBLE, wrapUntrusted, type InjectionFinding } from './sanitize'

export type InstructionRole = 'app' | 'shared' | 'compat' | 'context'

export interface InstructionSource {
  path: string
  role: InstructionRole
  priority: number
  size: number
  mtimeMs: number
  hash: string
  /** Sanitize + gizli veri filtresinden geçmiş içerik */
  content: string
  truncated: boolean
  /** Başka bir kaynağa yönlendiren veya onun kopyası olan dosya */
  aliasOf?: string
  injections: InjectionFinding[]
  secretsRedacted: number
}

export interface DuplicateInfo {
  excerpt: string
  keptIn: string
  droppedFrom: string
}

export interface InstructionBundle {
  sources: InstructionSource[]
  /** İsteme hazır, etiketlenmiş metin (boşsa hiç kaynak yok) */
  text: string
  duplicates: DuplicateInfo[]
  conflicts: Conflict[]
  stale: StaleFinding[]
  warnings: string[]
  /** Tüm kaynak hash'lerinden türetilen özet (önbellek anahtarı) */
  hash: string
}

export interface DiscoverOptions {
  /** Alt klasör talimatlarını da topla (proje köküne göre göreli klasör) */
  scopeDir?: string
  includeContext?: boolean
  maxFileBytes?: number
}

export interface MergeOptions {
  maxTotalChars?: number
  maxPerSource?: number
  maxContextChars?: number
  now?: Date
}

interface Spec {
  path: string
  role: InstructionRole
  priority: number
}

const ROOT_SPECS: readonly Spec[] = [
  { path: 'CODEPARTNER.md', role: 'app', priority: 100 },
  { path: 'AGENTS.md', role: 'shared', priority: 90 },
  { path: 'CLAUDE.md', role: 'compat', priority: 60 },
  { path: 'GEMINI.md', role: 'compat', priority: 55 },
  { path: '.github/copilot-instructions.md', role: 'compat', priority: 50 },
  { path: '.cursorrules', role: 'compat', priority: 50 },
  { path: '.windsurfrules', role: 'compat', priority: 50 }
]
const CONTEXT_SPECS: readonly Spec[] = [
  { path: 'README.md', role: 'context', priority: 20 },
  { path: 'CHANGELOG.md', role: 'context', priority: 10 }
]
/**
 * Ajanın genel dosya araçlarına karşı korunan proje yolları (köke göre, "/" ayraçlı):
 *  - state: .codepartner/.state/** (hafıza geçmişi, öneri kuyruğu, hash kayıtları): ajan araçlarıyla yazılamaz
 *  - instruction: kullanıcının talimat dosyaları (her derinlikte AGENTS.md/CODEPARTNER.md, kökte CLAUDE.md, GEMINI.md,
 *    Copilot/Cursor/Windsurf/Cline kuralları): her izin modunda kullanıcı onayı gerekir
 *  - memory: .codepartner/*.md (yönetilen hafıza belgeleri; risk politikası dışında yazım): her modda onay
 */
export function protectedProjectPath(rel: string): 'state' | 'instruction' | 'memory' | null {
  const r = rel.replace(/\\/g, '/').replace(/^\.\//, '').toLowerCase()
  if (!r || r.startsWith('../')) return null
  if (r === '.codepartner/.state' || r.startsWith('.codepartner/.state/')) return 'state'
  if (r.startsWith('.codepartner/')) return 'memory'
  if (r === '.codepartner') return 'state' // klasörün tamamını silme/taşıma
  const base = r.split('/').pop() ?? ''
  if (base === 'agents.md' || base === 'codepartner.md') return 'instruction'
  if (ROOT_SPECS.some((s) => s.path.toLowerCase() === r)) return 'instruction'
  if (r === '.clinerules' || r.startsWith('.clinerules/') || r.startsWith('.cursor/rules/') || r === '.cursor/rules') return 'instruction'
  return null
}

const DEFAULT_MAX_FILE_BYTES = 512 * 1024
const DOCS_INDEX_LIMIT = 40

function readSource(root: string, rel: string, spec: Omit<Spec, 'path'>, maxBytes: number, warnings: string[]): InstructionSource | null {
  let abs: string
  try {
    abs = resolveWithinRoot(root, rel)
  } catch (e) {
    warnings.push(`${rel} okunmadı: ${(e as Error).message}`)
    return null
  }
  let st
  try {
    st = statSync(abs)
  } catch {
    return null
  }
  if (!st.isFile()) return null
  if (st.size > maxBytes) {
    warnings.push(`${rel} çok büyük (${st.size} bayt); atlandı`)
    return null
  }
  const raw = readFileSync(abs, 'utf8')
  let body = raw.replace(/^﻿/, '')
  if (rel.endsWith('.mdc')) body = stripFrontmatter(body)
  const san = sanitizeInstructionText(body)
  const red = redactSecrets(san.text)
  if (san.findings.length) warnings.push(`${rel}: ${san.findings.length} şüpheli talimat satırı etkisizleştirildi (${[...new Set(san.findings.map((f) => f.type))].join(', ')})`)
  if (red.findings.length) warnings.push(`${rel}: ${red.findings.length} gizli veri maskelendi`)
  return {
    path: rel,
    role: spec.role,
    priority: spec.priority,
    size: st.size,
    mtimeMs: Math.floor(st.mtimeMs),
    hash: sha256(raw),
    content: red.text.trim(),
    truncated: false,
    injections: san.findings,
    secretsRedacted: red.findings.length
  }
}

/** .mdc ön bilgisini çıkarır; glob kapsamı varsa okunur bir notla korur */
function stripFrontmatter(text: string): string {
  const m = /^---\n([\s\S]*?)\n---\n?/.exec(text.replace(/\r\n/g, '\n'))
  if (!m) return text
  const globs = /^globs:\s*(.+)$/m.exec(m[1]!)?.[1]?.trim()
  const always = /^alwaysApply:\s*true/m.test(m[1]!)
  const note = globs && !always ? `(Yalnızca şu dosyalar için geçerli: ${globs})\n\n` : ''
  return note + text.replace(/\r\n/g, '\n').slice(m[0].length)
}

function listDir(abs: string): string[] {
  try {
    return readdirSync(abs).sort()
  } catch {
    return []
  }
}

function docsIndex(root: string): InstructionSource | null {
  const docsName = resolveCaseInsensitive(root, 'docs')
  if (!docsName) return null
  const lines: string[] = []
  const walk = (relDir: string, depth: number): void => {
    for (const name of listDir(path.join(root, relDir))) {
      if (lines.length >= DOCS_INDEX_LIMIT) return
      const rel = `${relDir}/${name}`
      let st
      try {
        st = statSync(path.join(root, rel))
      } catch {
        continue
      }
      if (st.isDirectory() && depth < 2 && !name.startsWith('.')) walk(rel, depth + 1)
      else if (st.isFile() && /\.(md|mdx|txt)$/i.test(name)) {
        let title = ''
        try {
          resolveWithinRoot(root, rel)
          // Yalnızca baştaki 4 KB okunur (büyük belge tümüyle belleğe alınmasın)
          const head = readHead(path.join(root, rel), 4096).slice(0, 2000)
          title = /^#\s+(.+)$/m.exec(head)?.[1]?.trim() ?? ''
        } catch {
          continue
        }
        lines.push(`- ${rel}${title ? ` — ${title}` : ''}`)
      }
    }
  }
  walk(docsName, 0)
  if (!lines.length) return null
  const content = sanitizeInstructionText(`Belgeler (yalnızca dizin; gerektiğinde dosyayı okuyun):\n${lines.join('\n')}`)
  return {
    path: `${docsName}/`,
    role: 'context',
    priority: 15,
    size: 0,
    mtimeMs: 0,
    hash: sha256(lines.join('\n')),
    content: redactSecrets(content.text).text,
    truncated: lines.length >= DOCS_INDEX_LIMIT,
    injections: content.findings,
    secretsRedacted: 0
  }
}

/** Projedeki talimat ve bağlam dosyalarını bulur (öncelik sırasıyla). Diske yazmaz. */
export function discoverInstructions(root: string, opts: DiscoverOptions = {}): { sources: InstructionSource[]; warnings: string[] } {
  const warnings: string[] = []
  const maxBytes = opts.maxFileBytes ?? DEFAULT_MAX_FILE_BYTES
  const out: InstructionSource[] = []
  const add = (rel: string | null, spec: Omit<Spec, 'path'>): void => {
    if (!rel || out.some((s) => s.path.toLowerCase() === rel.toLowerCase())) return
    const s = readSource(root, rel, spec, maxBytes, warnings)
    if (s) out.push(s)
  }
  for (const spec of ROOT_SPECS) add(resolveCaseInsensitive(root, spec.path), spec)

  const rulesDir = resolveCaseInsensitive(root, '.cursor/rules')
  if (rulesDir) {
    for (const name of listDir(path.join(root, rulesDir))) {
      if (/\.(md|mdc)$/i.test(name)) add(`${rulesDir}/${name}`, { role: 'compat', priority: 50 })
    }
  }

  if (opts.scopeDir) {
    const rel = toPosix(path.relative(root, path.resolve(root, opts.scopeDir)))
    if (rel && !rel.startsWith('..') && !path.isAbsolute(rel)) {
      const segs = rel.split('/').filter(Boolean)
      for (let d = 1; d <= segs.length; d++) {
        const dir = segs.slice(0, d).join('/')
        const real = resolveCaseInsensitive(root, dir)
        if (!real) break
        add(resolveCaseInsensitive(root, `${real}/CODEPARTNER.md`), { role: 'app', priority: 100 + d * 200 })
        add(resolveCaseInsensitive(root, `${real}/AGENTS.md`), { role: 'shared', priority: 90 + d * 200 })
      }
    }
  }

  if (opts.includeContext !== false) {
    for (const spec of CONTEXT_SPECS) add(resolveCaseInsensitive(root, spec.path), spec)
    const docs = docsIndex(root)
    if (docs) out.push(docs)
  }

  out.sort((a, b) => b.priority - a.priority || a.path.localeCompare(b.path))
  markAliases(out)
  return { sources: out, warnings }
}

function markAliases(sources: InstructionSource[]): void {
  const seen = new Map<string, string>()
  for (const s of sources) {
    if (s.role === 'context') continue
    const norm = normalizeText(s.content)
    const dupOf = seen.get(sha256(norm))
    if (dupOf) {
      s.aliasOf = dupOf
      continue
    }
    if (s.content.length < 400) {
      const target = sources.find(
        (o) =>
          o !== s &&
          o.role !== 'context' &&
          new RegExp(`(^|[\\s@(\\[/])${o.path.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(s.content) &&
          /(@|see|bkz|bakın|bakınız|refer|follow|uyun|geçerli|kullanın|okuyun|→)/i.test(s.content)
      )
      if (target) {
        s.aliasOf = target.path
        continue
      }
    }
    seen.set(sha256(norm), s.path)
  }
}

/** Metni paragraf/madde parçalarına böler; kod blokları bölünmez */
function chunks(text: string): string[] {
  const out: string[] = []
  let buf: string[] = []
  let fence = false
  const flush = (): void => {
    if (buf.length) out.push(buf.join('\n'))
    buf = []
  }
  for (const line of text.split('\n')) {
    if (/^\s*(```|~~~)/.test(line)) {
      if (!fence) flush()
      buf.push(line)
      fence = !fence
      if (!fence) flush()
      continue
    }
    if (fence) {
      buf.push(line)
      continue
    }
    if (!line.trim()) {
      flush()
      continue
    }
    if (/^\s{0,3}([-*+]|\d+[.)])\s+/.test(line) || /^#{1,6}\s/.test(line)) {
      flush()
      buf.push(line)
      if (/^#{1,6}\s/.test(line)) flush()
      continue
    }
    buf.push(line)
  }
  flush()
  return out
}

function chunkKey(c: string): string {
  return normalizeText(c.replace(/^\s{0,3}([-*+]|\d+[.)])\s+/, ''))
}

function truncate(text: string, max: number): { text: string; truncated: boolean } {
  if (text.length <= max) return { text, truncated: false }
  const cut = text.lastIndexOf('\n', max)
  return { text: text.slice(0, cut > max * 0.6 ? cut : max) + '\n… (kısaltıldı)', truncated: true }
}

/** Kaynakları öncelik sırasıyla birleştirir, tekrarları ayıklar, çelişkileri raporlar. */
export function mergeInstructions(root: string, sources: readonly InstructionSource[], opts: MergeOptions = {}, discoverWarnings: readonly string[] = []): InstructionBundle {
  const maxTotal = opts.maxTotalChars ?? 16_000
  const maxPer = opts.maxPerSource ?? 8_000
  const maxCtx = opts.maxContextChars ?? 2_500
  const warnings = [...discoverWarnings]
  const duplicates: DuplicateInfo[] = []
  const seen = new Map<string, string>()
  const blocks: string[] = []
  let total = 0
  const ordered = [...sources].sort((a, b) => b.priority - a.priority || a.path.localeCompare(b.path))

  for (const s of ordered) {
    if (s.aliasOf) {
      duplicates.push({ excerpt: '(dosyanın tamamı)', keptIn: s.aliasOf, droppedFrom: s.path })
      continue
    }
    let body: string
    if (s.role === 'context') {
      body = s.content
    } else {
      const kept: string[] = []
      for (const c of chunks(s.content)) {
        const key = chunkKey(c)
        const isHeading = /^#{1,6}\s/.test(c)
        if (!isHeading && key.length >= 12) {
          const prev = seen.get(key)
          if (prev) {
            duplicates.push({ excerpt: c.trim().slice(0, 100), keptIn: prev, droppedFrom: s.path })
            continue
          }
          seen.set(key, s.path)
        }
        kept.push(c)
      }
      body = kept.join('\n\n')
    }
    const t = truncate(body, s.role === 'context' ? maxCtx : maxPer)
    if (t.truncated) s.truncated = true
    if (!t.text.trim()) continue
    const block =
      s.role === 'context'
        ? wrapUntrusted('project_context', { source: s.path }, t.text)
        : wrapUntrusted('project_instructions', { priority: s.priority, role: s.role, source: s.path }, t.text)
    if (total + block.length > maxTotal) {
      warnings.push(`${s.path} bağlam bütçesi aşıldığı için isteme eklenmedi`)
      continue
    }
    total += block.length
    blocks.push(block)
  }

  const instructionSources = sources.filter((s) => s.role !== 'context' && !s.aliasOf)
  const statements = instructionSources.flatMap((s) =>
    chunks(s.content)
      .filter((c) => !/^#{1,6}\s/.test(c) && !/^\s*(```|~~~)/.test(c))
      .map((c) => ({ text: c, source: s.path, priority: s.priority }))
  )
  const conflicts = detectConflicts(statements).filter((c) => c.type !== 'negation' || c.sides.some((x) => x.source !== c.sides[0]!.source))
  const stale = detectStale(statements, { root, now: opts.now ?? new Date(), backtickOnly: true })

  const precedence =
    'Öncelik: CODEPARTNER.md > AGENTS.md > CLAUDE.md > GEMINI.md > diğer araç kuralları; README/docs/CHANGELOG yalnızca bağlamdır. Çelişkide yüksek öncelikli kaynak geçerlidir.'
  const conflictNote = conflicts.length
    ? '\nTespit edilen çelişkiler:\n' + conflicts.map((c) => `- ${c.message}`).join('\n')
    : ''
  const text = blocks.length ? `${UNTRUSTED_PREAMBLE}\n${precedence}${conflictNote}\n\n${blocks.join('\n\n')}` : ''
  const hash = sha256(ordered.map((s) => `${s.path}:${s.hash}`).join('\n'))
  return { sources: [...sources], text, duplicates, conflicts, stale, warnings, hash }
}

/** Keşif + birleştirme tek adımda */
export function loadInstructions(root: string, opts: DiscoverOptions & MergeOptions = {}): InstructionBundle {
  const { sources, warnings } = discoverInstructions(root, opts)
  return mergeInstructions(root, sources, opts, warnings)
}
