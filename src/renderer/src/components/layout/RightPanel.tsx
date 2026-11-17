import { useEffect, useState } from 'react'
import { Camera, CheckCircle2, Circle, CircleDot, FileMinus, FilePen, FilePlus, FileSymlink, History, Undo2, X } from 'lucide-react'
import type { Checkpoint, FileChange, ToolCallView } from '@shared/types'
import { selectActiveProject, selectActiveSession, useApp } from '../../stores/app'
import { ConfirmDialog } from '../ui/primitives'
import { useChat } from '../../stores/chat'
import { useEditor } from '../../stores/editor'
import { cn, relativeTime } from '../../lib/utils'
import { Button } from '../ui/button'
import { UsagePanel } from '../usage/UsagePanel'

const TABS = [
  { id: 'plan', label: 'Plan' },
  { id: 'changes', label: 'Değişiklikler' },
  { id: 'tools', label: 'Araçlar' },
  { id: 'checkpoints', label: 'Checkpoint' },
  { id: 'usage', label: 'Kullanım' }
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
            data-testid={`right-tab-${t.id}`}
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
        {!session && rightTab !== 'checkpoints' && <Empty text="Açık oturum yok." />}
        {session && rightTab === 'plan' && <PlanList steps={plan} />}
        {session && rightTab === 'changes' && <ChangeList sessionId={session.id} changes={changes} busy={!!stream} />}
        {session && rightTab === 'tools' && <ToolList tools={toolList} />}
        {rightTab === 'checkpoints' && <CheckpointList busy={!!stream} />}
        {session && rightTab === 'usage' && <UsagePanel sessionId={session.id} />}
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

function ChangeList({ sessionId, changes, busy }: { sessionId: string; changes: FileChange[]; busy: boolean }) {
  const openChange = useEditor((s) => s.openChange)
  const revert = useChat((s) => s.revert)
  const revertAll = useChat((s) => s.revertAll)
  const [conflict, setConflict] = useState<FileChange | null>(null)
  const [confirmAll, setConfirmAll] = useState(false)
  if (!changes.length) return <Empty text="Bu oturumda dosya değişikliği yok." />
  const pending = changes.filter((c) => !c.revertedAt && c.revertible)
  return (
    <div className="flex flex-col gap-px">
      <div className="mb-1 flex items-center justify-between px-2 text-[11px] text-subtle">
        <span>{changes.length} değişiklik · yeniden eskiye</span>
        <Button size="sm" variant="ghost" disabled={busy || !pending.length} onClick={() => setConfirmAll(true)} title={busy ? 'Ajan çalışırken geri alınamaz' : undefined}>
          <Undo2 /> Tümünü geri al
        </Button>
      </div>
      {[...changes].reverse().map((c) => {
        const Icon = OP_ICON[c.op]
        const reverted = !!c.revertedAt
        return (
          <div key={c.id} className={cn('group flex items-center gap-2 rounded-md px-2 py-1.5 text-[12.5px] hover:bg-hover', reverted && 'opacity-50')} data-testid="change-row">
            <button className="flex min-w-0 flex-1 items-center gap-2 text-left" onClick={() => void openChange(c.id)} title="Diff'i editörde aç">
              <Icon className={cn('size-4 shrink-0', c.op === 'create' ? 'text-ok' : c.op === 'delete' ? 'text-danger' : 'text-accent')} />
              <span className={cn('min-w-0 flex-1 truncate font-mono text-[12px]', reverted && 'line-through')}>{c.op === 'rename' ? `${c.path} → ${c.newPath}` : c.path}</span>
              {c.op !== 'rename' && (
                <span className="shrink-0 font-mono text-[11px]">
                  <span className="text-ok">+{c.additions}</span> <span className="text-danger">−{c.deletions}</span>
                </span>
              )}
            </button>
            {reverted ? (
              <span className="shrink-0 text-[10.5px] text-subtle">geri alındı</span>
            ) : c.revertible ? (
              <button
                className="shrink-0 rounded p-0.5 text-subtle hover:bg-elevated hover:text-fg disabled:opacity-40"
                disabled={busy}
                title="Bu değişikliği geri al"
                aria-label={`Geri al: ${c.path}`}
                onClick={async () => {
                  if ((await revert(sessionId, c.id)) === 'conflict') setConflict(c)
                }}
              >
                <Undo2 className="size-3.5" />
              </button>
            ) : (
              <span className="shrink-0 text-[10.5px] text-subtle" title="Önceki hali kaydedilmedi">—</span>
            )}
            <span className="w-14 shrink-0 text-right text-[10.5px] text-subtle">{relativeTime(c.createdAt)}</span>
          </div>
        )
      })}
      <ConfirmDialog
        open={!!conflict}
        onOpenChange={(v) => !v && setConflict(null)}
        title="Dosya sonradan değiştirilmiş"
        description={`${conflict?.path ?? ''} bu değişiklikten sonra tekrar değiştirilmiş. Yine de geri alınırsa sonraki değişiklikler kaybolur.`}
        confirmLabel="Yine de geri al"
        danger
        onConfirm={() => conflict && void revert(sessionId, conflict.id, true)}
      />
      <ConfirmDialog
        open={confirmAll}
        onOpenChange={setConfirmAll}
        title="Oturumdaki tüm değişiklikler geri alınsın mı?"
        description={`${pending.length} değişiklik yeniden eskiye geri alınacak. Sonradan değiştirilmiş dosyalar atlanır.`}
        confirmLabel="Tümünü geri al"
        danger
        onConfirm={() => void revertAll(sessionId)}
      />
    </div>
  )
}

function CheckpointList({ busy }: { busy: boolean }) {
  const project = useApp(selectActiveProject)
  const list = useChat((s) => (project ? s.checkpoints[project.id] : undefined))
  const { loadCheckpoints, createCheckpoint, restoreCheckpoint } = useChat()
  const [restore, setRestore] = useState<Checkpoint | null>(null)
  useEffect(() => {
    if (project && !list) void loadCheckpoints(project.id)
  }, [project?.id]) // eslint-disable-line react-hooks/exhaustive-deps
  if (!project) return <Empty text="Açık proje yok." />
  return (
    <div className="flex flex-col gap-px">
      <div className="mb-1 flex items-center justify-between px-2 text-[11px] text-subtle">
        <span>Git anlık görüntüleri</span>
        <Button size="sm" variant="ghost" onClick={() => void createCheckpoint(project.id)}>
          <Camera /> Oluştur
        </Button>
      </div>
      {!list?.length && (
        <Empty text={`Henüz checkpoint yok. ${project.settings.autoCheckpoint ? 'Ajan bir görevde ilk değişikliği yapmadan önce otomatik oluşturur (proje bir Git deposuysa).' : 'Otomatik checkpoint proje ayarlarında kapalı.'}`} />
      )}
      {list?.map((c) => (
        <div key={c.id} className="group flex items-center gap-2 rounded-md px-2 py-1.5 text-[12px] hover:bg-hover">
          <History className="size-4 shrink-0 text-subtle" />
          <div className="min-w-0 flex-1">
            <div className="truncate">{c.label}</div>
            <div className="font-mono text-[10.5px] text-subtle">
              {c.ref.slice(0, 10)} · {relativeTime(c.createdAt)}
            </div>
          </div>
          <Button size="sm" variant="ghost" disabled={busy} onClick={() => setRestore(c)} title="İzlenen dosyaları bu ana döndür">
            Geri yükle
          </Button>
        </div>
      ))}
      <ConfirmDialog
        open={!!restore}
        onOpenChange={(v) => !v && setRestore(null)}
        title="Checkpoint geri yüklensin mi?"
        description={`Git tarafından izlenen dosyalar "${restore?.label ?? ''}" anındaki haline döner. Öncesinde mevcut durum için otomatik bir checkpoint alınır. İzlenmeyen yeni dosyalar etkilenmez (onları Değişiklikler sekmesinden geri alabilirsiniz).`}
        confirmLabel="Geri yükle"
        danger
        onConfirm={() => restore && void restoreCheckpoint(project.id, restore.id)}
      />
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
