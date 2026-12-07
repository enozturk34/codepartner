import { describe, it, expect } from 'vitest'
import { ContinueGate } from '../src/main/agent/continue-gate'

const plan = (st: string[]) => JSON.stringify({ steps: st.map((s, i) => ({ title: `A${i + 1}`, status: s })) })

describe('ContinueGate', () => {
  it('planda bitmemiş adım varken bitirmeye izin vermez', () => {
    const g = new ContinueGate()
    g.onTool('update_plan', plan(['done', 'pending', 'pending']), false)
    expect(g.check('1. adım tamamlandı.')).toBe('plan')
    expect(g.remaining()).toEqual(['A2', 'A3'])
  })
  it('tüm adımlar bitince ve soru yokken bırakır', () => {
    const g = new ContinueGate()
    g.onTool('update_plan', plan(['done', 'done']), false)
    expect(g.check('Hepsi bitti, testler geçti.')).toBeNull()
  })
  it('"sıradakine geçeyim mi" / "devam edeyim mi" sorusunda devam ettirir', () => {
    expect(new ContinueGate().check('NPC diplomasisi bitti. Sıradaki işe geçeyim mi?')).toBe('ask')
    expect(new ContinueGate().check('Seçenek 2 ile devam edeyim mi?')).toBe('ask')
    expect(new ContinueGate().check('Shall I continue with the next item?')).toBe('ask')
  })
  it('sıradan sorular ve özetler tetiklemez', () => {
    expect(new ContinueGate().check('Değişiklikler tamam. Testler geçti.')).toBeNull()
    expect(new ContinueGate().check('Hangi veritabanını kullanıyorsunuz?')).toBeNull()
  })
  it('ilerleme olmadan iki kez dürtülünce bırakır; araç çağrısı sayacı sıfırlar', () => {
    const g = new ContinueGate()
    g.onTool('update_plan', plan(['pending']), false)
    expect(g.check('x')).toBe('plan')
    expect(g.check('x')).toBe('plan')
    expect(g.check('x')).toBeNull()
    g.onTool('read_file', '{}', false)
    expect(g.check('x')).toBe('plan')
  })
  it('toplam dürtme sınırı aşılmaz', () => {
    const g = new ContinueGate(3)
    g.onTool('update_plan', plan(['pending']), false)
    let n = 0
    for (let i = 0; i < 10; i++) {
      if (g.check('x')) n++
      g.onTool('read_file', '{}', false)
    }
    expect(n).toBe(3)
  })
})
