import { create } from 'zustand'
import type { CustomProvider, ModelInfo, ModelRef, ProviderStatus } from '@shared/types'
import { call, errorMessage } from '../lib/api'
import { t } from '../lib/i18n'
import { toast } from './toast'

interface ModelsState {
  statuses: ProviderStatus[]
  loading: boolean
  loaded: boolean
  /** OpenRouter tam kataloğu (model tarayıcısı açıldığında yüklenir) */
  orCatalog: ModelInfo[] | null
  orLoading: boolean
  customs: CustomProvider[]
  browserOpen: boolean
  refresh(force?: boolean): Promise<void>
  loadCatalog(refresh?: boolean): Promise<void>
  loadCustoms(): Promise<void>
  setBrowserOpen(v: boolean): void
}

export const useModels = create<ModelsState>((set, get) => ({
  statuses: [],
  loading: false,
  loaded: false,
  orCatalog: null,
  orLoading: false,
  customs: [],
  browserOpen: false,

  async refresh(force = true) {
    if (get().loading) return
    set({ loading: true })
    try {
      set({ statuses: await call('providers:status', { refresh: force }), loaded: true })
    } catch (err) {
      toast.error(t('chat2.models.statusFailed', { error: errorMessage(err) }))
    } finally {
      set({ loading: false })
    }
  },

  async loadCatalog(refresh = false) {
    if (get().orLoading) return
    set({ orLoading: true })
    try {
      set({ orCatalog: await call('providers:catalog', { providerId: 'openrouter', refresh }) })
    } catch (err) {
      toast.error(errorMessage(err))
    } finally {
      set({ orLoading: false })
    }
  },

  async loadCustoms() {
    try {
      set({ customs: await call('customProviders:list') })
    } catch (err) {
      toast.error(errorMessage(err))
    }
  },

  setBrowserOpen(v) {
    set({ browserOpen: v })
    if (v && !get().orCatalog) void get().loadCatalog(false)
  }
}))

export function findModel(statuses: ProviderStatus[], ref: ModelRef | null | undefined, orCatalog?: ModelInfo[] | null): ModelInfo | null {
  if (!ref) return null
  const fromStatus = statuses.find((s) => s.providerId === ref.providerId)?.models.find((m) => m.id === ref.modelId)
  if (fromStatus) return fromStatus
  if (ref.providerId === 'openrouter' && orCatalog) return orCatalog.find((m) => m.id === ref.modelId) ?? null
  return null
}

export function providerOf(statuses: ProviderStatus[], providerId: string | null | undefined): ProviderStatus | null {
  return statuses.find((s) => s.providerId === providerId) ?? null
}

export function isCloudProvider(statuses: ProviderStatus[], providerId: string | null | undefined): boolean {
  if (!providerId) return false
  if (providerId === 'openrouter' || providerId === 'claude-agent') return true
  return providerOf(statuses, providerId)?.locality === 'cloud'
}

export function allModels(statuses: ProviderStatus[]): ModelInfo[] {
  return statuses.flatMap((s) => s.models)
}

/** USD/token → "$x / 1M" */
export function formatPrice(perToken: number): string {
  const perM = perToken * 1_000_000
  if (perM === 0) return t('chat2.models.free')
  return perM < 0.01 ? `$${perM.toFixed(4)}` : `$${perM.toFixed(perM < 1 ? 3 : 2)}`
}

export function formatCost(usd: number): string {
  if (usd === 0) return '$0'
  return usd < 0.0001 ? '<$0.0001' : usd < 1 ? `$${usd.toFixed(4)}` : `$${usd.toFixed(2)}`
}
