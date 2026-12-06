import { create } from 'zustand'
import type { AgentRunState, ApprovalDecision, ChatStreamEvent, Checkpoint, FileChange, Message, PlanStep, ToolCallView } from '@shared/types'
import { ApiError, call, errorMessage, subscribe } from '../lib/api'
import { toast } from './toast'
import { useApp } from './app'
import { useSpeech } from './speech'
import { useModes } from './modes'
import { t } from '../lib/i18n'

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
  /** Planın ait olduğu görev (sohbet içi plan kartı yalnızca o görevde gösterilir) */
  planRequests: Record<string, string>
  /** Oturumun son görevi */
  lastRequest: Record<string, string>
  /** Yanıtlanan sorular (yanıt arayüzde gösterilir; kalıcı kayıt araç sonucundadır) */
  answers: Record<string, string>
  /** Siz bakmıyorken biten oturumlar (kenar çubuğunda işaret; oturum açılınca kalkar) */
  unread: Record<string, 'done' | 'error'>
  markRead(sessionId: string): void
  changes: Record<string, FileChange[]>
  checkpoints: Record<string, Checkpoint[]>
  load(sessionId: string): Promise<void>
  loadCheckpoints(projectId: string): Promise<void>
  createCheckpoint(projectId: string): Promise<void>
  restoreCheckpoint(projectId: string, id: string): Promise<void>
  /** Geri alır; çakışma olursa `onConflict` çağrılır (kullanıcı zorla geri almayı seçebilir) */
  revert(sessionId: string, changeId: string, force?: boolean): Promise<'ok' | 'conflict' | 'error'>
  revertAll(sessionId: string): Promise<void>
  compact(sessionId: string): Promise<void>
  refreshChanges(sessionId: string): Promise<void>
  send(sessionId: string, content: string, attachments?: string[], immediate?: boolean): Promise<boolean>
  cancel(sessionId: string): Promise<void>
  pause(sessionId: string): Promise<void>
  resume(sessionId: string): Promise<void>
  approve(toolCallId: string, decision: ApprovalDecision): Promise<void>
  answer(toolCallId: string, answer: string): Promise<boolean>
  handle(ev: ChatStreamEvent): void
}

export const useChat = create<ChatState>((set, get) => ({
  messages: {},
  streams: {},
  tools: {},
  plans: {},
  planRequests: {},
  lastRequest: {},
  answers: {},
  unread: {},
  changes: {},

  markRead(sessionId) {
    if (!get().unread[sessionId]) return
    set((s) => {
      const { [sessionId]: _drop, ...rest } = s.unread
      return { unread: rest }
    })
  },
  checkpoints: {},

  async loadCheckpoints(projectId) {
    try {
      const list = await call('checkpoints:list', { projectId })
      set((s) => ({ checkpoints: { ...s.checkpoints, [projectId]: list } }))
    } catch (err) {
      toast.error(errorMessage(err))
    }
  },

  async createCheckpoint(projectId) {
    try {
      await call('checkpoints:create', { projectId })
      toast.success(t('chat1.store.checkpointCreated'))
      await get().loadCheckpoints(projectId)
    } catch (err) {
      toast.error(errorMessage(err))
    }
  },

  async restoreCheckpoint(projectId, id) {
    try {
      const r = await call('checkpoints:restore', { id })
      toast.success(r.safety ? t('chat1.store.restoredWithSafety') : t('chat1.store.restored'))
      await get().loadCheckpoints(projectId)
    } catch (err) {
      toast.error(errorMessage(err))
    }
  },

  async revert(sessionId, changeId, force) {
    try {
      await call('files:revert', { id: changeId, force })
      await get().refreshChanges(sessionId)
      toast.success(t('chat1.store.reverted'))
      return 'ok'
    } catch (err) {
      if (err instanceof ApiError && err.code === 'CONFLICT') return 'conflict'
      toast.error(errorMessage(err))
      return 'error'
    }
  },

  async revertAll(sessionId) {
    try {
      const r = await call('files:revertSession', { sessionId })
      await get().refreshChanges(sessionId)
      if (r.skipped.length) toast.error(t('chat1.store.revertedSkipped', { reverted: r.reverted, skipped: r.skipped.length, list: r.skipped.map((s) => `${s.path} (${s.reason})`).join('; ') }))
      else toast.success(t('chat1.store.revertedN', { n: r.reverted }))
    } catch (err) {
      toast.error(errorMessage(err))
    }
  },

  async compact(sessionId) {
    try {
      const r = await call('chat:compact', { sessionId })
      if (r.compacted) {
        toast.success(t('chat1.store.compacted', { n: r.messageCount }))
        await get().load(sessionId)
      } else toast.info(t('chat1.store.compactTooShort'))
    } catch (err) {
      toast.error(errorMessage(err))
    }
  },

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

  async send(sessionId, content, attachments, immediate) {
    try {
      const r = await call('chat:send', { sessionId, content, ...(attachments?.length ? { attachments } : {}), ...(immediate ? { immediate: true } : {}) })
      if (r.interjected) toast.info(t('chat1.store.interjected'))
      return true
    } catch (err) {
      toast.error(errorMessage(err))
      return false
    }
  },

  async cancel(sessionId) {
    const st = get().streams[sessionId]
    try {
      const r = await call('chat:cancel', { ...(st ? { requestId: st.requestId } : {}), sessionId })
      // Ana süreçte çalışan iş yoksa arayüzde takılı kalmış akış kaydını temizle
      const drop = (): void =>
        set((s) => {
          const { [sessionId]: _drop, ...rest } = s.streams
          return { streams: rest }
        })
      if (!r.cancelled && st) drop()
      // Ana süreç iptali 3 sn içinde sonuçlandıramazsa arayüz yine serbest bırakılır (tekrar tekrar basmak gerekmez)
      else if (st)
        setTimeout(() => {
          if (get().streams[sessionId]?.requestId === st.requestId) drop()
        }, 3000)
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
      if (!r.ok) toast.error(t('chat1.store.approvalExpired'))
    } catch (err) {
      toast.error(errorMessage(err))
    }
  },

  async answer(toolCallId, answer) {
    try {
      const r = await call('agent:answer', { toolCallId, answer })
      if (!r.ok) {
        toast.error(t('chat1.store.questionExpired'))
        return false
      }
      set((s) => ({ answers: { ...s.answers, [toolCallId]: answer } }))
      return true
    } catch (err) {
      toast.error(errorMessage(err))
      return false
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
          // "Şimdi gönder": sıradaki mesaj zaten listede (aynı kimlik) — yinelenmez, güncel haliyle sona taşınır.
          // Aynı anahtarlı iki öğe React'te her yeniden çizimde kopya biriktiriyordu.
          messages: { ...s.messages, [sid]: [...(s.messages[sid] ?? []).filter((m) => m.id !== ev.userMessage.id), ev.userMessage] },
          lastRequest: { ...s.lastRequest, [sid]: ev.requestId },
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
        set((s) => {
          const cur = s.messages[sid] ?? []
          // Aynı kimlikli mesaj yeniden gelirse yerinde güncellenir (liste anahtarları tekil kalır)
          const next = cur.some((m) => m.id === ev.message.id) ? cur.map((m) => (m.id === ev.message.id ? ev.message : m)) : [...cur, ev.message]
          return { messages: { ...s.messages, [sid]: next } }
        })
        patchStream({ text: '', reasoning: '' })
        break
      case 'tool':
        set((s) => ({ tools: { ...s.tools, [sid]: { ...(s.tools[sid] ?? {}), [ev.toolCall.id]: ev.toolCall } } }))
        if (ev.toolCall.fileChangeId && ev.toolCall.status === 'done') void get().refreshChanges(sid)
        break
      case 'plan':
        set((s) => ({ plans: { ...s.plans, [sid]: ev.steps }, planRequests: { ...s.planRequests, [sid]: ev.requestId } }))
        break
      case 'checkpoint':
        set((s) => ({
          checkpoints: { ...s.checkpoints, [ev.checkpoint.projectId]: [ev.checkpoint, ...(s.checkpoints[ev.checkpoint.projectId] ?? [])] }
        }))
        break
      case 'state':
        patchStream({ state: ev.state, step: ev.step, maxSteps: ev.maxSteps })
        break
      case 'route':
        if (ev.applied) {
          toast.info(t('chat1.store.routerApplied', { model: ev.to.modelId, reason: ev.reason }))
          void useApp.getState().refreshSessions()
        } else toast.info(t('chat1.store.routerSuggestion', { model: ev.to.modelId, reason: ev.reason }))
        break
      case 'mode':
        // Aşama 10.6: görevin çalışma modu ve kullandığı model; notlar (Manual: yetenek eksikliği, Free: otomatik seçim) kullanıcıya gösterilir
        useModes.getState().onRunMode(sid, { requestId: ev.requestId, mode: ev.mode, model: ev.model, notes: ev.notes })
        for (const n of ev.notes) toast.info(n)
        break
      case 'resource':
        // Aşama 10.7: model sırada bekliyor ya da yetersiz kaynakla başladı
        toast.info(ev.message)
        break
      case 'done':
      case 'error': {
        // Açık olmayan (ya da pencere arka plandayken biten) oturum okunmamış işaretlenir; iptal işaretlenmez
        const unseen = useApp.getState().activeSessionId !== sid || (typeof document !== 'undefined' && !document.hasFocus())
        if (unseen && !(ev.type === 'done' && ev.message?.meta?.cancelled)) {
          set((s) => ({ unread: { ...s.unread, [sid]: ev.type === 'error' ? 'error' : 'done' } }))
        }
        set((s) => {
          const { [sid]: _removed, ...rest } = s.streams
          const list = s.messages[sid] ?? []
          return { streams: rest, messages: ev.message ? { ...s.messages, [sid]: [...list, ev.message] } : s.messages }
        })
        if (ev.type === 'error') toast.error(t('chat1.store.modelError', { error: ev.error }))
        // Otomatik sesli okuma: yalnızca görünen oturumun tamamlanan asistan yanıtı
        if (ev.type === 'done' && ev.message?.role === 'assistant' && ev.message.content && useApp.getState().settings?.voice.autoRead && useSpeech.getState().installed && useApp.getState().activeSessionId === sid) {
          void useSpeech.getState().speak(ev.message.id, ev.message.content)
        }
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
