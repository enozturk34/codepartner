// Sohbet içi ilerleme: animasyonlu plan listesi, çalışan işlem satırı ve ajanın seçenekli soru kartı.
import { useEffect, useMemo, useRef, useState } from 'react'
import { Check, ChevronRight, CornerDownLeft } from 'lucide-react'
import type { PlanStep, ToolCallRef, ToolCallView } from '@shared/types'
import { useChat } from '../../stores/chat'
import { cn } from '../../lib/utils'
import { useOrchestrator } from '../../stores/orchestrator'
import { useAgentLive } from '../../stores/agent-live'
import { t, useT } from '../../lib/i18n'
import { ORCH_ACTIVE } from '../agents/OrchestrationPanel'
import type { AgentView } from '@shared/types'

// ---------------- Plan kartı ----------------

function StepIcon({ status, active }: { status: PlanStep['status']; active: boolean }) {
  const t = useT()
  // Ajan durmuşsa (iptal/hata/bitti) yarım kalan adım dönmez; duraklamış olarak gösterilir
  if (status === 'in_progress' && !active) return <span data-testid="step-stopped" className="block size-4 shrink-0 rounded-full border-2 border-subtle" aria-label={t('chat1.AgentProgress.pending')} />
  if (status === 'done')
    return (
      <span className="cp-pop flex size-4 shrink-0 items-center justify-center rounded-full bg-accent text-bg">
        <Check className="size-3" strokeWidth={3} />
      </span>
    )
  if (status === 'in_progress') return <span className="block size-4 shrink-0 animate-spin rounded-full border-2 border-accent/25 border-t-accent" aria-label={t('chat1.AgentProgress.inProgress')} />
  return <span className="block size-4 shrink-0 rounded-full border-[1.5px] border-dashed border-subtle" aria-label={t('chat1.AgentProgress.pending')} />
}

export function PlanCard({ steps, active = true }: { steps: PlanStep[]; active?: boolean }) {
  const t = useT()
  const done = steps.filter((s) => s.status === 'done').length
  // Yeni eklenen adımlar kayarak gelir; var olanlar yeniden canlandırılmaz
  const seen = useRef(new Set<string>())
  const fresh = useMemo(() => {
    const f = new Set<string>()
    for (const s of steps) if (!seen.current.has(s.title)) f.add(s.title)
    return f
  }, [steps])
  useEffect(() => {
    for (const s of steps) seen.current.add(s.title)
  }, [steps])
  return (
    <div data-testid="plan-card" className="cp-fade-in rounded-xl border border-border bg-panel px-4 py-3">
      <div className="mb-2 flex items-center justify-between gap-3">
        <span className="text-[11.5px] font-medium uppercase tracking-wide text-subtle">{t('chat1.AgentProgress.plan')}</span>
        <span className="flex items-center gap-2 text-[11.5px] text-subtle tabular-nums">
          {done}/{steps.length}
          <span className="h-1 w-16 overflow-hidden rounded-full bg-panel-2">
            <span className="block h-full rounded-full bg-accent transition-[width] duration-500 ease-out" style={{ width: `${(done / steps.length) * 100}%` }} />
          </span>
        </span>
      </div>
      <ol className="flex flex-col gap-2">
        {steps.map((s, i) => (
          <li
            key={`${i}-${s.title}`}
            data-status={s.status}
            className={cn('flex items-start gap-2.5 text-[13.5px] leading-5', fresh.has(s.title) && 'cp-slide-in')}
            style={fresh.has(s.title) ? { animationDelay: `${Math.min(i, 8) * 45}ms` } : undefined}
          >
            <span className="mt-0.5 block">
              <StepIcon status={s.status} active={active} />
            </span>
            <span className={cn('min-w-0', s.status === 'done' && 'text-muted', s.status === 'pending' && 'text-muted', s.status === 'in_progress' && (active ? 'cp-shimmer font-medium' : 'text-muted'))}>{s.title}</span>
          </li>
        ))}
      </ol>
    </div>
  )
}

// ---------------- Çalışan işlem satırı ----------------

function Spinner() {
  return (
    <span className="cp-orbit relative inline-block size-4 shrink-0" aria-hidden>
      <span className="absolute left-1/2 top-0 size-1.5 -translate-x-1/2 rounded-full bg-accent" />
      <span className="absolute right-0 top-1/2 size-1.5 -translate-y-1/2 rounded-full bg-accent/80" />
      <span className="absolute bottom-0 left-1/2 size-1.5 -translate-x-1/2 rounded-full bg-accent/60" />
      <span className="absolute left-0 top-1/2 size-1.5 -translate-y-1/2 rounded-full bg-accent/40" />
    </span>
  )
}

function useElapsed(since: number): number {
  const [now, setNow] = useState(Date.now())
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(t)
  }, [])
  return Math.max(0, Math.floor((now - since) / 1000))
}

const fmt = (s: number): string => (s < 60 ? t('chat1.AgentProgress.secs', { s }) : t('chat1.AgentProgress.minSecs', { m: Math.floor(s / 60), s: s % 60 }))

/** Ajan çalışırken en altta: o an çalışan araç (veya düşünme) ve geçen süre */
export function ActivityLine({ sessionId, startedAt }: { sessionId: string; startedAt: number }) {
  const t = useT()
  const tools = useChat((s) => s.tools[sessionId])
  // Araçların başlama zamanı (görünüm durumunda yok; ilk "running" görüldüğü an)
  const starts = useRef(new Map<string, number>())
  const running = useMemo(() => {
    const list = Object.values(tools ?? {}).filter((t) => t.status === 'running' && !t.parentToolCallId)
    for (const t of list) if (!starts.current.has(t.id)) starts.current.set(t.id, Date.now())
    return list.at(-1) ?? null
  }, [tools])
  const since = running ? (starts.current.get(running.id) ?? startedAt) : startedAt
  const secs = useElapsed(since)
  // Alt ajanlı plan çalışıyorsa satır o anki aşamayı söyler (yalnızca "Düşünüyor" yerine)
  const orch = useOrchestrator((s) => s.bySession[sessionId]?.find((o) => o.mode !== 'direct' && ORCH_ACTIVE.includes(o.status)) ?? null)
  // Ana ajanın canlı durumu (ör. "Model yanıtı bekleniyor") ve son yaptığı iş
  const main = useAgentLive((s) => {
    let best: AgentView | null = null
    for (const v of Object.values(s.byId)) {
      const a = v.agent
      if (a.rootSessionId === sessionId && !a.parentAgentId && a.startedAt && a.startedAt >= startedAt - 5000 && (!best || a.createdAt > best.createdAt)) best = a
    }
    return best
  })
  let phase = 'thinking'
  let label = t('chat1.AgentProgress.thinking')
  let detail: string | null = null
  // Orchestrator alt ajanının aracı (agentRole) aşamanın önüne geçmez; aşama etiketinin ayrıntısı olur
  if (running && !(orch && running.agentRole)) {
    phase = running.name === 'ask_user' ? 'ask' : 'tool'
    label = running.name === 'ask_user' ? t('chat1.AgentProgress.waitingAnswer') : t('chat1.AgentProgress.running')
    detail = running.name === 'ask_user' ? null : running.summary
  } else if (orch) {
    phase = `orch-${orch.status}`
    const done = orch.tasks.filter((t) => t.status === 'completed').length
    const active = orch.tasks.filter((t) => t.status === 'running')
    if (orch.status === 'analyzing') label = t('chat1.AgentProgress.analyzing')
    else if (orch.status === 'planning') label = t('chat1.AgentProgress.planning')
    else if (orch.status === 'awaiting_approval') label = t('chat1.AgentProgress.awaitingApproval')
    else if (orch.status === 'synthesizing') label = t('chat1.AgentProgress.synthesizing')
    else {
      label = t('chat1.AgentProgress.subagentsRunning', { done, total: orch.tasks.length })
      detail = active.map((t) => t.title).join(' · ') || null
    }
  } else if (main) {
    detail = [main.modelId, main.currentAction ?? (main.lastAction ? t('chat1.AgentProgress.last', { action: main.lastAction }) : null)].filter(Boolean).join(' · ') || null
  }
  return (
    <div data-testid="activity-line" data-phase={phase} className="cp-fade-in flex min-w-0 items-center gap-2.5 py-1 text-[13px] text-muted">
      <Spinner />
      <span className="cp-shimmer shrink-0 font-medium">{label}</span>
      {detail && <span data-testid="activity-detail" className={cn('min-w-0 truncate text-[12px] text-subtle', running && 'font-mono')}>{detail}</span>}
      <span className="shrink-0 text-[12px] text-subtle tabular-nums">{fmt(secs)}</span>
      {running && <ChevronRight className="size-3.5 shrink-0 text-subtle" />}
    </div>
  )
}

// ---------------- Soru kartı (ask_user) ----------------

interface AskArgs {
  question: string
  header?: string
  context?: string
  options: Array<{ label: string; description?: string; recommended?: boolean }>
}

function parseArgs(raw: unknown): AskArgs | null {
  let v = raw
  if (typeof v === 'string') {
    try {
      v = JSON.parse(v)
    } catch {
      return null
    }
  }
  if (!v || typeof v !== 'object') return null
  const a = v as Partial<AskArgs>
  if (typeof a.question !== 'string' || !Array.isArray(a.options)) return null
  return { question: a.question, header: a.header, context: a.context, options: a.options.filter((o) => o && typeof o.label === 'string') }
}

/** Araç sonucundan kullanıcının yanıtı */
function answerFromOutput(out?: string): string | null {
  const m = out?.match(/^Kullanıcı(?: seçti|nın yanıtı \(seçenek dışı\)): ([\s\S]*)$/)
  return m ? m[1]!.trim() : null
}

export function QuestionCard({ callRef, view }: { callRef: ToolCallRef; view?: ToolCallView }) {
  const t = useT()
  const answerFn = useChat((s) => s.answer)
  const local = useChat((s) => s.answers[callRef.id])
  const args = parseArgs(view?.args ?? callRef.args)
  const [other, setOther] = useState('')
  const [otherOpen, setOtherOpen] = useState(false)
  const [sending, setSending] = useState<string | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if (otherOpen) inputRef.current?.focus()
  }, [otherOpen])
  if (!args) return null
  const status = view?.status ?? 'cancelled'
  const answered = local ?? answerFromOutput(view?.output)
  const waiting = status === 'running' && !answered
  // Önerilen seçenek ilk sırada (model işaretlemediyse ilk seçenek)
  const opts = [...args.options].sort((a, b) => Number(!!b.recommended) - Number(!!a.recommended))
  const send = async (text: string): Promise<void> => {
    if (!text.trim() || sending) return
    setSending(text)
    const ok = await answerFn(callRef.id, text.trim())
    if (!ok) setSending(null)
  }

  return (
    <div data-testid="question-card" data-status={waiting ? 'waiting' : answered ? 'answered' : 'closed'} className={cn('cp-fade-in rounded-xl border bg-panel px-4 py-3.5', waiting ? 'border-accent/40 shadow-[0_0_0_1px_rgba(45,212,191,0.10)]' : 'border-border')}>
      {args.header && <span className="mb-1.5 inline-block rounded border border-border bg-panel-2 px-1.5 py-px text-[10.5px] font-medium uppercase tracking-wide text-subtle">{args.header}</span>}
      {args.context && <p className="mb-2 text-[13px] leading-relaxed text-muted">{args.context}</p>}
      <p className="text-[14px] font-semibold leading-snug text-fg">{args.question}</p>
      {answered ? (
        <p data-testid="question-answer" className="mt-1.5 text-[13.5px] text-muted">
          {answered}
        </p>
      ) : !waiting ? (
        <p className="mt-1.5 text-[12.5px] text-subtle">{t('chat1.AgentProgress.unanswered')}</p>
      ) : (
        <div className="mt-3 flex flex-col gap-1.5">
          {opts.map((o, i) => (
            <button
              key={o.label}
              data-testid="question-option"
              disabled={!!sending}
              onClick={() => void send(o.label)}
              className={cn(
                'cp-slide-in group flex w-full items-start gap-2.5 rounded-lg border px-3 py-2 text-left transition-colors disabled:opacity-60',
                i === 0 ? 'border-accent/50 bg-accent/10 hover:bg-accent/15' : 'border-border bg-panel-2 hover:bg-hover'
              )}
              style={{ animationDelay: `${i * 50}ms` }}
            >
              <span className={cn('mt-px flex size-5 shrink-0 items-center justify-center rounded text-[11px] font-semibold', i === 0 ? 'bg-accent text-bg' : 'bg-elevated text-muted')}>{i + 1}</span>
              <span className="min-w-0">
                <span className="block text-[13.5px] font-medium text-fg">
                  {o.label}
                  {i === 0 && <span className="ml-1.5 text-[11px] font-normal text-accent">{t('chat1.AgentProgress.recommended')}</span>}
                </span>
                {o.description && <span className="block text-[12px] leading-snug text-muted">{o.description}</span>}
              </span>
              {sending === o.label && <span className="ml-auto mt-0.5 block size-3.5 shrink-0 animate-spin rounded-full border-2 border-accent/25 border-t-accent" />}
            </button>
          ))}
          {otherOpen ? (
            <form
              className="flex items-center gap-2 rounded-lg border border-border bg-panel-2 px-3 py-1.5"
              onSubmit={(e) => {
                e.preventDefault()
                void send(other)
              }}
            >
              <input
                ref={inputRef}
                data-testid="question-other-input"
                value={other}
                onChange={(e) => setOther(e.target.value)}
                maxLength={2000}
                placeholder={t('chat1.AgentProgress.answerPlaceholder')}
                className="min-w-0 flex-1 bg-transparent text-[13.5px] outline-none placeholder:text-subtle"
              />
              <button type="submit" disabled={!other.trim() || !!sending} className="flex items-center gap-1 rounded px-2 py-1 text-[12px] text-accent disabled:opacity-40" title={t('chat1.AgentProgress.send')}>
                <CornerDownLeft className="size-3.5" /> {t('chat1.AgentProgress.send')}
              </button>
            </form>
          ) : (
            <button data-testid="question-other" onClick={() => setOtherOpen(true)} className="w-fit rounded px-1 py-0.5 text-[12.5px] text-muted hover:text-fg">
              {t('chat1.AgentProgress.other')}
            </button>
          )}
        </div>
      )}
    </div>
  )
}
