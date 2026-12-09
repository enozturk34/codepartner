import { describe, expect, it } from 'vitest'
import { parseDailyQuota, pickFallback, isProviderFailure, formatResetTime, bestLocalFallback } from '../src/main/agent/routing/fallback'
import { ModelRouter } from '../src/main/agent/routing/service'

const BODY = 'HTTP 429: {"error":{"message":"Rate limit exceeded: free-models-per-day. Add 10 credits","code":429,"metadata":{"headers":{"X-RateLimit-Reset":"1796515200000"}}}}'
const cand = (id: string, cost: number | null, locality = 'cloud', excluded = false): any => ({ ref: { providerId: 'openrouter', modelId: id }, label: id, providerName: 'OpenRouter', locality, estimatedCostUsd: cost, excluded })
const dec = (cands: any[]): any => ({ source: 'automatic', candidates: cands, budget: { limitUsd: null } })

describe('günlük kota: router ve TR saati', () => {
  it('formatResetTime Türkiye saatiyle (UTC+3) gösterir', () => {
    expect(formatResetTime(Date.UTC(2026, 11, 6))).toContain('03:00')
    expect(formatResetTime(Date.UTC(2026, 11, 6))).toContain('TR saati')
  })
  it('markDailyQuota sağlayıcının :free modellerini sıfırlanmaya kadar eler; alakasız hata etkilemez', () => {
    const r = new ModelRouter({} as any)
    const ref = { providerId: 'openrouter', modelId: 'a:free' }
    expect(r.markDailyQuota(ref, 'HTTP 429 rate limit')).toBeNull()
    expect(r.freeQuotaResetAt('openrouter')).toBeNull()
    const future = Date.now() + 3_600_000
    expect(r.markDailyQuota(ref, `HTTP 429 free-models-per-day "X-RateLimit-Reset":"${future}"`)?.resetAt).toBe(future)
    expect(r.freeQuotaResetAt('openrouter')).toBe(future)
    expect(r.quotaReason({ providerId: 'openrouter', modelId: 'b:free' }, true)).toContain('TR saati')
    expect(r.quotaReason({ providerId: 'openrouter', modelId: 'paid-model' }, false)).toBeNull()
    expect(r.freeQuotaResetAt('ollama')).toBeNull()
  })
})

describe('günlük kota 429 (T2)', () => {
  it('free-models-per-day ayrıştırılır ve reset okunur', () => {
    const q = parseDailyQuota(BODY, 1796400000000)
    expect(q?.resetAt).toBe(1796515200000)
    expect(isProviderFailure(BODY)).toBe(true)
  })
  it('reset yoksa sonraki UTC gece yarısı; alakasız 429 null', () => {
    const now = Date.UTC(2026, 11, 5, 10)
    expect(parseDailyQuota('HTTP 429 free-models-per-day', now)?.resetAt).toBe(Date.UTC(2026, 11, 6))
    expect(parseDailyQuota('HTTP 429 rate limit', now)).toBeNull()
  })
  it('yedek varsa switch, tükenince anlaşılır stop', () => {
    const a = cand('a:free', 0), b = cand('b:free', 0), l = cand('gemma', 0, 'local')
    const d = dec([a, b, l])
    const sw = pickFallback(d, a.ref, { tried: [], isAvailable: (r) => r.modelId === 'gemma' })
    expect(sw.action).toBe('switch')
    const st = pickFallback(d, a.ref, { tried: [], isAvailable: () => false })
    expect(st.action).toBe('stop')
    if (st.action === 'stop') expect(st.reason.length).toBeGreaterThan(10)
  })
})
describe('kota dolunca yerel yedek model', () => {
  const e = (modelId: string, tools: string) => ({ ref: { modelId }, displayName: modelId, capabilities: { tool_calling: { value: tools } } })
  it('araç çağırabilen en büyük yerel model seçilir (sabit gemma4:12b değil)', () => {
    expect(bestLocalFallback([e('gemma4:12b', 'yes'), e('qwen4:35b-a3b-q4_K_M', 'yes'), e('llama3:70b', 'no')])?.ref.modelId).toBe('qwen4:35b-a3b-q4_K_M')
    expect(bestLocalFallback([])).toBeNull()
  })
})
