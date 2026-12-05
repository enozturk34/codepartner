// Bağlam seçimi için metin yardımcıları: anahtar kelime, dosya yolu referansı ve ilgililik puanı.
// Saf fonksiyonlar; dosya sistemi veya model çağrısı yok.

const STOPWORDS = new Set([
  // Türkçe
  'acaba', 'ama', 'ancak', 'artık', 'aslında', 'bana', 'bazı', 'belki', 'ben', 'beni', 'benim', 'bir', 'biraz', 'birçok', 'biri', 'birkaç',
  'bize', 'bizim', 'böyle', 'bu', 'buna', 'bunu', 'bunun', 'burada', 'çok', 'çünkü', 'da', 'daha', 'de', 'değil', 'diğer', 'diye', 'dolayı',
  'en', 'gibi', 'göre', 'hem', 'hep', 'hepsi', 'her', 'hiç', 'için', 'ile', 'ise', 'işte', 'kadar', 'ki', 'kim', 'mi', 'mı', 'mu', 'mü',
  'nasıl', 'ne', 'neden', 'nerede', 'niye', 'olan', 'olarak', 'oldu', 'olduğu', 'olsun', 'onu', 'orada', 'sonra', 'şey', 'şimdi', 'şu',
  'şuna', 'tüm', 'var', 'veya', 'ya', 'yani', 'yap', 'yapın', 'yapar', 'yaptı', 'lütfen', 'olmalı', 'gerekir', 'gerek', 'içinde', 'üzerinde',
  'ekle', 'eklensin', 'düzelt', 'kontrol', 'yeni', 'eski',
  // İngilizce
  'the', 'and', 'for', 'with', 'that', 'this', 'from', 'are', 'was', 'were', 'will', 'should', 'would', 'could', 'into', 'about',
  'have', 'has', 'had', 'not', 'but', 'you', 'your', 'our', 'can', 'all', 'any', 'use', 'using', 'please', 'make', 'add', 'fix', 'new'
])

/** Görev/bölüm metnindeki anlamlı sözcükler (küçük harf, tekrarsız) */
export function keywords(text: string): string[] {
  const out = new Set<string>()
  for (const m of text.toLocaleLowerCase('tr-TR').matchAll(/[\p{L}\p{N}_]{3,}/gu)) {
    const w = m[0]
    if (STOPWORDS.has(w) || /^\d+$/.test(w)) continue
    out.add(w)
    if (out.size >= 400) break
  }
  return [...out]
}

const EXT = 'ts|tsx|js|jsx|mjs|cjs|mts|cts|json|md|mdx|py|go|rs|java|kt|cs|cpp|cc|c|h|hpp|css|scss|html|vue|svelte|yml|yaml|toml|sql|sh|ps1|rb|php|swift'
// Sınırlı tekrarlar: sınırsız `+` iç içe kullanımı uzun, ayraçsız bir tokende karesel geri izleme yapıyordu (ReDoS)
const PATH_RE = new RegExp(`(?:[\\w.@-]{1,120}[\\\\/]){1,24}[\\w.@-]{1,120}|\\b[\\w-]{1,120}(?:\\.[\\w-]{1,60}){0,6}\\.(?:${EXT})\\b`, 'gi')
const MAX_SCAN_CHARS = 20_000

/** Metinde geçen dosya/klasör yolları ("/" ayraçlı, tekrarsız; lower=false ise özgün harflerle) */
export function pathRefs(text: string, lower = true): string[] {
  const out = new Set<string>()
  for (const m of text.slice(0, MAX_SCAN_CHARS).matchAll(PATH_RE)) {
    let p = m[0].replace(/\\/g, '/').replace(/^\.\//, '').replace(/[.,;:)]+$/, '')
    if (lower) p = p.toLowerCase()
    if (/^https?:/i.test(p) || p.includes('//') || p.length < 3) continue
    if (p.startsWith('/')) p = p.slice(1)
    out.add(p)
    if (out.size >= 40) break
  }
  return [...out]
}

function kwMatch(a: string, b: string): boolean {
  if (a === b) return true
  // Türkçe ekler için kaba kök eşleşmesi: "test" ~ "testleri", "dosya" ~ "dosyası"
  return Math.min(a.length, b.length) >= 4 && (a.startsWith(b) || b.startsWith(a))
}

export interface TaskQuery {
  keywords: string[]
  /** Eşleştirme için küçük harfli yollar */
  paths: string[]
  /** Özgün harfli yollar (büyük/küçük harf duyarlı dosya sistemlerinde klasör kapsamı için) */
  rawPaths: string[]
}

export function taskQuery(task: string | null | undefined): TaskQuery {
  const t = task ?? ''
  return { keywords: keywords(t).slice(0, 60), paths: pathRefs(t), rawPaths: pathRefs(t, false) }
}

/**
 * İlgililik puanı: dosya yolu eşleşmesi (tam yol > dosya adı > üst klasör) + anahtar kelime eşleşmesi.
 * 0 = ilgisiz.
 */
export function relevance(q: TaskQuery, itemKeywords: readonly string[], itemLower: string): number {
  let score = 0
  for (const p of q.paths) {
    if (itemLower.includes(p)) {
      score += 6
      continue
    }
    const base = p.split('/').pop() ?? ''
    if (base.length >= 4 && itemLower.includes(base)) {
      score += 4
      continue
    }
    const segs = p.split('/')
    for (let i = segs.length - 1; i >= 1; i--) {
      const dir = segs.slice(0, i).join('/')
      if (dir.length >= 3 && itemLower.includes(dir)) {
        score += 2
        break
      }
    }
  }
  if (q.keywords.length && itemKeywords.length) {
    for (const k of q.keywords) if (itemKeywords.some((w) => kwMatch(k, w))) score += 1
  }
  return score
}

/** Boşluk/büyük harf farkını yok sayan karşılaştırma anahtarı */
export function normKey(s: string): string {
  return s.toLocaleLowerCase('tr-TR').replace(/[`*_>#\-[\]()]/g, ' ').replace(/\s+/g, ' ').trim()
}

/** Tek satırlık kısa özet (görev başlığı vb.) */
export function oneLine(s: string, max: number): string {
  const t = s.replace(/\s+/g, ' ').trim()
  return t.length > max ? `${t.slice(0, max - 1)}…` : t
}
