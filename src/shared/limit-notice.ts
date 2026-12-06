// Sağlayıcı kullanım sınırı hataları (HTTP 429): sohbette kırmızı hata yerine sıfırlanma zamanlı uyarı olarak gösterilir.

/** OpenRouter ücretsiz model GÜNLÜK kotası (hesap bazlı: tüm :free modeller aynı kotayı paylaşır) */
export const DAILY_QUOTA_RE = /free-models-per-day|openrouter_free_tier_daily|free.models?.per.day/i
/** Haftalık kota (sağlayıcı bildirirse) */
const WEEKLY_QUOTA_RE = /per.week|weekly.(limit|quota)|haftalık/i
/** Kısa süreli hız sınırı (dakikalık istek sayısı vb.) */
const RATE_LIMIT_RE = /HTTP\s*429|\b429\b|rate.?limit|too many requests|free-models-per-min/i

/** API anahtarına konmuş harcama sınırı doldu (OpenRouter: "Key limit exceeded", HTTP 403) */
const KEY_LIMIT_RE = /key limit exceeded|openrouter_key_limit/i
/** Hesap bakiyesi yetersiz (HTTP 402) */
const CREDITS_RE = /HTTP\s*402|requires more credits|insufficient (credits|balance)|bakiyesi yetersiz/i

export interface LimitNotice {
  /** daily: günlük kota · weekly: haftalık kota · rate: kısa süreli hız sınırı */
  kind: 'daily' | 'weekly' | 'rate' | 'keyLimit' | 'credits'
  /** Sıfırlanma zamanı (epoch ms); bilinmiyorsa null */
  resetAt: number | null
}

/** Hata metnindeki X-RateLimit-Reset (saniye ya da ms) → epoch ms; geçmişte ya da yoksa null */
export function parseResetHeader(message: string, now = Date.now()): number | null {
  const m = /X-RateLimit-Reset"?\s*[:=]\s*"?(\d{9,16})/i.exec(message)
  if (!m) return null
  let at = Number(m[1])
  if (at < 1e11) at *= 1000 // saniye → ms
  return Number.isFinite(at) && at > now ? at : null
}

/** Sonraki UTC gece yarısı (OpenRouter günlük kotası bu saatte sıfırlanır) */
export function nextUtcMidnight(now = Date.now()): number {
  const d = new Date(now)
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1)
}

/** Hata bir kullanım sınırı mı? Değilse null. Günlük kotada başlık yoksa sonraki UTC gece yarısı varsayılır. */
export function parseLimitNotice(message: string, now = Date.now()): LimitNotice | null {
  if (KEY_LIMIT_RE.test(message)) return { kind: 'keyLimit', resetAt: null }
  if (CREDITS_RE.test(message)) return { kind: 'credits', resetAt: null }
  if (DAILY_QUOTA_RE.test(message)) return { kind: 'daily', resetAt: parseResetHeader(message, now) ?? nextUtcMidnight(now) }
  if (!RATE_LIMIT_RE.test(message)) return null
  return { kind: WEEKLY_QUOTA_RE.test(message) ? 'weekly' : 'rate', resetAt: parseResetHeader(message, now) }
}
