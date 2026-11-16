// Tüm sağlayıcıları tek arayüzde çözer: yerel (Ollama, LM Studio), OpenRouter ve özel OpenAI uyumlu.
// API anahtarları yalnızca burada, istek başlığı hazırlanırken çözülür; renderer'a, loglara
// veya model promptlarına asla girmez.
import type { ProviderId, ProviderKind } from '@shared/types'
import type { SettingsService } from '../settings'
import type { SecretStore } from '../security/secrets'
import type { CustomProviderRepo } from '../persistence/repositories'
import { LOCAL_PROVIDERS } from './local-providers'
import { OPENROUTER_HEADERS } from './openrouter'

export interface ResolvedProvider {
  id: ProviderId
  kind: ProviderKind
  name: string
  locality: 'local' | 'cloud'
  enabled: boolean
  /** OpenAI uyumlu taban adres (…/v1) */
  chatBaseUrl: string
  /** Akış desteği (özel sağlayıcıda model bazında) */
  streaming(modelId: string): boolean
  /** Kimlik doğrulama dahil istek başlıkları — yalnızca main process içinde kullanılır */
  authHeaders(): Record<string, string>
  apiKey(): string | undefined
  extraBody?: Record<string, unknown>
  requiresKey: boolean
}

export const secretNameFor = (providerId: ProviderId): string => `provider:${providerId}`

export class ProviderError extends Error {
  constructor(
    message: string,
    readonly code: string
  ) {
    super(message)
  }
}

export class ProviderRegistry {
  constructor(
    private readonly settings: SettingsService,
    private readonly secrets: SecretStore,
    private readonly customs: CustomProviderRepo
  ) {}

  hasKey(id: ProviderId): boolean {
    return this.secrets.has(secretNameFor(id))
  }

  private key(id: ProviderId): string | undefined {
    return this.secrets.reveal(secretNameFor(id)) ?? undefined
  }

  resolve(id: ProviderId): ResolvedProvider {
    const s = this.settings.get().providers
    if (id === 'ollama' || id === 'lmstudio') {
      const p = LOCAL_PROVIDERS[id]
      return {
        id,
        kind: id,
        name: p.name,
        locality: 'local',
        enabled: s[id].enabled,
        chatBaseUrl: p.chatBaseUrl(s[id].baseUrl),
        streaming: () => true,
        authHeaders: () => ({}),
        apiKey: () => undefined,
        requiresKey: false
      }
    }
    if (id === 'openrouter') {
      return {
        id,
        kind: 'openrouter',
        name: 'OpenRouter',
        locality: 'cloud',
        enabled: s.openrouter.enabled,
        chatBaseUrl: s.openrouter.baseUrl,
        streaming: () => true,
        apiKey: () => this.key(id),
        authHeaders: () => {
          const k = this.key(id)
          if (!k) throw new ProviderError('OpenRouter API anahtarı ayarlanmamış. Ayarlar → OpenRouter bölümünden ekleyin.', 'NO_KEY')
          return { ...OPENROUTER_HEADERS, Authorization: `Bearer ${k}` }
        },
        // Yanıtın sonunda gerçek maliyeti (usage.cost) döndürür
        extraBody: { usage: { include: true } },
        requiresKey: true
      }
    }
    if (id.startsWith('custom:')) {
      const c = this.customs.get(id)
      return {
        id,
        kind: 'custom',
        name: c.name,
        locality: c.locality,
        enabled: c.enabled,
        chatBaseUrl: c.baseUrl,
        streaming: (modelId) => c.models.find((m) => m.id === modelId)?.streaming ?? true,
        apiKey: () => this.key(id),
        authHeaders: (): Record<string, string> => {
          const k = this.key(id)
          return k ? { Authorization: `Bearer ${k}` } : {}
        },
        requiresKey: false
      }
    }
    throw new ProviderError(`Bilinmeyen sağlayıcı: ${id}`, 'BAD_PROVIDER')
  }

  isCloud(id: ProviderId): boolean {
    // Claude Agent arka ucu (9.2) kullanım kayıtlarında 'anthropic' sağlayıcısıyla görünür
    if (id === 'anthropic' || id === 'claude-agent') return true
    try {
      return this.resolve(id).locality === 'cloud'
    } catch {
      return false
    }
  }
}
