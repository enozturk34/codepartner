// Yerel sağlayıcılar: Ollama ve LM Studio.
// Model yetenekleri asla varsayılmaz; sağlayıcı API'sinden okunur, okunamazsa 'unknown' kalır.
import type { Capability, LocalProviderId, ModelInfo, ProviderStatus } from '@shared/types'
import { fetchJson, streamChat, type StreamChatOptions } from './openai-compatible'
import { mt } from '../agent/orchestrator/i18n'

export interface LocalProvider {
  readonly id: LocalProviderId
  readonly name: string
  /** OpenAI uyumlu taban adres (…/v1) */
  chatBaseUrl(baseUrl: string): string
  probe(baseUrl: string, signal?: AbortSignal): Promise<{ version?: string; models: ModelInfo[] }>
}

const cap = (v: boolean | undefined): Capability => (v === undefined ? 'unknown' : v ? 'yes' : 'no')

// ---------------- Ollama ----------------
interface OllamaTag {
  name: string
  model: string
  size?: number
  details?: { family?: string; parameter_size?: string; quantization_level?: string }
}
interface OllamaShow {
  capabilities?: string[]
  model_info?: Record<string, unknown>
}

async function mapLimit<T, R>(items: T[], limit: number, fn: (t: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length)
  let i = 0
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (i < items.length) {
      const idx = i++
      out[idx] = await fn(items[idx]!)
    }
  })
  await Promise.all(workers)
  return out
}

export const ollamaProvider: LocalProvider = {
  id: 'ollama',
  name: 'Ollama',
  chatBaseUrl: (baseUrl) => `${baseUrl.replace(/\/v1$/, '')}/v1`,
  async probe(baseUrl, signal) {
    const root = baseUrl.replace(/\/v1$/, '')
    const { version } = await fetchJson<{ version: string }>(`${root}/api/version`, { signal, timeoutMs: 3000 })
    const { models } = await fetchJson<{ models: OllamaTag[] }>(`${root}/api/tags`, { signal, timeoutMs: 5000 })
    const infos = await mapLimit(models ?? [], 4, async (m): Promise<ModelInfo> => {
      let show: OllamaShow | null = null
      try {
        show = await fetchJson<OllamaShow>(`${root}/api/show`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ model: m.name }),
          signal,
          timeoutMs: 5000
        })
      } catch {
        show = null // yetenekler bilinmiyor olarak kalır
      }
      const caps = show?.capabilities
      const ctxEntry = Object.entries(show?.model_info ?? {}).find(([k]) => k.endsWith('.context_length'))
      return {
        providerId: 'ollama',
        id: m.name,
        displayName: m.name,
        sizeBytes: m.size,
        family: m.details?.family,
        parameterSize: m.details?.parameter_size,
        quantization: m.details?.quantization_level,
        // Ollama yetenek listesinden giriş modaliteleri (yalnızca liste alınabildiyse)
        ...(caps ? { modalities: { input: ['text', ...(caps.includes('vision') ? ['image'] : []), ...(caps.includes('audio') ? ['audio'] : [])] } } : {}),
        capabilities: {
          text: caps ? caps.includes('completion') : true,
          tools: cap(caps ? caps.includes('tools') : undefined),
          vision: cap(caps ? caps.includes('vision') : undefined),
          reasoning: cap(caps ? caps.includes('thinking') : undefined),
          streaming: 'yes',
          contextLength: typeof ctxEntry?.[1] === 'number' ? ctxEntry[1] : undefined
        }
      }
    })
    // Yalnızca metin üretebilen modeller sohbet için listelenir (embedding modelleri hariç).
    return { version, models: infos.filter((m) => m.capabilities.text) }
  }
}

// ---------------- LM Studio ----------------
interface LmsV0Model {
  id: string
  type?: 'llm' | 'vlm' | 'embeddings' | string
  arch?: string
  quantization?: string
  max_context_length?: number
  capabilities?: string[]
}

export const lmStudioProvider: LocalProvider = {
  id: 'lmstudio',
  name: 'LM Studio',
  chatBaseUrl: (baseUrl) => (/\/v1$/.test(baseUrl) ? baseUrl : `${baseUrl}/v1`),
  async probe(baseUrl, signal) {
    const v1 = this.chatBaseUrl(baseUrl)
    const { data } = await fetchJson<{ data: Array<{ id: string }> }>(`${v1}/models`, { signal, timeoutMs: 3000 })
    // Zengin bilgi için LM Studio yerel REST API'si (varsa)
    let rich = new Map<string, LmsV0Model>()
    try {
      const root = v1.replace(/\/v1$/, '')
      const r = await fetchJson<{ data: LmsV0Model[] }>(`${root}/api/v0/models`, { signal, timeoutMs: 3000 })
      rich = new Map(r.data.map((m) => [m.id, m]))
    } catch {
      /* eski sürüm: yalnızca /v1/models */
    }
    const models: ModelInfo[] = []
    for (const m of data ?? []) {
      const r = rich.get(m.id)
      if (r?.type === 'embeddings' || /embed/i.test(m.id)) continue
      models.push({
        providerId: 'lmstudio',
        id: m.id,
        displayName: m.id,
        quantization: r?.quantization,
        family: r?.arch,
        capabilities: {
          text: true,
          streaming: 'yes',
          vision: r ? cap(r.type === 'vlm') : 'unknown',
          tools: r?.capabilities ? cap(r.capabilities.includes('tool_use')) : 'unknown',
          reasoning: 'unknown',
          contextLength: r?.max_context_length
        }
      })
    }
    return { models }
  }
}

export const LOCAL_PROVIDERS: Record<LocalProviderId, LocalProvider> = {
  ollama: ollamaProvider,
  lmstudio: lmStudioProvider
}

export async function probeProvider(
  id: LocalProviderId,
  baseUrl: string,
  enabled: boolean,
  signal?: AbortSignal
): Promise<ProviderStatus> {
  const p = LOCAL_PROVIDERS[id]
  const base: ProviderStatus = {
    providerId: id,
    kind: id,
    name: p.name,
    locality: 'local',
    enabled,
    baseUrl,
    connected: false,
    models: [],
    checkedAt: Date.now()
  }
  if (!enabled) return base
  try {
    const r = await p.probe(baseUrl, signal)
    return { ...base, connected: true, version: r.version, models: r.models }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    const friendly = /timeout|aborted|ECONNREFUSED|fetch failed/i.test(msg)
      ? mt('mm5.prov.localUnreachable', { name: p.name, url: baseUrl })
      : msg
    return { ...base, error: friendly }
  }
}

export function chatOptionsFor(id: LocalProviderId, baseUrl: string): Pick<StreamChatOptions, 'baseUrl'> {
  return { baseUrl: LOCAL_PROVIDERS[id].chatBaseUrl(baseUrl) }
}

export { streamChat }
