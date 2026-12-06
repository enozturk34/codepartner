// 2.1.1: edit_file için hoşgörülü eşleştirme. Küçük/yerel modeller old_string'i çoğunlukla birebir veremez:
// read_file çıktısındaki satır numaralarını kopyalar ya da girintiyi/satır sonu boşluklarını kaçırır. Birebir eşleşme
// yoksa (1) satır numarası önekleri atılır, (2) satırlar baştaki/sondaki boşluk yok sayılarak karşılaştırılır. Eşleşme
// TEK olmalıdır; birden çoksa ya da hiç yoksa değişiklik yapılmaz ve modele dosyadaki en yakın bölüm gösterilir.

export type EditMatch =
  | { ok: true; start: number; end: number; newText: string; how: 'exact' | 'line-numbers' | 'whitespace' }
  | { ok: false; reason: 'none' | 'multi'; count: number; hint: string | null }

const LINE_NO = /^\s*\d+\t/

/** read_file çıktısından kopyalanmış "  12\t..." önekleri (tüm dolu satırlarda varsa) atılır */
export function stripLineNumbers(s: string): string | null {
  const lines = s.split('\n')
  const filled = lines.filter((l) => l.trim())
  if (!filled.length || !filled.every((l) => LINE_NO.test(l))) return null
  return lines.map((l) => l.replace(LINE_NO, '')).join('\n')
}

const indentOf = (l: string): string => /^[ \t]*/.exec(l)![0]

/** Dosyadaki satır başlangıç ofsetleri */
function lineStarts(text: string): number[] {
  const out = [0]
  for (let i = 0; i < text.length; i++) if (text[i] === '\n') out.push(i + 1)
  return out
}

/** Satırları boşluk yok sayarak arar; tek eşleşmede bayt aralığını ve girintisi uyarlanmış yeni metni döndürür */
function whitespaceMatch(file: string, oldS: string, newS: string): EditMatch | null {
  const eol = file.includes('\r\n') ? '\r\n' : '\n'
  const fl = file.split(/\r?\n/)
  const ol = oldS.replace(/\r\n/g, '\n').split('\n')
  while (ol.length && !ol[0]!.trim()) ol.shift()
  while (ol.length && !ol[ol.length - 1]!.trim()) ol.pop()
  if (!ol.length) return null
  const norm = (l: string): string => l.trim()
  const hits: number[] = []
  for (let i = 0; i + ol.length <= fl.length; i++) {
    let ok = true
    for (let j = 0; j < ol.length && ok; j++) ok = norm(fl[i + j]!) === norm(ol[j]!)
    if (ok) hits.push(i)
  }
  if (hits.length !== 1) return hits.length > 1 ? { ok: false, reason: 'multi', count: hits.length, hint: null } : null
  const i = hits[0]!
  const starts = lineStarts(file)
  const start = starts[i]!
  const lastLine = fl[i + ol.length - 1]!
  const end = starts[i + ol.length - 1]! + lastLine.length
  // Model girintiyi eksik verdiyse yeni metne dosyadaki girinti farkı eklenir
  const fileIndent = indentOf(fl[i]!)
  const oldIndent = indentOf(ol[0]!)
  const delta = fileIndent.startsWith(oldIndent) ? fileIndent.slice(oldIndent.length) : ''
  const nl = newS.replace(/\r\n/g, '\n').split('\n')
  const newText = nl.map((l) => (l.trim() && delta ? delta + l : l)).join(eol)
  return { ok: true, start, end, newText, how: 'whitespace' }
}

/** Bulunamayınca: old_string'in ilk dolu satırına en çok benzeyen dosya bölümü (satır numaralarıyla) */
function nearest(file: string, oldS: string): string | null {
  const first = oldS.split(/\r?\n/).map((l) => l.trim()).find((l) => l.length >= 3)
  if (!first) return null
  const fl = file.split(/\r?\n/)
  const words = first.split(/\W+/).filter((w) => w.length >= 3)
  let best = -1
  let score = 0
  fl.forEach((l, i) => {
    const t = l.trim()
    const s = t === first ? 1000 : words.reduce((n, w) => n + (t.includes(w) ? w.length : 0), 0)
    if (s > score) {
      score = s
      best = i
    }
  })
  if (best < 0 || score < 4) return null
  const from = Math.max(0, best - 2)
  const to = Math.min(fl.length, best + 6)
  const w = String(to).length
  return fl.slice(from, to).map((l, k) => `${String(from + k + 1).padStart(w)}\t${l}`).join('\n')
}

export function matchEdit(file: string, oldS: string, newS: string, replaceAll: boolean): EditMatch {
  const exactCount = file.split(oldS).length - 1
  if (exactCount === 1 || (exactCount > 1 && replaceAll)) return { ok: true, start: file.indexOf(oldS), end: file.indexOf(oldS) + oldS.length, newText: newS, how: 'exact' }
  if (exactCount > 1) return { ok: false, reason: 'multi', count: exactCount, hint: null }
  if (replaceAll) return { ok: false, reason: 'none', count: 0, hint: nearest(file, oldS) }
  const stripped = stripLineNumbers(oldS)
  if (stripped !== null) {
    const strippedNew = stripLineNumbers(newS) ?? newS
    const c = file.split(stripped).length - 1
    if (c === 1) return { ok: true, start: file.indexOf(stripped), end: file.indexOf(stripped) + stripped.length, newText: strippedNew, how: 'line-numbers' }
    const ws = whitespaceMatch(file, stripped, strippedNew)
    if (ws) return ws
  }
  const ws = whitespaceMatch(file, oldS, newS)
  if (ws) return ws
  return { ok: false, reason: 'none', count: 0, hint: nearest(file, stripped ?? oldS) }
}
