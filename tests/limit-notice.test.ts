import { describe, expect, it } from 'vitest'
import { nextUtcMidnight, parseLimitNotice, parseResetHeader } from '../src/shared/limit-notice'

const NOW = Date.UTC(2026, 11, 6, 12, 0, 0)

describe('kullanım sınırı uyarısı', () => {
  it('OpenRouter günlük ücretsiz kota: başlıktaki sıfırlanma zamanı', () => {
    const reset = NOW + 5 * 3600_000
    const msg = `HTTP 429 — Günlük ücretsiz model kotası doldu: {"error":{"message":"Rate limit exceeded: free-models-per-day"}} [X-RateLimit-Reset=${reset}]`
    expect(parseLimitNotice(msg, NOW)).toEqual({ kind: 'daily', resetAt: reset })
  })

  it('günlük kota başlıksızsa sonraki UTC gece yarısı', () => {
    const n = parseLimitNotice('Rate limit exceeded: free-models-per-day', NOW)
    expect(n).toEqual({ kind: 'daily', resetAt: Date.UTC(2026, 11, 7) })
    expect(nextUtcMidnight(NOW)).toBe(Date.UTC(2026, 11, 7))
  })

  it('kısa süreli hız sınırı: saniye cinsinden başlık ms yapılır; başlık yoksa zaman bilinmez', () => {
    const sec = Math.floor(NOW / 1000) + 60
    expect(parseLimitNotice(`HTTP 429 — Hız sınırı aşıldı [X-RateLimit-Reset=${sec}]`, NOW)).toEqual({ kind: 'rate', resetAt: sec * 1000 })
    expect(parseLimitNotice('Too Many Requests', NOW)).toEqual({ kind: 'rate', resetAt: null })
  })

  it('haftalık kota tanınır', () => {
    expect(parseLimitNotice('HTTP 429: weekly limit reached', NOW)?.kind).toBe('weekly')
  })

  it('geçmişteki sıfırlanma zamanı yok sayılır; sınır dışı hatalar uyarıya dönmez', () => {
    expect(parseResetHeader(`[X-RateLimit-Reset=${NOW - 1000}]`, NOW)).toBeNull()
    expect(parseLimitNotice('HTTP 500 — sunucu hatası', NOW)).toBeNull()
    expect(parseLimitNotice('HTTP 401 — No auth credentials found', NOW)).toBeNull()
  })
})
