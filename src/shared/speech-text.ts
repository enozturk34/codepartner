// Sesli okuma için metin hazırlama (Aşama 10.1 devamı). Node/DOM API'si içermez.
// Markdown yanıtını konuşulabilir düz metne çevirir ve TTS'e sırayla gönderilecek parçalara böler.
import { translate, type Lang } from './i18n'

/** Markdown → konuşulabilir metin: kod blokları, bağlantı adresleri, biçim işaretleri okunmaz */
export function toSpeechText(md: string, lang: Lang = 'tr'): string {
  let t = md.replace(/\r\n/g, '\n')
  // Metin protokolü araç blokları ve düşünce etiketleri
  t = t.replace(/```tool_call[\s\S]*?(```|$)/g, ' ')
  t = t.replace(/<think>[\s\S]*?<\/think>/gi, ' ')
  // Çok satırlı kod blokları okunmaz
  t = t.replace(/```[\s\S]*?(```|$)/g, `\n${translate(lang, 'misc.speech.codeBlock')}\n`)
  // Görseller ve bağlantılar: yalnızca görünen metin
  t = t.replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
  t = t.replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
  // Çıplak adresler
  t = t.replace(/\bhttps?:\/\/[^\s)>\]]+/gi, translate(lang, 'misc.speech.link'))
  // HTML etiketleri
  t = t.replace(/<\/?[a-zA-Z][^>]*>/g, ' ')
  // Satır içi kod: içerik kalır, ters tırnaklar gider
  t = t.replace(/`([^`\n]*)`/g, '$1')
  const lines = t.split('\n').map((line) => {
    let l = line
    // Tablo ayırıcı satırları atlanır, hücreler virgülle okunur
    if (/^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)*\|?\s*$/.test(l)) return ''
    if (/^\s*\|.*\|\s*$/.test(l)) l = l.replace(/^\s*\||\|\s*$/g, '').split('|').map((c) => c.trim()).filter(Boolean).join(', ')
    l = l.replace(/^\s{0,3}#{1,6}\s+/, '') // başlıklar
    l = l.replace(/^\s*>\s?/, '') // alıntı
    l = l.replace(/^\s*[-*+]\s+\[[ xX]\]\s+/, '') // görev listesi
    l = l.replace(/^\s*[-*+•]\s+/, '') // madde işareti
    l = l.replace(/^\s*(\d+)[.)]\s+/, '$1. ') // numaralı liste
    if (/^\s*([-*_]\s*){3,}$/.test(l)) return '' // yatay çizgi
    // Kalın/italik/üstü çizili işaretleri
    l = l.replace(/(\*\*|__)(.+?)\1/g, '$2').replace(/(\*|_)(?=\S)(.+?)(?<=\S)\1/g, '$2').replace(/~~(.+?)~~/g, '$1')
    return l.trim()
  })
  // Başlık/madde sonunda noktalama yoksa duraklama için nokta eklenir
  return lines
    .filter((l) => l.length > 0)
    .map((l) => (/[.!?…:;,]$/.test(l) ? l : `${l}.`))
    .join('\n')
    .replace(/[ \t]+/g, ' ')
    .trim()
}

/**
 * Konuşma parçalarına böler: cümle sınırlarında, her parça en fazla `max` karakter.
 * İlk parça kısa tutulur (ilk ses hızlı başlasın). Çok uzun cümleler virgül/boşlukta bölünür.
 */
export function splitForSpeech(text: string, max = 400, firstMax = 160): string[] {
  const sentences = text
    .split(/\n+/)
    .flatMap((p) => p.match(/[^.!?…]+(?:[.!?…]+|$)\s*/g) ?? [])
    .map((s) => s.trim())
    .filter(Boolean)
  const pieces: string[] = []
  for (const s of sentences) {
    if (s.length <= max) {
      pieces.push(s)
      continue
    }
    let rest = s
    while (rest.length > max) {
      let cut = Math.max(rest.lastIndexOf(', ', max), rest.lastIndexOf('; ', max))
      if (cut < max / 3) cut = rest.lastIndexOf(' ', max)
      if (cut < max / 3) cut = max
      pieces.push(rest.slice(0, cut + 1).trim())
      rest = rest.slice(cut + 1).trim()
    }
    if (rest) pieces.push(rest)
  }
  // Cümleler parçalarda birleştirilir; ilk parça firstMax ile sınırlı
  const out: string[] = []
  for (const p of pieces) {
    const i = out.length - 1
    const limit = i === 0 ? firstMax : max
    if (i >= 0 && out[i]!.length + 1 + p.length <= limit) out[i] = `${out[i]} ${p}`
    else out.push(p)
  }
  return out
}
