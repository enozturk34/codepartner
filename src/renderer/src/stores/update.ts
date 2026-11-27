// 1.0.8 — uygulama içi güncelleme durumu (Ayarlar → Güncellemeler ve kenar çubuğu göstergesi)
import { create } from 'zustand'
import type { UpdateState } from '@shared/types'
import { call, errorMessage, subscribe } from '../lib/api'
import { toast } from './toast'

interface UpdateStore {
  state: UpdateState | null
  load(): Promise<void>
  check(): Promise<void>
  download(): Promise<void>
  install(): Promise<void>
}

export const useUpdate = create<UpdateStore>((set) => ({
  state: null,
  async load() {
    try {
      set({ state: await call('update:status') })
    } catch {
      /* yoksay */
    }
  },
  async check() {
    try {
      set({ state: await call('update:check') })
    } catch (err) {
      toast.error(errorMessage(err))
    }
  },
  async download() {
    try {
      set({ state: await call('update:download') })
    } catch (err) {
      toast.error(errorMessage(err))
    }
  },
  async install() {
    try {
      if (!(await call('update:install'))) toast.error('Güncelleme henüz indirilmedi.')
    } catch (err) {
      toast.error(errorMessage(err))
    }
  }
}))

let started = false
export function startUpdateEvents(): void {
  if (started) return
  started = true
  let announced: string | null = null
  subscribe('update:event', (s) => {
    useUpdate.setState({ state: s })
    // Yeni sürüm bir kez duyurulur (sessiz otomatik denetimde de)
    if (s.phase === 'available' && s.latest && announced !== s.latest) {
      announced = s.latest
      toast.info(`CodePartner ${s.latest} sürümü yayımlandı. Ayarlar → Güncellemeler'den indirebilirsiniz.`)
    }
    if (s.phase === 'downloaded') toast.success(`CodePartner ${s.latest ?? ''} indirildi. Kurmak için "Yeniden başlat ve kur".`)
  })
  void useUpdate.getState().load()
}
