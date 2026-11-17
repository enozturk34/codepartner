// Akıllı bağlam seçimi: tüm projeyi modele göndermek yerine kullanıcının isteğiyle ilgili olabilecek
// dosyaları (yalnızca yolları ve kısa gerekçeyi) belirler. Model içerikleri gerekirse read_file ile okur.
import { stat } from 'node:fs/promises'
import type { ProjectFiles } from '../tools/project-files'
import { directTerms, termMatches, type TermSource } from './context-cache'

const STOP = new Set(
  'bir ve ile için bu şu o da de ki mi mu mı mü gibi daha çok en ne nasıl neden ama veya ya the and for with this that from into have has are was were will would should could make add fix use file dosya kod yap ekle düzelt güncelle oluştur'.split(
    ' '
  )
)
const CODE_EXT = /\.(ts|tsx|js|jsx|mjs|cjs|py|go|rs|java|kt|cs|cpp|c|h|hpp|rb|php|swift|vue|svelte|html|css|scss|json|md|yml|yaml|toml|sql|sh|ps1)$/i

export interface RelevantFile {
  path: string
  score: number
  why: string
}

export function keywords(text: string): string[] {
  const words = text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}_./-]+/gu, ' ')
    .split(/\s+/)
    .map((w) => w.replace(/^[./-]+|[./-]+$/g, ''))
    .filter((w) => w.length >= 3 && !STOP.has(w))
  return [...new Set(words)].slice(0, 12)
}

/** Dosya adı eşleşmeleri ağırlıklı, içerik eşleşmeleri ikincil; süre ve boyut bütçeli tarama */
export async function findRelevantFiles(
  files: ProjectFiles,
  query: string,
  opts: { limit?: number; timeMs?: number; maxFiles?: number; cache?: TermSource; projectId?: string; isDenied?: (abs: string) => boolean } = {}
): Promise<RelevantFile[]> {
  const source = opts.cache && opts.projectId ? opts.cache : directTerms
  const words = keywords(query)
  if (!words.length) return []
  const limit = opts.limit ?? 8
  const deadline = Date.now() + (opts.timeMs ?? 1500)
  // Denetim run-1: yasaklı dizin/yollar okunmaz, dizinlenmez, modele bildirilmez
  const { entries } = await files.walk(files.root, { limit: opts.maxFiles ?? 4000, skip: opts.isDenied })
  const scores = new Map<string, { score: number; why: Set<string> }>()
  const bump = (p: string, n: number, why: string): void => {
    const cur = scores.get(p) ?? { score: 0, why: new Set<string>() }
    cur.score += n
    cur.why.add(why)
    scores.set(p, cur)
  }
  const candidates = entries.filter((e) => !e.isDir && CODE_EXT.test(e.rel) && !files.isSensitive(e.rel))
  for (const e of candidates) {
    const lower = e.rel.toLowerCase()
    for (const w of words) if (lower.includes(w)) bump(e.rel, 5, `ad: ${w}`)
  }
  for (const e of candidates) {
    if (Date.now() > deadline) break
    try {
      const s = await stat(e.abs)
      if (s.size > 200_000) continue
      // Yerel bağlam önbelleği (9.4): değişmemiş dosya yeniden okunmaz/dizinlenmez
      const terms = await source.terms(opts.projectId ?? '', e.rel, e.abs, s.size, s.mtimeMs)
      for (const w of words) {
        const n = termMatches(terms, w)
        if (n) bump(e.rel, Math.min(n, 10) * 0.5, `içerik: ${w}×${n}`)
      }
    } catch {
      continue
    }
  }
  return [...scores.entries()]
    .sort((a, b) => b[1].score - a[1].score)
    .slice(0, limit)
    .map(([path, v]) => ({ path, score: Math.round(v.score * 10) / 10, why: [...v.why].slice(0, 3).join(', ') }))
}
