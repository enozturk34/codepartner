import { useEffect, useState } from 'react'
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
  Brain,
  Gauge,
  MemoryStick,
  Palette,
  Trash2,
  Wallet,
  PackagePlus,
  X,
  ChevronDown,
  ExternalLink,
  ArrowUpCircle
} from 'lucide-react'
import { useUpdate } from '../../stores/update'
import { missingRecommended, useSetup } from '../../stores/setup'
import type { Project, Session } from '@shared/types'
import { selectActiveProject, useApp } from '../../stores/app'
import { useChat } from '../../stores/chat'
import { usePM } from '../../stores/project-memory'
import { subscribe } from '../../lib/api'
import { cn, relativeTime } from '../../lib/utils'
import { useT } from '../../lib/i18n'
import { Button } from '../ui/button'
import { ConfirmDialog, Dialog, Input, Menu, MenuContent, MenuItem, MenuLabel, MenuSeparator, MenuTrigger } from '../ui/primitives'
import { groupSessions, type SessionItem } from '@shared/session-order'
import { Logo } from './Logo'
import { RemoveProjectDialog } from './RemoveProjectDialog'

export function Sidebar() {
  const t = useT()
  const app = useApp()
  const project = useApp(selectActiveProject)
  const pinned = app.projects.filter((p) => p.pinned)
  const groups = groupSessions(app.sessions)
  const [showArchive, setShowArchive] = useState(false)
  // Proje Hafızası paneli bir kez yüklendiyse bekleyen öneri sayısı rozet olarak gösterilir
  const pmPending = usePM((s) => (project && s.projectId === project.id ? (s.overview?.proposals.length ?? 0) : 0))
  const row = (it: SessionItem) => <SessionRow key={it.session.id} item={it} active={it.session.id === app.activeSessionId} />
  // Klasör seçili değilse her zaman tüm klasörlerin oturumları
  const showAll = !project || app.sidebarScope === 'all'
  // Pencereye dönülünce açık oturumun "tamamlandı" işareti kalkar
  useEffect(() => {
    const onFocus = (): void => {
      const id = useApp.getState().activeSessionId
      if (id) useChat.getState().markRead(id)
    }
    window.addEventListener('focus', onFocus)
    return () => window.removeEventListener('focus', onFocus)
  }, [])

  return (
    <aside className="flex w-[264px] shrink-0 flex-col border-r border-border bg-panel">
      <div className="drag flex h-11 shrink-0 items-center gap-2 px-4">
        <Logo className="size-5" />
        <span className="text-[14px] font-semibold tracking-tight">CodePartner</span>
      </div>

      <div className="px-3 pb-2">
        <Button variant="primary" className="w-full justify-start" data-testid="new-chat" title={t('shell.Sidebar.newChatTip')} onClick={() => app.startNewChat()}>
          <Plus /> {t('common.newChat')}
        </Button>
      </div>

      <div className="px-3 pb-3">
        <ProjectSwitcher />
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-2">
        {pinned.length > 0 && (
          <Section title={t('shell.Sidebar.pinnedProjects')}>
            {pinned.map((p) => (
              <ProjectRow key={p.id} project={p} active={p.id === app.activeProjectId} />
            ))}
          </Section>
        )}

        {showAll ? (
          <AllSessions />
        ) : (
          <>
        {project && groups.pinned.length > 0 && <Section title={t('shell.Sidebar.pinnedChats')}>{groups.pinned.map(row)}</Section>}

        {project && (
          <Section title={t('shell.Sidebar.chats')} right={<ScopeToggle />}>
            {groups.recent.length === 0 ? (
              <p className="px-2 py-1.5 text-xs text-subtle">{app.sessions.length ? t('shell.Sidebar.othersPinnedOrArchived') : t('shell.Sidebar.noChatsInProject')}</p>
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
              <ChevronDown className={cn('size-3.5 transition-transform', !showArchive && '-rotate-90')} /> {t('shell.Sidebar.archive', { n: groups.archived.length })}
            </button>
            {showArchive && <div className="flex flex-col gap-px">{groups.archived.map(row)}</div>}
          </div>
        )}
          </>
        )}
        <ForkDialog />
      </div>

      <div className="flex flex-col gap-px border-t border-border px-2 pt-2">
        <Button
          variant="ghost"
          data-testid="nav-agents"
          className={cn('w-full justify-start', app.view === 'agents' && 'bg-hover text-fg')}
          onClick={() => app.openView(app.view === 'agents' ? 'chat' : 'agents')}
          title={t('shell.Sidebar.navAgentsTip')}
        >
          <Bot /> {t('shell.Sidebar.navAgents')}
        </Button>
        <Button
          variant="ghost"
          data-testid="nav-performance"
          className={cn('w-full justify-start', app.view === 'performance' && 'bg-hover text-fg')}
          onClick={() => app.openView(app.view === 'performance' ? 'chat' : 'performance')}
          title={t('shell.Sidebar.navPerformanceTip')}
        >
          <Gauge /> {t('shell.Sidebar.navPerformance')}
        </Button>
        <Button
          variant="ghost"
          data-testid="nav-resources"
          className={cn('w-full justify-start', app.view === 'resources' && 'bg-hover text-fg')}
          onClick={() => app.openView(app.view === 'resources' ? 'chat' : 'resources')}
          title={t('shell.Sidebar.navResourcesTip')}
        >
          <MemoryStick /> {t('shell.Sidebar.navResources')}
        </Button>
        <Button
          variant="ghost"
          data-testid="nav-usage"
          className={cn('w-full justify-start', app.view === 'usage' && 'bg-hover text-fg')}
          onClick={() => app.openView(app.view === 'usage' ? 'chat' : 'usage')}
          title={t('shell.Sidebar.navUsageTip')}
        >
          <Wallet /> {t('shell.Sidebar.navUsage')}
        </Button>
        {/* Proje Hafızası Ayarlar'dan açılır; burada yalnızca onay bekleyen öneri varken (ya da açıkken) görünür */}
        {(pmPending > 0 || app.view === 'memory') && <Button
          variant="ghost"
          data-testid="nav-project-memory"
          className={cn('w-full justify-start', app.view === 'memory' && 'bg-hover text-fg')}
          onClick={() => app.openView(app.view === 'memory' ? 'chat' : 'memory')}
          disabled={!project}
          title={project ? t('shell.Sidebar.navMemoryTip') : t('shell.Sidebar.navMemoryNeedProject')}
        >
          <Brain /> {t('shell.Sidebar.navMemory')}
          {pmPending > 0 && <span className="ml-auto rounded bg-warning/15 px-1.5 text-[10.5px] text-warning">{pmPending}</span>}
        </Button>}
        <SetupNavButton />
        <UpdateNavButton />
      </div>
      <div className="flex items-center gap-1 p-2">
        <Button
          variant="ghost"
          className={cn('flex-1 justify-start', app.view === 'settings' && 'bg-hover text-fg')}
          onClick={() => (app.view === 'settings' ? app.closeSettings() : app.openSettings())}
          title={t('shell.Sidebar.settingsTip')}
        >
          <Settings /> {t('shell.Sidebar.settings')}
        </Button>
      </div>
      {app.info?.version && (
        <button
          data-testid="app-version"
          className="px-4 pb-2 text-left text-[11px] text-subtle hover:text-muted"
          onClick={() => app.openSettings('updates')}
          title={t('shell.Sidebar.versionTip')}
        >
          CodePartner {app.info.version}
        </button>
      )}
    </aside>
  )
}

function Section({ title, right, children }: { title: string; right?: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="mb-3">
      <div className="flex items-center justify-between px-2 pb-1 pt-1">
        <span className="text-[11px] font-semibold uppercase tracking-wider text-subtle">{title}</span>
        {right}
      </div>
      <div className="flex flex-col gap-px">{children}</div>
    </div>
  )
}

/** "Bu klasör / Tümü" seçimi (klasör seçili değilse yalnızca tümü) */
function ScopeToggle() {
  const t = useT()
  const scope = useApp((s) => s.sidebarScope)
  const setScope = useApp((s) => s.setSidebarScope)
  const project = useApp(selectActiveProject)
  const opt = (v: 'project' | 'all', label: string) => (
    <button
      data-testid={`scope-${v}`}
      disabled={v === 'project' && !project}
      onClick={() => setScope(v)}
      className={cn('rounded px-1.5 py-px text-[10.5px] font-medium normal-case tracking-normal disabled:opacity-40', (project ? scope : 'all') === v ? 'bg-elevated text-fg' : 'text-subtle hover:text-muted')}
    >
      {label}
    </button>
  )
  return (
    <span className="flex rounded-md border border-border bg-panel-2 p-px">
      {opt('project', t('shell.Sidebar.scopeProject'))}
      {opt('all', t('shell.Sidebar.scopeAll'))}
    </span>
  )
}

/** Tüm klasörlerin oturumları: klasör başlıkları altında (en son kullanılan klasör önce), katlanabilir */
function AllSessions() {
  const tr = useT()
  const app = useApp()
  const sessions = useApp((s) => s.allSessions)
  const [closed, setClosed] = useState<Set<string>>(new Set())
  useEffect(() => {
    void app.refreshAllSessions()
    // Görev başlayınca/bitince başlık ve sıra güncellenir (yarım saniyede bir en fazla)
    let t: ReturnType<typeof setTimeout> | null = null
    const off = subscribe('chat:event', (ev) => {
      if (ev.type !== 'start' && ev.type !== 'done' && ev.type !== 'error') return
      if (t) return
      t = setTimeout(() => {
        t = null
        void useApp.getState().refreshAllSessions()
      }, 500)
    })
    return () => {
      off()
      if (t) clearTimeout(t)
    }
  }, [app.sessions.length]) // eslint-disable-line react-hooks/exhaustive-deps
  const groups: Array<{ project: Project | null; projectId: string; list: Session[] }> = []
  for (const s of sessions) {
    const pid = s.projectId ?? ''
    let g = groups.find((x) => x.projectId === pid)
    if (!g) groups.push((g = { projectId: pid, project: app.projects.find((p) => p.id === pid) ?? null, list: [] }))
    g.list.push(s)
  }
  return (
    <div data-testid="all-sessions" className="mb-3">
      <div className="flex items-center justify-between px-2 pb-1 pt-1">
        <span className="text-[11px] font-semibold uppercase tracking-wider text-subtle">{tr('shell.Sidebar.allChats')}</span>
        <ScopeToggle />
      </div>
      {groups.length === 0 && <p className="px-2 py-1.5 text-xs text-subtle">{tr('shell.Sidebar.noChatsYet')}</p>}
      {groups.map((g) => {
        const isClosed = closed.has(g.projectId)
        const short = g.project ? g.project.path.split(/[\\/]/).slice(-2, -1)[0] : null
        return (
          <div key={g.projectId} data-testid="session-group" className="mb-2">
            <button
              className="flex w-full items-center gap-1 px-2 pb-0.5 pt-1.5 text-left text-[12px] text-subtle hover:text-muted"
              title={g.project?.path}
              onClick={() =>
                setClosed((c) => {
                  const n = new Set(c)
                  if (n.has(g.projectId)) n.delete(g.projectId)
                  else n.add(g.projectId)
                  return n
                })
              }
            >
              <span className="truncate font-semibold text-muted">{g.project?.name ?? tr('shell.Sidebar.unknownFolder')}</span>
              {short && <span className="truncate">· {short}</span>}
              <ChevronDown className={cn('size-3.5 shrink-0 transition-transform', isClosed && '-rotate-90')} />
            </button>
            {!isClosed && (
              <div className="flex flex-col gap-px">
                {/* "Bu klasör" görünümüyle aynı düzen: sabitlenenler üstte, dallar kaynaklarının hemen altında girintili; arşivlenenler gizli */}
                {(() => {
                  const gs = groupSessions(g.list)
                  return [...gs.pinned, ...gs.recent].map((it) => (
                    <SessionRow key={it.session.id} item={it} active={it.session.id === app.activeSessionId} onOpen={() => void app.openSessionAnywhere(g.projectId, it.session.id)} />
                  ))
                })()}
              </div>
            )}
          </div>
        )
      })}
    </div>
  )
}

/** Oturum durumu: çalışıyor (yanıp söner), bakmadığınız sırada tamamlandı (sönük nokta) ya da hata (sarı nokta) */
function SessionStatus({ sessionId }: { sessionId: string }) {
  const t = useT()
  const running = useChat((s) => !!s.streams[sessionId])
  const unread = useChat((s) => s.unread[sessionId])
  if (running)
    return (
      <span data-testid="session-running" title={t('shell.Sidebar.running')} className="relative mr-0.5 flex size-2 shrink-0">
        <span className="absolute inline-flex size-full animate-ping rounded-full bg-accent opacity-60" />
        <span className="relative inline-flex size-2 rounded-full bg-accent" />
      </span>
    )
  if (unread)
    return <span data-testid="session-unread" title={unread === 'error' ? t('shell.Sidebar.unreadError') : t('shell.Sidebar.unreadDone')} className={cn('mr-0.5 size-2 shrink-0 rounded-full', unread === 'error' ? 'bg-warning' : 'bg-muted/70')} />
  return null
}

function ProjectSwitcher() {
  const t = useT()
  const app = useApp()
  const project = useApp(selectActiveProject)
  const recent = app.projects.slice(0, 12)
  const [open, setOpen] = useState(false)
  const [removing, setRemoving] = useState<Project | null>(null)
  // Satırdaki çöp kutusu: menü öğesinin "aç" seçimini tetiklemeden onay penceresini açar
  const stop = (e: { stopPropagation(): void; preventDefault(): void }) => {
    e.stopPropagation()
    e.preventDefault()
  }
  return (
    <>
    <Menu
      open={open}
      onOpenChange={(v) => {
        setOpen(v)
        // Menü açılırken klasörlerin hâlâ diskte olup olmadığı yeniden denetlenir
        if (v) void app.refreshProjects()
      }}
    >
      <MenuTrigger asChild>
        <button data-testid="project-switcher" className="flex w-full items-center gap-2 rounded-md border border-border bg-panel-2 px-2.5 py-2 text-left hover:border-border-strong">
          <FolderOpen className="size-4 shrink-0 text-accent" />
          <div className="min-w-0 flex-1">
            <div className="truncate text-[13px] font-medium">{project?.name ?? t('shell.Sidebar.noProjectSelected')}</div>
            <div className="truncate text-[11px] text-subtle" title={project?.path}>
              {project?.path ?? t('shell.Sidebar.openFolderHint')}
            </div>
          </div>
          <ChevronDown className="size-4 shrink-0 text-subtle" />
        </button>
      </MenuTrigger>
      <MenuContent className="w-[240px]">
        <MenuItem onSelect={() => void app.pickProject()}>
          <FolderPlus /> {t('shell.Sidebar.openProjectFolder')}
        </MenuItem>
        {project && (
          <>
            <MenuItem onSelect={() => void app.revealProject(project.id)}>
              <ExternalLink /> {t('shell.Sidebar.reveal')}
            </MenuItem>
            <MenuItem onSelect={() => app.closeProject()}>
              <X /> {t('shell.Sidebar.closeProject')}
            </MenuItem>
            <MenuItem danger testId="project-remove-active" onSelect={() => setRemoving(project)}>
              <Trash2 /> {t('shell.Sidebar.removeProject')}
            </MenuItem>
          </>
        )}
        {recent.length > 0 && (
          <>
            <MenuSeparator />
            <MenuLabel>{t('shell.Sidebar.recentProjects')}</MenuLabel>
            {recent.map((p) => (
              <MenuItem
                key={p.id}
                className="group/proj"
                testId={`recent-project-${p.name}`}
                onSelect={() => (p.missing ? setRemoving(p) : void app.openProject(p.id))}
              >
                {p.pinned ? <Pin className="text-accent" /> : <FolderOpen className="text-subtle" />}
                <span className={cn('min-w-0 flex-1 truncate', p.missing && 'text-subtle line-through')} title={p.missing ? t('shell.Sidebar.folderMissingTip', { path: p.path }) : p.path}>
                  {p.name}
                </span>
                {p.missing && <span className="shrink-0 text-[10px] text-danger">{t('shell.Sidebar.missing')}</span>}
                <button
                  type="button"
                  aria-label={t('shell.Sidebar.removeAria', { name: p.name })}
                  title={t('shell.Sidebar.removeFromList')}
                  data-testid={`recent-project-remove-${p.name}`}
                  className="shrink-0 rounded p-0.5 text-subtle opacity-0 hover:bg-panel-2 hover:text-danger group-hover/proj:opacity-100 group-data-[highlighted]/proj:opacity-100"
                  onPointerDown={stop}
                  onPointerUp={stop}
                  onClick={(e) => {
                    stop(e)
                    setOpen(false)
                    setRemoving(p)
                  }}
                >
                  <Trash2 className="!size-3.5" />
                </button>
              </MenuItem>
            ))}
          </>
        )}
      </MenuContent>
    </Menu>
    <RemoveProjectDialog project={removing} onClose={() => setRemoving(null)} />
    </>
  )
}

function ProjectRow({ project, active }: { project: Project; active: boolean }) {
  const t = useT()
  const app = useApp()
  const [confirm, setConfirm] = useState(false)
  const [menuOpen, setMenuOpen] = useState(false)
  return (
    <div
      onContextMenu={(e) => {
        e.preventDefault()
        setMenuOpen(true)
      }}
      className={cn(
        'group flex items-center gap-2 rounded-md px-2 py-1.5 text-[13px] hover:bg-hover',
        active ? 'bg-hover text-fg' : 'text-muted'
      )}
    >
      <button className="flex min-w-0 flex-1 items-center gap-2 text-left" onClick={() => void app.openProject(project.id)}>
        <FolderOpen className="size-4 shrink-0" />
        <span className="truncate">{project.name}</span>
      </button>
      <Menu open={menuOpen} onOpenChange={setMenuOpen}>
        <MenuTrigger asChild>
          <button className="opacity-0 group-hover:opacity-100 data-[state=open]:opacity-100" aria-label={t('shell.Sidebar.projectActions')}>
            <MoreHorizontal className="size-4" />
          </button>
        </MenuTrigger>
        <MenuContent align="end">
          <MenuItem onSelect={() => void app.setPinned(project.id, !project.pinned)}>
            {project.pinned ? <PinOff /> : <Pin />} {project.pinned ? t('shell.Sidebar.unpin') : t('shell.Sidebar.pin')}
          </MenuItem>
          <MenuItem onSelect={() => void app.revealProject(project.id)}>
            <ExternalLink /> {t('shell.Sidebar.reveal')}
          </MenuItem>
          <MenuSeparator />
          <MenuItem danger onSelect={() => setConfirm(true)}>
            <Trash2 /> {t('shell.Sidebar.removeFromList')}
          </MenuItem>
        </MenuContent>
      </Menu>
      <ConfirmDialog
        open={confirm}
        onOpenChange={setConfirm}
        title={t('shell.Sidebar.removeConfirmTitle')}
        description={t('shell.Sidebar.removeConfirmDesc', { name: project.name })}
        confirmLabel={t('common.remove')}
        danger
        onConfirm={() => void app.removeProject(project.id)}
      />
    </div>
  )
}

/** Dallandırma onayı: neyin kopyalandığı ve dosyaların ortak olduğu açıkça söylenir */
function ForkDialog() {
  const t = useT()
  const app = useApp()
  const req = app.pendingFork
  const src = req ? app.sessions.find((s) => s.id === req.sessionId) : null
  const name = src?.title ?? ''
  return (
    <Dialog
      open={!!req}
      onOpenChange={(v) => !v && void app.resolveFork(false)}
      title={t('shell.Sidebar.forkTitle')}
      description={req?.messageId ? t('shell.Sidebar.forkDescMsg', { name }) : t('shell.Sidebar.forkDescAll', { name })}
      footer={
        <>
          <Button variant="ghost" onClick={() => void app.resolveFork(false)}>
            {t('shell.Sidebar.cancel')}
          </Button>
          <Button variant="primary" data-testid="fork-confirm" onClick={() => void app.resolveFork(true)}>
            <GitBranch /> {t('shell.Sidebar.fork')}
          </Button>
        </>
      }
    >
      <ul data-testid="fork-dialog" className="list-disc space-y-1 pl-4 text-[12.5px] text-muted">
        <li>{t('shell.Sidebar.forkBullet1')}</li>
        <li>{t('shell.Sidebar.forkBullet2')}</li>
        <li className="text-warning">{t('shell.Sidebar.forkBullet3')}</li>
      </ul>
    </Dialog>
  )
}

function SessionRow({ item, active, onOpen }: { item: SessionItem; active: boolean; onOpen?: () => void }) {
  const { session, depth, sourceTitle } = item
  const t = useT()
  const app = useApp()
  const streaming = useChat((s) => !!s.streams[session.id])
  const [editing, setEditing] = useState(false)
  const [title, setTitle] = useState(session.title)
  const [confirm, setConfirm] = useState(false)
  // 1.0.10: sağ tıklayınca da aynı menü açılır (üç nokta düğmesiyle aynı işlemler)
  const [menuOpen, setMenuOpen] = useState(false)

  // Enter ya da kutudan çıkınca kaydedilir (yazılan ad kaybolmaz); Esc vazgeçer
  const commit = (): void => {
    const next = title.trim()
    if (next && next !== session.title) void app.renameSession(session.id, next)
    setEditing(false)
  }
  if (editing) {
    return (
      <form
        className="px-1 py-0.5"
        onSubmit={(e) => {
          e.preventDefault()
          commit()
        }}
      >
        <Input
          autoFocus
          data-testid="session-rename-input"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              e.preventDefault()
              setTitle(session.title)
              setEditing(false)
            }
          }}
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
      title={sourceTitle ? t('shell.Sidebar.branchOf', { title: sourceTitle }) : undefined}
      onContextMenu={(e) => {
        e.preventDefault()
        setMenuOpen(true)
      }}
      className={cn(
        'group flex items-center gap-2 rounded-md px-2 py-1.5 text-[13px] hover:bg-hover',
        depth === 1 && 'ml-4',
        active ? 'bg-hover text-fg' : 'text-muted'
      )}
    >
      <button className="flex min-w-0 flex-1 items-center gap-2 text-left" onClick={() => (onOpen ? onOpen() : app.selectSession(session.id))}>
        {session.forkedFromSessionId ? (
          <GitBranch className="size-4 shrink-0" />
        ) : session.pinnedAt ? (
          <Pin className="size-4 shrink-0" />
        ) : (
          <MessageSquare className="size-4 shrink-0" />
        )}
        <span className="min-w-0 flex-1 truncate">{session.title}</span>
        <SessionStatus sessionId={session.id} />
        <span className="shrink-0 text-[11px] text-subtle group-hover:hidden">{relativeTime(session.updatedAt)}</span>
      </button>
      <Menu open={menuOpen} onOpenChange={setMenuOpen}>
        <MenuTrigger asChild>
          <button className="hidden group-hover:block data-[state=open]:block" aria-label={t('shell.Sidebar.chatActions')} data-testid="session-menu">
            <MoreHorizontal className="size-4" />
          </button>
        </MenuTrigger>
        <MenuContent align="end">
          {!session.archivedAt && (
            <MenuItem onSelect={() => void app.setSessionPinned(session.id, !session.pinnedAt)}>
              {session.pinnedAt ? <PinOff /> : <Pin />} {session.pinnedAt ? t('shell.Sidebar.unpin') : t('shell.Sidebar.pin')}
            </MenuItem>
          )}
          <MenuItem
            onSelect={() => {
              setTitle(session.title)
              setEditing(true)
            }}
          >
            <Pencil /> {t('shell.Sidebar.rename')}
          </MenuItem>
          <MenuItem disabled={streaming} onSelect={() => app.requestFork(session.id)}>
            <GitBranch /> {t('shell.Sidebar.fork')}
          </MenuItem>
          <MenuItem onSelect={() => void app.setSessionArchived(session.id, !session.archivedAt)}>
            {session.archivedAt ? <ArchiveRestore /> : <Archive />} {session.archivedAt ? t('shell.Sidebar.unarchive') : t('shell.Sidebar.archiveAction')}
          </MenuItem>
          <MenuSeparator />
          <MenuItem danger onSelect={() => setConfirm(true)}>
            <Trash2 /> {t('shell.Sidebar.delete')}
          </MenuItem>
        </MenuContent>
      </Menu>
      <ConfirmDialog
        open={confirm}
        onOpenChange={setConfirm}
        title={t('shell.Sidebar.deleteTitle')}
        description={t('shell.Sidebar.deleteDesc', { title: session.title })}
        confirmLabel={t('shell.Sidebar.delete')}
        danger
        onConfirm={() => void app.deleteSession(session.id)}
      />
    </div>
  )
}

/** 1.0.6: Kurulum — önerilen bileşen eksikse sayısı rozetle gösterilir */
function SetupNavButton() {
  const t = useT()
  const app = useApp()
  const missing = useSetup((s) => missingRecommended(s.status).length)
  const running = useSetup((s) => s.running)
  const dismissed = useApp((s) => !!s.settings?.setup?.promptDismissedAt)
  // Kurulum bir kez yapılan bir iş: Ayarlar → Kurulum'dan her zaman açılabilir, kenar çubuğunda yalnızca gerekince durur
  if (!running && app.view !== 'setup' && (missing === 0 || dismissed)) return null
  return (
    <Button
      variant="ghost"
      data-testid="nav-setup"
      className={cn('w-full justify-start', app.view === 'setup' && 'bg-hover text-fg')}
      onClick={() => app.openView(app.view === 'setup' ? 'chat' : 'setup')}
      title={t('shell.Sidebar.setupTip')}
    >
      <PackagePlus /> {t('shell.Sidebar.setup')}
      {running ? (
        <span className="ml-auto text-[10.5px] text-accent">{t('shell.Sidebar.installing')}</span>
      ) : missing > 0 ? (
        <span data-testid="nav-setup-badge" className="ml-auto rounded-full bg-warning/20 px-1.5 text-[10.5px] font-semibold text-warning">
          {missing}
        </span>
      ) : null}
    </Button>
  )
}

/** 1.0.8: yeni sürüm varsa kenar çubuğunda görünür (Ayarlar → Güncellemeler'i açar) */
function UpdateNavButton() {
  const t = useT()
  const st = useUpdate((s) => s.state)
  const openSettings = useApp((s) => s.openSettings)
  if (!st || (st.phase !== 'available' && st.phase !== 'downloading' && st.phase !== 'downloaded')) return null
  return (
    <Button variant="ghost" data-testid="nav-update" className="w-full justify-start text-accent" onClick={() => openSettings('updates')} title={t('shell.Sidebar.updateTip')}>
      <ArrowUpCircle />
      {st.phase === 'downloaded' ? t('shell.Sidebar.installUpdate') : st.phase === 'downloading' ? t('shell.Sidebar.downloading', { pct: st.progress?.percent ?? 0 }) : t('shell.Sidebar.updateAvail', { version: st.latest ?? '' })}
    </Button>
  )
}
