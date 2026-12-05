// 1.0.13: Intelligent modda daha akıllı Claude kademe seçimi — iş türü, ayardaki alt sınır, geri bildirimden öğrenme,
// Haiku sınıflandırıcısı ve Claude'a skill listesi.
import { describe, expect, it } from 'vitest'
import { claudeTierFor, escalateTier, learnFromFeedback, learnedKey, planClass, reportsFailure, tierCategory, tierMeta, tierUncertain } from '../src/main/agent/routing/claude-tier'
import { rawPlanSchema } from '../src/main/agent/orchestrator/plan'
import { rankSkills, skillsSection } from '../src/main/agent/prompt'
import type { ClaudeTierSettings } from '../src/shared/routing-types'

const base = (o: Partial<ClaudeTierSettings> = {}): ClaudeTierSettings => ({
  minTier: { design: 'auto', hard: 'auto', debug: 'auto', code: 'auto', question: 'auto' },
  classifier: true,
  learn: true,
  learned: {},
  ...o
})

describe('Claude kademe seçimi (1.0.13)', () => {
  it('iş türü sezgisel olarak belirlenir', () => {
    expect(tierCategory({ text: 'tema renklerini değiştir' })).toBe('design')
    expect(tierCategory({ text: 'projenin mimarisini yeniden yapılandır' })).toBe('hard')
    expect(tierCategory({ text: 'giriş sayfası çalışmıyor' })).toBe('debug')
    expect(tierCategory({ text: 'kayıt formu çalışmıyor' })).toBe('debug')
    expect(tierCategory({ text: 'yeni bir yardımcı fonksiyon yaz' })).toBe('code')
    expect(tierCategory({ text: 'bu dosya ne işe yarıyor' })).toBe('question')
  })

  it('ayardaki iş türü alt sınırı uygulanır; seçilen model yine üst sınırdır', () => {
    const settings = base({ minTier: { design: 'auto', hard: 'auto', debug: 'auto', code: 'auto', question: 'sonnet' } })
    const r = claudeTierFor('simple', 'opus', { text: 'bu dosya ne işe yarıyor', userText: 'bu dosya ne işe yarıyor', settings })
    expect(r.family).toBe('sonnet')
    expect(r.category).toBe('question')
    expect(r.reason).toMatch(/Sonnet/)
    const fable = base({ minTier: { design: 'auto', hard: 'auto', debug: 'auto', code: 'auto', question: 'fable' } })
    expect(claudeTierFor('simple', 'opus', { text: 'bu dosya ne işe yarıyor', settings: fable }).family).toBe('opus')
    // Araştırma/test alt görevlerine uygulanmaz
    expect(claudeTierFor('simple', 'opus', { text: 'bu dosya ne işe yarıyor', role: 'research', settings }).family).toBe('haiku')
  })

  it('öğrenilen alt sınır yalnızca o projede ve öğrenme açıkken uygulanır', () => {
    const learned = { [learnedKey('p1', 'code')]: 'opus' as const }
    const text = 'yeni bir yardımcı fonksiyon yaz'
    expect(claudeTierFor('simple', 'opus', { text, projectId: 'p1', settings: base({ learned }) }).family).toBe('opus')
    expect(claudeTierFor('simple', 'opus', { text, projectId: 'p2', settings: base({ learned }) }).family).toBe('sonnet')
    expect(claudeTierFor('simple', 'opus', { text, projectId: 'p1', settings: base({ learned, learn: false }) }).family).toBe('sonnet')
  })

  it('geri bildirimden öğrenme: küçük kademeden sonra memnuniyetsizlik → bir üst kademe (üst sınırı aşmaz)', () => {
    const prev = tierMeta(claudeTierFor('simple', 'opus', { text: 'bu dosya ne işe yarıyor' }))
    expect(prev.family).toBe('haiku')
    expect(learnFromFeedback(prev, 'beğenmedim, daha iyisini yap', undefined)).toBe('sonnet')
    expect(learnFromFeedback(prev, 'hâlâ olmadı', undefined)).toBe('sonnet')
    expect(learnFromFeedback(prev, 'teşekkürler', undefined)).toBeNull()
    // Zaten öğrenilmişse tekrar yazılmaz
    expect(learnFromFeedback(prev, 'beğenmedim', 'sonnet')).toBeNull()
    // Seçilen modelle üretilen yanıttan öğrenilecek bir şey yok
    const full = tierMeta(claudeTierFor('simple', 'opus', { text: 'web sitesi tasarla' }))
    expect(learnFromFeedback(full, 'beğenmedim', undefined)).toBeNull()
    // "Daha güçlü modelle tekrar dene" isteği hem seçilen modelle çalışır hem öğrenilir
    expect(claudeTierFor('simple', 'opus', { text: 'x', userText: 'Önceki yanıtı daha güçlü bir modelle yeniden yap.' }).family).toBe('opus')
    expect(learnFromFeedback(prev, 'Önceki yanıtı daha güçlü bir modelle yeniden yap.', undefined)).toBe('sonnet')
    expect(learnFromFeedback(prev, 'Redo the previous answer with a stronger model.', undefined)).toBe('sonnet')
  })

  it('sınıflandırıcı yalnızca belirsiz durumda istenir ve kademeyi yalnızca yükseltir', () => {
    const h = { text: 'şunu bir hallet', userText: 'şunu bir hallet' }
    const r = claudeTierFor('simple', 'opus', h)
    expect(tierUncertain(r, h)).toBe(true)
    expect(claudeTierFor('simple', 'opus', { ...h, classified: { category: 'design', difficulty: 'simple' } }).family).toBe('opus')
    expect(claudeTierFor('simple', 'opus', { ...h, classified: { category: 'question', difficulty: 'hard' } }).family).toBe('opus')
    expect(claudeTierFor('simple', 'opus', { ...h, classified: { category: 'code', difficulty: 'simple' } }).family).toBe('sonnet')
    // Yükseltir, düşürmez
    expect(claudeTierFor('complex', 'opus', { ...h, classified: { category: 'question', difficulty: 'simple' } }).family).toBe('opus')
    // Seçilen modelle çalışılacaksa ya da kullanıcı açıkça daha iyisini istediyse sorulmaz
    const d = { text: 'web sitesi tasarla' }
    expect(tierUncertain(claudeTierFor('simple', 'opus', d), d)).toBe(false)
    const b = { text: 'x', userText: 'beğenmedim' }
    expect(tierUncertain(claudeTierFor('simple', 'opus', b), b)).toBe(false)
    const rs = { text: 'kısa özet', role: 'research' }
    expect(tierUncertain(claudeTierFor('simple', 'opus', rs), rs)).toBe(false)
  })
})

describe('Skill listesi (1.0.13)', () => {
  const skills = [
    { name: 'li-post', description: 'Write a LinkedIn post from a raw idea' },
    { name: 'video-lens', description: 'Summarize a YouTube video' },
    { name: 'apple-design', description: 'Apple interface design and motion for the web: typography, materials, layout' },
    { name: 'web-design-guidelines', description: 'Review UI code for Web Interface Guidelines compliance' }
  ]

  it('tasarım işinde tasarım skill\'leri öne alınır; tasarım dışı işte sıra korunur', () => {
    const r = rankSkills(skills, 'kurumsal web sitesi tasarla', true).map((s) => s.name)
    expect(r.slice(0, 2).sort()).toEqual(['apple-design', 'web-design-guidelines'])
    expect(rankSkills(skills, 'merhaba', false).map((s) => s.name)).toEqual(skills.map((s) => s.name))
  })

  it('karakter sınırı aşılmaz; tasarım önceliği talimatı vardır; liste boşsa bölüm yok', () => {
    const big = Array.from({ length: 40 }, (_, i) => ({ name: `skill-${i}`, description: 'x'.repeat(300) }))
    const s = skillsSection(big, { task: 'site', maxChars: 1800, descLen: 140 })
    expect(s.length).toBeLessThanOrEqual(1800)
    expect(s).toMatch(/use_skill/)
    expect(s).toMatch(/tasarım skill/)
    expect(skillsSection([], { maxChars: 1800 })).toBe('')
  })
})

describe('Planlayıcı sınıflandırması ve otomatik yükseltme (1.0.13)', () => {
  const task = { id: 'T1', title: 'Ana sayfa', description: 'Ana sayfayı yap', agent: 'code' as const }

  it('planlayıcı görev başına tür/zorluk yazar; geçersiz değer planı bozmaz', () => {
    const ok = rawPlanSchema.parse({ analysis: { taskType: 'ui_ux', complexity: 'moderate', requiredCapabilities: [] }, mode: 'delegate', tasks: [{ ...task, kind: 'design', difficulty: 'hard' }] })
    expect(ok.tasks[0]!.kind).toBe('design')
    expect(ok.tasks[0]!.difficulty).toBe('hard')
    const bad = rawPlanSchema.parse({ analysis: { taskType: 'ui_ux', complexity: 'moderate', requiredCapabilities: [] }, mode: 'delegate', tasks: [{ ...task, kind: 'banana', difficulty: 7 }] })
    expect(bad.tasks[0]!.kind).toBeNull()
    expect(planClass({ tierCategory: bad.tasks[0]!.kind, difficulty: bad.tasks[0]!.difficulty })).toBeNull()
  })

  it('planlayıcı sınıflandırması alt görev kademesini yükseltir; araştırma görevine uygulanmaz', () => {
    const classified = planClass({ tierCategory: 'design', difficulty: 'simple' })
    expect(claudeTierFor('simple', 'opus', { text: 'butonlar', role: 'code', classified }).family).toBe('opus')
    expect(claudeTierFor('simple', 'opus', { text: 'butonlar', role: 'research', classified }).family).toBe('haiku')
  })

  it('başarısız işte bir üst kademe; seçilen model üst sınır ve adı korunur', () => {
    expect(escalateTier('haiku', 'claude-opus-5-5')).toEqual({ family: 'sonnet', model: 'sonnet' })
    expect(escalateTier('sonnet', 'claude-opus-5-5')).toEqual({ family: 'opus', model: 'claude-opus-5-5' })
    expect(escalateTier('claude-opus-5-5', 'claude-opus-5-5')).toBeNull()
    expect(escalateTier('haiku', 'haiku')).toBeNull()
  })

  it('rapordaki başarısızlık ifadeleri tanınır; normal rapor başarısızlık sayılmaz', () => {
    expect(reportsFailure('Özet: İşi tamamlayamadım, derleme başarısız.')).toBe(true)
    expect(reportsFailure('I was unable to fix the layout.')).toBe(true)
    expect(reportsFailure('Özet: Ana sayfa yapıldı. Kalan sorunlar: yok.')).toBe(false)
  })
})
