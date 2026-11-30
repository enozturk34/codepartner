import { useEffect, useState } from 'react'
import { FolderOpen, FolderPlus, MessageSquarePlus, RefreshCw, Pin, Trash2 } from 'lucide-react'
import type { Project } from '@shared/types'
import { useApp } from '../../stores/app'
import { RemoveProjectDialog } from './RemoveProjectDialog'
import { useModels } from '../../stores/models'
import { cn, relativeTime } from '../../lib/utils'
import { Button } from '../ui/button'
import { Logo } from './Logo'

export function Welcome() {
  const { projects, pickProject, openProject, newGeneralSession } = useApp()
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
            <h1 className="text-xl font-semibold tracking-tight">CodePartner'a hoş geldiniz</h1>
            <p className="text-[13px] text-muted">
              Hemen sohbete başlayın ya da üzerinde çalışacağınız proje klasörünü açın.
              {version && <span data-testid="welcome-version" className="ml-1.5 text-subtle">· Sürüm {version}</span>}
            </p>
          </div>
        </div>

        <div className="flex flex-col gap-2 sm:flex-row">
          <Button data-testid="welcome-general-chat" variant="primary" size="lg" className="flex-1" onClick={() => void newGeneralSession()}>
            <MessageSquarePlus /> Yeni sohbet (klasörsüz)
          </Button>
          <Button variant="secondary" size="lg" className="flex-1" onClick={() => void pickProject()}>
            <FolderPlus /> Proje klasörü aç
          </Button>
        </div>
        <p className="mt-2 text-[11.5px] text-subtle">Klasörsüz sohbette ajanın oluşturduğu dosyalar Belgeler › CodePartner Sohbetleri klasörüne kaydedilir.</p>

        {projects.length > 0 && (
          <div className="mt-8">
            <h2 className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-subtle">Son projeler</h2>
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
                        {p.missing ? <span className="text-danger">Klasör bulunamadı · </span> : null}
                        {p.path}
                      </div>
                    </div>
                    <span className="shrink-0 text-[11px] text-subtle">{relativeTime(p.lastOpenedAt)}</span>
                  </button>
                  <button
                    aria-label={`${p.name} projesini listeden kaldır`}
                    title="Listeden kaldır"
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
            <h2 className="text-[11px] font-semibold uppercase tracking-wider text-subtle">Yerel model sağlayıcıları</h2>
            <Button variant="ghost" size="sm" onClick={() => void refresh(true)} disabled={loading}>
              <RefreshCw className={cn(loading && 'animate-spin')} /> Yenile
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
                    ? 'Devre dışı'
                    : s.connected
                      ? `Bağlı${s.version ? ` · v${s.version}` : ''} · ${s.models.length} model`
                      : 'Bağlı değil'}
                </div>
                <div className="mt-0.5 truncate text-[11px] text-subtle">{s.baseUrl}</div>
              </div>
            ))}
            {statuses.length === 0 && <div className="col-span-2 text-[12px] text-subtle">{loading ? 'Kontrol ediliyor…' : '—'}</div>}
          </div>
        </div>
      </div>
    </div>
  )
}
