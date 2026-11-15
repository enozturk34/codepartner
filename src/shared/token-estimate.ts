// Yaklaşık token tahmini (tokenizer yok). Yalnızca bağlam bütçesi, sıkıştırma kararı, önbellek eşiği ve bağlam
// göstergesi içindir; kullanım/maliyet kayıtları her zaman sağlayıcının bildirdiği değerleri kullanır.
//
// Eski kural (karakter/4) İngilizce için makuldür ama Türkçede yarı yarıya düşük kalıyordu: 9.7 gerçek önbellek
// testinde ~6050 karakterlik Türkçe önek için karakter/4 ≈ 1503 tahmin edildi, sağlayıcı (Claude Haiku 5.5) ≈ 3030
// token bildirdi. Bu tahminci metni sözcük/sayı/işaret parçalarına ayırır ve sözcükleri dile göre farklı oranla
// sayar: Türkçe (ve Latin dışı/aksanlı) sözcükler eklemeli yapı ve nadir karakterler yüzünden daha çok parçaya bölünür.
// Ayar: aynı önek için bu tahminci ≈2890 verir (gerçek ≈3000); İngilizce düzyazıda ≈ karakter/3.5, kodda ≈ karakter/3.
// Ölçüm tek bir modele dayandığı için kesin değildir; ±%20 sapma beklenmelidir. Belirsizlikte yüksek tahmin tercih
// edilir (erken sıkıştırma, bağlam taşmasından daha az zararlıdır). Diğer modellerin tokenizer'ları (ör. Gemma)
// Türkçede daha verimli olabilir; bu durumda tahmin yüksek kalır.

const SEGMENT = /(\p{L}[\p{L}\p{M}]*)|(\p{N}+)|(\s+)|([^\p{L}\p{N}\s])/gu
const TR_CHARS = /[çğıöşüÇĞİÖŞÜ]/
const NON_ASCII = /[^\u0000-\u007f]/
const CJK = /[぀-ヿ㐀-鿿가-힯豈-﫿]/

/** Bir metindeki Türkçe sözcük payı (Türkçeye özgü harf içeren sözcüklerin oranı) */
export function turkishShare(s: string): number {
  let words = 0
  let tr = 0
  for (const m of s.matchAll(/\p{L}{2,}/gu)) {
    words++
    if (TR_CHARS.test(m[0])) tr++
    if (words >= 400) break
  }
  return words ? tr / words : 0
}

// Sıkıştırma döngüsü aynı metinleri tekrar tekrar sayar; uzun metinler için küçük önbellek
const cache = new Map<string, number>()
const CACHE_MIN_CHARS = 256
const CACHE_MAX = 2000

export function estimateTextTokens(s: string): number {
  if (!s) return 0
  if (s.length < CACHE_MIN_CHARS) return count(s)
  const hit = cache.get(s)
  if (hit !== undefined) return hit
  const n = count(s)
  if (cache.size >= CACHE_MAX) cache.clear()
  cache.set(s, n)
  return n
}

function count(s: string): number {
  // Türkçe metinde ASCII sözcükler de ("testler", "dosya") İngilizceden daha çok parçaya bölünür
  const turkish = turkishShare(s) >= 0.25
  let n = 0
  for (const m of s.matchAll(SEGMENT)) {
    const [tok, word, num, space, sym] = m
    if (word) {
      if (CJK.test(word)) n += word.length * 1.2
      else if (turkish) n += Math.max(1, word.length / 1.8)
      else if (NON_ASCII.test(word)) n += Math.max(1, word.length / 2.7)
      else n += Math.max(1, word.length / 4.4)
    } else if (num) n += Math.ceil(num.length / 3)
    else if (space) n += tok.includes('\n') ? 0.5 : 0
    else if (sym) n += /[\p{Extended_Pictographic}]/u.test(sym) ? 2 : 0.8
  }
  return Math.ceil(n)
}
