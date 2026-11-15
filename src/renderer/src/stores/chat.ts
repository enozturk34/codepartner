import { create } from 'zustand'
import type { AgentRunState, ApprovalDecision, ChatStreamEvent, FileChange, Message, PlanStep, ToolCallView } from '@shared/types'
import { call, errorMessage, subscribe } from '../lib/api'
import { toast } from './toast'
import { useApp } from './app'

export interface StreamState {
  requestId: string
  text: string
  reasoning: string
  startedAt: number
  state: AgentRunState
  step: number
  maxSteps: number
}

interface ChatState {
  messages: Record<string, Message[]>
  streams: Record<string, StreamState>
  tools: Record<string, Record<string, ToolCallView>>
  plans: Record<string, PlanStep[]>
  changes: Record<string, FileChange[]>
  load(sessionId: string): Promise<void>
  refreshChanges(sessionId: string): Promise<void>
  send(sessionId: string, content: string): Promise<boolean>
  cancel(sessionId: string): Promise<void>
  pause(sessionId: string): Promise<void>
  resume(sessionId: string): Promise<void>
  approve(toolCallId: string, decision: ApprovalDecision): Promise<void>
  handle(ev: ChatStreamEvent): void
}

export const useChat = create<ChatState>((set, get) => ({
  messages: {},
  streams: {},
  tools: {},
  plans: {},
  changes: {},

  async load(sessionId) {
    try {
      const [list, tools, plan, changes] = await Promise.all([
        call('messages:list', { sessionId }),
        call('tools:list', { sessionId }),
        call('agent:plan', { sessionId }),
        call('files:changes', { sessionId })
      ])
      set((s) => ({
        messages: { ...s.messages, [sessionId]: list },
        tools: { ...s.tools, [sessionId]: { ...Object.fromEntries(tools.map((t) => [t.id, t])), ...(s.tools[sessionId] ?? {}) } },
        plans: { ...s.plans, [sessionId]: s.plans[sessionId] ?? plan },
        changes: { ...s.changes, [sessionId]: changes }
      }))
    } catch (err) {
      toast.error(errorMessage(err))
    }
  },

  async refreshChanges(sessionId) {
    try {
      const changes = await call('files:changes', { sessionId })
      set((s) => ({ changes: { ...s.changes, [sessionId]: changes } }))
    } catch {
      /* sessizce geç: bir sonraki yüklemede yenilenir */
    }
  },

  async send(sessionId, content) {
    try {
      const r = await call('chat:send', { sessionId, content })
      if (r.interjected) toast.info('Mesajınız çalışan göreve iletildi; ajan bir sonraki adımda dikkate alacak.')
      return true
    } catch (err) {
      toast.error(errorMessage(err))
      return false
    }
  },

  async cancel(sessionId) {
    const st = get().streams[sessionId]
    if (!st) return
    try {
      await call('chat:cancel', { requestId: st.requestId })
    } catch (err) {
      toast.error(errorMessage(err))
    }
  },

  async pause(sessionId) {
    const st = get().streams[sessionId]
    if (st) await call('agent:pause', { requestId: st.requestId }).catch((e) => toast.error(errorMessage(e)))
  },

  async resume(sessionId) {
    const st = get().streams[sessionId]
    if (st) await call('agent:resume', { requestId: st.requestId }).catch((e) => toast.error(errorMessage(e)))
  },

  async approve(toolCallId, decision) {
    try {
      const r = await call('agent:approve', { toolCallId, decision })
      if (!r.ok) toast.error('Bu onay isteği artık geçerli değil.')
    } catch (err) {
      toast.error(errorMessage(err))
    }
  },

  handle(ev) {
    const sid = ev.sessionId
    const patchStream = (p: Partial<StreamState>): void => {
      const cur = get().streams[sid]
      if (!cur || cur.requestId !== ev.requestId) return
      set((s) => ({ streams: { ...s.streams, [sid]: { ...cur, ...p } } }))
    }
    switch (ev.type) {
      case 'start':
        set((s) => ({
          messages: { ...s.messages, [sid]: [...(s.messages[sid] ?? []), ev.userMessage] },
          streams: {
            ...s.streams,
            [sid]: { requestId: ev.requestId, text: '', reasoning: '', startedAt: Date.now(), state: 'running', step: 0, maxSteps: 0 }
          }
        }))
        void useApp.getState().refreshSessions()
        break
      case 'text': {
        const cur = get().streams[sid]
        if (cur?.requestId === ev.requestId) patchStream({ text: cur.text + ev.delta })
        break
      }
      case 'reasoning': {
        const cur = get().streams[sid]
        if (cur?.requestId === ev.requestId) patchStream({ reasoning: cur.reasoning + ev.delta })
        break
      }
      case 'message':
        set((s) => ({ messages: { ...s.messages, [sid]: [...(s.messages[sid] ?? []), ev.message] } }))
        patchStream({ text: '', reasoning: '' })
        break
      case 'tool':
        set((s) => ({ tools: { ...s.tools, [sid]: { ...(s.tools[sid] ?? {}), [ev.toolCall.id]: ev.toolCall } } }))
        if (ev.toolCall.fileChangeId && ev.toolCall.status === 'done') void get().refreshChanges(sid)
        break
      case 'plan':
        set((s) => ({ plans: { ...s.plans, [sid]: ev.steps } }))
        break
      case 'state':
        patchStream({ state: ev.state, step: ev.step, maxSteps: ev.maxSteps })
        break
      case 'done':
      case 'error': {
        set((s) => {
          const { [sid]: _removed, ...rest } = s.streams
          const list = s.messages[sid] ?? []
          return { streams: rest, messages: ev.message ? { ...s.messages, [sid]: [...list, ev.message] } : s.messages }
        })
        if (ev.type === 'error') toast.error(`Model hatası: ${ev.error}`)
        void useApp.getState().refreshSessions()
        void get().refreshChanges(sid)
        break
      }
    }
  }
}))

let unsub: (() => void) | null = null
export function startChatEvents(): void {
  unsub ??= subscribe('chat:event', (ev) => useChat.getState().handle(ev))
}
