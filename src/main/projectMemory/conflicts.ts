// Çelişki ve güncelliğini yitirmiş bilgi tespiti — tamamen kural tabanlı, model çağrısı yok.
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { mt } from '../agent/orchestrator/i18n'
import { isWithin } from '../security/paths'
import { normalizeText } from './document'
import type { EntryStatus, MemoryKind } from './types'

export interface Statement {
  text: string
  /** Dosya yolu (talimat) veya "KIND" (hafıza) */
  source: string
  /** Büyük olan kazanır (talimat önceliği) */
  priority?: number
  id?: string
  kind?: MemoryKind
  status?: EntryStatus
  date?: string
  topic?: string
}

export interface ConflictSide {
  value: string
  source: string
  text: string
  id?: string
}

export interface Conflict {
  type: 'topic' | 'negation' | 'explicit-topic'
  topic: string
  sides: ConflictSide[]
  /** Öncelik kurallarına göre geçerli sayılan taraf (belirlenebiliyorsa) */
  winner?: ConflictSide
  message: string
}

// ---------------------------------------------------------------------------
// Konu çıkarıcıları: bilinen tercih eksenleri (paket yöneticisi, test aracı, girinti…)

interface TopicSpec {
  topic: string
  values: ReadonlyArray<{ value: string; re: RegExp }>
  /** Değerin kendisi kutup taşıyorsa (ör. "noktalı virgül yok") olumsuzluk filtresi uygulanmaz */
  polarityInValue?: boolean
}

const TOPICS: readonly TopicSpec[] = [
  {
    topic: 'paket-yöneticisi',
    values: [
      { value: 'npm', re: /\bnpm\s+(install|i|ci|run|test|exec)\b|\b(use|kullan\S*)\s+npm\b|\bnpm\s+(kullan|ile)\b/i },
      { value: 'pnpm', re: /\bpnpm\b/i },
      { value: 'yarn', re: /\byarn\b/i },
      { value: 'bun', re: /\bbun\s+(install|run|test|x)\b|\b(use|kullan\S*)\s+bun\b|\bbun\s+(kullan|ile)\b/i }
    ]
  },
  {
    topic: 'test-aracı',
    values: [
      { value: 'vitest', re: /\bvitest\b/i },
      { value: 'jest', re: /\bjest\b/i },
      { value: 'mocha', re: /\bmocha\b/i }
    ]
  },
  {
    topic: 'girinti',
    polarityInValue: true,
    values: [
      { value: 'tab', re: /(\btabs?\b.{0,20}\b(indent|indentation)|\b(indent|indentation)\b.{0,20}\btabs?\b|sekme ile girinti|girinti\S*\s.{0,15}sekme)/i },
      { value: '2-boşluk', re: /(\b2[- ]spaces?\b|\btwo spaces\b|\b2 boşluk)/i },
      { value: '4-boşluk', re: /(\b4[- ]spaces?\b|\bfour spaces\b|\b4 boşluk)/i }
    ]
  },
  {
    topic: 'tırnak',
    polarityInValue: true,
    values: [
      { value: 'tek', re: /(single[- ]quotes?|tek tırnak)/i },
      { value: 'çift', re: /(double[- ]quotes?|çift tırnak)/i }
    ]
  },
  {
    topic: 'noktalı-virgül',
    polarityInValue: true,
    values: [
      { value: 'yok', re: /(\bno semicolons?\b|\bwithout semicolons?\b|\bomit semicolons?\b|noktalı virgül\S*\s(kullanma|koyma|olmadan|yok)|noktalı virgülsüz)/i },
      { value: 'var', re: /(\b(always )?use semicolons?\b|\balways (add )?semicolons?\b|noktalı virgül\S*\s(kullan|koy)(\b|$)(?!ma))/i }
    ]
  }
]

const NEGATION = /\b(don'?t|do not|never|avoid|not|no longer|deprecated)\b|kullanma|yapma|değil|asla|yasak|artık kullanılmıyor/i

export function extractTopics(text: string): Array<{ topic: string; value: string }> {
  const out: Array<{ topic: string; value: string }> = []
  for (const spec of TOPICS) {
    const hits = spec.values.filter((v) => v.re.test(text))
    if (hits.length !== 1) continue // belirsiz ya da yok
    if (!spec.polarityInValue && NEGATION.test(text)) continue
    out.push({ topic: spec.topic, value: hits[0]!.value })
  }
  return out
}

// ---------------------------------------------------------------------------
// Olumsuzluk çelişkisi: "X kullan" ↔ "X kullanma", "always do Y" ↔ "never do Y"

const EN_NEG = new Set(['not', 'never', "don't", 'dont', 'avoid', 'no', 'asla', 'değil', 'yasak', 'without'])
const STOP = new Set(['the', 'a', 'an', 'to', 'and', 'or', 'always', 'her', 'zaman', 'daima', 'için', 'ile', 've', 'bir', 'bu', 'do', 'please', 'lütfen', 'should', 'must'])

function tokens(text: string): string[] {
  return normalizeText(text)
    .replace(/\bdo not\b/g, "don't")
    .split(' ')
    .filter((t) => t.length > 0)
}

function polarityPair(a: string[], b: string[]): { negA: boolean; negB: boolean; coreA: Set<string>; coreB: Set<string> } {
  const setA = new Set(a)
  const setB = new Set(b)
  const core = (toks: string[], other: Set<string>): { neg: boolean; core: Set<string> } => {
    let neg = false
    const c = new Set<string>()
    for (const t of toks) {
      if (EN_NEG.has(t)) {
        neg = !neg
        continue
      }
      // Türkçe olumsuz emir: "kullanma" ↔ "kullan", "ekleme" ↔ "ekle"
      if (t.length >= 5 && /(ma|me)$/.test(t) && !other.has(t) && other.has(t.slice(0, -2))) {
        neg = !neg
        c.add(t.slice(0, -2))
        continue
      }
      if (!STOP.has(t)) c.add(t)
    }
    return { neg, core: c }
  }
  const ra = core(a, setB)
  const rb = core(b, setA)
  return { negA: ra.neg, negB: rb.neg, coreA: ra.core, coreB: rb.core }
}

function jaccard(a: Set<string>, b: Set<string>): number {
  if (!a.size || !b.size) return 0
  let inter = 0
  for (const x of a) if (b.has(x)) inter++
  return inter / (a.size + b.size - inter)
}

function excerpt(s: string): string {
  const t = s.replace(/\s+/g, ' ').trim()
  return t.length > 140 ? t.slice(0, 137) + '…' : t
}

function pickWinner(sides: Array<ConflictSide & { st: Statement }>): ConflictSide | undefined {
  const rank = (s: Statement): number[] => [s.priority ?? 0, s.status === 'verified' ? 2 : s.status === 'assumption' ? 1 : 0, Number((s.date ?? '').replace(/-/g, '')) || 0]
  const sorted = [...sides].sort((x, y) => {
    const a = rank(x.st)
    const b = rank(y.st)
    for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return b[i]! - a[i]!
    return 0
  })
  const [first, second] = sorted
  if (!first) return undefined
  if (second) {
    const a = rank(first.st)
    const b = rank(second.st)
    if (a.every((v, i) => v === b[i])) return undefined // eşit: kazanan belirlenemez
  }
  const { st: _st, ...side } = first
  return side
}

const MAX_STATEMENTS = 400

/**
 * Ifadeler arasındaki çelişkileri bulur. Aynı kaynaktaki çelişkiler de raporlanır.
 * Geçersiz (deprecated) kayıtlar yok sayılır.
 */
export function detectConflicts(statements: readonly Statement[]): Conflict[] {
  const list = statements.filter((s) => s.status !== 'deprecated' && s.text.trim()).slice(0, MAX_STATEMENTS)
  const conflicts: Conflict[] = []
  const strip = (x: ConflictSide & { st: Statement }): ConflictSide => {
    const { st: _st, ...side } = x
    return side
  }

  // 1) Bilinen konu eksenleri
  const byTopic = new Map<string, Map<string, Array<ConflictSide & { st: Statement }>>>()
  for (const st of list) {
    for (const { topic, value } of extractTopics(st.text)) {
      const values = byTopic.get(topic) ?? new Map()
      const arr = values.get(value) ?? []
      arr.push({ value, source: st.source, text: excerpt(st.text), ...(st.id ? { id: st.id } : {}), st })
      values.set(value, arr)
      byTopic.set(topic, values)
    }
  }
  for (const [topic, values] of [...byTopic.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    if (values.size < 2) continue
    const sides = [...values.values()].map((arr) => arr[0]!)
    const winner = pickWinner(sides)
    conflicts.push({
      type: 'topic',
      topic,
      sides: sides.map(strip),
      ...(winner ? { winner } : {}),
      message: mt('mm6.conflict.topic', {
        topic,
        sides: sides.map((s) => `${s.value} (${s.source})`).join(', '),
        winner: winner ? mt('mm6.conflict.topicWinner', { value: winner.value, source: winner.source }) : ''
      })
    })
  }

  // 2) Açık konu anahtarı taşıyan hafıza kayıtları
  const explicit = new Map<string, Array<ConflictSide & { st: Statement }>>()
  for (const st of list) {
    if (!st.topic) continue
    const key = normalizeText(st.topic)
    const arr = explicit.get(key) ?? []
    if (!arr.some((x) => normalizeText(x.st.text) === normalizeText(st.text))) {
      arr.push({ value: excerpt(st.text), source: st.source, text: excerpt(st.text), ...(st.id ? { id: st.id } : {}), st })
    }
    explicit.set(key, arr)
  }
  for (const [topic, arr] of [...explicit.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    if (arr.length < 2) continue
    const winner = pickWinner(arr)
    conflicts.push({
      type: 'explicit-topic',
      topic,
      sides: arr.map(strip),
      ...(winner ? { winner } : {}),
      message: mt('mm6.conflict.explicit', {
        topic,
        count: arr.length,
        winner: winner ? mt('mm6.conflict.explicitWinner', { source: winner.source, id: winner.id ? ` (${winner.id})` : '' }) : ''
      })
    })
  }

  // 3) Olumsuzluk çelişkisi (ikili karşılaştırma)
  const toks = list.map((s) => tokens(s.text))
  for (let i = 0; i < list.length; i++) {
    for (let j = i + 1; j < list.length; j++) {
      const a = toks[i]!
      const b = toks[j]!
      if (a.length < 2 || b.length < 2 || a.length > 40 || b.length > 40) continue
      const p = polarityPair(a, b)
      if (p.negA === p.negB) continue
      if (p.coreA.size < 2 || jaccard(p.coreA, p.coreB) < 0.8) continue
      const si = list[i]!
      const sj = list[j]!
      const sides = [
        { value: p.negA ? 'olumsuz' : 'olumlu', source: si.source, text: excerpt(si.text), ...(si.id ? { id: si.id } : {}), st: si },
        { value: p.negB ? 'olumsuz' : 'olumlu', source: sj.source, text: excerpt(sj.text), ...(sj.id ? { id: sj.id } : {}), st: sj }
      ]
      const winner = pickWinner(sides)
      conflicts.push({
        type: 'negation',
        topic: [...p.coreA].sort().slice(0, 4).join(' '),
        sides: sides.map(strip),
        ...(winner ? { winner } : {}),
        message: mt('mm6.conflict.negation', { a: sides[0]!.text, sa: si.source, b: sides[1]!.text, sb: sj.source })
      })
    }
  }
  return conflicts
}

// ---------------------------------------------------------------------------
// Güncelliğini yitirmiş bilgi

export type StaleReason = 'missing-file' | 'missing-script' | 'old-assumption' | 'outdated'

export interface StaleFinding {
  reason: StaleReason
  source: string
  text: string
  id?: string
  kind?: MemoryKind
  detail: string
}

export interface StaleOptions {
  root: string
  now: Date
  /** Bu kadar günden eski doğrulanmamış varsayımlar işaretlenir */
  assumptionMaxAgeDays?: number
  /** Bu kadar günden eski her kayıt gözden geçirme için işaretlenir */
  maxAgeDays?: number
  /** Yalnızca `ters tırnak` içindeki yolları kontrol et (talimat dosyaları için gürültüyü azaltır) */
  backtickOnly?: boolean
}

const PATH_IN_BACKTICKS = /`([^`\s]+)`/g
const BARE_PATH = /(?:^|[\s(])((?:\.{1,2}\/)?(?:[\w.@-]+\/)+[\w.@-]+\.[A-Za-z0-9]{1,8})(?=$|[\s),:;])/g
const SCRIPT_REF = /\b(?:npm|pnpm|yarn|bun)\s+run\s+([\w:.-]+)/g

function looksLikePath(ref: string): boolean {
  if (/[*?<>|{}$]|:\/\/|^[a-z]+:|^@?[\w-]+@\d/i.test(ref)) return false
  if (ref.startsWith('/') || /^[A-Za-z]:[\\/]/.test(ref)) return false
  const clean = ref.replace(/[),.:;]+$/, '').replace(/:\d+(-\d+)?$/, '')
  if (!clean.includes('/')) return /^[\w.-]+\.(md|ts|tsx|js|mjs|cjs|json|ya?ml|toml|py|rs|go|css|html)$/i.test(clean) && clean.includes('.')
  return /\.[A-Za-z0-9]{1,8}$/.test(clean) || clean.endsWith('/')
}

export function extractPathRefs(text: string, backtickOnly = false): string[] {
  const refs = new Set<string>()
  for (const m of text.matchAll(PATH_IN_BACKTICKS)) if (looksLikePath(m[1]!)) refs.add(m[1]!.replace(/[),.:;]+$/, '').replace(/:\d+(-\d+)?$/, ''))
  if (!backtickOnly) {
    const noTicks = text.replace(/`[^`]*`/g, ' ')
    for (const m of noTicks.matchAll(BARE_PATH)) if (looksLikePath(m[1]!)) refs.add(m[1]!)
  }
  return [...refs].sort()
}

function packageScripts(root: string): Set<string> | null {
  try {
    const pkg = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8')) as { scripts?: Record<string, string> }
    return new Set(Object.keys(pkg.scripts ?? {}))
  } catch {
    return null
  }
}

function ageDays(date: string | undefined, now: Date): number | null {
  if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return null
  const t = Date.parse(date + 'T00:00:00Z')
  return Number.isNaN(t) ? null : Math.floor((now.getTime() - t) / 86_400_000)
}

export function detectStale(statements: readonly Statement[], opts: StaleOptions): StaleFinding[] {
  const out: StaleFinding[] = []
  const scripts = packageScripts(opts.root)
  const assumptionMax = opts.assumptionMaxAgeDays ?? 30
  const maxAge = opts.maxAgeDays ?? 365
  for (const st of statements) {
    if (st.status === 'deprecated') continue
    const base = { source: st.source, text: excerpt(st.text), ...(st.id ? { id: st.id } : {}), ...(st.kind ? { kind: st.kind } : {}) }
    for (const ref of extractPathRefs(st.text, opts.backtickOnly)) {
      const abs = path.resolve(opts.root, ref)
      if (!isWithin(opts.root, abs)) continue
      if (!existsSync(abs)) out.push({ ...base, reason: 'missing-file', detail: mt('mm6.stale.missingFile', { ref }) })
    }
    if (scripts) {
      for (const m of st.text.matchAll(SCRIPT_REF)) {
        if (!scripts.has(m[1]!)) out.push({ ...base, reason: 'missing-script', detail: mt('mm6.stale.missingScript', { script: m[1]! }) })
      }
    }
    const age = ageDays(st.date, opts.now)
    if (age !== null) {
      if (st.status === 'assumption' && age > assumptionMax) {
        out.push({ ...base, reason: 'old-assumption', detail: mt('mm6.stale.oldAssumption', { age }) })
      } else if (age > maxAge) {
        out.push({ ...base, reason: 'outdated', detail: mt('mm6.stale.outdated', { age }) })
      }
    }
  }
  return out
}
