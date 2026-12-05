// Alt ajanların canlı adımları (sohbet içi plan kartı için): 'agents:event' akışından ajan başına son araç adımları.
// Ajan Yönetim Merkezi filtrelerinden bağımsızdır; yalnızca bu oturumda görülen olaylardan oluşur.
import { create } from 'zustand'
import type { AgentView } from '@shared/types'
import { subscribe } from '../lib/api'
import { t } from '../lib/i18n'

export interface LiveStep {
  id: string
  summary: string
  status: 'running' | 'done' | 'error'
}

export interface AgentLive {
  agent: AgentView
  steps: LiveStep[]
}

const MAX_STEPS = 8

interface AgentLiveState {
  byId: Record<string, AgentLive>
}

export const useAgentLive = create<AgentLiveState>(() => ({ byId: {} }))

let started = false
export function startAgentLiveEvents(): void {
  if (started) return
  started = true
  subscribe('agents:event', ({ agent, event }) => {
    useAgentLive.setState((s) => {
      const cur = s.byId[agent.id]
      let steps = cur?.steps ?? []
      const d = (event?.data ?? {}) as { toolCallId?: unknown; summary?: unknown; isError?: unknown; tool?: unknown }
      const id = typeof d.toolCallId === 'string' ? d.toolCallId : null
      const summary = typeof d.summary === 'string' && d.summary ? d.summary : typeof d.tool === 'string' ? d.tool : ''
      if (event?.type === 'ToolCallStarted' && id && summary) {
        if (!steps.some((x) => x.id === id)) steps = [...steps, { id, summary, status: 'running' as const }].slice(-MAX_STEPS)
      } else if (event?.type === 'ToolCallCompleted' && id) {
        const st: LiveStep['status'] = d.isError === true ? 'error' : 'done'
        steps = steps.some((x) => x.id === id) ? steps.map((x) => (x.id === id ? { ...x, status: st } : x)) : [...steps, { id, summary: summary || t('agents.live.tool'), status: st }].slice(-MAX_STEPS)
      } else if (event && (event.type === 'AgentCompleted' || event.type === 'AgentFailed' || event.type === 'AgentCancelled')) {
        // Bitmiş ajanda "çalışıyor" kalan adım kalmaz
        steps = steps.map((x) => (x.status === 'running' ? { ...x, status: event.type === 'AgentCompleted' ? 'done' : 'error' } : x))
      }
      return { byId: { ...s.byId, [agent.id]: { agent, steps } } }
    })
  })
}
