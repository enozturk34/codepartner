// Yerel bağlam önbelleği (Aşama 9.4): ilgili dosya seçimi için dosyaların terim dizini SQLite'ta saklanır.
// Boyut ve mtime değişmediyse dosya hiç okunmaz; mtime değişip içerik (SHA-256) aynıysa yeniden dizinlenmez;
// içerik değiştiyse kayıt geçersiz kılınır ve yeniden dizinlenir. Önbellek yalnızca yereldir, modele gitmez.
import { createHash } from 'node:crypto'
import { readFile, stat } from 'node:fs/promises'
import type { Db } from '../persistence/db'

export const MAX_TERMS = 3000

/** Metnin terim sıklığı dizini (küçük harf, en az 3 karakter) */
export function extractTerms(text: string): Map<string, number> {
  const counts = new Map<string, number>()
  for (const w of text.toLowerCase().split(/[^\p{L}\p{N}_]+/u)) {
    if (w.length < 3 || w.length > 60) continue
    counts.set(w, (counts.get(w) ?? 0) + 1)
  }
  if (counts.size <= MAX_TERMS) return counts
  return new Map([...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, MAX_TERMS))
}

/** Anahtar sözcük eşleşme sayısı (terim içinde geçen; en fazla 20) */
export function termMatches(terms: Map<string, number>, word: string): number {
  let n = 0
  for (const [t, c] of terms) {
    if (t.includes(word)) n += c
    if (n >= 20) return 20
  }
  return n
}

export interface ContextCacheStats {
  hits: number
  revalidated: number
  misses: number
  invalidated: number
}

export interface TermSource {
  terms(projectId: string, rel: string, abs: string, size: number, mtimeMs: number): Promise<Map<string, number>>
}

export class ContextCache implements TermSource {
  readonly stats: ContextCacheStats = { hits: 0, revalidated: 0, misses: 0, invalidated: 0 }

  constructor(private readonly db: Db) {}

  async terms(projectId: string, rel: string, abs: string, size: number, mtimeMs: number): Promise<Map<string, number>> {
    const row = this.db.prepare('SELECT size, mtime_ms, sha256, terms FROM file_context_cache WHERE project_id = ? AND path = ?').get(projectId, rel) as
      | { size: number; mtime_ms: number; sha256: string; terms: string }
      | undefined
    const mtime = Math.floor(mtimeMs)
    if (row && row.size === size && row.mtime_ms === mtime) {
      this.stats.hits++
      return new Map(Object.entries(JSON.parse(row.terms) as Record<string, number>))
    }
    const buf = await readFile(abs)
    const sha = createHash('sha256').update(buf).digest('hex')
    if (row && row.sha256 === sha) {
      // İçerik aynı (yalnızca zaman damgası değişmiş): yeniden dizinleme yok
      this.stats.revalidated++
      this.db.prepare('UPDATE file_context_cache SET size = ?, mtime_ms = ?, updated_at = ? WHERE project_id = ? AND path = ?').run(size, mtime, Date.now(), projectId, rel)
      return new Map(Object.entries(JSON.parse(row.terms) as Record<string, number>))
    }
    if (row) this.stats.invalidated++
    else this.stats.misses++
    const terms = extractTerms(buf.toString('utf8'))
    this.db
      .prepare(
        `INSERT INTO file_context_cache (project_id, path, size, mtime_ms, sha256, terms, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(project_id, path) DO UPDATE SET size = excluded.size, mtime_ms = excluded.mtime_ms, sha256 = excluded.sha256, terms = excluded.terms, updated_at = excluded.updated_at`
      )
      .run(projectId, rel, size, mtime, sha, JSON.stringify(Object.fromEntries(terms)), Date.now())
    return terms
  }

  /** Silinmiş dosyaların kayıtlarını temizler */
  prune(projectId: string, existing: Set<string>): number {
    const rows = this.db.prepare('SELECT path FROM file_context_cache WHERE project_id = ?').all(projectId) as Array<{ path: string }>
    let n = 0
    for (const r of rows) {
      if (existing.has(r.path)) continue
      this.db.prepare('DELETE FROM file_context_cache WHERE project_id = ? AND path = ?').run(projectId, r.path)
      n++
    }
    this.stats.invalidated += n
    return n
  }

  entries(): number {
    return Number((this.db.prepare('SELECT COUNT(*) AS n FROM file_context_cache').get() as { n: number }).n)
  }

  clear(): void {
    this.db.exec('DELETE FROM file_context_cache')
  }
}

/** Önbelleksiz kaynak (testler ve önbellek yokken): her seferinde okur */
export const directTerms: TermSource = {
  async terms(_p, _r, abs) {
    return extractTerms(await readFile(abs, 'utf8'))
  }
}

export async function statOf(abs: string): Promise<{ size: number; mtimeMs: number }> {
  const s = await stat(abs)
  return { size: s.size, mtimeMs: s.mtimeMs }
}
