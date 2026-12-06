// OpenRouter: dinamik model kataloğu, anahtar doğrulama, fiyat/maliyet.
// Katalog sabit yazılmaz; her zaman API'den (önbellekli) alınır.
import type { Capability, ModelInfo, ModelPricing, OpenRouterAccount, OpenRouterKeyInfo } from '@shared/types'
import { fetchJson, ProviderHttpError } from './openai-compatible'
import { mt } from '../agent/orchestrator/i18n'

export const OPENROUTER_HEADERS = { 'HTTP-Referer': 'https://github.com/codepartner-app', 'X-Title': 'CodePartner' }

interface OrModel {
  id: string
  name?: string
  description?: string
  context_length?: number
  /** USD/token (metin). Önbellek/akıl yürütme alanları yalnızca sağlayıcı bildirirse bulunur. */
  pricing?: { prompt?: string; completion?: string; input_cache_read?: string; input_cache_write?: string; internal_reasoning?: string } & Record<string, unknown>
  architecture?: { input_modalities?: string[]; output_modalities?: string[] }
  supported_parameters?: string[]
  top_provider?: { max_completion_tokens?: number | null }
}

function price(v: string | undefined): number | null {
  if (v === undefined) return null
  const n = Number(v)
  // Yönlendiriciler fiyatı -1 (değişken) olarak bildirir
  return Number.isFinite(n) && n >= 0 ? n : null
}

/**
 * Free Mode (10.6): sağlayıcının bildirdiği TÜM fiyat alanları (prompt, completion, request, image, web_search,
 * internal_reasoning, önbellek, ses …) sayısal olarak tam 0 mı. Ad (`:free`) dikkate alınmaz; alan yoksa, -1 (değişken)
 * veya sayı değilse doğrulanmış sayılmaz. `discount` bir fiyat değildir, yok sayılır.
 */
export function pricingAllZero(pricing: Record<string, unknown> | undefined | null): boolean {
  if (!pricing || typeof pricing !== 'object') return false
  if (pricing.prompt === undefined || pricing.completion === undefined) return false
  for (const [k, v] of Object.entries(pricing)) {
    if (k === 'discount') continue
    if (v === null || v === undefined || v === '') return false
    const n = typeof v === 'number' ? v : typeof v === 'string' ? Number(v) : NaN
    if (!Number.isFinite(n) || n !== 0) return false
  }
  return true
}

const has = (list: string[] | undefined, x: string): Capability => (list ? (list.includes(x) ? 'yes' : 'no') : 'unknown')

export function mapOpenRouterModel(m: OrModel, fetchedAt = Date.now()): ModelInfo {
  const p = price(m.pricing?.prompt)
  const c = price(m.pricing?.completion)
  const cr = price(m.pricing?.input_cache_read)
  const cw = price(m.pricing?.input_cache_write)
  const r = price(m.pricing?.internal_reasoning)
  const pricing: ModelPricing | undefined =
    p !== null && c !== null
      ? {
          prompt: p,
          completion: c,
          ...(cr !== null ? { cacheRead: cr } : {}),
          ...(cw !== null ? { cacheWrite: cw } : {}),
          ...(r !== null && r > 0 ? { reasoning: r } : {}),
          currency: 'USD',
          fetchedAt
        }
      : undefined
  const variable = m.pricing?.prompt === '-1' || m.pricing?.completion === '-1'
  const params = m.supported_parameters
  return {
    providerId: 'openrouter',
    id: m.id,
    displayName: m.name ?? m.id,
    description: m.description?.slice(0, 400),
    pricing,
    ...(variable ? { pricingVariable: true } : {}),
    ...(m.architecture?.input_modalities || m.architecture?.output_modalities
      ? { modalities: { ...(m.architecture.input_modalities ? { input: m.architecture.input_modalities } : {}), ...(m.architecture.output_modalities ? { output: m.architecture.output_modalities } : {}) } }
      : {}),
    free: m.id.endsWith(':free') || (pricing ? pricing.prompt === 0 && pricing.completion === 0 : false),
    zeroPriceVerified: pricingAllZero(m.pricing),
    capabilities: {
      text: true,
      streaming: 'yes',
      tools: has(params, 'tools'),
      vision: m.architecture?.input_modalities ? (m.architecture.input_modalities.includes('image') ? 'yes' : 'no') : 'unknown',
      reasoning: params ? (params.includes('reasoning') || params.includes('include_reasoning') ? 'yes' : 'no') : 'unknown',
      contextLength: m.context_length,
      maxOutputTokens: m.top_provider?.max_completion_tokens ?? undefined
    }
  }
}

export async function fetchOpenRouterCatalog(baseUrl: string, signal?: AbortSignal): Promise<ModelInfo[]> {
  const { data } = await fetchJson<{ data: OrModel[] }>(`${baseUrl}/models`, { signal, timeoutMs: 20_000, headers: OPENROUTER_HEADERS })
  if (!Array.isArray(data)) throw new Error(mt('mm5.prov.orBadList'))
  const now = Date.now()
  return data.filter((m) => typeof m.id === 'string').map((m) => mapOpenRouterModel(m, now))
}

export interface OpenRouterEndpoint {
  name: string
  providerName: string
  pricing: Record<string, unknown> | null
  status: number | null
  /** `supports_implicit_caching` (sağlayıcı önbelleği kendiliğinden kullanır); alan yoksa null */
  implicit?: boolean | null
}

/**
 * GET /models/{id}/endpoints — modeli sunan uç noktalar ve her birinin fiyatı (anahtar gerekmez). Free Mode bir OpenRouter
 * modelini ancak isteğin yönlendirilebileceği TÜM uç noktaların fiyatı $0 ise kullanır.
 */
export async function fetchOpenRouterEndpoints(baseUrl: string, modelId: string, signal?: AbortSignal): Promise<OpenRouterEndpoint[]> {
  const [author, ...rest] = modelId.split('/')
  if (!author || rest.length === 0) throw new Error(mt('mm5.prov.orBadModelId', { id: modelId }))
  const path = `${encodeURIComponent(author)}/${rest.map((p) => encodeURIComponent(p)).join('/')}`
  const r = await fetchJson<{ data?: { endpoints?: Array<{ name?: string; provider_name?: string; pricing?: Record<string, unknown>; status?: number; supports_implicit_caching?: boolean }> } }>(`${baseUrl}/models/${path}/endpoints`, {
    signal,
    timeoutMs: 15_000,
    headers: OPENROUTER_HEADERS
  })
  const list = r.data?.endpoints
  if (!Array.isArray(list)) throw new Error(mt('mm5.prov.orBadEndpoints'))
  return list.map((e) => ({ name: e.name ?? '', providerName: e.provider_name ?? '', pricing: e.pricing ?? null, status: typeof e.status === 'number' ? e.status : null, implicit: typeof e.supports_implicit_caching === 'boolean' ? e.supports_implicit_caching : null }))
}

/** GET /key — anahtarın geçerliliğini ve kullanım/limit bilgisini döndürür. */
export async function testOpenRouterKey(baseUrl: string, key: string, signal?: AbortSignal): Promise<OpenRouterKeyInfo> {
  try {
    const r = await fetchJson<{ data?: { label?: string; usage?: number; limit?: number | null; is_free_tier?: boolean } }>(`${baseUrl}/key`, {
      signal,
      timeoutMs: 10_000,
      headers: { ...OPENROUTER_HEADERS, Authorization: `Bearer ${key}` }
    })
    return { label: r.data?.label, usage: r.data?.usage, limit: r.data?.limit ?? null, isFreeTier: r.data?.is_free_tier }
  } catch (err) {
    if (err instanceof ProviderHttpError && err.status === 401) throw new Error(mt('mm5.prov.keyInvalid401'))
    // Hata mesajında anahtar geçmesin
    throw new Error((err instanceof Error ? err.message : String(err)).split(key).join('***'))
  }
}

const numOrNull = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null)

/**
 * GET /key — normal API anahtarıyla erişilebilen kullanım ve limit bilgisi (USD kredi): toplam, bugün (UTC), bu hafta
 * (pazartesi başlangıçlı), bu ay, anahtar limiti/kalan, ücretsiz model günlük istek sayısı. Ayrıca hesabın toplam
 * kredisi (`GET /credits`: yüklenen/harcanan; normal anahtarla da döner) — alınamazsa null, diğer bilgiler yine gösterilir.
 */
export async function fetchOpenRouterAccount(baseUrl: string, key: string, signal?: AbortSignal): Promise<OpenRouterAccount> {
  try {
    const headers = { ...OPENROUTER_HEADERS, Authorization: `Bearer ${key}` }
    const [r, cr] = await Promise.all([
      fetchJson<{ data?: Record<string, unknown> }>(`${baseUrl}/key`, { signal, timeoutMs: 10_000, headers }),
      fetchJson<{ data?: { total_credits?: unknown; total_usage?: unknown } }>(`${baseUrl}/credits`, { signal, timeoutMs: 10_000, headers }).catch(() => null)
    ])
    const ct = numOrNull(cr?.data?.total_credits)
    const cu = numOrNull(cr?.data?.total_usage)
    const d = r.data ?? {}
    const free = d.free_model_daily_requests as Record<string, unknown> | undefined
    const fu = numOrNull(free?.used)
    const fl = numOrNull(free?.limit)
    const fr = numOrNull(free?.remaining)
    return {
      label: typeof d.label === 'string' ? d.label : null,
      usage: numOrNull(d.usage),
      usageDaily: numOrNull(d.usage_daily),
      usageWeekly: numOrNull(d.usage_weekly),
      usageMonthly: numOrNull(d.usage_monthly),
      limit: numOrNull(d.limit),
      limitRemaining: numOrNull(d.limit_remaining),
      limitReset: typeof d.limit_reset === 'string' ? d.limit_reset : null,
      isFreeTier: typeof d.is_free_tier === 'boolean' ? d.is_free_tier : null,
      freeModelDaily: fu !== null && fl !== null ? { used: fu, limit: fl, remaining: fr ?? Math.max(0, fl - fu) } : null,
      credits: ct !== null && cu !== null ? { total: ct, used: cu } : null,
      fetchedAt: Date.now()
    }
  } catch (err) {
    if (err instanceof ProviderHttpError && err.status === 401) throw new Error(mt('mm5.prov.keyInvalid401'))
    throw new Error((err instanceof Error ? err.message : String(err)).split(key).join('***'))
  }
}

/** Token kullanımından tahmini maliyet (USD). Fiyat bilinmiyorsa undefined. */
export function estimateCost(usage: { promptTokens: number; completionTokens: number } | undefined, pricing: ModelPricing | undefined): number | undefined {
  if (!usage || !pricing) return undefined
  return usage.promptTokens * pricing.prompt + usage.completionTokens * pricing.completion
}
