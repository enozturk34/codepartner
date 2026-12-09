import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Cpu, MessageSquarePlus, Pause, ShieldAlert, ChevronDown } from 'lucide-react'
import { Button } from '../ui/button'
import type { ModelRef } from '@shared/types'
import { selectActiveProject, selectActiveSession, useApp } from '../../stores/app'
import { useChat } from '../../stores/chat'
import { useModels } from '../../stores/models'
import { AssistantMessage, OrphanToolMessage, StreamingMessage, SummaryDivider, UserMessage } from './MessageItem'
import { Composer } from './Composer'
import { ToolCallCard } from './ToolCallCard'
import { ToolRun, standalone } from './ToolRun'
import type { Message, ToolCallRef } from '@shared/types'
import { ActivityLine, PlanCard, QuestionCard } from './AgentProgress'
import { McpDialog, useMcpDialog } from './McpDialog'
import { call } from '../../lib/api'
import { toast } from '../../stores/toast'
import { BudgetApprovals } from '../agents/BudgetApprovals'
import { ChatOrchestration } from '../agents/OrchestrationPanel'
import { useOrchestrator } from '../../stores/orchestrator'
import { effectiveMode } from '../../lib/permissions'
import { useT } from '../../lib/i18n'

export function ChatView() {
  const t = useT()
  const app = useApp()
  const project = useApp(selectActiveProject)
  const session = useApp(selectActiveSession)
  const messages = useChat((s) => (session ? s.messages[session.id] : undefined))
  const stream = useChat((s) => (session ? s.streams[session.id] : undefined))
  const tools = useChat((s) => (session ? s.tools[session.id] : undefined))
  // Sohbet içi plan kartı: yalnızca oturumun son görevine ait plan
  const plan = useChat((s) => (session && s.planRequests[session.id] && s.planRequests[session.id] === s.lastRequest[session.id] ? s.plans[session.id] : undefined))
  const chat = useChat()
  const statuses = useModels((s) => s.statuses)
  const scrollRef = useRef<HTMLDivElement>(null)
  const stickRef = useRef(true)
  const [showScrollButton, setShowScrollButton] = useState(false)

  useEffect(() => {
    if (session && !messages) void chat.load(session.id)
  }, [session?.id]) // eslint-disable-line react-hooks/exhaustive-deps

  const toolCount = tools ? Object.keys(tools).length : 0
  const toolStatusKey = tools ? Object.values(tools).map((t) => t.status).join() : ''
  useLayoutEffect(() => {
    const el = scrollRef.current
    if (el && stickRef.current) el.scrollTop = el.scrollHeight
  }, [messages?.length, stream?.text, stream?.reasoning, session?.id, toolCount, toolStatusKey, plan])

  const model: ModelRef | null =
    session?.providerId && session.modelId
      ? { providerId: session.providerId as ModelRef['providerId'], modelId: session.modelId }
      : (app.settings?.defaultModel ?? null)

  const handleSend = async (text: string, attachments: string[] = [], immediate = false): Promise<boolean> => {
    // Yerleşik komutlar (modele gönderilmez)
    const cmd = attachments.length ? '' : text.trim().toLowerCase()
    if (cmd === '/mcp') {
      useMcpDialog.getState().setOpen(true)
      return true
    }
    if (cmd === '/yeni' || cmd === '/new') {
      app.setNewChatOpen(true)
      return true
    }
    if (cmd === '/skills') {
      app.openSettings('skills')
      return true
    }
    // /clear: mevcut sohbet temizlenir — aynı modelle boş sohbet açılır, eski sohbet silinir
    if (cmd === '/clear' || cmd === '/temizle') {
      if (stream) {
        toast.info(t('chat1.store.clearBusy'))
        return true
      }
      const old = session?.id
      const s = await app.newSession(model)
      if (s) {
        // Eski sohbet silinir: /clear kenar çubuğunda yeni sohbet yığmaz, aynı yerde boş sohbetle devam edilir
        if (old && old !== s.id) await app.deleteSession(old)
        await chat.load(s.id)
        toast.success(t('chat1.store.cleared'))
      }
      return true
    }
    if (cmd === '/compact') {
      if (session) await chat.compact(session.id)
      return true
    }
    // Özel komut: .codepartner/commands/<ad>.md (ve .claude/commands) şablonu argümanlarla açılıp gönderilir
    const m = attachments.length ? null : text.trim().match(/^\/([\p{L}\p{N}._-]+)(?:\s+([\s\S]*))?$/u)
    if (m) {
      const r = await call('commands:expand', { ...(project ? { projectId: project.id } : {}), name: m[1]!, args: m[2] ?? '' }).catch(() => null)
      if (r) text = r.text
    }
    let s = session
    if (!s) {
      s = await app.newSession()
      if (!s) return false
      await chat.load(s.id)
    }
    stickRef.current = true
    return chat.send(s.id, text, attachments, immediate)
  }

  const list = messages ?? []
  // Asistan mesajlarındaki çağrılara bağlı araç sonuçları kart içinde gösterilir.
  const lastUserIdx = useMemo(() => list.map((m) => m.role === 'user').lastIndexOf(true), [list])
  const linked = useMemo(() => new Set(list.flatMap((m) => m.meta?.toolCalls?.map((c) => c.id) ?? [])), [list])
  // 2.1.1: art arda gelen araç çağrıları (aradaki araç sonucu mesajları dahil) tek özet satırında toplanır; metin, hata,
  // kullanıcı mesajı ya da dikkat isteyen kart (onay, soru, alt ajan) grubu böler.
  type Block = { kind: 'msg'; m: Message; i: number } | { kind: 'run'; key: string; calls: ToolCallRef[] } | { kind: 'card'; c: ToolCallRef }
  const blocks = useMemo(() => {
    const out: Block[] = []
    let run: ToolCallRef[] = []
    const flush = (): void => {
      if (run.length) out.push({ kind: 'run', key: run[0]!.id, calls: run })
      run = []
    }
    list.forEach((m, i) => {
      if (m.role === 'tool' && m.meta?.toolCallId && linked.has(m.meta.toolCallId)) return
      if (m.role !== 'assistant') {
        flush()
        out.push({ kind: 'msg', m, i })
        return
      }
      const calls = m.meta?.toolCalls ?? []
      if (m.content || m.meta?.error || m.meta?.cancelled || !calls.length) {
        flush()
        out.push({ kind: 'msg', m, i })
      }
      for (const c of calls) {
        // Plan güncellemesi sohbetteki canlı plan kartında gösterilir
        if (c.name === 'update_plan' && tools?.[c.id]?.status !== 'error') continue
        if (standalone(c, tools?.[c.id])) {
          flush()
          out.push({ kind: 'card', c })
        } else run.push(c)
      }
    })
    flush()
    return out
  }, [list, linked, tools])
  // Bir yanıt mesajına bağlanmamış, kullanıcı bekleyen çağrılar (Claude Code yolunda araçlar CLI akışından gelir ve yanıt
  // mesajı tur sonunda kaydedilir): onay kartı/soru kartı yine de gösterilmeli, yoksa ajan görünmeyen bir onayı bekler.
  const waitingUnlinked = useMemo(
    () =>
      // Yalnızca canlı bir görev varken: eski/yarım kalmış kayıtlar onay düğmesiyle gösterilmez
      stream && stream.state !== 'paused'
        ? Object.values(tools ?? {}).filter((v) => !linked.has(v.id) && (v.status === 'pending_approval' || (v.name === 'ask_user' && v.status === 'running')))
        : [],
    [tools, linked, stream]
  )
  const noModels = statuses.length > 0 && statuses.every((s) => s.models.length === 0)
  // Orchestrator planları (alt ajanlı): her biri onu başlatan kullanıcı mesajının altında, sohbetin içinde gösterilir
  const orchList = useOrchestrator((s) => (session ? s.bySession[session.id] : undefined))
  const loadOrch = useOrchestrator((s) => s.load)
  useEffect(() => {
    if (session) void loadOrch(session.id)
  }, [session?.id, loadOrch])
  const orchByUser = useMemo(() => {
    const m = new Map<string, typeof orchList>()
    for (const o of (orchList ?? []).filter((x) => x.mode !== 'direct').sort((a, b) => a.createdAt - b.createdAt)) {
      let host: string | null = null
      for (const msg of list) if (msg.role === 'user' && msg.createdAt <= o.createdAt) host = msg.id
      if (!host) continue
      m.set(host, [...(m.get(host) ?? []), o])
    }
    return m
  }, [orchList, list])
  // Plan kartı büyüyünce (görevler, canlı adımlar) alta yapışık kalınır; onay bekleyen plan her zaman görünür kılınır
  const orchKey = (orchList ?? []).map((o) => `${o.id}:${o.status}:${o.tasks.map((t) => t.status).join('')}`).join('|')
  const awaiting = (orchList ?? []).some((o) => o.status === 'awaiting_approval')
  useLayoutEffect(() => {
    const el = scrollRef.current
    if (el && (stickRef.current || awaiting)) {
      el.scrollTop = el.scrollHeight
      stickRef.current = true
    }
  }, [orchKey, awaiting])

  return (
    <div className="flex min-h-0 min-w-[380px] flex-1 flex-col">
      <McpDialog />
      {session && <BudgetApprovals sessionId={session.id} />}
      <div className="relative flex min-h-0 flex-1 flex-col">
      <div
        ref={scrollRef}
        className="min-h-0 flex-1 overflow-y-auto"
        onScroll={(e) => {
          const el = e.currentTarget
          const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 80
          stickRef.current = atBottom
          setShowScrollButton(!atBottom)
        }}
      >
        {list.length === 0 && !stream ? (
          <EmptyState projectName={project?.name ?? ''} noModels={noModels} hasModel={!!model} />
        ) : (
          <div className="mx-auto flex max-w-3xl flex-col gap-2.5 px-6 py-6">
            {blocks.map((b) => {
              if (b.kind === 'run') return <ToolRun key={`run-${b.key}`} calls={b.calls} tools={tools} />
              if (b.kind === 'card')
                return b.c.name === 'ask_user' ? <QuestionCard key={b.c.id} callRef={b.c} view={tools?.[b.c.id]} /> : <ToolCallCard key={b.c.id} callRef={b.c} view={tools?.[b.c.id]} />
              const { m, i } = b
              // Plan kartı görevi başlatan (son) kullanıcı mesajının hemen altında; sonraki adımlar onun altında akar
              if (m.role === 'user')
                return (
                  <Fragment key={m.id}>
                    <UserMessage m={m} busy={!!stream} />
                    {i === lastUserIdx && plan && <PlanCard steps={plan} active={!!stream} />}
                    {orchByUser.get(m.id)?.map((o) => (
                      <ChatOrchestration key={o.id} o={o} />
                    ))}
                  </Fragment>
                )
              if (m.role === 'assistant') return <AssistantMessage key={m.id} m={m} tools={tools} hideCalls />
              if (m.role === 'tool' && !(m.meta?.toolCallId && linked.has(m.meta.toolCallId))) return <OrphanToolMessage key={m.id} m={m} />
              if (m.role === 'system' && m.meta?.summary) return <SummaryDivider key={m.id} m={m} />
              if (m.role === 'system' && m.meta?.notice)
                return (
                  <div key={m.id} data-testid="chat-notice" className="my-2 rounded-md border border-warning/40 bg-warning/10 px-3 py-2 text-[12.5px] text-warning">
                    {m.content}
                  </div>
                )
              return null
            })}
            {waitingUnlinked.map((v) => {
              const ref = { id: v.id, name: v.name, args: JSON.stringify(v.args ?? {}) }
              return v.name === 'ask_user' ? <QuestionCard key={v.id} callRef={ref} view={v} /> : <ToolCallCard key={v.id} callRef={ref} view={v} />
            })}
            {stream && (stream.text || stream.reasoning) && stream.state !== 'awaiting_approval' && <StreamingMessage text={stream.text} reasoning={stream.reasoning} />}
            {session && stream?.state === 'running' && <ActivityLine sessionId={session.id} startedAt={stream.startedAt} />}
            {stream?.state === 'paused' && (
              <div className="flex items-center gap-2 text-[12.5px] text-warning">
                <Pause className="size-4" /> {t('chat1.ChatView.paused')}
              </div>
            )}
            {stream?.state === 'awaiting_approval' && (
              <div className="flex items-center gap-2 text-[12.5px] text-warning">
                <ShieldAlert className="size-4" /> {t('chat1.ChatView.awaitingApproval')}
              </div>
            )}
          </div>
        )}
      </div>
        {showScrollButton && (
          <button
            type="button"
            className="absolute bottom-4 right-4 z-10 flex h-10 w-10 items-center justify-center rounded-full bg-accent text-accent-fg shadow-lg transition-all hover:bg-accent-strong hover:scale-105 focus:outline-none focus:ring-2 focus:ring-accent focus:ring-offset-2 focus:ring-offset-bg"
            onClick={() => {
              const el = scrollRef.current
              if (el) {
                stickRef.current = true
                el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' })
              }
            }}
            aria-label={t('chat1.ChatView.scrollToBottom')}
          >
            <ChevronDown className="size-5" />
          </button>
        )}
      </div>
      <Composer
        streaming={!!stream}
        paused={stream?.state === 'paused'}
        step={stream?.step ?? 0}
        maxSteps={stream?.maxSteps ?? 0}
        model={model}
        toolsEnabled={app.settings?.agent.toolsEnabled ?? false}
        mode={effectiveMode(session, project, app.settings).mode}
        onSend={handleSend}
        onStop={() => session && void chat.cancel(session.id)}
        onPause={() => session && void chat.pause(session.id)}
        onResume={() => session && void chat.resume(session.id)}
        sessionId={session?.id}
        atMaxSteps={!!stream && stream.maxSteps > 0 && stream.step >= stream.maxSteps && messages?.some(m => m.meta?.finishReason === 'max_steps')}
      />
    </div>
  )
}

function EmptyState({ projectName, noModels, hasModel }: { projectName: string; noModels: boolean; hasModel: boolean }) {
  const t = useT()
  const openSettings = useApp((s) => s.openSettings)
  return (
    <div className="flex h-full flex-col items-center justify-center gap-3 px-6 text-center">
      <MessageSquarePlus className="size-9 text-subtle" />
      <h2 className="text-lg font-semibold">{projectName}</h2>
      <p className="max-w-md text-[13px] text-muted">
        {t('chat1.ChatView.emptyIntro')}
      </p>
      {(noModels || !hasModel) && (
        <div className="mt-2 flex max-w-md flex-col items-center gap-2 rounded-lg border border-border bg-panel px-4 py-3 text-[12.5px] text-muted">
          <span className="flex items-center gap-1.5">
            <Cpu className="size-4 text-accent" />
            {noModels
              ? t('chat1.ChatView.noModels')
              : t('chat1.ChatView.pickModel')}
          </span>
          <Button size="sm" variant="secondary" onClick={() => openSettings('providers')}>
            {t('chat1.ChatView.openProviderSettings')}
          </Button>
        </div>
      )}
    </div>
  )
}
