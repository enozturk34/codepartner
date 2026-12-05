import { create } from 'zustand'
import type { ShellId, ShellInfo, TerminalInfo } from '@shared/types'
import { call, errorMessage, subscribe } from '../lib/api'
import { toast } from './toast'
import { useApp } from './app'
import { t } from '../lib/i18n'

type Writer = (data: string) => void

/** xterm örnekleri store dışında tutulur; veri kimliğe göre yönlendirilir. */
const writers = new Map<string, Writer>()
const pending = new Map<string, string[]>()

export function registerWriter(id: string, w: Writer): () => void {
  writers.set(id, w)
  const queued = pending.get(id)
  if (queued) {
    queued.forEach(w)
    pending.delete(id)
  }
  return () => {
    if (writers.get(id) === w) writers.delete(id)
  }
}

interface TerminalState {
  shells: ShellInfo[]
  tabs: TerminalInfo[]
  activeId: string | null
  loadShells(): Promise<void>
  create(shell: ShellId, projectId: string | null): Promise<void>
  kill(id: string): Promise<void>
  close(id: string): Promise<void>
  select(id: string): void
}

export const useTerminals = create<TerminalState>((set, get) => ({
  shells: [],
  tabs: [],
  activeId: null,

  async loadShells() {
    try {
      set({ shells: await call('terminal:shells') })
    } catch (err) {
      toast.error(errorMessage(err))
    }
  },

  async create(shell, projectId) {
    try {
      // Başlangıç boyutu; görünüm yerleşince fit + resize gönderilir.
      const info = await call('terminal:create', { shell, projectId, cols: 100, rows: 24 })
      set((s) => ({ tabs: [...s.tabs, info], activeId: info.id }))
    } catch (err) {
      toast.error(t('shell.terminalStore.openFailed', { error: errorMessage(err) }))
    }
  },

  async kill(id) {
    try {
      await call('terminal:kill', { id })
    } catch (err) {
      toast.error(errorMessage(err))
    }
  },

  async close(id) {
    const tab = get().tabs.find((x) => x.id === id)
    if (tab && tab.exitCode === null) await get().kill(id)
    writers.delete(id)
    pending.delete(id)
    set((s) => {
      const tabs = s.tabs.filter((x) => x.id !== id)
      return { tabs, activeId: s.activeId === id ? (tabs.at(-1)?.id ?? null) : s.activeId }
    })
  },

  select(id) {
    set({ activeId: id })
  }
}))

let started = false
export function startTerminalEvents(): void {
  if (started) return
  started = true
  subscribe('terminal:data', ({ id, data }) => {
    const w = writers.get(id)
    if (w) w(data)
    else pending.set(id, [...(pending.get(id) ?? []), data])
  })
  subscribe('terminal:created', (info) => {
    // Ajanın açtığı terminal panelde görünür; kullanıcı izleyebilir ve durdurabilir.
    useTerminals.setState((s) => (s.tabs.some((t) => t.id === info.id) ? s : { tabs: [...s.tabs, info], activeId: info.id }))
    useApp.getState().toggleTerminal(true)
    toast.info(t('shell.terminalStore.agentOpened'))
  })
  subscribe('terminal:exit', ({ id, exitCode }) => {
    useTerminals.setState((s) => ({ tabs: s.tabs.map((t) => (t.id === id ? { ...t, exitCode } : t)) }))
    writers.get(id)?.(`\r\n\x1b[90m[${t('shell.terminalStore.processExited', { code: exitCode })}]\x1b[0m\r\n`)
  })
}
