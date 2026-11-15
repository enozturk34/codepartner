import { create } from 'zustand'
import type { ModelInfo, ModelRef, ProviderStatus } from '@shared/types'
import { call, errorMessage } from '../lib/api'
import { toast } from './toast'

interface ModelsState {
  statuses: ProviderStatus[]
  loading: boolean
  loaded: boolean
  refresh(force?: boolean): Promise<void>
}

export const useModels = create<ModelsState>((set, get) => ({
  statuses: [],
  loading: false,
  loaded: false,
  async refresh(force = true) {
    if (get().loading) return
    set({ loading: true })
    try {
      set({ statuses: await call('providers:status', { refresh: force }), loaded: true })
    } catch (err) {
      toast.error(`Sağlayıcı durumu alınamadı: ${errorMessage(err)}`)
    } finally {
      set({ loading: false })
    }
  }
}))

export function findModel(statuses: ProviderStatus[], ref: ModelRef | null | undefined): ModelInfo | null {
  if (!ref) return null
  return statuses.find((s) => s.providerId === ref.providerId)?.models.find((m) => m.id === ref.modelId) ?? null
}

export function allModels(statuses: ProviderStatus[]): ModelInfo[] {
  return statuses.flatMap((s) => s.models)
}
