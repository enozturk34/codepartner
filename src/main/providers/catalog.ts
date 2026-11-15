// Sağlayıcı durumlarının önbelleği. IPC ve Agent Runtime aynı bilgiyi kullanır.
import type { ModelInfo, ModelRef, ProviderStatus } from '@shared/types'
import type { SettingsService } from '../settings'
import { probeProvider } from './local-providers'

export class ModelCatalog {
  private last: ProviderStatus[] | null = null
  private inflight: Promise<ProviderStatus[]> | null = null

  constructor(private readonly settings: SettingsService) {}

  async status(refresh = false): Promise<ProviderStatus[]> {
    if (!refresh && this.last) return this.last
    this.inflight ??= (async () => {
      const s = this.settings.get().providers
      try {
        this.last = await Promise.all([
          probeProvider('ollama', s.ollama.baseUrl, s.ollama.enabled),
          probeProvider('lmstudio', s.lmstudio.baseUrl, s.lmstudio.enabled)
        ])
        return this.last
      } finally {
        this.inflight = null
      }
    })()
    return this.inflight
  }

  /** Modeli önbellekte arar; yoksa bir kez yeniler. Bulunamazsa null (yetenekler bilinmiyor). */
  async find(ref: ModelRef): Promise<ModelInfo | null> {
    const look = (list: ProviderStatus[]): ModelInfo | null =>
      list.find((p) => p.providerId === ref.providerId)?.models.find((m) => m.id === ref.modelId) ?? null
    const cached = this.last ? look(this.last) : null
    if (cached) return cached
    return look(await this.status(true))
  }
}
