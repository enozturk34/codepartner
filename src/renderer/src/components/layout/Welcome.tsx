import { FolderOpen, FolderPlus, RefreshCw, Pin } from 'lucide-react'
import { useApp } from '../../stores/app'
import { useModels } from '../../stores/models'
import { cn, relativeTime } from '../../lib/utils'
import { Button } from '../ui/button'
import { Logo } from './Logo'

export function Welcome() {
  const { projects, pickProject, openProject } = useApp()
  const { statuses, loading, refresh } = useModels()

  return (
    <div className="flex min-h-0 flex-1 items-start justify-center overflow-y-auto px-6 py-16">
      <div className="w-full max-w-xl">
        <div className="mb-8 flex items-center gap-3">
          <Logo className="size-10" />
          <div>
            <h1 className="text-xl font-semibold tracking-tight">CodePartner'a hoş geldiniz</h1>
            <p className="text-[13px] text-muted">Başlamak için bir proje klasörü açın.</p>
          </div>
        </div>

        <Button variant="primary" size="lg" className="w-full" onClick={() => void pickProject()}>
          <FolderPlus /> Proje klasörü aç
        </Button>

        {projects.length > 0 && (
          <div className="mt-8">
            <h2 className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-subtle">Son projeler</h2>
            <div className="overflow-hidden rounded-lg border border-border">
              {projects.slice(0, 8).map((p, i) => (
                <button
                  key={p.id}
                  onClick={() => void openProject(p.id)}
                  className={cn('flex w-full items-center gap-3 bg-panel px-3.5 py-2.5 text-left hover:bg-hover', i > 0 && 'border-t border-border')}
                >
                  {p.pinned ? <Pin className="size-4 shrink-0 text-accent" /> : <FolderOpen className="size-4 shrink-0 text-muted" />}
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[13px] font-medium">{p.name}</div>
                    <div className="truncate text-[11px] text-subtle">{p.path}</div>
                  </div>
                  <span className="shrink-0 text-[11px] text-subtle">{relativeTime(p.lastOpenedAt)}</span>
                </button>
              ))}
            </div>
          </div>
        )}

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
