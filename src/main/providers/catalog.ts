// Sağlayıcı durumları ve model kataloğu önbelleği. IPC ve Agent Runtime aynı bilgiyi kullanır.
import type { CustomProvider, ModelInfo, ModelRef, ProviderStatus } from '@shared/types'
import type { SettingsService } from '../settings'
import type { CustomProviderRepo, KeyValueRepo } from '../persistence/repositories'
import type { ProviderRegistry } from './registry'
import { probeProvider } from './local-providers'
import { fetchOpenRouterCatalog, fetchOpenRouterEndpoints } from './openrouter'
import { cacheFamily } from './prompt-cache'
import { endpointCacheInfo, summarizeCache, type ModelCacheInfo } from '@shared/cache-info'
import { fetchJson } from './openai-compatible'
import { createLogger } from '../logger'
import { mt } from '../agent/orchestrator/i18n'

const log = createLogger('catalog')
const OR_CACHE_KEY = 'cache:openrouter-models'
const OR_TTL_MS = 6 * 60 * 60 * 1000
const CACHE_INFO_TTL_MS = 60 * 60 * 1000

export function customModels(c: CustomProvider | Omit<CustomProvider, 'hasKey'>): ModelInfo[] {
  return c.models.map((m) => ({
    providerId: c.id,
    id: m.id,
    displayName: m.id,
    capabilities: {
      text: true,
      tools: m.tools ? 'yes' : 'no',
      vision: m.vision ? 'yes' : 'no',
      streaming: m.streaming ? 'yes' : 'no',
      reasoning: 'unknown',
      contextLength: m.contextWindow
    }
  }))
}

export class ModelCatalog {
  private last: ProviderStatus[] | null = null
  private inflight: Promise<ProviderStatus[]> | null = null
  private orModels: ModelInfo[] | null = null
  private orFetchedAt = 0
  private orError: string | null = null
  private cacheInfos = new Map<string, ModelCacheInfo>()

  constructor(
    private readonly settings: SettingsService,
    private readonly registry: ProviderRegistry,
    private readonly customs: CustomProviderRepo,
    private readonly kv: KeyValueRepo
  ) {
    const cached = kv.get<{ fetchedAt: number; models: ModelInfo[] }>(OR_CACHE_KEY)
    if (cached && Array.isArray(cached.models)) {
      this.orModels = cached.models
      this.orFetchedAt = cached.fetchedAt
    }
  }

  /**
   * 2.1: modelin sağlayıcı bazlı önbellek desteği ve fiyatları (uç nokta API'si, anahtar gerekmez; 1 saat bellekte).
   * Ağ hatasında hata fırlatılır; çağıran "bilinmiyor" gösterir.
   */
  async openRouterCacheInfo(modelId: string, refresh = false): Promise<ModelCacheInfo> {
    const hit = this.cacheInfos.get(modelId)
    if (hit && !refresh && Date.now() - hit.fetchedAt < CACHE_INFO_TTL_MS) return hit
    const base = this.settings.get().providers.openrouter.baseUrl
    const eps = await fetchOpenRouterEndpoints(base, modelId)
    const info = summarizeCache(modelId, eps.map((e) => endpointCacheInfo({ providerName: e.providerName, implicit: e.implicit ?? null, pricing: e.pricing })), ['anthropic', 'explicit-block'].includes(cacheFamily('openrouter', modelId)))
    if (this.cacheInfos.size > 300) this.cacheInfos.clear()
    this.cacheInfos.set(modelId, info)
    return info
  }

  /** OpenRouter kataloğu (dinamik). Önbellek 6 saatte bir veya istek üzerine yenilenir; ağ yoksa önbellek kullanılır. */
  async openRouterCatalog(refresh = false): Promise<ModelInfo[]> {
    const s = this.settings.get().providers.openrouter
    if (!s.enabled) return []
    const stale = Date.now() - this.orFetchedAt > OR_TTL_MS
    if (this.orModels && !refresh && !stale) return this.orModels
    try {
      const models = await fetchOpenRouterCatalog(s.baseUrl)
      this.orModels = models
      this.orFetchedAt = Date.now()
      this.orError = null
      this.kv.set(OR_CACHE_KEY, { fetchedAt: this.orFetchedAt, models })
    } catch (err) {
      this.orError = err instanceof Error ? err.message : String(err)
      log.warn(`OpenRouter kataloğu alınamadı: ${this.orError}`)
      if (!this.orModels) throw new Error(mt('mm5.prov.orCatalogFail', { err: String(this.orError) }))
    }
    return this.orModels ?? []
  }

  private async openRouterStatus(refresh: boolean): Promise<ProviderStatus> {
    const s = this.settings.get().providers.openrouter
    const hasKey = this.registry.hasKey('openrouter')
    const base: ProviderStatus = {
      providerId: 'openrouter',
      kind: 'openrouter',
      name: 'OpenRouter',
      locality: 'cloud',
      enabled: s.enabled,
      baseUrl: s.baseUrl,
      connected: false,
      hasKey,
      needsKey: !hasKey,
      models: [],
      checkedAt: Date.now()
    }
    if (!s.enabled) return base
    let catalog: ModelInfo[] = []
    try {
      catalog = await this.openRouterCatalog(refresh)
    } catch (err) {
      return { ...base, error: err instanceof Error ? err.message : String(err) }
    }
    // Seçicide son kullanılan OpenRouter modelleri listelenir; tüm katalog ayrı pencerede aranır.
    const recent = this.settings
      .get()
      .recentModels.filter((r) => r.providerId === 'openrouter')
      .map((r) => catalog.find((m) => m.id === r.modelId))
      .filter((m): m is ModelInfo => !!m)
    return {
      ...base,
      connected: hasKey && catalog.length > 0,
      error: !hasKey ? mt('mm5.prov.keyNotSet') : (this.orError ?? undefined),
      models: recent,
      catalogSize: catalog.length
    }
  }

  private async customStatus(c: Omit<CustomProvider, 'hasKey'>): Promise<ProviderStatus> {
    const base: ProviderStatus = {
      providerId: c.id,
      kind: 'custom',
      name: c.name,
      locality: c.locality,
      enabled: c.enabled,
      baseUrl: c.baseUrl,
      connected: false,
      hasKey: this.registry.hasKey(c.id),
      models: customModels(c),
      checkedAt: Date.now()
    }
    if (!c.enabled) return base
    try {
      await fetchJson(`${c.baseUrl}/models`, { timeoutMs: 3000, headers: this.registry.resolve(c.id).authHeaders() })
      return { ...base, connected: true }
    } catch (err) {
      // Bazı sunucular /models sunmaz: modeller kullanıcı beyanıyla listelenir, bağlantı sohbet sırasında doğrulanır.
      return { ...base, connected: false, error: mt('mm5.prov.modelListFail', { err: err instanceof Error ? err.message : String(err) }) }
    }
  }

  async status(refresh = false): Promise<ProviderStatus[]> {
    if (!refresh && this.last) return this.last
    this.inflight ??= (async () => {
      const s = this.settings.get().providers
      try {
        this.last = await Promise.all([
          probeProvider('ollama', s.ollama.baseUrl, s.ollama.enabled),
          probeProvider('lmstudio', s.lmstudio.baseUrl, s.lmstudio.enabled),
          this.openRouterStatus(false),
          ...this.customs.list().map((c) => this.customStatus(c))
        ])
        return this.last
      } finally {
        this.inflight = null
      }
    })()
    return this.inflight
  }

  /** Modeli arar; yetenekler bilinmiyorsa null. */
  async find(ref: ModelRef): Promise<ModelInfo | null> {
    if (ref.providerId === 'openrouter') {
      const list = await this.openRouterCatalog(false).catch(() => this.orModels ?? [])
      return list.find((m) => m.id === ref.modelId) ?? null
    }
    if (ref.providerId.startsWith('custom:')) {
      try {
        return customModels(this.customs.get(ref.providerId)).find((m) => m.id === ref.modelId) ?? null
      } catch {
        return null
      }
    }
    const look = (list: ProviderStatus[]): ModelInfo | null =>
      list.find((p) => p.providerId === ref.providerId)?.models.find((m) => m.id === ref.modelId) ?? null
    const cached = this.last ? look(this.last) : null
    if (cached) return cached
    return look(await this.status(true))
  }

  invalidate(): void {
    this.last = null
  }
}
