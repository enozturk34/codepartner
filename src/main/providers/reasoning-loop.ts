// 2.1.1: düşünme döngüsü algılayıcı. Bazı modeller (özellikle ücretsiz/küçük modeller) yanıt üretmeden aynı düşünme
// cümlelerini tekrar tekrar yazar; her parça boşta kalma sayacını sıfırladığı için görev dakikalarca kilitlenir.
// Yalnızca düşünme metnine bakılır: aynı uzun parça art arda birkaç kez görülürse döngü sayılır.

const WINDOW = 160 // karşılaştırılan parça uzunluğu (karakter)
const CHECK_EVERY = 800 // bu kadar yeni karakterde bir denetlenir
const REPEATS = 4 // aynı parça en az bu kadar kez geçerse döngü
const KEEP = 40_000 // bellekte tutulan son düşünme metni

export class ReasoningLoopGuard {
  private buf = ''
  private sinceCheck = 0

  /** Yeni düşünme parçası; döngü algılanırsa true */
  push(delta: string): boolean {
    this.buf += delta.replace(/\s+/g, ' ')
    if (this.buf.length > KEEP) this.buf = this.buf.slice(-KEEP)
    this.sinceCheck += delta.length
    if (this.sinceCheck < CHECK_EVERY || this.buf.length < WINDOW * REPEATS) return false
    this.sinceCheck = 0
    const tail = this.buf.slice(-WINDOW).trim()
    if (tail.length < WINDOW / 2) return false
    let n = 0
    for (let i = this.buf.indexOf(tail); i >= 0; i = this.buf.indexOf(tail, i + 1)) if (++n >= REPEATS) return true
    return false
  }
}
