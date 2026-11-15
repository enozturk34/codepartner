import { CheckCircle2, Circle, CircleDot, FileMinus, FilePen, FilePlus, FileSymlink, X } from 'lucide-react'
import type { FileChange, ToolCallView } from '@shared/types'
import { selectActiveSession, useApp } from '../../stores/app'
import { useChat } from '../../stores/chat'
import { useEditor } from '../../stores/editor'
import { cn, relativeTime } from '../../lib/utils'
import { Button } from '../ui/button'

const TABS = [
  { id: 'plan', label: 'Görev adımları' },
  { id: 'changes', label: 'Değişiklikler' },
  { id: 'tools', label: 'Araçlar' }
] as const

export function RightPanel() {
  const { rightTab, setRightTab, toggleRight } = useEditor()
  const session = useApp(selectActiveSession)
  const plan = useChat((s) => (session ? s.plans[session.id] : undefined)) ?? []
  const changes = useChat((s) => (session ? s.changes[session.id] : undefined)) ?? []
  const tools = useChat((s) => (session ? s.tools[session.id] : undefined))
  const stream = useChat((s) => (session ? s.streams[session.id] : undefined))
  const toolList = tools ? Object.values(tools) : []

  return (
    <aside className="flex w-[320px] shrink-0 flex-col border-l border-border bg-panel" data-testid="right-panel">
      <div className="flex h-9 shrink-0 items-center gap-0.5 border-b border-border px-1.5">
        {TABS.map((t) => (
          <button
            key={t.id}
            onClick={() => setRightTab(t.id)}
            className={cn('rounded-md px-2 py-1 text-[12px]', rightTab === t.id ? 'bg-elevated text-fg' : 'text-muted hover:text-fg')}
          >
            {t.label}
            {t.id === 'changes' && changes.length > 0 && <span className="ml-1 text-subtle">{changes.length}</span>}
          </button>
        ))}
        <div className="flex-1" />
        <Button variant="ghost" size="icon-sm" onClick={() => toggleRight(false)} title="Paneli kapat">
          <X />
        </Button>
      </div>

      {stream && (
        <div className="border-b border-border px-3 py-2 text-[11.5px] text-muted">
          Ajan durumu:{' '}
          <span className="text-fg">
            {stream.state === 'paused' ? 'Duraklatıldı' : stream.state === 'awaiting_approval' ? 'Onay bekliyor' : 'Çalışıyor'}
          </span>
          {stream.maxSteps > 0 && ` · adım ${stream.step}/${stream.maxSteps}`}
        </div>
      )}

      <div className="min-h-0 flex-1 overflow-y-auto p-2">
        {!session && <Empty text="Açık oturum yok." />}
        {session && rightTab === 'plan' && <PlanList steps={plan} />}
        {session && rightTab === 'changes' && <ChangeList changes={changes} />}
        {session && rightTab === 'tools' && <ToolList tools={toolList} />}
      </div>
    </aside>
  )
}

function Empty({ text }: { text: string }) {
  return <p className="px-2 py-3 text-[12px] text-subtle">{text}</p>
}

function PlanList({ steps }: { steps: { title: string; status: string }[] }) {
  if (!steps.length) return <Empty text="Ajan bu oturumda henüz bir plan oluşturmadı. Çok adımlı görevlerde plan burada görünür." />
  return (
    <ol className="flex flex-col gap-1">
      {steps.map((s, i) => (
        <li key={i} className="flex items-start gap-2 rounded-md px-2 py-1.5 text-[12.5px]">
          {s.status === 'done' ? (
            <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-ok" />
          ) : s.status === 'in_progress' ? (
            <CircleDot className="mt-0.5 size-4 shrink-0 text-accent" />
          ) : (
            <Circle className="mt-0.5 size-4 shrink-0 text-subtle" />
          )}
          <span className={cn(s.status === 'done' && 'text-muted line-through decoration-subtle')}>{s.title}</span>
        </li>
      ))}
    </ol>
  )
}

const OP_ICON = { create: FilePlus, modify: FilePen, delete: FileMinus, rename: FileSymlink }

function ChangeList({ changes }: { changes: FileChange[] }) {
  const openChange = useEditor((s) => s.openChange)
  if (!changes.length) return <Empty text="Bu oturumda dosya değişikliği yok." />
  return (
    <div className="flex flex-col gap-px">
      {[...changes].reverse().map((c) => {
        const Icon = OP_ICON[c.op]
        return (
          <button key={c.id} onClick={() => void openChange(c.id)} className="flex items-center gap-2 rounded-md px-2 py-1.5 text-left text-[12.5px] hover:bg-hover" title="Diff'i editörde aç">
            <Icon className={cn('size-4 shrink-0', c.op === 'create' ? 'text-ok' : c.op === 'delete' ? 'text-danger' : 'text-accent')} />
            <span className="min-w-0 flex-1 truncate font-mono text-[12px]">{c.op === 'rename' ? `${c.path} → ${c.newPath}` : c.path}</span>
            {c.op !== 'rename' && (
              <span className="shrink-0 font-mono text-[11px]">
                <span className="text-ok">+{c.additions}</span> <span className="text-danger">−{c.deletions}</span>
              </span>
            )}
            <span className="shrink-0 text-[10.5px] text-subtle">{relativeTime(c.createdAt)}</span>
          </button>
        )
      })}
    </div>
  )
}

function ToolList({ tools }: { tools: ToolCallView[] }) {
  if (!tools.length) return <Empty text="Bu oturumda henüz araç kullanılmadı." />
  const cls: Record<ToolCallView['status'], string> = {
    pending_approval: 'text-warning',
    running: 'text-accent',
    done: 'text-ok',
    error: 'text-danger',
    denied: 'text-danger',
    cancelled: 'text-subtle'
  }
  return (
    <div className="flex flex-col gap-px">
      {[...tools].reverse().map((t) => (
        <div key={t.id} className="flex items-center gap-2 rounded-md px-2 py-1.5 text-[12px]">
          <span className={cn('size-1.5 shrink-0 rounded-full bg-current', cls[t.status])} />
          <span className="min-w-0 flex-1 truncate font-mono" title={t.summary}>
            {t.summary}
          </span>
          {t.durationMs !== undefined && <span className="shrink-0 text-[10.5px] text-subtle">{(t.durationMs / 1000).toFixed(1)} sn</span>}
        </div>
      ))}
    </div>
  )
}
