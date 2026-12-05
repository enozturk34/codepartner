import { useEffect, useMemo, useRef, useState } from 'react'
import {
  Ban,
  Bot,
  Brain,
  MessagesSquare,
  Plug,
  Camera,
  Globe,
  Monitor,
  MousePointerClick,
  Check,
  CheckCheck,
  ChevronRight,
  CircleAlert,
  CircleSlash,
  Clock,
  FileCode2,
  FilePen,
  FileSearch,
  FolderCheck,
  GitBranch,
  ListTodo,
  Loader2,
  ShieldAlert,
  SquareTerminal,
  Trash2,
  X
} from 'lucide-react'
import type { Message, SubagentRole, ToolCallRef, ToolCallView } from '@shared/types'
import { call } from '../../lib/api'
import { useChat } from '../../stores/chat'
import { useEditor } from '../../stores/editor'
import { useComputer } from '../../stores/computer'
import { cn } from '../../lib/utils'
import { useT, type MessageKey } from '../../lib/i18n'
import { Button } from '../ui/button'
import { ChangeDiff } from './DiffView'

/** Araç çıktısındaki ekran görüntüsü önizlemesi (tıklayınca tam boyut) */
function Screenshot({ id }: { id: string }) {
  const t = useT()
  const image = useComputer((s) => s.image)
  const [src, setSrc] = useState<string | null>(null)
  const [big, setBig] = useState(false)
  useEffect(() => {
    let alive = true
    void image(id).then((u) => alive && setSrc(u))
    return () => {
      alive = false
    }
  }, [id, image])
  if (!src) return <div className="text-[11px] text-subtle">{t('chat2.ToolCallCard.screenshotLoading')}</div>
  return (
    <>
      <img
        src={src}
        alt={t('chat2.ToolCallCard.screenshotAlt')}
        data-testid="tool-screenshot"
        onClick={() => setBig(true)}
        className="max-h-56 cursor-zoom-in rounded border border-border object-contain"
      />
      {big && (
        <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/80 p-6" onClick={() => setBig(false)}>
          <img src={src} alt={t('chat2.ToolCallCard.screenshotFullAlt')} className="max-h-full max-w-full rounded border border-border" />
        </div>
      )}
    </>
  )
}

const ROLE_KEY: Record<SubagentRole, MessageKey> = {
  research: 'chat2.ToolCallCard.role.research',
  code: 'chat2.ToolCallCard.role.code',
  test: 'chat2.ToolCallCard.role.test',
  review: 'chat2.ToolCallCard.role.review',
  creative: 'chat2.ToolCallCard.role.creative'
}

/** Alt ajanın yaptığı araç çağrıları (onay kartları dahil) ve alt ajan konuşması */
function SubagentBody({ view }: { view: ToolCallView }) {
  const t = useT()
  // Seçici kararlı referans döndürmeli (yeni dizi döndürmek sonsuz yeniden çizime yol açar)
  const toolsMap = useChat((s) => s.tools[view.sessionId])
  const children = useMemo(() => Object.values(toolsMap ?? {}).filter((x) => x.parentToolCallId === view.id), [toolsMap, view.id])
  const [transcript, setTranscript] = useState<Message[] | null>(null)
  const active = view.status === 'running' || view.status === 'pending_approval'
  const pendingChild = children.some((c) => c.status === 'pending_approval')
  const [open, setOpen] = useState(false)
  const showChildren = open || active || pendingChild
  return (
    <div className="border-t border-border px-3 py-2" data-testid="subagent-body">
      <button className="flex items-center gap-1 text-[11.5px] text-subtle hover:text-muted" onClick={() => setOpen(!open)}>
        <ChevronRight className={cn('size-3 transition-transform', showChildren && 'rotate-90')} />
        {t(active ? 'chat2.ToolCallCard.toolCallsRunning' : 'chat2.ToolCallCard.toolCalls', { n: children.length })}
      </button>
      {showChildren && children.length > 0 && (
        <div className="mt-1.5 flex flex-col gap-1 border-l-2 border-accent/30 pl-2.5">
          {children.map((c) => (
            <ToolCallCard key={c.id} callRef={{ id: c.id, name: c.name, args: typeof c.args === 'string' ? c.args : JSON.stringify(c.args) }} view={c} />
          ))}
        </div>
      )}
      {view.childSessionId && !active && (
        <div className="mt-1.5">
          {transcript === null ? (
            <Button size="sm" variant="ghost" onClick={() => void call('messages:list', { sessionId: view.childSessionId! }).then(setTranscript).catch(() => setTranscript([]))}>
              <MessagesSquare /> {t('chat2.ToolCallCard.showTranscript')}
            </Button>
          ) : (
            <div className="selectable max-h-72 space-y-1.5 overflow-y-auto rounded border border-border bg-[#0a0c0f] p-2 text-[11.5px]">
              {transcript
                .filter((m) => m.role === 'user' || (m.role === 'assistant' && m.content.trim()))
                .map((m) => (
                  <div key={m.id}>
                    <span className="font-semibold text-muted">{m.role === 'user' ? t('chat2.ToolCallCard.task') : t('chat2.ToolCallCard.subagent')}:</span>{' '}
                    <span className="whitespace-pre-wrap text-muted">{m.content.slice(0, 2000)}</span>
                  </div>
                ))}
            </div>
          )}
        </div>
      )}
    </div>
  )
}

function iconFor(name: string) {
  if (name === 'update_plan') return ListTodo
  if (name === 'spawn_subagent') return Bot
  if (name === 'memory_save') return Brain
  if (name.startsWith('mcp__')) return Plug
  if (name.startsWith('browser_') || name === 'open_url') return Globe
  if (name === 'desktop_screenshot' || name === 'browser_screenshot') return Camera
  if (name.startsWith('desktop_')) return name === 'desktop_click' ? MousePointerClick : Monitor
  if (name.startsWith('git_')) return GitBranch
  if (name === 'delete_file') return Trash2
  if (['run_command', 'start_terminal_session', 'read_terminal_output', 'send_terminal_input', 'stop_process', 'list_processes'].includes(name)) return SquareTerminal
  if (['create_file', 'write_file', 'edit_file', 'apply_patch', 'rename_file', 'move_file', 'create_directory'].includes(name)) return FilePen
  if (['search_files', 'search_in_files'].includes(name)) return FileSearch
  return FileCode2
}

const STATUS: Record<ToolCallView['status'], { label: MessageKey; cls: string }> = {
  pending_approval: { label: 'chat2.ToolCallCard.status.pending_approval', cls: 'text-warning' },
  running: { label: 'chat2.ToolCallCard.status.running', cls: 'text-accent' },
  done: { label: 'chat2.ToolCallCard.status.done', cls: 'text-ok' },
  error: { label: 'chat2.ToolCallCard.status.error', cls: 'text-danger' },
  denied: { label: 'chat2.ToolCallCard.status.denied', cls: 'text-danger' },
  cancelled: { label: 'chat2.ToolCallCard.status.cancelled', cls: 'text-subtle' }
}

function StatusIcon({ status }: { status: ToolCallView['status'] }) {
  const cls = 'size-3.5'
  switch (status) {
    case 'running':
      return <Loader2 className={cn(cls, 'animate-spin text-accent')} />
    case 'pending_approval':
      return <ShieldAlert className={cn(cls, 'text-warning')} />
    case 'done':
      return <Check className={cn(cls, 'text-ok')} />
    case 'error':
      return <CircleAlert className={cn(cls, 'text-danger')} />
    case 'denied':
      return <Ban className={cn(cls, 'text-danger')} />
    case 'cancelled':
      return <CircleSlash className={cn(cls, 'text-subtle')} />
  }
}

/** main tarafındaki commandPrefix ile aynı kural (yalnızca etiket için) */
function commandPrefixOf(command: string): string {
  const words = command.trim().split(/\s+/)
  const second = words[1]
  return second && !second.startsWith('-') && /^[\w:.@/-]+$/.test(second) ? `${words[0]} ${second}` : (words[0] ?? '')
}

function argsPreview(args: unknown): string {
  if (typeof args === 'string') return args
  try {
    return JSON.stringify(args, null, 2)
  } catch {
    return String(args)
  }
}

/** Çalışan komutun canlı çıktısı (son satırlar; alta kayar) */
function LiveOutput({ text }: { text: string }) {
  const ref = useRef<HTMLPreElement>(null)
  useEffect(() => {
    if (ref.current) ref.current.scrollTop = ref.current.scrollHeight
  }, [text])
  const lines = text.replace(/\r\n?/g, '\n').split('\n').slice(-200).join('\n')
  return (
    <pre ref={ref} data-testid="tool-live-output" className="selectable max-h-48 overflow-y-auto whitespace-pre-wrap break-all border-t border-border bg-bg/60 px-3 py-2 font-mono text-[11.5px] leading-snug text-muted">
      {lines}
    </pre>
  )
}

export function ToolCallCard({ callRef, view }: { callRef: ToolCallRef; view?: ToolCallView }) {
  const t = useT()
  const approve = useChat((s) => s.approve)
  const openChange = useEditor((s) => s.openChange)
  const status = view?.status ?? 'cancelled'
  const pending = status === 'pending_approval'
  const isFileEdit = !!view?.fileChangeId || !!view?.diff
  const [open, setOpen] = useState(false)
  const Icon = iconFor(callRef.name)
  const st = STATUS[status]
  const showDetails = open || pending
  const command = typeof view?.args === 'object' && view.args && 'command' in view.args ? String((view.args as { command: unknown }).command) : null

  return (
    <div
      className={cn('overflow-hidden rounded-lg border bg-panel', pending ? 'border-warning/50 shadow-[0_0_0_1px_rgba(251,191,36,0.15)]' : 'border-border')}
      data-testid="tool-card"
      data-status={status}
    >
      <button className="flex w-full items-center gap-2 px-3 py-2 text-left hover:bg-hover/50" onClick={() => setOpen(!open)}>
        <ChevronRight className={cn('size-3.5 shrink-0 text-subtle transition-transform', showDetails && 'rotate-90')} />
        <Icon className="size-4 shrink-0 text-muted" />
        {view?.agentRole && !view.parentToolCallId && (
          <span className="shrink-0 rounded border border-accent/30 bg-accent/10 px-1.5 text-[10.5px] font-medium text-accent">{t(ROLE_KEY[view.agentRole])}</span>
        )}
        <span className="min-w-0 flex-1 truncate font-mono text-[12.5px]">{view?.summary ?? callRef.name}</span>
        {view?.durationMs !== undefined && status !== 'pending_approval' && (
          <span className="flex shrink-0 items-center gap-1 text-[11px] text-subtle">
            <Clock className="size-3" /> {t('chat2.ToolCallCard.seconds', { s: (view.durationMs / 1000).toFixed(1) })}
          </span>
        )}
        <span className={cn('flex shrink-0 items-center gap-1 text-[11px] font-medium', st.cls)}>
          <StatusIcon status={status} /> {t(st.label)}
        </span>
      </button>

      {callRef.name === 'spawn_subagent' && view && <SubagentBody view={view} />}

      {!!view?.attachments?.length && (
        <div className="flex flex-wrap gap-2 border-t border-border px-3 py-2">
          {view.attachments.map((id) => (
            <Screenshot key={id} id={id} />
          ))}
        </div>
      )}

      {pending && view && (
        <div className="border-t border-warning/30 bg-warning/5 px-3 py-2.5">
          <div className="mb-2 text-[12.5px]">
            <span className="font-medium text-warning">{t('chat2.ToolCallCard.approvalNeeded')}</span> <span className="text-muted">{view.reason}</span>
          </div>
          {/* Denetim run-1: onaylanacak nesnenin TAMAMI gösterilir (yalnızca özet değil) */}
          {command ? (
            <pre className="selectable mb-2 max-h-80 overflow-auto whitespace-pre-wrap break-all rounded border border-border bg-[#0a0c0f] px-2.5 py-1.5 font-mono text-[12px]">{command}</pre>
          ) : (
            <pre data-testid="tool-approval-args" className="selectable mb-2 max-h-80 overflow-auto whitespace-pre-wrap break-all rounded border border-border bg-[#0a0c0f] px-2.5 py-1.5 font-mono text-[11.5px] text-muted">
              {argsPreview(view.args ?? callRef.args)}
            </pre>
          )}
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="primary" onClick={() => void approve(view.id, 'allow')}>
              <Check /> {t('chat2.ToolCallCard.approve')}
            </Button>
            <Button size="sm" variant="secondary" onClick={() => void approve(view.id, 'allow_session')} title={t('chat2.ToolCallCard.allowSessionTitle', { name: view.name })}>
              <CheckCheck /> {t('chat2.ToolCallCard.allowSession')}
            </Button>
            <Button
              size="sm"
              variant="secondary"
              onClick={() => void approve(view.id, 'allow_project')}
              title={
                command
                  ? t('chat2.ToolCallCard.allowProjectCmdTitle', { prefix: commandPrefixOf(command) })
                  : t('chat2.ToolCallCard.allowProjectToolTitle', { name: view.name })
              }
            >
              <FolderCheck /> {command ? t('chat2.ToolCallCard.allowProjectCmd', { prefix: commandPrefixOf(command) }) : t('chat2.ToolCallCard.allowProject')}
            </Button>
            <Button size="sm" variant="danger" onClick={() => void approve(view.id, 'deny')}>
              <X /> {t('chat2.ToolCallCard.deny')}
            </Button>
          </div>
        </div>
      )}

      {status === 'running' && view?.liveOutput && <LiveOutput text={view.liveOutput} />}

      {showDetails && (
        <div className="space-y-2 border-t border-border px-3 py-2.5">
          {view?.approvedBy && !pending && (
            <div className="text-[11px] text-subtle">
              {view.approvedBy === 'kullanıcı' ? t('chat2.ToolCallCard.approvedByUser') : t('chat2.ToolCallCard.approvedAuto', { by: view.approvedBy })}
            </div>
          )}
          {!pending && (
            <details className="text-[12px]">
              <summary className="cursor-pointer text-subtle hover:text-muted">{t('chat2.ToolCallCard.params')}</summary>
              <pre className="selectable mt-1 max-h-60 overflow-auto rounded border border-border bg-[#0a0c0f] p-2 font-mono text-[11.5px] text-muted">
                {argsPreview(view?.args ?? callRef.args)}
              </pre>
            </details>
          )}
          {isFileEdit && status === 'done' && (
            <>
              <ChangeDiff diff={view?.diff} fileChangeId={view?.fileChangeId} />
              {view?.fileChangeId && (
                <Button size="sm" variant="ghost" onClick={() => void openChange(view.fileChangeId!)}>
                  <FileCode2 /> {t('chat2.ToolCallCard.openDiff')}
                </Button>
              )}
            </>
          )}
          {view?.output && !(isFileEdit && status === 'done') && (
            <pre
              className={cn(
                'selectable max-h-80 overflow-auto whitespace-pre-wrap break-all rounded border border-border bg-[#0a0c0f] p-2 font-mono text-[11.5px] leading-relaxed',
                view.isError ? 'text-[#fecaca]' : 'text-muted'
              )}
            >
              {view.output}
            </pre>
          )}
        </div>
      )}
    </div>
  )
}
