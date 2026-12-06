import { describe, expect, it } from 'vitest'
import { ReasoningLoopGuard } from '../src/main/providers/reasoning-loop'

const feed = (g: ReasoningLoopGuard, text: string, chunk = 7): number => {
  for (let i = 0; i < text.length; i += chunk) if (g.push(text.slice(i, i + chunk))) return i + chunk
  return -1
}

describe('düşünme döngüsü algılayıcı', () => {
  it('aynı düşünce paragrafı tekrar tekrar yazılınca birkaç turda yakalanır', () => {
    const para = 'Şimdi backend endpointlerini kontrol etmeliyim. Önce apps/api/src/main.ts dosyasını okuyup training rotasının tanımlı olup olmadığına bakacağım. '
    const at = feed(new ReasoningLoopGuard(), para.repeat(30))
    expect(at).toBeGreaterThan(0)
    expect(at).toBeLessThan(para.length * 10)
  })

  it('ilerleyen (tekrarsız) uzun düşünme döngü sayılmaz', () => {
    const text = Array.from({ length: 400 }, (_, i) => `Adım ${i}: ${i * 7} numaralı satırda ${['fonksiyon', 'değişken', 'sınıf', 'tip'][i % 4]} ${(i * 31) % 97} inceleniyor.`).join(' ')
    expect(feed(new ReasoningLoopGuard(), text)).toBe(-1)
  })

  it('kısa ortak kalıplar (Tamam, Şimdi...) tek başına döngü sayılmaz', () => {
    const text = Array.from({ length: 200 }, (_, i) => `Tamam. Şimdi ${i}. dosyaya bakıyorum: src/mod${i}/index.ts içinde ${i * 3} satır var.`).join(' ')
    expect(feed(new ReasoningLoopGuard(), text)).toBe(-1)
  })
})
