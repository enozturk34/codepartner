import { create } from 'zustand'
import type { ComputerStatus } from '@shared/types'
import { call, errorMessage, subscribe } from '../lib/api'
import { toast } from './toast'
import { useApp } from './app'
import { t } from '../lib/i18n'

interface ComputerState {
  status: ComputerStatus | null
  images: Record<string, string>
  refresh(): Promise<void>
  setEnabled(enabled: boolean, acknowledged?: boolean): Promise<void>
  stop(): Promise<void>
  closeBrowser(): Promise<void>
  image(id: string): Promise<string | null>
}

export const useComputer = create<ComputerState>((set, get) => ({
  status: null,
  images: {},

  async refresh() {
    try {
      set({ status: await call('computer:status') })
    } catch {
      /* durum alınamazsa gösterge "bilinmiyor" kalır */
    }
  },

  async setEnabled(enabled, acknowledged) {
    try {
      useApp.getState().setSettings(await call('computer:setEnabled', { enabled, acknowledged }))
      toast.info(enabled ? t('shell.computerStore.enabled') : t('shell.computerStore.disabled'))
      await get().refresh()
    } catch (err) {
      toast.error(errorMessage(err))
    }
  },

  async stop() {
    try {
      const r = await call('computer:stop')
      toast.info(r.stopped ? t('shell.computerStore.stopped', { n: r.stopped }) : t('shell.computerStore.noneRunning'))
    } catch (err) {
      toast.error(errorMessage(err))
    }
  },

  async closeBrowser() {
    await call('computer:closeBrowser').catch((e) => toast.error(errorMessage(e)))
    await get().refresh()
  },

  async image(id) {
    const cached = get().images[id]
    if (cached) return cached
    try {
      const { dataUrl } = await call('attachments:get', { id })
      if (dataUrl) set((s) => ({ images: { ...s.images, [id]: dataUrl } }))
      return dataUrl
    } catch {
      return null
    }
  }
}))

let started = false
export function startComputerEvents(): void {
  if (started) return
  started = true
  subscribe('computer:stopped', ({ stopped }) => {
    toast.error(t('shell.computerStore.emergencyStop', { n: stopped }))
  })
}
