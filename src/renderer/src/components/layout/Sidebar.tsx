import { useState } from 'react'
import {
  Archive,
  ArchiveRestore,
  GitBranch,
  FolderOpen,
  FolderPlus,
  MessageSquare,
  MoreHorizontal,
  Pencil,
  Pin,
  PinOff,
  Plus,
  Settings,
  Bot,
  Gauge,
  MemoryStick,
  Trash2,
  X,
  ChevronDown,
  ExternalLink
} from 'lucide-react'
import type { Project, Session } from '@shared/types'
import { selectActiveProject, useApp } from '../../stores/app'
import { useChat } from '../../stores/chat'
import { cn, relativeTime } from '../../lib/utils'
import { Button } from '../ui/button'
import { ConfirmDialog, Dialog, Input, Menu, MenuContent, MenuItem, MenuLabel, MenuSeparator, MenuTrigger } from '../ui/primitives'
import { groupSessions, type SessionItem } from '@shared/session-order'
import { Logo } from './Logo'

export function Sidebar() {
  const app = useApp()
  const project = useApp(selectActiveProject)
  const pinned = app.projects.filter((p) => p.pinned)
  const groups = groupSessions(app.sessions)
  const [showArchive, setShowArchive] = useState(false)
  const row = (it: SessionItem) => <SessionRow key={it.session.id} item={it} active={it.session.id === app.activeSessionId} />

  return (
    <aside className="flex w-[264px] shrink-0 flex-col border-r border-border bg-panel">
      <div className="drag flex h-11 shrink-0 items-center gap-2 px-4">
        <Logo className="size-5" />
        <span className="text-[14px] font-semibold tracking-tight">CodePartner</span>
      </div>

      <div className="px-3 pb-2">
        <Button
          variant="primary"
          className="w-full justify-start"
          disabled={!project}
          onClick={() => void app.newSession()}
          title={project ? 'Yeni sohbet (Ctrl+N)' : 'Önce bir proje açın'}
        >
          <Plus /> Yeni sohbet
        </Button>
      </div>

      <div className="px-3 pb-3">
        <ProjectSwitcher />
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-2">
        {pinned.length > 0 && (
          <Section title="Sabitlenmiş projeler">
            {pinned.map((p) => (
              <ProjectRow key={p.id} project={p} active={p.id === app.activeProjectId} />
            ))}
          </Section>
        )}

        {project && groups.pinned.length > 0 && <Section title="Sabitlenmiş sohbetler">{groups.pinned.map(row)}</Section>}

        {project && (
          <Section title="Sohbetler">
            {groups.recent.length === 0 ? (
              <p className="px-2 py-1.5 text-xs text-subtle">{app.sessions.length ? 'Diğer sohbetler sabitlenmiş veya arşivde.' : 'Bu projede henüz sohbet yok.'}</p>
            ) : (
              groups.recent.map(row)
            )}
          </Section>
        )}

        {project && groups.archived.length > 0 && (
          <div className="mb-3">
            <button
              data-testid="archive-toggle"
              className="flex w-full items-center gap-1 px-2 pb-1 pt-1 text-[11px] font-semibold uppercase tracking-wider text-subtle hover:text-muted"
              onClick={() => setShowArchive(!showArchive)}
            >
              <ChevronDown className={cn('size-3.5 transition-transform', !showArchive && '-rotate-90')} /> Arşiv ({groups.archived.length})
            </button>
            {showArchive && <div className="flex flex-col gap-px">{groups.archived.map(row)}</div>}
          </div>
        )}
        <ForkDialog />
      </div>

      <div className="flex flex-col gap-px border-t border-border px-2 pt-2">
        <Button
          variant="ghost"
          data-testid="nav-agents"
          className={cn('w-full justify-start', app.view === 'agents' && 'bg-hover text-fg')}
          onClick={() => app.openView(app.view === 'agents' ? 'chat' : 'agents')}
          title="Ajan Yönetim Merkezi: ajanlar, token kullanımı, maliyet ve bütçeler"
        >
          <Bot /> Ajanlar
        </Button>
        <Button
          variant="ghost"
          data-testid="nav-performance"
          className={cn('w-full justify-start', app.view === 'performance' && 'bg-hover text-fg')}
          onClick={() => app.openView(app.view === 'performance' ? 'chat' : 'performance')}
          title="Model Performansı: gerçek görevlerden başarı, hız, maliyet ve kontrollü benchmark"
        >
          <Gauge /> Model Performansı
        </Button>
        <Button
          variant="ghost"
          data-testid="nav-resources"
          className={cn('w-full justify-start', app.view === 'resources' && 'bg-hover text-fg')}
          onClick={() => app.openView(app.view === 'resources' ? 'chat' : 'resources')}
          title="GPU ve sistem kaynakları: VRAM, sıcaklık, aktif modeller, iş kuyruğu"
        >
          <MemoryStick /> Kaynaklar
        </Button>
      </div>
      <div className="flex items-center gap-1 p-2">
        <Button
          variant="ghost"
          className={cn('flex-1 justify-start', app.view === 'settings' && 'bg-hover text-fg')}
          onClick={() => (app.view === 'settings' ? app.closeSettings() : app.openSettings())}
          title="Ayarlar (Ctrl+,)"
        >
          <Settings /> Ayarlar
        </Button>
        <Button variant="ghost" size="icon" onClick={() => void app.pickProject()} title="Proje klasörü aç">
          <FolderPlus />
        </Button>
      </div>
    </aside>
  )
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="mb-3">
      <div className="px-2 pb-1 pt-1 text-[11px] font-semibold uppercase tracking-wider text-subtle">{title}</div>
      <div className="flex flex-col gap-px">{children}</div>
    </div>
  )
}

function ProjectSwitcher() {
  const app = useApp()
  const project = useApp(selectActiveProject)
  const recent = app.projects.slice(0, 12)
  return (
    <Menu>
      <MenuTrigger asChild>
        <button className="flex w-full items-center gap-2 rounded-md border border-border bg-panel-2 px-2.5 py-2 text-left hover:border-border-strong">
          <FolderOpen className="size-4 shrink-0 text-accent" />
          <div className="min-w-0 flex-1">
            <div className="truncate text-[13px] font-medium">{project?.name ?? 'Proje seçilmedi'}</div>
            <div className="truncate text-[11px] text-subtle" title={project?.path}>
              {project?.path ?? 'Bir klasör açın'}
            </div>
          </div>
          <ChevronDown className="size-4 shrink-0 text-subtle" />
        </button>
      </MenuTrigger>
      <MenuContent className="w-[240px]">
        <MenuItem onSelect={() => void app.pickProject()}>
          <FolderPlus /> Proje klasörü aç…
        </MenuItem>
        {project && (
          <>
            <MenuItem onSelect={() => void app.revealProject(project.id)}>
              <ExternalLink /> Gezginde göster
            </MenuItem>
            <MenuItem onSelect={() => app.closeProject()}>
              <X /> Projeyi kapat
            </MenuItem>
          </>
        )}
        {recent.length > 0 && (
          <>
            <MenuSeparator />
            <MenuLabel>Son projeler</MenuLabel>
            {recent.map((p) => (
              <MenuItem key={p.id} onSelect={() => void app.openProject(p.id)}>
                {p.pinned ? <Pin className="text-accent" /> : <FolderOpen className="text-subtle" />}
                <span className="truncate">{p.name}</span>
              </MenuItem>
            ))}
          </>
        )}
      </MenuContent>
    </Menu>
  )
}

function ProjectRow({ project, active }: { project: Project; active: boolean }) {
  const app = useApp()
  const [confirm, setConfirm] = useState(false)
  return (
    <div
      className={cn(
        'group flex items-center gap-2 rounded-md px-2 py-1.5 text-[13px] hover:bg-hover',
        active ? 'bg-hover text-fg' : 'text-muted'
      )}
    >
      <button className="flex min-w-0 flex-1 items-center gap-2 text-left" onClick={() => void app.openProject(project.id)}>
        <FolderOpen className="size-4 shrink-0" />
        <span className="truncate">{project.name}</span>
      </button>
      <Menu>
        <MenuTrigger asChild>
          <button className="opacity-0 group-hover:opacity-100 data-[state=open]:opacity-100" aria-label="Proje işlemleri">
            <MoreHorizontal className="size-4" />
          </button>
        </MenuTrigger>
        <MenuContent align="end">
          <MenuItem onSelect={() => void app.setPinned(project.id, !project.pinned)}>
            {project.pinned ? <PinOff /> : <Pin />} {project.pinned ? 'Sabitlemeyi kaldır' : 'Sabitle'}
          </MenuItem>
          <MenuItem onSelect={() => void app.revealProject(project.id)}>
            <ExternalLink /> Gezginde göster
          </MenuItem>
          <MenuSeparator />
          <MenuItem danger onSelect={() => setConfirm(true)}>
            <Trash2 /> Listeden kaldır
          </MenuItem>
        </MenuContent>
      </Menu>
      <ConfirmDialog
        open={confirm}
        onOpenChange={setConfirm}
        title="Proje listeden kaldırılsın mı?"
        description={`"${project.name}" ve bu projeye ait sohbet geçmişi CodePartner'dan kaldırılır. Diskteki dosyalarınız silinmez.`}
        confirmLabel="Kaldır"
        danger
        onConfirm={() => void app.removeProject(project.id)}
      />
    </div>
  )
}

/** Dallandırma onayı: neyin kopyalandığı ve dosyaların ortak olduğu açıkça söylenir */
function ForkDialog() {
  const app = useApp()
  const req = app.pendingFork
  const src = req ? app.sessions.find((s) => s.id === req.sessionId) : null
  const name = src?.title ?? ''
  return (
    <Dialog
      open={!!req}
      onOpenChange={(v) => !v && void app.resolveFork(false)}
      title="Sohbet dallandırılsın mı?"
      description={req?.messageId ? `"${name}" sohbetinin bu mesaja kadar olan kısmı yeni bir sohbete kopyalanır.` : `"${name}" sohbetinin tüm mesajları yeni bir sohbete kopyalanır.`}
      footer={
        <>
          <Button variant="ghost" onClick={() => void app.resolveFork(false)}>
            Vazgeç
          </Button>
          <Button variant="primary" data-testid="fork-confirm" onClick={() => void app.resolveFork(true)}>
            <GitBranch /> Dallandır
          </Button>
        </>
      }
    >
      <ul data-testid="fork-dialog" className="list-disc space-y-1 pl-4 text-[12.5px] text-muted">
        <li>Mesajlar, araç çağrıları ve sonuçları, model ve izin modu kopyalanır. "İzinleri atla" modu devredilmez.</li>
        <li>Kullanım/maliyet kayıtları, ajan kayıtları ve checkpoint&apos;ler kopyalanmaz; maliyet iki kez sayılmaz.</li>
        <li className="text-warning">Diskteki dosyalar dallanmaz: iki sohbet aynı proje klasöründe çalışır. Daldaki ajanın dosya değişiklikleri asıl sohbeti de etkiler.</li>
      </ul>
    </Dialog>
  )
}

function SessionRow({ item, active }: { item: SessionItem; active: boolean }) {
  const { session, depth, sourceTitle } = item
  const app = useApp()
  const streaming = useChat((s) => !!s.streams[session.id])
  const [editing, setEditing] = useState(false)
  const [title, setTitle] = useState(session.title)
  const [confirm, setConfirm] = useState(false)

  if (editing) {
    return (
      <form
        className="px-1 py-0.5"
        onSubmit={(e) => {
          e.preventDefault()
          if (title.trim()) void app.renameSession(session.id, title.trim())
          setEditing(false)
        }}
      >
        <Input
          autoFocus
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          onBlur={() => setEditing(false)}
          onKeyDown={(e) => e.key === 'Escape' && setEditing(false)}
          maxLength={200}
        />
      </form>
    )
  }

  return (
    <div
      data-testid="session-row"
      data-session-id={session.id}
      data-fork={session.forkedFromSessionId ? 'true' : 'false'}
      data-depth={depth}
      data-pinned={session.pinnedAt ? 'true' : 'false'}
      data-archived={session.archivedAt ? 'true' : 'false'}
      title={sourceTitle ? `Dal: ${sourceTitle}` : undefined}
      className={cn(
        'group flex items-center gap-2 rounded-md px-2 py-1.5 text-[13px] hover:bg-hover',
        depth === 1 && 'ml-4',
        active ? 'bg-hover text-fg' : 'text-muted'
      )}
    >
      <button className="flex min-w-0 flex-1 items-center gap-2 text-left" onClick={() => app.selectSession(session.id)}>
        {streaming ? (
          <span className="cp-dot mx-[5px] size-1.5 shrink-0 rounded-full bg-accent" />
        ) : session.forkedFromSessionId ? (
          <GitBranch className="size-4 shrink-0" />
        ) : session.pinnedAt ? (
          <Pin className="size-4 shrink-0" />
        ) : (
          <MessageSquare className="size-4 shrink-0" />
        )}
        <span className="min-w-0 flex-1 truncate">{session.title}</span>
        <span className="shrink-0 text-[11px] text-subtle group-hover:hidden">{relativeTime(session.updatedAt)}</span>
      </button>
      <Menu>
        <MenuTrigger asChild>
          <button className="hidden group-hover:block data-[state=open]:block" aria-label="Sohbet işlemleri" data-testid="session-menu">
            <MoreHorizontal className="size-4" />
          </button>
        </MenuTrigger>
        <MenuContent align="end">
          {!session.archivedAt && (
            <MenuItem onSelect={() => void app.setSessionPinned(session.id, !session.pinnedAt)}>
              {session.pinnedAt ? <PinOff /> : <Pin />} {session.pinnedAt ? 'Sabitlemeyi kaldır' : 'Sabitle'}
            </MenuItem>
          )}
          <MenuItem
            onSelect={() => {
              setTitle(session.title)
              setEditing(true)
            }}
          >
            <Pencil /> Yeniden adlandır
          </MenuItem>
          <MenuItem disabled={streaming} onSelect={() => app.requestFork(session.id)}>
            <GitBranch /> Dallandır
          </MenuItem>
          <MenuItem onSelect={() => void app.setSessionArchived(session.id, !session.archivedAt)}>
            {session.archivedAt ? <ArchiveRestore /> : <Archive />} {session.archivedAt ? 'Arşivden çıkar' : 'Arşivle'}
          </MenuItem>
          <MenuSeparator />
          <MenuItem danger onSelect={() => setConfirm(true)}>
            <Trash2 /> Sil
          </MenuItem>
        </MenuContent>
      </Menu>
      <ConfirmDialog
        open={confirm}
        onOpenChange={setConfirm}
        title="Sohbet silinsin mi?"
        description={`"${session.title}" ve tüm mesajları kalıcı olarak silinir. Bu işlem geri alınamaz.`}
        confirmLabel="Sil"
        danger
        onConfirm={() => void app.deleteSession(session.id)}
      />
    </div>
  )
}
