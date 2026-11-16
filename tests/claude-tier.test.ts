// 1.0.5: Intelligent modda Claude kademesi — seçilen model üst sınır; basit → Haiku, orta → Sonnet, karmaşık → seçilen.
import { describe, it, expect } from 'vitest'
import { claudeFamily, claudePlannerModel, claudeTierFor } from '../src/main/agent/routing/claude-tier'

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
    expect(claudeTierFor('simple', 'opus').reason).toMatch(/basit olduğu için Claude Haiku[\s\S]*Opus üst sınır/)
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
})
