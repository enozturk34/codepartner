// 1.0.6 — Kurulum merkezi durumu: kenar çubuğu rozeti, uyarı şeridi ve Kurulum ekranı aynı durumu paylaşır;
// ekran değişse de ilerleme ve günlük kaybolmaz.
import { create } from 'zustand'
import type { SetupComponentId, SetupEvent, SetupStatus } from '@shared/types'
import { call, errorMessage, subscribe } from '../lib/api'
import { toast } from './toast'
import { useApp } from './app'

export interface ItemProgress {
  label: string
  done: number
  total: number
}

interface SetupState {
  status: SetupStatus | null
  loading: boolean
  running: boolean
  current: SetupComponentId | null
  queue: SetupComponentId[]
  logs: Partial<Record<SetupComponentId, string[]>>
  progress: Partial<Record<SetupComponentId, ItemProgress>>
  results: Partial<Record<SetupComponentId, { ok: boolean; error?: string }>>
  refresh(deep?: boolean): Promise<void>
  install(ids: SetupComponentId[]): Promise<void>
  cancel(): Promise<void>
  dismissPrompt(): Promise<void>
}

export const useSetup = create<SetupState>((set, get) => ({
  status: null,
  loading: false,
  running: false,
  current: null,
  queue: [],
  logs: {},
  progress: {},
  results: {},
  async refresh(deep = false) {
    set({ loading: true })
    try {
      const status = await call('setup:status', { refresh: deep })
      set({ status, running: !!status.running, current: status.running?.id ?? null, queue: status.running?.queue ?? get().queue })
    } catch (err) {
      toast.error(`Kurulum durumu okunamadı: ${errorMessage(err)}`)
    } finally {
      set({ loading: false })
    }
  },
  async install(ids) {
    try {
      const r = await call('setup:install', { ids })
      if (!r.started) toast.info(r.queue.length ? 'Kurulum zaten sürüyor' : 'Seçilenlerin hepsi zaten kurulu')
    } catch (err) {
      toast.error(errorMessage(err))
    }
  },
  async cancel() {
    await call('setup:cancel').catch(() => false)
  },
  async dismissPrompt() {
    await useApp.getState().updateSettings({ setup: { promptDismissedAt: Date.now() } })
  }
}))

/** Recommended olup eksik olanlar (uyarı şeridi ve rozet) */
export function missingRecommended(s: SetupStatus | null): SetupStatus['components'] {
  return (s?.components ?? []).filter((c) => c.recommended && c.state === 'missing')
}

let wired = false
/** Olay dinleyicisi uygulama ömrü boyunca bir kez bağlanır */
export function wireSetupEvents(): void {
  if (wired) return
  wired = true
  subscribe('setup:event', (ev: SetupEvent) => {
    const st = useSetup.getState()
    switch (ev.type) {
      case 'start':
        useSetup.setState({ running: true, queue: ev.queue, current: null, logs: {}, progress: {}, results: {} })
        break
      case 'log':
        useSetup.setState({ current: ev.id, logs: { ...st.logs, [ev.id]: [...(st.logs[ev.id] ?? []), ev.line].slice(-200) } })
        break
      case 'progress':
        useSetup.setState({ current: ev.id, progress: { ...st.progress, [ev.id]: { label: ev.label, done: ev.done, total: ev.total } } })
        break
      case 'item-done':
        useSetup.setState({ results: { ...st.results, [ev.id]: { ok: ev.ok, error: ev.error } } })
        void st.refresh()
        break
      case 'finished':
        useSetup.setState({ running: false, current: null })
        if (ev.cancelled) toast.info('Kurulum iptal edildi')
        else if (ev.ok) toast.success('Kurulum tamamlandı')
        else toast.error('Bazı bileşenler kurulamadı — ayrıntılar Kurulum ekranında')
        void st.refresh(true)
        break
    }
  })
}
