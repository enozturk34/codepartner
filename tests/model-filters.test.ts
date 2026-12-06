import { describe, it, expect } from 'vitest'
import { inPriceBand, inSizeBand, paramBillions } from '../src/shared/model-filters'

const m = (id: string, displayName = id) => ({ id, displayName })

describe('katalog filtreleri', () => {
  it('parametre boyutu addan çıkarılır; MoE çarpılır, etkin parametre (a3b) ve sürüm numaraları yok sayılır', () => {
    expect(paramBillions(m('meta-llama/llama-3.1-70b-instruct'))).toBe(70)
    expect(paramBillions(m('qwen/qwen3-coder-30b-a3b-instruct'))).toBe(30)
    expect(paramBillions(m('mistralai/mixtral-8x22b-instruct'))).toBe(176)
    expect(paramBillions(m('qwen/qwen3.8-2.4t-a95b'))).toBe(2400)
    expect(paramBillions(m('tencent/hy-mt2-1.8b'))).toBe(1.8)
    expect(paramBillions(m('openai/gpt-4o', 'OpenAI: GPT-4o'))).toBeNull()
    expect(paramBillions(m('anthropic/claude-fable-5', 'Anthropic: Claude Fable 5'))).toBeNull()
  })
  it('boyut aralığı; boyutu bilinmeyen model filtre açıkken gizlenir', () => {
    expect(inSizeBand(m('x/llama-3.1-8b'), 'xs')).toBe(true)
    expect(inSizeBand(m('x/llama-3.1-70b'), 'm')).toBe(true)
    expect(inSizeBand(m('x/llama-3.1-70b'), 's')).toBe(false)
    expect(inSizeBand(m('x/hermes-4-405b'), 'xl')).toBe(true)
    expect(inSizeBand(m('openai/gpt-4o'), 'm')).toBe(false)
    expect(inSizeBand(m('openai/gpt-4o'), 'any')).toBe(true)
  })
  it('fiyat aralığı çıkış fiyatına göre; ücretsiz her aralıkta, fiyatı bilinmeyen yalnızca "tümü"nde', () => {
    // Katalog fiyatları token başına (OpenRouter API); yardımcı 1M token başına değer alır
    const p = (perM: number) => ({ free: false, pricing: { prompt: perM / 5 / 1e6, completion: perM / 1e6 } }) as never
    expect(inPriceBand(p(1), 'p1')).toBe(true)
    expect(inPriceBand(p(50), 'p1')).toBe(false) // Claude Fable 5: $50 çıkış
    expect(inPriceBand(p(50), 'p15')).toBe(false)
    expect(inPriceBand({ free: false, pricing: { prompt: 0.00001, completion: 0.00005 } } as never, 'p5')).toBe(false)
    expect(inPriceBand(p(0.9), 'p1')).toBe(true)
    expect(inPriceBand(p(5), 'p5')).toBe(true)
    expect(inPriceBand(p(10), 'p5')).toBe(false)
    expect(inPriceBand({ free: true, pricing: undefined } as never, 'p1')).toBe(true)
    expect(inPriceBand({ free: false, pricing: undefined } as never, 'p15')).toBe(false)
    expect(inPriceBand({ free: false, pricing: undefined } as never, 'any')).toBe(true)
    expect(inPriceBand({ free: false, pricingVariable: true, pricing: { prompt: -0.000001, completion: -0.000001 } } as never, 'p1')).toBe(false)
  })
})
