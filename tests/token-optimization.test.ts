// 2.1: OpenRouter önbellek bilgisi, tekrar okuma azaltma, terminal/git çıktı süzme, gerçek sağlayıcı kaydı, model değişimi onayı.
import { describe, it, expect } from 'vitest'
import { cacheReadDiscount, cacheWriteMultiplier, endpointCacheInfo, summarizeCache } from '../src/shared/cache-info'
import { ReadDedupe } from '../src/main/agent/read-dedupe'
import { squeezeOutput } from '../src/main/tools/terminal-tools'
import { filterStat } from '../src/main/tools/git-tools'
import { usageEvent } from '../src/main/providers/openai-compatible'
import { switchNeedsConsent, type RouteCandidate } from '../src/main/agent/router'
import { addTotals, cacheHitRate, EMPTY_TOTALS } from '../src/shared/types'
import type { ModelInfo } from '../src/shared/types'

describe('Önbellek bilgisi (endpoints API)', () => {
  // Canlı API'de görülen biçim (Sonnet: okuma 0.1×, yazma 1.25×, 1 sa yazma 2×)
  const sonnet = endpointCacheInfo({ provider_name: 'Anthropic', supports_implicit_caching: false, pricing: { prompt: '0.000003', input_cache_read: '0.0000003', input_cache_write: '0.00000375', input_cache_write_1h: '0.000006' } })
  const noCache = endpointCacheInfo({ provider_name: 'Foo', pricing: { prompt: '0.000001' } })

  it('fiyatları sayıya çevirir; olmayan alan null (tahmin yok)', () => {
    expect(sonnet).toEqual({ provider: 'Anthropic', implicit: false, prompt: 3e-6, cacheRead: 3e-7, cacheWrite: 3.75e-6, cacheWrite1h: 6e-6 })
    expect(noCache).toMatchObject({ implicit: null, cacheRead: null, cacheWrite: null, cacheWrite1h: null })
    expect(endpointCacheInfo({ provider_name: 'X', pricing: { prompt: 'abc', input_cache_read: '-1' } })).toMatchObject({ prompt: null, cacheRead: null })
  })

  it('indirim ve yazma çarpanı; bilinmeyen fiyatta null', () => {
    expect(cacheReadDiscount(3e-6, 3e-7)).toBeCloseTo(0.9)
    expect(cacheWriteMultiplier(3e-6, 3.75e-6)).toBeCloseTo(1.25)
    expect(cacheReadDiscount(null, 3e-7)).toBeNull()
    expect(cacheReadDiscount(0, 0)).toBeNull()
    expect(cacheWriteMultiplier(3e-6, null)).toBeNull()
    // Okuma fiyatı girişe eşitse indirim yok (GLM'de görülen durum)
    expect(cacheReadDiscount(1e-6, 1e-6)).toBe(0)
  })

  it('yöntem: belgelenmiş açık aile → explicit; otomatik bildiren → implicit; hiç fiyat yok → none; uç nokta yok → unknown', () => {
    expect(summarizeCache('anthropic/claude-sonnet-x', [sonnet], true, 1)).toMatchObject({ method: 'explicit', bestReadDiscount: expect.closeTo(0.9) })
    const auto = endpointCacheInfo({ provider_name: 'Z.AI', supports_implicit_caching: true, pricing: { prompt: '0.000001', input_cache_read: '0.0000002' } })
    expect(summarizeCache('z-ai/glm', [auto, noCache], false, 1)).toMatchObject({ method: 'implicit', bestReadDiscount: expect.closeTo(0.8) })
    expect(summarizeCache('foo/bar', [noCache], false, 1)).toMatchObject({ method: 'none', bestReadDiscount: null })
    expect(summarizeCache('foo/bar', [], false, 1).method).toBe('unknown')
    // Açık aile değil, otomatik bildirmiyor ama fiyat var → varsayım yapılmaz
    const priced = endpointCacheInfo({ provider_name: 'P', pricing: { prompt: '0.000001', input_cache_read: '0.0000001' } })
    expect(summarizeCache('foo/bar', [priced], false, 1).method).toBe('unknown')
  })
})

describe('Tekrar okuma azaltma (ReadDedupe)', () => {
  const args = (p: string, extra: Record<string, unknown> = {}) => JSON.stringify({ path: p, ...extra })

  it('aynı dosya/aralık değişmeden tekrar okunursa kısa not döner; ölçüm tutulur', () => {
    const d = new ReadDedupe()
    const body = 'x'.repeat(500)
    expect(d.process('read_file', args('src/a.ts'), body, false)).toBe(body)
    const r = d.process('read_file', args('./src\\a.ts', { offset: 1, limit: 2000 }), body, false)
    expect(r).not.toBe(body)
    expect(r).toContain('değişmedi')
    expect(d.saved).toEqual({ reads: 1, chars: 500 })
  })

  it('içerik değişmişse, farklı aralıksa veya hata ise tam içerik verilir', () => {
    const d = new ReadDedupe()
    d.process('read_file', args('a.ts'), 'v1', false)
    expect(d.process('read_file', args('a.ts'), 'v2', false)).toBe('v2')
    expect(d.process('read_file', args('a.ts', { offset: 10 }), 'v2', false)).toBe('v2')
    expect(d.process('read_file', args('a.ts'), 'hata', true)).toBe('hata')
    expect(d.process('read_file', args('a.ts'), 'hata', true)).toBe('hata')
    expect(d.saved.reads).toBe(0)
  })

  it('salt okunur olmayan araç (yazma/komut) kaydı sıfırlar', () => {
    const d = new ReadDedupe()
    d.process('read_file', args('a.ts'), 'aynı', false)
    d.process('write_file', '{}', 'ok', false)
    expect(d.process('read_file', args('a.ts'), 'aynı', false)).toBe('aynı')
    d.process('run_command', '{}', 'ok', false)
    expect(d.process('read_file', args('a.ts'), 'aynı', false)).toBe('aynı')
  })

  it('pencere dışına çıkan eski okuma (geçmişte kırpılmış olabilir) için not verilmez', () => {
    const d = new ReadDedupe(2)
    d.process('read_file', args('a.ts'), 'aynı', false)
    d.process('list_files', '{}', 'l', false)
    d.process('search_files', '{}', 's', false)
    expect(d.process('read_file', args('a.ts'), 'aynı', false)).toBe('aynı')
  })
})

describe('Terminal ve git çıktısı süzme', () => {
  it('ilerleme çubuğu (\\r) son hâline iner, 3+ tekrar eden satır özetlenir, kısa tekrar korunur', () => {
    expect(squeezeOutput('indir %10\rindir %50\rindir %100\nbitti')).toBe('indir %100\nbitti')
    expect(squeezeOutput(['a', 'w', 'w', 'w', 'w', 'w', 'b'].join('\n'))).toBe('a\nw\n… (bu satır 4 kez daha tekrarlandı)\nb')
    expect(squeezeOutput('x\nx\nx\ny')).toBe('x\nx\nx\ny')
    expect(squeezeOutput('')).toBe('')
  })

  it('git --stat özetinden hassas dosyalar (yeniden adlandırma dahil) çıkarılır ve sayısı yazılır', () => {
    const stat = [' src/a.ts | 3 ++-', ' .env     | 1 +', ' {old => cfg}/.env | 0', ' 3 files changed, 3 insertions(+), 1 deletion(-)'].join('\n')
    const out = filterStat(stat, (p) => p.endsWith('.env'))
    expect(out).toContain('src/a.ts')
    expect(out).not.toContain('.env ')
    expect(out).toContain('3 files changed')
    expect(out).toContain('(2 hassas/yasaklı dosya özetten çıkarıldı)')
    expect(filterStat(' a | 1 +', () => false)).toBe(' a | 1 +')
  })
})

describe('Kullanım kaydı: gerçek sağlayıcı ve cache alanları', () => {
  it('OpenRouter usage + provider alanı; bildirilmeyen metrik eklenmez', () => {
    const e = usageEvent({ prompt_tokens: 1000, completion_tokens: 50, cost: 0.002, prompt_tokens_details: { cached_tokens: 800, cache_write_tokens: 0 } } as never, 'gen-1', 'Anthropic')
    expect(e).toMatchObject({ type: 'usage', promptTokens: 1000, completionTokens: 50, costUsd: 0.002, cachedTokens: 800, cacheWriteTokens: 0, generationId: 'gen-1', upstreamProvider: 'Anthropic' })
    const bare = usageEvent({ prompt_tokens: 10, completion_tokens: 1 } as never)!
    for (const k of ['costUsd', 'cachedTokens', 'cacheWriteTokens', 'reasoningTokens', 'upstreamProvider']) expect(k in bare).toBe(false)
  })

  it('isabet oranı ve toplamların birleşmesi (sağlayıcılar tekilleşir)', () => {
    expect(cacheHitRate({ input: 0, cached: 0 })).toBeNull()
    expect(cacheHitRate({ input: 1000, cached: 250 })).toBe(0.25)
    const a = { ...EMPTY_TOTALS, input: 100, cached: 50, cacheSavingsUsd: 0.01, cacheSavingsUnknownCalls: 1, providers: ['Anthropic'] }
    const b = { ...EMPTY_TOTALS, input: 100, cached: 0, cacheSavingsUsd: 0.02, providers: ['Anthropic', 'Google'] }
    expect(addTotals(a, b)).toMatchObject({ input: 200, cached: 50, cacheSavingsUsd: 0.03, cacheSavingsUnknownCalls: 1, providers: ['Anthropic', 'Google'] })
  })
})

describe('Model değişimi izni (kullanıcının seçtiği model korunur)', () => {
  const info = (id: string): ModelInfo => ({ providerId: 'openrouter', id, displayName: id, capabilities: { text: true, tools: 'yes', streaming: 'yes', vision: 'no', reasoning: 'no', contextLength: 100000 } })
  const cand = (id: string, providerId = 'openrouter', locality: 'local' | 'cloud' = 'cloud'): RouteCandidate => ({ ref: { providerId, modelId: id }, info: info(id), locality, available: true })
  const cur = { providerId: 'openrouter', modelId: 'a/cur' }

  it('ücretsizden ücretliye ve daha pahalıya geçiş onay ister', () => {
    expect(switchNeedsConsent(cur, 'cloud', cand('a/paid'), { current: 0, next: 0.01 })).toBe(true)
    expect(switchNeedsConsent(cur, 'cloud', cand('a/pricey'), { current: 0.01, next: 0.05 })).toBe(true)
    expect(switchNeedsConsent(cur, 'cloud', cand('a/unknown'), { current: 0.01, next: null })).toBe(true)
  })

  it('ücretsize, yerele veya aynı/daha ucuz ücretliye geçiş onay istemez; başka sağlayıcı ister', () => {
    expect(switchNeedsConsent(cur, 'cloud', cand('a/free'), { current: 0.01, next: 0 })).toBe(false)
    expect(switchNeedsConsent(cur, 'cloud', cand('gemma', 'ollama', 'local'))).toBe(false)
    expect(switchNeedsConsent(cur, 'cloud', cand('a/cheap'), { current: 0.05, next: 0.01 })).toBe(false)
    expect(switchNeedsConsent(cur, 'cloud', cand('claude', 'anthropic'), { current: 0.05, next: 0.01 })).toBe(true)
  })
})
