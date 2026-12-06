// 2.1: OpenRouter modellerinin sağlayıcı bazlı prompt önbelleği bilgisi (GET /models/{id}/endpoints).
// Kaynak: openrouter.ai/docs/guides/best-practices/prompt-caching ve "List all endpoints for a model" API'si:
// uç nokta başına `supports_implicit_caching`, `pricing.input_cache_read`, `pricing.input_cache_write`(5 dk) ve
// `pricing.input_cache_write_1h` (yalnızca 1 saatlik TTL'yi ayrı fiyatlayanlarda). Bilinmeyen değerler null'dır;
// tahmin edilmez.

/** Önbelleğin nasıl çalıştığı: sağlayıcı kendiliğinden (implicit) / istekte işaret gerekir (explicit) / yok / bilinmiyor */
export type CacheMethod = 'implicit' | 'explicit' | 'none' | 'unknown'

export interface CacheEndpointInfo {
  provider: string
  /** API'nin `supports_implicit_caching` alanı; yoksa null */
  implicit: boolean | null
  /** USD / token */
  prompt: number | null
  cacheRead: number | null
  cacheWrite: number | null
  cacheWrite1h: number | null
}

export interface ModelCacheInfo {
  modelId: string
  method: CacheMethod
  endpoints: CacheEndpointInfo[]
  /** En ucuz cache okuma fiyatının o uç noktanın normal giriş fiyatına göre indirimi (0..1); hesaplanamazsa null */
  bestReadDiscount: number | null
  fetchedAt: number
}

const num = (v: unknown): number | null => {
  const n = typeof v === 'string' ? Number(v) : typeof v === 'number' ? v : NaN
  return Number.isFinite(n) && n >= 0 ? n : null
}

/** Cache okumanın giriş fiyatına göre indirimi: 0.9 = %90 ucuz. Fiyatlar bilinmiyorsa null; okuma pahalıysa negatif olabilir. */
export function cacheReadDiscount(prompt: number | null | undefined, cacheRead: number | null | undefined): number | null {
  if (prompt == null || cacheRead == null || !(prompt > 0)) return null
  return 1 - cacheRead / prompt
}

/** Cache yazmanın giriş fiyatına göre çarpanı: 1.25 = %25 pahalı. Bilinmiyorsa null. */
export function cacheWriteMultiplier(prompt: number | null | undefined, cacheWrite: number | null | undefined): number | null {
  if (prompt == null || cacheWrite == null || !(prompt > 0)) return null
  return cacheWrite / prompt
}

export function endpointCacheInfo(e: { providerName?: string; provider_name?: string; supports_implicit_caching?: unknown; implicit?: unknown; pricing?: Record<string, unknown> | null }): CacheEndpointInfo {
  const p = e.pricing ?? {}
  const imp = e.supports_implicit_caching ?? e.implicit
  return {
    provider: e.providerName ?? e.provider_name ?? '',
    implicit: typeof imp === 'boolean' ? imp : null,
    prompt: num(p.prompt),
    cacheRead: num(p.input_cache_read),
    cacheWrite: num(p.input_cache_write),
    cacheWrite1h: num(p.input_cache_write_1h)
  }
}

/**
 * Uç noktalardan özet. `explicitFamily`: model ailesinin istekte cache_control gerektirdiği belgelenmiş mi (Anthropic,
 * Gemini, Qwen — prompt-cache.ts). Belgelenmemiş bir model için açık işaret varsayılmaz: uç nokta otomatik önbellek
 * bildiriyorsa 'implicit', cache fiyatı hiç yoksa 'none', aksi hâlde 'unknown'.
 */
export function summarizeCache(modelId: string, endpoints: CacheEndpointInfo[], explicitFamily: boolean, fetchedAt = Date.now()): ModelCacheInfo {
  const priced = endpoints.filter((e) => e.cacheRead !== null)
  let method: CacheMethod
  if (endpoints.length === 0) method = 'unknown'
  else if (explicitFamily && priced.length) method = 'explicit'
  else if (endpoints.some((e) => e.implicit === true)) method = 'implicit'
  else if (priced.length === 0 && endpoints.every((e) => e.implicit === false || e.implicit === null)) method = 'none'
  else method = 'unknown'
  const discounts = priced.map((e) => cacheReadDiscount(e.prompt, e.cacheRead)).filter((d): d is number => d !== null)
  return { modelId, method, endpoints, bestReadDiscount: discounts.length ? Math.max(...discounts) : null, fetchedAt }
}
