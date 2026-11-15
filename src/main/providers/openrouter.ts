// OpenRouter: dinamik model kataloğu, anahtar doğrulama, fiyat/maliyet.
// Katalog sabit yazılmaz; her zaman API'den (önbellekli) alınır.
import type { Capability, ModelInfo, ModelPricing, OpenRouterKeyInfo } from '@shared/types'
import { fetchJson, ProviderHttpError } from './openai-compatible'

export const OPENROUTER_HEADERS = { 'HTTP-Referer': 'https://github.com/codepartner-app', 'X-Title': 'CodePartner' }

interface OrModel {
  id: string
  name?: string
  description?: string
  context_length?: number
  pricing?: { prompt?: string; completion?: string }
  architecture?: { input_modalities?: string[] }
  supported_parameters?: string[]
  top_provider?: { max_completion_tokens?: number | null }
}

function price(v: string | undefined): number | null {
  if (v === undefined) return null
  const n = Number(v)
  // Yönlendiriciler fiyatı -1 (değişken) olarak bildirir
  return Number.isFinite(n) && n >= 0 ? n : null
}

const has = (list: string[] | undefined, x: string): Capability => (list ? (list.includes(x) ? 'yes' : 'no') : 'unknown')

export function mapOpenRouterModel(m: OrModel): ModelInfo {
  const p = price(m.pricing?.prompt)
  const c = price(m.pricing?.completion)
  const pricing: ModelPricing | undefined = p !== null && c !== null ? { prompt: p, completion: c } : undefined
  const params = m.supported_parameters
  return {
    providerId: 'openrouter',
    id: m.id,
    displayName: m.name ?? m.id,
    description: m.description?.slice(0, 400),
    pricing,
    free: m.id.endsWith(':free') || (pricing ? pricing.prompt === 0 && pricing.completion === 0 : false),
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
  if (!Array.isArray(data)) throw new Error('OpenRouter model listesi beklenen biçimde değil')
  return data.filter((m) => typeof m.id === 'string').map(mapOpenRouterModel)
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
    if (err instanceof ProviderHttpError && err.status === 401) throw new Error('API anahtarı geçersiz (HTTP 401).')
    // Hata mesajında anahtar geçmesin
    throw new Error((err instanceof Error ? err.message : String(err)).split(key).join('***'))
  }
}

/** Token kullanımından tahmini maliyet (USD). Fiyat bilinmiyorsa undefined. */
export function estimateCost(usage: { promptTokens: number; completionTokens: number } | undefined, pricing: ModelPricing | undefined): number | undefined {
  if (!usage || !pricing) return undefined
  return usage.promptTokens * pricing.prompt + usage.completionTokens * pricing.completion
}
