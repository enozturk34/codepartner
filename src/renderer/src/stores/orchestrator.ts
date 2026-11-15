// Merkezi Orchestrator (Aşama 10.4): oturum başına plan kayıtları, canlı güncellemeler ve plan onayı.
import { create } from 'zustand'
import type { OrchestrationView } from '@shared/types'
import { call, errorMessage, subscribe } from '../lib/api'
import { toast } from './toast'

interface OrchestratorState {
  /** sessionId → son kayıtlar (yeniden eskiye) */
  bySession: Record<string, OrchestrationView[]>
  load(sessionId: string): Promise<void>
  decide(id: string, decision: 'approve' | 'reject'): Promise<void>
}

export const useOrchestrator = create<OrchestratorState>((set) => ({
  bySession: {},
  async load(sessionId) {
    try {
      const list = await call('orchestrator:list', { sessionId })
      set((s) => ({ bySession: { ...s.bySession, [sessionId]: list } }))
    } catch {
      /* yoksay */
    }
  },
  async decide(id, decision) {
    try {
      const r = await call('orchestrator:decide', { id, decision })
      if (!r.ok) toast.error('Plan artık onay beklemiyor.')
    } catch (err) {
      toast.error(errorMessage(err))
    }
  }
}))

let started = false
export function startOrchestratorEvents(): void {
  if (started) return
  started = true
  subscribe('orchestrator:event', ({ orchestration: o }) => {
    useOrchestrator.setState((s) => {
      const list = s.bySession[o.sessionId] ?? []
      const next = list.some((x) => x.id === o.id) ? list.map((x) => (x.id === o.id ? o : x)) : [o, ...list]
      return { bySession: { ...s.bySession, [o.sessionId]: next } }
    })
  })
}
