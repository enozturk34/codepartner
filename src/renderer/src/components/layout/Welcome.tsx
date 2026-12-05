import { useEffect, useState } from 'react'
import { FolderOpen, FolderPlus, MessageSquarePlus, RefreshCw, Pin, Trash2 } from 'lucide-react'
import type { Project } from '@shared/types'
import { useApp } from '../../stores/app'
import { RemoveProjectDialog } from './RemoveProjectDialog'
import { useModels } from '../../stores/models'
import { t } from '../../lib/i18n'
import { cn, relativeTime } from '../../lib/utils'
import { Button } from '../ui/button'
import { Logo } from './Logo'

export function Welcome() {
  const { projects, pickProject, openProject, startNewChat } = useApp()
  const version = useApp((s) => s.info?.version)
  const { statuses, loading, refresh } = useModels()
  const [removing, setRemoving] = useState<Project | null>(null)
  // Hoş geldin ekranı her açıldığında klasörlerin diskte olup olmadığı yeniden denetlenir
  const refreshProjects = useApp((s) => s.refreshProjects)
  useEffect(() => {
    void refreshProjects()
  }, [refreshProjects])

  return (
    <div className="flex min-h-0 flex-1 items-start justify-center overflow-y-auto px-6 py-16">
      <div className="w-full max-w-xl">
        <div className="mb-8 flex items-center gap-3">
          <Logo className="size-10" />
          <div>
            <h1 className="text-xl font-semibold tracking-tight">{t('welcome.title')}</h1>
            <p className="text-[13px] text-muted">
              {t('welcome.subtitle')}
              {version && <span data-testid="welcome-version" className="ml-1.5 text-subtle">· {t('welcome.version', { version })}</span>}
            </p>
          </div>
        </div>

        <div className="flex flex-col gap-2 sm:flex-row">
          <Button data-testid="welcome-new-chat" variant="primary" size="lg" className="flex-1" onClick={() => startNewChat()}>
            <MessageSquarePlus /> {t('common.newChat')}
          </Button>
          <Button variant="secondary" size="lg" className="flex-1" onClick={() => void pickProject()}>
            <FolderPlus /> {t('common.openProject')}
          </Button>
        </div>
        <p className="mt-2 text-[11.5px] text-subtle">{t('welcome.noFolderNote')}</p>

        {projects.length > 0 && (
          <div className="mt-8">
            <h2 className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-subtle">{t('welcome.recent')}</h2>
            <div className="overflow-hidden rounded-lg border border-border">
              {projects.slice(0, 8).map((p, i) => (
                <div
                  key={p.id}
                  data-testid={`welcome-project-${p.name}`}
                  className={cn('group flex w-full items-center bg-panel hover:bg-hover', i > 0 && 'border-t border-border')}
                >
                  <button
                    onClick={() => (p.missing ? setRemoving(p) : void openProject(p.id))}
                    className="flex min-w-0 flex-1 items-center gap-3 px-3.5 py-2.5 text-left"
                  >
                    {p.pinned ? <Pin className="size-4 shrink-0 text-accent" /> : <FolderOpen className="size-4 shrink-0 text-muted" />}
                    <div className="min-w-0 flex-1">
                      <div className={cn('truncate text-[13px] font-medium', p.missing && 'text-subtle line-through')}>{p.name}</div>
                      <div className="truncate text-[11px] text-subtle">
                        {p.missing ? <span className="text-danger">{t('welcome.folderMissing')} · </span> : null}
                        {p.path}
                      </div>
                    </div>
                    <span className="shrink-0 text-[11px] text-subtle">{relativeTime(p.lastOpenedAt)}</span>
                  </button>
                  <button
                    aria-label={t('welcome.removeAria', { name: p.name })}
                    title={t('welcome.removeTitle')}
                    data-testid={`welcome-project-remove-${p.name}`}
                    onClick={() => setRemoving(p)}
                    className={cn(
                      'mr-2 shrink-0 rounded-md p-1.5 text-subtle hover:bg-panel-2 hover:text-danger focus-visible:opacity-100',
                      p.missing ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'
                    )}
                  >
                    <Trash2 className="size-4" />
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}
        <RemoveProjectDialog project={removing} onClose={() => setRemoving(null)} />

        <div className="mt-8">
          <div className="mb-2 flex items-center justify-between">
            <h2 className="text-[11px] font-semibold uppercase tracking-wider text-subtle">{t('welcome.providers')}</h2>
            <Button variant="ghost" size="sm" onClick={() => void refresh(true)} disabled={loading}>
              <RefreshCw className={cn(loading && 'animate-spin')} /> {t('common.refresh')}
            </Button>
          </div>
          <div className="grid grid-cols-2 gap-2">
            {statuses.map((s) => (
              <div key={s.providerId} className="rounded-lg border border-border bg-panel px-3.5 py-3">
                <div className="flex items-center gap-2 text-[13px] font-medium">
                  <span className={cn('size-2 rounded-full', s.connected ? 'bg-ok' : s.enabled ? 'bg-danger' : 'bg-subtle')} />
                  {s.name}
                </div>
                <div className="mt-1 text-[12px] text-muted">
                  {!s.enabled
                    ? t('common.disabled')
                    : s.connected
                      ? `${t('settings.providers.connected')}${s.version ? ` · v${s.version}` : ''} · ${t('settings.models.count', { count: s.models.length })}`
                      : t('settings.providers.disconnected')}
                </div>
                <div className="mt-0.5 truncate text-[11px] text-subtle">{s.baseUrl}</div>
              </div>
            ))}
            {statuses.length === 0 && <div className="col-span-2 text-[12px] text-subtle">{loading ? t('welcome.checking') : '—'}</div>}
          </div>
        </div>
      </div>
    </div>
  )
}
