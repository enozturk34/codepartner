// Dile duyarlı token tahmini. Referans: 9.7 gerçek önbellek testinde bu Türkçe önek (≈6010 karakter) için sağlayıcı
// (Claude Haiku 5.5, OpenRouter) toplam 3032 giriş tokenı bildirdi; kısa kullanıcı mesajı ve biçim ek yükü çıkınca
// önek ≈3000 token. Eski kural (karakter/4) ≈1503 veriyordu.
import { describe, it, expect } from 'vitest'
import { estimateTextTokens, turkishShare } from '../src/shared/token-estimate'
import { estimateTokens } from '../src/main/agent/history'
import { stablePrefix } from './live/phase97/common'

describe('Token tahmini', () => {
  it('Türkçe önek gerçek ölçüme ±%15 yakın (karakter/4 yarı yarıya düşüktü)', () => {
    const p = stablePrefix(1500)
    const est = estimateTextTokens(p)
    expect(est).toBeGreaterThan(3000 * 0.85)
    expect(est).toBeLessThan(3000 * 1.15)
    expect(est).toBeGreaterThan(Math.ceil(p.length / 4) * 1.6)
  })

  it('İngilizce düzyazı karakter/4 civarında kalır', () => {
    const en = 'The quick brown fox jumps over the lazy dog. This sentence is used to test how many tokens an English paragraph needs when it is sent to a language model. '.repeat(10)
    const r = estimateTextTokens(en) / (en.length / 4)
    expect(r).toBeGreaterThan(0.8)
    expect(r).toBeLessThan(1.3)
  })

  it('Türkçe yorumlu kod Türkçe düzyazı sayılmaz', () => {
    // Gerçekçi yoğunluk: dört satırda bir Türkçe yorum (src/main/agent/history.ts payı ≈0.13)
    const code = Array.from({ length: 40 }, (_, i) => `const value${i} = compute(input${i}, { retries: 3 })${i % 4 === 0 ? ' // değer hesaplanır' : ''}\n`).join('')
    expect(turkishShare(code)).toBeLessThan(0.25)
    const r = estimateTextTokens(code) / (code.length / 4)
    expect(r).toBeGreaterThan(0.9)
    expect(r).toBeLessThan(1.8)
  })

  it('boş metin 0; CJK karakter başına; önbellekli sonuç aynı; geçmiş kurucu aynı tahminciyi kullanır', () => {
    expect(estimateTextTokens('')).toBe(0)
    expect(estimateTextTokens('漢字かな交じり文')).toBeGreaterThanOrEqual(8)
    const long = stablePrefix(300)
    expect(estimateTextTokens(long)).toBe(estimateTextTokens(long))
    expect(estimateTokens(long)).toBe(estimateTextTokens(long))
  })
})
