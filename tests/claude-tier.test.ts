// 1.0.5: Intelligent modda Claude kademesi — seçilen model üst sınır; basit → Haiku, orta → Sonnet, karmaşık → seçilen.
import { describe, it, expect } from 'vitest'
import { tokenParts } from '../src/shared/types'
import { buildsSomething, claudeFamily, claudePlannerModel, claudeTierFor, qualitySensitive, wantsBetter } from '../src/main/agent/routing/claude-tier'

describe('Claude model kademesi', () => {
  it('aile tanıma: takma ad ve tam ad; default/bilinmeyen → null', () => {
    expect(claudeFamily('opus')).toBe('opus')
    expect(claudeFamily('claude-opus-5-5')).toBe('opus')
    expect(claudeFamily('claude-haiku-5-5')).toBe('haiku')
    expect(claudeFamily('fable')).toBe('fable')
    expect(claudeFamily('default')).toBeNull()
    expect(claudeFamily('gpt-9')).toBeNull()
  })

  it('Opus seçiliyken: basit → haiku, orta → sonnet, karmaşık → opus (seçilen ad korunur)', () => {
    expect(claudeTierFor('simple', 'opus')).toMatchObject({ model: 'haiku', family: 'haiku', downshifted: true })
    expect(claudeTierFor('moderate', 'opus')).toMatchObject({ model: 'sonnet', downshifted: true })
    expect(claudeTierFor('complex', 'opus')).toMatchObject({ model: 'opus', downshifted: false })
    expect(claudeTierFor('complex', 'claude-opus-5-5').model).toBe('claude-opus-5-5')
    expect(claudeTierFor('simple', 'opus').reason).toMatch(/İş basit: Claude Haiku[\s\S]*Opus üst sınır/)
  })

  it('üst sınır asla aşılmaz: Haiku seçiliyse her iş Haiku; Sonnet seçiliyse karmaşık iş Sonnet', () => {
    for (const c of ['simple', 'moderate', 'complex'] as const) expect(claudeTierFor(c, 'haiku').model).toBe('haiku')
    expect(claudeTierFor('complex', 'sonnet')).toMatchObject({ model: 'sonnet', downshifted: false })
    expect(claudeTierFor('simple', 'sonnet')).toMatchObject({ model: 'haiku', downshifted: true })
    // Fable (en büyük) seçiliyse karmaşık iş Fable
    expect(claudeTierFor('complex', 'fable').model).toBe('fable')
  })

  it("'default' (CLI varsayılanı) Opus kademesi sayılır", () => {
    expect(claudeTierFor('simple', 'default').model).toBe('haiku')
    expect(claudeTierFor('complex', 'default').model).toBe('opus')
  })

  it('planlama çağrısı en fazla Sonnet; seçilen daha küçükse o', () => {
    expect(claudePlannerModel('opus')).toBe('sonnet')
    expect(claudePlannerModel('fable')).toBe('sonnet')
    expect(claudePlannerModel('default')).toBe('sonnet')
    expect(claudePlannerModel('sonnet')).toBe('sonnet')
    expect(claudePlannerModel('haiku')).toBe('haiku')
  })

  // 1.0.7: kısa site isteği "basit" sayılsa bile Haiku'ya düşmez; memnuniyetsizlikte seçilen modele çıkılır
  it('site/arayüz işi her zaman seçilen modelle (Opus 5.5 / Fable)', () => {
    expect(claudeTierFor('simple', 'claude-opus-5-5', { userText: 'taksi sitesi yap' })).toMatchObject({ model: 'claude-opus-5-5', downshifted: false })
    expect(claudeTierFor('simple', 'fable', { text: 'Ana sayfa arayüzünü tasarla' }).model).toBe('fable')
    expect(claudeTierFor('moderate', 'opus', { text: 'x', role: 'design' }).model).toBe('opus')
    expect(claudeTierFor('simple', 'opus', { userText: 'taksi sitesi yap' }).reason).toMatch(/kalitesi önemli/)
  })

  it('"beğenmedim, daha iyisini yap" → seçilen model', () => {
    const r = claudeTierFor('simple', 'claude-opus-5-5', { text: 'Sayfayı güncelle', userText: 'Alt ajanların yaptığı işi beğenmedim düzgün bir şey yap' })
    expect(r).toMatchObject({ model: 'claude-opus-5-5', downshifted: false })
    expect(r.reason).toMatch(/beğenilmedi/)
  })

  it('kod/üretim işi en az Sonnet; yalnızca soru/özet Haiku', () => {
    expect(claudeTierFor('simple', 'opus', { userText: 'şu fonksiyona null kontrolü ekle' }).model).toBe('sonnet')
    expect(claudeTierFor('simple', 'opus', { text: 'x', role: 'code' }).model).toBe('sonnet')
    expect(claudeTierFor('simple', 'opus', { userText: 'bu dosya ne işe yarıyor?' }).model).toBe('haiku')
    // üst sınır yine aşılmaz
    expect(claudeTierFor('simple', 'haiku', { userText: 'taksi sitesi yap' }).model).toBe('haiku')
  })

  it('araştırma/test/inceleme görevleri site isteğinde de ucuz kademede kalır', () => {
    const u = 'taksi sitesi yap, beğenmedim daha iyisini yap'
    expect(claudeTierFor('simple', 'opus', { text: 'Durak bilgilerini derle', userText: u, role: 'research' }).model).toBe('haiku')
    expect(claudeTierFor('moderate', 'opus', { text: 'Siteyi incele', userText: u, role: 'review' }).model).toBe('sonnet')
    expect(claudeTierFor('simple', 'opus', { text: 'Siteyi kodla', userText: u, role: 'code' }).model).toBe('opus')
  })

  it('sinyal tanıma', () => {
    expect(qualitySensitive('Taksi Sitesi')).toBe(true)
    expect(qualitySensitive('İSTANBUL için LANDING page')).toBe(true)
    expect(qualitySensitive('bu dosya ne işe yarıyor')).toBe(false)
    expect(buildsSomething('bir script yaz')).toBe(true)
    expect(buildsSomething('açıkla')).toBe(false)
    expect(wantsBetter('Dandik olmuş')).toBe(true)
    expect(wantsBetter('teşekkürler, harika')).toBe(false)
  })

  it('1.0.7: token dökümü — giriş önbellek dahil kaydedilir; yeni giriş ayrılır', () => {
    const base = { calls: 3, input: 1_000_000, output: 20_000, cached: 950_000, cacheWrite: 30_000, reasoning: 0, total: 1_020_000, costUsd: 0, unknownUsageCalls: 0, unknownCostCalls: 0, estimatedCostCalls: 0 }
    expect(tokenParts(base)).toEqual({ fresh: 20_000, cacheRead: 950_000, cacheWrite: 30_000, output: 20_000 })
    expect(tokenParts({ ...base, input: 10, cached: 50, cacheWrite: 0 }).fresh).toBe(0)
  })

  it('1.0.13: hata ayıklama kısa yazılsa da en az Sonnet; zor iş (mimari/performans/güvenlik) seçilen model', () => {
    expect(claudeTierFor('simple', 'opus', { text: 'sayfa boş görünüyor neden', userText: 'sayfa boş görünüyor neden' }).family).toBe('sonnet')
    expect(claudeTierFor('simple', 'opus', { text: 'API isteği hata veriyor', userText: 'API isteği hata veriyor' }).family).toBe('sonnet')
    expect(claudeTierFor('simple', 'opus', { text: 'projeyi refactor et', userText: 'projeyi refactor et' }).family).toBe('opus')
    expect(claudeTierFor('simple', 'opus', { text: 'performans sorununu çöz', userText: 'performans sorununu çöz' }).family).toBe('opus')
    // Basit soru hâlâ Haiku
    expect(claudeTierFor('simple', 'opus', { text: 'bu dosya ne işe yarıyor', userText: 'bu dosya ne işe yarıyor' }).family).toBe('haiku')
  })

  it('1.0.13: "devam et" önceki kademenin altına inmez; "hâlâ olmadı" bir üst kademeye çıkar (üst sınır aşılmaz)', () => {
    expect(claudeTierFor('simple', 'opus', { text: 'devam et', userText: 'devam et', previousModel: 'claude-opus-5-5' }).family).toBe('opus')
    expect(claudeTierFor('simple', 'opus', { text: 'tamam', userText: 'tamam', previousModel: 'claude-sonnet-5-5' }).family).toBe('sonnet')
    expect(claudeTierFor('simple', 'opus', { text: 'devam et', userText: 'devam et' }).family).toBe('haiku')
    expect(claudeTierFor('simple', 'opus', { text: 'sayfa hâlâ boş', userText: 'sayfa hâlâ boş', previousModel: 'claude-sonnet-5-5' }).family).toBe('opus')
    expect(claudeTierFor('simple', 'sonnet', { text: 'yine aynı hata', userText: 'yine aynı hata', previousModel: 'claude-sonnet-5-5' }).family).toBe('sonnet')
    expect(claudeTierFor('simple', 'opus', { text: 'devam et', userText: 'devam et', previousModel: 'claude-haiku-4-5-20251001' }).reason).toMatch(/Haiku/)
    // Alt görev (araştırma) önceki modelden etkilenmez
    expect(claudeTierFor('simple', 'opus', { text: 'devam', userText: 'devam', role: 'research', previousModel: 'claude-opus-5-5' }).family).toBe('haiku')
  })

  it('1.0.13: tema/renk/düzen işleri ve tasarım sohbetindeki kısa istekler seçilen modelle', () => {
    expect(claudeTierFor('simple', 'opus', { text: 'tema tasarımı yap', userText: 'tema tasarımı yap' }).family).toBe('opus')
    expect(claudeTierFor('simple', 'opus', { text: 'navbar ve footer renklerini değiştir', userText: 'navbar ve footer renklerini değiştir' }).family).toBe('opus')
    const session = 'kurumsal bir web sitesi tasarla'
    expect(claudeTierFor('simple', 'opus', { text: 'daha koyu yap', userText: 'daha koyu yap', sessionText: session }).family).toBe('opus')
    // Tasarım sohbeti olsa da uzun, tasarım dışı bir görev kendi değerlendirmesiyle kalır
    expect(claudeTierFor('simple', 'opus', { text: 'bu klasördeki dosyaların listesini çıkarıp bana kısaca özetler misin', userText: 'bu klasördeki dosyaların listesini çıkarıp bana kısaca özetler misin', sessionText: session }).family).toBe('haiku')
    // Araştırma rolü sohbet konusundan etkilenmez
    expect(claudeTierFor('simple', 'opus', { text: 'devam', userText: 'devam', role: 'research', sessionText: session }).family).toBe('haiku')
  })
})
