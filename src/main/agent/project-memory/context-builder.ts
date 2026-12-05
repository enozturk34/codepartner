// Katmanlı, bütçeli proje bağlamı oluşturucu.
//
// Katmanlar (istemde bu sırayla, sistem isteminin GÜVENLİK kurallarından SONRA, veri etiketleriyle):
//   1. Proje özeti      — açılış taramasının (scan.ts) kısa sonucu
//   2. Talimatlar       — CODEPARTNER.md > AGENTS.md > CLAUDE.md > … bölüm bölüm; sığmayanlar başlık listesi olarak özetlenir
//   3. Hafıza           — HANDOFF ve KNOWN_ISSUES tamamen, diğer türlerden doğrulanmış kayıtlar; kalanlar sayı olarak
//   4. Göreve özel      — görev metnindeki anahtar kelime ve dosya yollarıyla eşleşen, 2-3'e sığmamış bölüm/kayıtlar
//                         ve görevdeki klasörlere ait alt klasör AGENTS.md/CODEPARTNER.md (kapsam)
// 1-3 görevden bağımsızdır (aynı dosyalar → aynı metin; istem önbelleği bozulmaz). 4 görevle değişir ve en sona eklenir.
//
// Bütçe: hedef modelin bağlam penceresinin ~%10'u (en az 200, en çok 12 000 token; küçük pencerelerde en çok %20).
// Toplam metin estimateTextTokens ile ölçülür ve bütçeyi asla aşmaz.
//
// Önbellek: her istekte dosyalar okunmaz. Aday dosyaların boyut+mtime imzası değişmediyse önceki ayrıştırma kullanılır;
// imza değiştiyse içerik hash'i karşılaştırılır, yalnızca içerik gerçekten değiştiyse yeniden keşif/ayrıştırma yapılır.
import { createHash } from 'node:crypto'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import path from 'node:path'
import { estimateTextTokens } from '@shared/token-estimate'
import {
  discoverInstructions,
  mergeInstructions,
  parseDocument,
  redactSecrets,
  sanitizeInstructionText,
  wrapUntrusted,
  UNTRUSTED_PREAMBLE,
  type InstructionSource,
  type MemoryEntry,
  type MemoryKind,
  type ProjectMemory
} from '../../projectMemory'
import { hasSymlinkSegment } from '../../projectMemory/fsutil'
import { keywords, normKey, relevance, taskQuery, type TaskQuery } from './text'

export const DEFAULT_CONTEXT_WINDOW = 32_768
/** Önbellek imzası için içerik hash'i hesaplanacak en büyük dosya */
const MAX_HASH_BYTES = 1024 * 1024
/** İsteme alınacak en büyük hafıza belgesi (store.ts MAX_FILE_BYTES ile aynı) */
const MAX_MEMORY_DOC_BYTES = 512 * 1024
const BUDGET_RATIO = 0.1
const MIN_BUDGET = 200
const MAX_BUDGET = 12_000
const STABLE_SHARE = 0.65
const SUMMARY_SHARE = 0.15
const INSTRUCTION_SHARE = 0.55
const MAX_CHUNK_CHARS = 1_500
const MAX_OMITTED_LISTED = 20
const GROUP_OVERHEAD = 30

/** Model bağlam penceresine göre proje bağlamı token bütçesi */
export function contextBudgetTokens(window?: number | null): number {
  const w = window && window > 0 ? window : DEFAULT_CONTEXT_WINDOW
  return Math.max(Math.min(MIN_BUDGET, Math.floor(w * 0.2)), Math.min(MAX_BUDGET, Math.floor(w * BUDGET_RATIO)))
}

export interface BuildContextInput {
  task?: string | null
  /** Hedef modelin bağlam penceresi (bilinmiyorsa varsayılan 32k) */
  contextWindow?: number | null
  /** Ek üst sınır (token); pencere bütçesinden büyükse yok sayılır */
  maxTokens?: number
  /** Karakter üst sınırı (ör. Claude Code --append-system-prompt) */
  maxChars?: number
  /** Proje özeti katmanı (açılış taraması) */
  summary?: string | null
}

export interface BuiltContext {
  /** stable + relevant (isteme eklenecek tam metin; boş olabilir) */
  text: string
  /** Görevden bağımsız katmanlar (1-3) */
  stable: string
  /** Göreve özel katman (4) */
  relevant: string
  tokens: number
  budgetTokens: number
  cache: 'hit' | 'revalidated' | 'miss'
  included: { instructions: number; memory: number; relevantInstructions: number; relevantMemory: number }
  omitted: { instructions: number; memory: number }
  /** Bağlama kaynak olan talimat dosyaları */
  sources: string[]
  warnings: string[]
}

export interface BuilderStats {
  hits: number
  revalidated: number
  misses: number
  /** Önbellek doğrulaması veya yeniden ayrıştırma için okunan dosya sayısı (toplam) */
  filesRead: number
}

interface Sig {
  size: number
  mtimeMs: number
  hash: string
}

interface Item {
  key: string
  group: string
  attrs: Record<string, string | number>
  tag: 'project_instructions' | 'project_memory'
  text: string
  tokens: number
  prio: number
  order: number
  kw: string[]
  lower: string
  label: string
  /** Kararlı katmana aday mı */
  stableCandidate: boolean
  /** Kapsam (alt klasör) talimatı: göreve özel katmanda en öncelikli */
  scoped?: boolean
}

interface InstrCache {
  sigs: Map<string, Sig>
  sources: InstructionSource[]
  conflicts: string[]
  warnings: string[]
  /** Kararlı (kök) talimat öğeleri ve tekrar ayıklama anahtarları — içerik değişmedikçe yeniden üretilmez */
  items?: Item[]
  seen?: Set<string>
}

interface MemDoc {
  kind: MemoryKind
  path: string
  sig: Sig
  entries: MemoryEntry[]
  freeText: string
}

const MEMORY_ORDER: MemoryKind[] = ['HANDOFF', 'KNOWN_ISSUES', 'DECISIONS', 'ARCHITECTURE', 'MEMORY', 'LESSONS_LEARNED', 'TASKS']
const ALWAYS_KINDS: ReadonlySet<MemoryKind> = new Set(['HANDOFF', 'KNOWN_ISSUES'])
/** memory_save aracıyla kaydedilip MEMORY.md'ye yansıtılan kayıtların kaynağı (bu kayıtlar her görevde bağlama adaydır) */
export const MEMORY_SAVE_SOURCE = 'ajan (memory_save)'
/** HANDOFF (devir notu) için kararlı katmanda ayrılan pay: küçük pencerelerde de en güncel devir notu bağlama girer */
const HANDOFF_SHARE = 0.3
const PLACEHOLDER = /\((doldurun|fill in|todo|tbd)\)\s*$/i

function sha(s: string | Buffer): string {
  return createHash('sha256').update(s).digest('hex')
}

function listDir(abs: string): string[] {
  try {
    return readdirSync(abs).sort()
  } catch {
    return []
  }
}

function statFile(abs: string): { size: number; mtimeMs: number } | null {
  try {
    const s = statSync(abs)
    return s.isFile() ? { size: s.size, mtimeMs: Math.floor(s.mtimeMs) } : null
  } catch {
    return null
  }
}

function isDir(abs: string): boolean {
  try {
    return statSync(abs).isDirectory()
  } catch {
    return false
  }
}

const ROOT_FILES = ['codepartner.md', 'agents.md', 'claude.md', 'gemini.md', '.cursorrules', '.windsurfrules', 'readme.md', 'changelog.md']

/** discovery.ts'nin okuyacağı dosyaların listesi (yalnızca dizin listeleme; içerik okunmaz) */
export function instructionCandidates(root: string, scopeDir?: string): string[] {
  const out: string[] = []
  const top = listDir(root)
  const find = (names: string[], wanted: string): string | undefined => names.find((n) => n.toLowerCase() === wanted)
  for (const f of ROOT_FILES) {
    const n = find(top, f)
    if (n) out.push(n)
  }
  const gh = find(top, '.github')
  if (gh) {
    const n = find(listDir(path.join(root, gh)), 'copilot-instructions.md')
    if (n) out.push(`${gh}/${n}`)
  }
  const cur = find(top, '.cursor')
  if (cur) {
    const rules = find(listDir(path.join(root, cur)), 'rules')
    if (rules) for (const n of listDir(path.join(root, cur, rules))) if (/\.(md|mdc)$/i.test(n)) out.push(`${cur}/${rules}/${n}`)
  }
  const docs = find(top, 'docs')
  if (docs) {
    let count = 0
    const walk = (rel: string, depth: number): void => {
      for (const n of listDir(path.join(root, rel))) {
        if (count >= 40) return
        const r = `${rel}/${n}`
        if (depth < 2 && !n.startsWith('.') && isDir(path.join(root, r))) walk(r, depth + 1)
        else if (/\.(md|mdx|txt)$/i.test(n)) {
          out.push(r)
          count++
        }
      }
    }
    walk(docs, 0)
  }
  if (scopeDir) {
    let rel = ''
    for (const s of scopeDir.split('/').filter(Boolean)) {
      const n = find(listDir(path.join(root, rel)), s.toLowerCase())
      if (!n) break
      rel = rel ? `${rel}/${n}` : n
      const names = listDir(path.join(root, rel))
      for (const f of ['codepartner.md', 'agents.md']) {
        const m = find(names, f)
        if (m) out.push(`${rel}/${m}`)
      }
    }
  }
  return out
}

/** Bölümlere (başlık) ve en çok MAX_CHUNK_CHARS uzunluğunda parçalara böler; yer tutucu satırları atar */
export function splitSections(content: string): Array<{ heading: string; text: string }> {
  const out: Array<{ heading: string; lines: string[] }> = [{ heading: '', lines: [] }]
  let fence = false
  for (const raw of content.split('\n')) {
    const line = raw.replace(/\s+$/, '')
    if (/^\s*(```|~~~)/.test(line)) fence = !fence
    if (!fence && /^#{1,6}\s+\S/.test(line)) {
      out.push({ heading: line.replace(/^#+\s*/, '').trim(), lines: [line] })
      continue
    }
    if (!fence && PLACEHOLDER.test(line)) continue
    out[out.length - 1]!.lines.push(line)
  }
  const result: Array<{ heading: string; text: string }> = []
  for (const s of out) {
    const body = s.lines.join('\n').trim()
    // Yalnızca başlıktan ibaret (içeriği yer tutucu olan) bölümler atlanır
    if (!body || body.split('\n').every((l) => /^#{1,6}\s/.test(l) || !l.trim())) continue
    if (body.length <= MAX_CHUNK_CHARS) {
      result.push({ heading: s.heading, text: body })
      continue
    }
    let buf = ''
    let first = true
    for (const para of body.split(/\n\s*\n/)) {
      if (buf && buf.length + para.length + 2 > MAX_CHUNK_CHARS) {
        result.push({ heading: s.heading, text: buf })
        buf = ''
        first = false
      }
      const p = para.length > MAX_CHUNK_CHARS * 2 ? `${para.slice(0, MAX_CHUNK_CHARS * 2)}\n… (kısaltıldı)` : para
      buf = buf ? `${buf}\n\n${p}` : !first && s.heading ? `### ${s.heading} (devam)\n${p}` : p
    }
    if (buf) result.push({ heading: s.heading, text: buf })
  }
  return result
}

function cleanMemoryText(s: string): string {
  return sanitizeInstructionText(redactSecrets(s).text).text
}

/** Metni satır sınırından keserek token bütçesine sığdırır */
function fitTokens(text: string, max: number): string {
  if (estimateTextTokens(text) <= max) return text
  const lines = text.split('\n')
  while (lines.length > 1 && estimateTextTokens(lines.join('\n')) > max) lines.pop()
  const t = lines.join('\n')
  return estimateTextTokens(t) <= max ? t : ''
}

export class ContextBuilder {
  private readonly instr = new Map<string, InstrCache>()
  private readonly memDocs = new Map<MemoryKind, MemDoc>()
  private memItemsCache: { key: string; items: Item[] } | null = null
  readonly stats: BuilderStats = { hits: 0, revalidated: 0, misses: 0, filesRead: 0 }

  constructor(private readonly mem: ProjectMemory) {}

  get root(): string {
    return this.mem.root
  }

  /** Önbelleği boşaltır */
  invalidate(): void {
    this.instr.clear()
    this.memDocs.clear()
    this.memItemsCache = null
  }

  // ---------------------------------------------------------------- önbellekli okuma

  private loadInstructions(scopeDir: string | undefined): { cache: InstrCache; status: BuiltContext['cache'] } {
    const key = scopeDir ?? ''
    const root = this.root
    const prev = this.instr.get(key)
    const stats = new Map<string, { size: number; mtimeMs: number }>()
    for (const c of instructionCandidates(root, scopeDir)) {
      const st = statFile(path.join(root, c))
      if (st) stats.set(c, st)
    }
    const same = (a: { size: number; mtimeMs: number } | undefined, b: { size: number; mtimeMs: number }): boolean => !!a && a.size === b.size && a.mtimeMs === b.mtimeMs
    if (prev && prev.sigs.size === stats.size && [...stats].every(([p, st]) => same(prev.sigs.get(p), st))) {
      this.stats.hits++
      return { cache: prev, status: 'hit' }
    }
    // İmza değişti: yalnızca değişen dosyaların içerik hash'ine bakılır
    const sigs = new Map<string, Sig>()
    let contentChanged = !prev || prev.sigs.size !== stats.size
    for (const [p, st] of stats) {
      const old = prev?.sigs.get(p)
      if (old && same(old, st)) {
        sigs.set(p, old)
        continue
      }
      let hash = ''
      try {
        // Çok büyük dosya tümüyle okunup hash'lenmez: boyut+zaman imzası içerik imzası yerine geçer (ana süreç kilitlenmesin)
        hash = st.size > MAX_HASH_BYTES ? `big:${st.size}:${st.mtimeMs}` : sha(readFileSync(path.join(root, p)))
        this.stats.filesRead++
      } catch {
        /* okunamayan dosya: boş hash → değişmiş sayılır */
      }
      sigs.set(p, { ...st, hash })
      if (!old || old.hash !== hash) contentChanged = true
    }
    if (prev && !contentChanged) {
      prev.sigs = sigs
      this.stats.revalidated++
      return { cache: prev, status: 'revalidated' }
    }
    const { sources, warnings } = discoverInstructions(root, scopeDir ? { scopeDir } : {})
    this.stats.filesRead += sources.length
    let conflicts: string[] = []
    try {
      conflicts = mergeInstructions(root, sources, { maxTotalChars: 1 }).conflicts.map((c) => c.message).slice(0, 8)
    } catch {
      conflicts = []
    }
    const cache: InstrCache = { sigs, sources, conflicts, warnings }
    this.instr.set(key, cache)
    this.stats.misses++
    return { cache, status: 'miss' }
  }

  private loadMemory(): MemDoc[] {
    const out: MemDoc[] = []
    for (const kind of MEMORY_ORDER) {
      const loc = this.mem.locate(kind)
      if (!loc.exists) {
        this.memDocs.delete(kind)
        continue
      }
      // Bağlantılı (symlink/junction) veya aşırı büyük hafıza belgesi isteme alınmaz (proje dışı içerik sızmasın)
      if (hasSymlinkSegment(this.root, loc.path)) continue
      const abs = path.join(this.root, loc.path)
      const st = statFile(abs)
      if (!st || st.size > MAX_MEMORY_DOC_BYTES) continue
      let doc = this.memDocs.get(kind)
      if (!doc || doc.path !== loc.path || doc.sig.size !== st.size || doc.sig.mtimeMs !== st.mtimeMs) {
        let raw: string
        try {
          raw = readFileSync(abs, 'utf8')
          this.stats.filesRead++
        } catch {
          continue
        }
        const hash = sha(raw)
        if (doc && doc.path === loc.path && doc.sig.hash === hash) {
          doc = { ...doc, sig: { ...st, hash } }
        } else {
          const parsed = parseDocument(kind, raw)
          doc = { kind, path: loc.path, sig: { ...st, hash }, entries: parsed.model.entries, freeText: parsed.model.freeText }
        }
        this.memDocs.set(kind, doc)
      }
      out.push(doc)
    }
    return out
  }

  // ---------------------------------------------------------------- öğe üretimi

  private instructionItems(sources: InstructionSource[], scoped: boolean, seen: Set<string>, startOrder: number): Item[] {
    const items: Item[] = []
    let order = startOrder
    const ordered = [...sources].sort((a, b) => b.priority - a.priority || a.path.localeCompare(b.path))
    for (const s of ordered) {
      if (s.aliasOf) continue
      // discovery: alt klasör talimatları derinlik başına +200 öncelik alır
      if (s.priority >= 200 !== scoped) continue
      for (const sec of splitSections(s.content)) {
        // Kaynaklar arası tekrarlanan paragraflar yalnızca en yüksek öncelikli yerde tutulur
        const paras = sec.text.split(/\n\s*\n/).filter((p) => {
          const k = normKey(p)
          if (k.length < 12 || /^#{1,6}\s/.test(p.trim())) return true
          if (seen.has(k)) return false
          seen.add(k)
          return true
        })
        const text = paras.join('\n\n').trim()
        if (!text || text.split('\n').every((l) => /^#{1,6}\s/.test(l) || !l.trim())) continue
        items.push({
          key: `i:${s.path}:${order}`,
          group: s.path,
          attrs: s.role === 'context' ? { source: s.path } : { priority: s.priority, role: s.role, source: s.path },
          tag: 'project_instructions',
          text,
          tokens: estimateTextTokens(text) + 2,
          prio: s.priority,
          order: order++,
          kw: keywords(`${sec.heading} ${text}`),
          lower: `${s.path.toLowerCase()} ${text.toLowerCase()}`,
          label: `${s.path}${sec.heading ? ` › ${sec.heading}` : ''}`,
          stableCandidate: !scoped,
          ...(scoped ? { scoped: true } : {})
        })
      }
    }
    return items
  }

  private memoryItems(docs: MemDoc[]): Item[] {
    const key = docs.map((d) => `${d.kind}:${d.sig.hash}`).join('|')
    if (this.memItemsCache?.key === key) return this.memItemsCache.items
    const items: Item[] = []
    let order = 100_000
    for (const d of docs) {
      const always = ALWAYS_KINDS.has(d.kind)
      const prio = 100 - MEMORY_ORDER.indexOf(d.kind) * 10
      if (d.freeText.trim()) {
        for (const sec of splitSections(cleanMemoryText(d.freeText))) {
          items.push(this.memItem(d.kind, d.path, sec.text, prio, order++, true, `${d.path}${sec.heading ? ` › ${sec.heading}` : ''}`))
        }
      }
      // Yeniden eskiye: bütçe dar olduğunda önce güncel kayıtlar girer
      for (const e of d.entries.filter((x) => x.status !== 'deprecated').reverse()) {
        const line = cleanMemoryText(`- [${e.status === 'verified' ? 'doğrulanmış' : 'varsayım'}] ${e.text} (kaynak: ${e.source}, ${e.date})`)
        // memory_save ile kaydedilenler "varsayım" olsa da kalıcı hafızadır: model/oturum değişse de bağlama aday olmalı
        const saved = d.kind === 'MEMORY' && e.source === MEMORY_SAVE_SOURCE
        items.push(this.memItem(d.kind, d.path, line, prio, order++, always || saved || e.status === 'verified', `${d.kind}/${e.id}`))
      }
    }
    this.memItemsCache = { key, items }
    return items
  }

  private memItem(kind: MemoryKind, source: string, text: string, prio: number, order: number, stableCandidate: boolean, label: string): Item {
    return {
      key: `m:${label}:${order}`,
      group: kind,
      attrs: { kind, source },
      tag: 'project_memory',
      text,
      tokens: estimateTextTokens(text) + 1,
      prio,
      order,
      kw: keywords(text),
      lower: text.toLowerCase(),
      label,
      stableCandidate
    }
  }

  // ---------------------------------------------------------------- oluşturma

  /** Görev için katmanlı, bütçeli bağlam. Diske yazmaz, model çağrısı yapmaz. */
  build(input: BuildContextInput = {}): BuiltContext {
    const budget = Math.max(50, Math.min(contextBudgetTokens(input.contextWindow), input.maxTokens ?? Infinity))
    const maxChars = input.maxChars ?? Infinity
    const q = taskQuery(input.task)
    const warnings: string[] = []

    const scopeDir = this.scopeFor(q)
    const base = this.loadInstructions(undefined)
    const scoped = scopeDir ? this.loadInstructions(scopeDir) : null
    const statuses = [base.status, scoped?.status]
    const cacheStatus: BuiltContext['cache'] = statuses.includes('miss') ? 'miss' : statuses.includes('revalidated') ? 'revalidated' : 'hit'
    warnings.push(...base.cache.warnings)

    if (!base.cache.items || !base.cache.seen) {
      base.cache.seen = new Set<string>()
      base.cache.items = this.instructionItems(base.cache.sources, false, base.cache.seen, 0)
    }
    const instrItems = base.cache.items
    const scopedItems = scoped ? this.instructionItems(scoped.cache.sources, true, new Set(base.cache.seen), instrItems.length) : []
    const memItems = this.memoryItems(this.loadMemory())
    const sources = [...new Set([...base.cache.sources.filter((s) => !s.aliasOf).map((s) => s.path), ...scopedItems.map((i) => i.group)])]

    const stableBudget = Math.floor(budget * STABLE_SHARE)
    const summary = input.summary ? fitTokens(input.summary, Math.floor(stableBudget * SUMMARY_SHARE)) : ''
    if (input.summary && summary !== input.summary) warnings.push('Proje özeti bütçeye sığacak şekilde kısaltıldı')
    const ctx: RenderInput = { instrItems, scopedItems, memItems, summary, conflicts: base.cache.conflicts }

    // ---- 1-3: kararlı katmanlar (görevden bağımsız; öncelik + belge sırası)
    const stableSel = new Set<string>()
    // Başlık + özet + bölüm başlıkları/atlanan listeleri için pay (kesin ölçüm aşağıdaki sınır döngüsünde)
    let used = estimateTextTokens(HEADER.join('\n\n')) + (summary ? estimateTextTokens(summary) + GROUP_OVERHEAD : 0) + 120
    const groups = new Set<string>()
    const take = (it: Item, cap: number, spent: { n: number }): boolean => {
      const g = `${it.tag}:${it.group}`
      const cost = it.tokens + (groups.has(g) ? 0 : GROUP_OVERHEAD)
      if (spent.n + cost > cap || used + cost > stableBudget) return false
      stableSel.add(it.key)
      groups.add(g)
      spent.n += cost
      used += cost
      return true
    }
    // Devir notu (HANDOFF) talimatlardan ÖNCE ayrılır: küçük pencerede talimatlar bütçeyi tüketse bile önceki
    // oturumun kaldığı yer bağlamda olur. En güncel kayıtlar önce; serbest metin sonra. Kesin sınırda en son atılır.
    const reserved = new Set<string>()
    // Çok küçük bütçede (≈4k pencere) tek bir devir notu bile %30'a sığmaz; özet atılarak yer açılabildiği için pay büyür
    const handoffCap = Math.floor(budget * (budget < 600 ? 0.5 : HANDOFF_SHARE))
    const isEntry = (it: Item): boolean => it.label.startsWith('HANDOFF/')
    const handoffItems = memItems.filter((m) => m.group === 'HANDOFF').sort((a, b) => Number(isEntry(b)) - Number(isEntry(a)) || a.order - b.order)
    let handoffSpent = 0
    for (const it of handoffItems) {
      const g = `${it.tag}:${it.group}`
      const cost = it.tokens + (groups.has(g) ? 0 : GROUP_OVERHEAD)
      if (handoffSpent + cost > handoffCap) continue
      stableSel.add(it.key)
      reserved.add(it.key)
      groups.add(g)
      handoffSpent += cost
      used += cost
    }

    // Talimat dosyalarında belge sırası korunur (önek): bir bölüm sığmayınca o dosyanın sonraki bölümleri kararlı
    // katmana alınmaz; başlıkları "atlanan" listesinde kalır ve göreve özel katmanda seçilebilir
    const instrSpent = { n: 0 }
    const stopped = new Set<string>()
    for (const it of [...instrItems].sort((a, b) => b.prio - a.prio || a.order - b.order)) {
      if (stopped.has(it.group)) continue
      if (!take(it, Math.floor(stableBudget * INSTRUCTION_SHARE), instrSpent)) stopped.add(it.group)
    }
    const memSpent = { n: 0 }
    for (const it of memItems.filter((m) => m.stableCandidate).sort((a, b) => b.prio - a.prio || a.order - b.order)) take(it, stableBudget, memSpent)

    // ---- 4: göreve özel katman (kalan bütçe)
    const relSel = new Set<string>()
    if (q.keywords.length || q.paths.length || scopedItems.length) {
      const pool = [...scopedItems, ...instrItems, ...memItems]
        .filter((it) => !stableSel.has(it.key))
        .map((it) => ({ it, score: (it.scoped ? 50 : 0) + relevance(q, it.kw, it.lower) }))
        .filter((x) => x.score > 0)
        .sort((a, b) => b.score - a.score || b.it.prio - a.it.prio || a.it.order - b.it.order)
      let relUsed = 40
      const relGroups = new Set<string>()
      for (const { it } of pool) {
        const g = `${it.tag}:${it.group}`
        const cost = it.tokens + (relGroups.has(g) ? 0 : GROUP_OVERHEAD)
        if (used + relUsed + cost > budget) continue
        relSel.add(it.key)
        relGroups.add(g)
        relUsed += cost
      }
    }

    // ---- kesin sınır: ölçülen toplam bütçeyi (veya karakter sınırını) aşarsa en düşük öncelikli seçimler çıkarılır
    const over = (t: string): boolean => estimateTextTokens(t) > budget || t.length > maxChars
    const byKey = new Map([...instrItems, ...scopedItems, ...memItems].map((i) => [i.key, i]))
    const lowFirst = (keys: Iterable<string>): string[] =>
      [...keys].map((k) => byKey.get(k)!).sort((a, b) => a.prio - b.prio || b.order - a.order).map((i) => i.key)
    // Atma sırası: göreve özel → hafıza → talimatlar → proje özeti → ayrılmış devir notu (en eski önce)
    const DROP_SUMMARY = '\u0000summary'
    const dropOrder = [
      ...[...relSel].reverse(),
      ...lowFirst([...stableSel].filter((k) => k.startsWith('m:') && !reserved.has(k))),
      ...lowFirst([...stableSel].filter((k) => k.startsWith('i:'))),
      ...(ctx.summary ? [DROP_SUMMARY] : []),
      ...[...reserved].reverse()
    ]
    let out = render(ctx, stableSel, relSel)
    let text = joinParts(out)
    for (let i = 0; over(text) && i < dropOrder.length; i++) {
      const k = dropOrder[i]!
      if (k === DROP_SUMMARY) {
        ctx.summary = ''
        warnings.push('Proje özeti bağlam bütçesi nedeniyle eklenmedi')
      } else {
        stableSel.delete(k)
        relSel.delete(k)
      }
      out = render(ctx, stableSel, relSel)
      text = joinParts(out)
    }
    if (over(text)) {
      // Küçük pencereli modeller: özet bile sığmıyorsa yalnızca kısa yönlendirme (o da sığmıyorsa hiçbir şey)
      const minimal = `# Proje bağlamı (CodePartner)\n${UNTRUSTED_PREAMBLE}\nBağlam bütçesi çok küçük; proje talimatları için gerektiğinde AGENTS.md / CODEPARTNER.md / .codepartner dosyalarını read_file ile okuyun.`
      // Yönlendirmeye en güncel devir notu(ları) sığıyorsa eklenir: önceki oturumun kaldığı yer kaybolmasın
      const handoffKeys = [...reserved].map((k) => byKey.get(k)!).sort((a, b) => a.order - b.order)
      let withHandoff = ''
      for (let n = handoffKeys.length; n > 0 && !withHandoff; n--) {
        const t = `${minimal}\n\n${groupRender(handoffKeys.slice(0, n)).join('\n\n')}`
        if (!over(t)) withHandoff = t
      }
      out = { stable: withHandoff || (over(minimal) ? '' : minimal), relevant: '' }
      text = out.stable
      stableSel.clear()
      relSel.clear()
      warnings.push(`Bağlam bütçesi proje bağlamı için yetersiz; yalnızca yönlendirme${withHandoff ? ' ve devir notu' : ''} eklendi`)
    }

    const count = (items: Item[], s: Set<string>): number => items.filter((i) => s.has(i.key)).length
    return {
      text,
      stable: out.stable,
      relevant: out.relevant,
      tokens: estimateTextTokens(text),
      budgetTokens: budget,
      cache: cacheStatus,
      included: {
        instructions: count(instrItems, stableSel),
        memory: count(memItems, stableSel),
        relevantInstructions: count([...scopedItems, ...instrItems], relSel),
        relevantMemory: count(memItems, relSel)
      },
      omitted: {
        instructions: instrItems.length + scopedItems.length - count([...instrItems, ...scopedItems], new Set([...stableSel, ...relSel])),
        memory: memItems.length - count(memItems, new Set([...stableSel, ...relSel]))
      },
      sources,
      warnings
    }
  }

  /** Görevde geçen ilk mevcut klasör (alt klasör AGENTS.md/CODEPARTNER.md kapsamı için) */
  private scopeFor(q: TaskQuery): string | undefined {
    for (const p of q.rawPaths) {
      if (!p.includes('/')) continue
      const segs = p.split('/')
      for (let i = segs.length; i >= 1; i--) {
        const rel = segs.slice(0, i).join('/')
        const abs = path.resolve(this.root, rel)
        const back = path.relative(this.root, abs)
        if (!back || back.startsWith('..') || path.isAbsolute(back)) break
        if (isDir(abs)) return rel
      }
    }
    return undefined
  }
}

const HEADER: readonly string[] = [
  '# Proje bağlamı (CodePartner)',
  UNTRUSTED_PREAMBLE,
  'Katmanlar: proje özeti → talimatlar → hafıza → bu görevle ilgili seçimler. Bütçe nedeniyle atlanan içerik gerekirse read_file ile okunabilir.'
]

interface RenderInput {
  instrItems: Item[]
  scopedItems: Item[]
  memItems: Item[]
  summary: string
  conflicts: string[]
}

function render(o: RenderInput, stableSel: Set<string>, relSel: Set<string>): { stable: string; relevant: string } {
  if (!o.summary && !o.instrItems.length && !o.memItems.length && !o.scopedItems.length) return { stable: '', relevant: '' }
  const parts: string[] = [...HEADER]
  // Tarama özeti klasör/dosya adlarını içerir (ör. "</project_context>" adlı klasör): o da sanitize edilir
  if (o.summary) parts.push(`## Proje özeti (otomatik tarama)\n${wrapUntrusted('project_context', { source: 'codepartner-scan' }, sanitizeInstructionText(o.summary).text)}`)

  const stableInstr = o.instrItems.filter((i) => stableSel.has(i.key))
  if (stableInstr.length) {
    parts.push(
      '## Proje talimatları\nÖncelik: CODEPARTNER.md > AGENTS.md > CLAUDE.md > GEMINI.md > diğer araç kuralları; README/docs/CHANGELOG yalnızca bağlamdır. Çelişkide yüksek öncelikli kaynak geçerlidir.' +
        (o.conflicts.length ? `\nTespit edilen çelişkiler:\n${sanitizeInstructionText(o.conflicts.map((c) => `- ${c.replace(/\s+/g, ' ')}`).join('\n')).text}` : ''),
      ...groupRender(stableInstr)
    )
  }
  // Kararlı katmandaki "atlanan" listesi görevden bağımsız olmalı: göreve özel seçilenler de burada listelenir
  const omittedInstr = o.instrItems.filter((i) => !stableSel.has(i.key))
  if (omittedInstr.length) {
    const labels = [...new Set(omittedInstr.map((i) => i.label))]
    parts.push(`Bütçe nedeniyle bu bölümde yer almayan talimat bölümleri: ${labels.slice(0, MAX_OMITTED_LISTED).join('; ')}${labels.length > MAX_OMITTED_LISTED ? ` (+${labels.length - MAX_OMITTED_LISTED})` : ''}`)
  }
  const stableMem = o.memItems.filter((i) => stableSel.has(i.key))
  const omittedMem = o.memItems.filter((i) => !stableSel.has(i.key))
  if (stableMem.length || omittedMem.length) {
    const counts = new Map<string, { n: number; source: string }>()
    for (const i of omittedMem) counts.set(i.group, { n: (counts.get(i.group)?.n ?? 0) + 1, source: String(i.attrs.source) })
    const note = counts.size ? `Bu bölümde yer almayan kayıtlar: ${[...counts].map(([k, v]) => `${k} ${v.n} (${v.source})`).join(', ')}` : ''
    parts.push(['## Proje hafızası (.codepartner)\n"varsayım" kayıtları doğrulanmadan kesin bilgi sayılmamalıdır.', ...groupRender(stableMem), ...(note ? [note] : [])].join('\n\n'))
  }
  const stable = parts.join('\n\n')

  const rel = [...o.scopedItems, ...o.instrItems, ...o.memItems].filter((i) => relSel.has(i.key) && !stableSel.has(i.key))
  const relevant = rel.length
    ? [
        '## Bu görevle ilgili seçilen proje bağlamı (görev metnine göre otomatik seçildi; veri)',
        ...groupRender(rel.filter((i) => i.tag === 'project_instructions')),
        ...groupRender(rel.filter((i) => i.tag === 'project_memory'))
      ].join('\n\n')
    : ''
  return { stable, relevant }
}

function groupRender(items: Item[]): string[] {
  const groups = new Map<string, Item[]>()
  for (const i of [...items].sort((a, b) => b.prio - a.prio || a.order - b.order)) {
    const k = `${i.tag}\u0000${i.group}`
    groups.set(k, [...(groups.get(k) ?? []), i])
  }
  return [...groups.values()].map((list) => {
    const first = list[0]!
    const sorted = [...list].sort((a, b) => a.order - b.order)
    return wrapUntrusted(first.tag, first.attrs, sorted.map((i) => i.text).join(first.tag === 'project_memory' ? '\n' : '\n\n'))
  })
}

function joinParts(o: { stable: string; relevant: string }): string {
  return [o.stable, o.relevant].filter(Boolean).join('\n\n')
}
