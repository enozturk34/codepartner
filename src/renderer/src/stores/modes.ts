// Birleşik çalışma modları (Aşama 10.6): etkin mod, kapsam tercihi, Free Mode kataloğu ve mod bazında maliyet.
// Asıl uygulama ve Free Mode güvenlik denetimi main süreçtedir; bu store yalnızca durumu gösterir ve tercihleri iletir.
import { create } from 'zustand'
import type { EffectiveMode, FreeCatalogView, ModeUsageReport, ModesSettings, OperatingMode } from '@shared/mode-types'
import type { ModelRef } from '@shared/types'
import { call, errorMessage } from '../lib/api'
import { toast } from './toast'
import { useChat } from './chat'
import { useApp } from './app'

export type ModeView = EffectiveMode & { running: OperatingMode | null; settings: ModesSettings }

export interface RunModeInfo {
  requestId: string
  mode: OperatingMode
  model: ModelRef | null
  notes: string[]
}

interface ModesState {
  view: ModeView | null
  /** sessionId → son görevin modu/modeli/notları ('mode' olayı) */
  runs: Record<string, RunModeInfo>
  catalog: FreeCatalogView | null
  catalogLoading: boolean
  usage: ModeUsageReport | null
  load(sessionId?: string | null): Promise<void>
  set(scope: 'global' | 'project' | 'session', mode: OperatingMode | null, opts?: { id?: string; sessionId?: string | null }): Promise<boolean>
  setFree(p: { allowCloud?: boolean; cloudAck?: boolean; allowMcp?: boolean }): Promise<void>
  loadCatalog(verify?: boolean): Promise<void>
  loadUsage(projectId?: string): Promise<void>
  onRunMode(sessionId: string, info: RunModeInfo): void
  /** Çalışan görevi durdurur ve son kullanıcı mesajıyla yeni modda yeniden başlatır (kullanıcı onayıyla çağrılır) */
  restartWithCurrentMode(sessionId: string): Promise<void>
}

export const useModes = create<ModesState>((set, get) => ({
  view: null,
  runs: {},
  catalog: null,
  catalogLoading: false,
  usage: null,
  async load(sessionId) {
    try {
      set({ view: await call('modes:get', sessionId ? { sessionId } : {}) })
    } catch {
      /* yoksay */
    }
  },
  async set(scope, mode, opts = {}) {
    try {
      const view = await call('modes:set', { scope, mode, ...(opts.id ? { id: opts.id } : {}), ...(opts.sessionId ? { sessionId: opts.sessionId } : {}) })
      set({ view })
      // Intelligent seçimi Orchestrator ve yönlendiriciyi açar → ayarları yeniden yükle
      if (mode === 'intelligent') {
        try {
          useApp.setState({ settings: await call('settings:get') })
        } catch {
          /* yoksay */
        }
      }
      return true
    } catch (err) {
      toast.error(errorMessage(err))
      return false
    }
  },
  async setFree(p) {
    try {
      const settings = await call('modes:setFree', p)
      const v = get().view
      if (v) set({ view: { ...v, settings } })
      void get().loadCatalog(true)
    } catch (err) {
      toast.error(errorMessage(err))
    }
  },
  async loadCatalog(verify = true) {
    set({ catalogLoading: true })
    try {
      set({ catalog: await call('modes:freeCatalog', { verify }) })
    } catch (err) {
      toast.error(errorMessage(err))
    } finally {
      set({ catalogLoading: false })
    }
  },
  async loadUsage(projectId) {
    try {
      set({ usage: await call('modes:usage', projectId ? { projectId } : {}) })
    } catch {
      /* yoksay */
    }
  },
  onRunMode(sessionId, info) {
    set((s) => ({ runs: { ...s.runs, [sessionId]: info } }))
    if (get().view) void get().load(useApp.getState().activeSessionId)
  },
  async restartWithCurrentMode(sessionId) {
    const chat = useChat.getState()
    const last = [...(chat.messages[sessionId] ?? [])].reverse().find((m) => m.role === 'user' && !m.meta?.interjection)
    if (!last) return
    await chat.cancel(sessionId)
    // Görevin gerçekten bitmesini bekle (iptal sonrası 'done' olayı)
    for (let i = 0; i < 100 && useChat.getState().streams[sessionId]; i++) await new Promise((r) => setTimeout(r, 100))
    await useChat.getState().send(sessionId, last.content)
  }
}))
