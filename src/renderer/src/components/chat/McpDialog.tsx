// Sohbetten MCP sunucuları: genel (Ayarlar) ve proje (.mcp.json) sunucuları, durum, yeniden bağlan, proje onayı.
import { useCallback, useEffect, useState } from 'react'
import { AlertTriangle, Check, Loader2, Plug, RefreshCw, ShieldQuestion } from 'lucide-react'
import type { McpServerStatus, ProjectMcpView } from '@shared/types'
import { call, errorMessage } from '../../lib/api'
import { toast } from '../../stores/toast'
import { selectActiveProject, useApp } from '../../stores/app'
import { cn } from '../../lib/utils'
import { Button } from '../ui/button'
import { Dialog } from '../ui/primitives'
import { create } from 'zustand'

/** Pencere açık mı (Composer düğmesi ve /mcp komutu) */
export const useMcpDialog = create<{ open: boolean; setOpen(v: boolean): void }>((set) => ({ open: false, setOpen: (open) => set({ open }) }))

const TYPE_LABEL: Record<'stdio' | 'http' | 'sse', string> = { stdio: 'Yerel komut', http: 'Web', sse: 'Web (SSE)' }

function StateCell({ s, busy, onReconnect }: { s: McpServerStatus | null; busy: boolean; onReconnect?: () => void }) {
  const state = s?.state ?? 'disabled'
  return (
    <span className="flex items-center justify-end gap-2">
      {state === 'connected' ? (
        <span className="flex items-center gap-1 text-[12px] text-ok" title={`${s?.tools.length ?? 0} araç${s?.serverVersion ? ` · sürüm ${s.serverVersion}` : ''}`}>
          <Check className="size-3.5" /> {s?.tools.length ?? 0} araç
        </span>
      ) : state === 'connecting' ? (
        <Loader2 className="size-3.5 animate-spin text-subtle" />
      ) : state === 'error' ? (
        <AlertTriangle className="size-4 text-warning" aria-label="hata">
          <title>{s?.error ?? 'Bağlantı hatası'}</title>
        </AlertTriangle>
      ) : (
        <span className="text-[12px] text-subtle">Kapalı</span>
      )}
      {onReconnect && state !== 'disabled' && (
        <Button size="sm" variant="secondary" disabled={busy} onClick={onReconnect} data-testid="mcp-reconnect">
          {busy ? <Loader2 className="animate-spin" /> : <RefreshCw />} Yeniden bağlan
        </Button>
      )}
    </span>
  )
}

function Row({ name, type, scope, children, error }: { name: string; type: string; scope: 'Proje' | 'Genel'; children: React.ReactNode; error?: string | null }) {
  return (
    <div data-testid="mcp-row" className="rounded-md px-2 py-2 hover:bg-hover/50">
      <div className="grid grid-cols-[1fr_auto_auto] items-center gap-3">
        <span className="flex min-w-0 items-center gap-2">
          <span className="flex size-7 shrink-0 items-center justify-center rounded-md bg-panel-2">
            <Plug className="size-3.5 text-muted" />
          </span>
          <span className="truncate text-[13.5px] font-medium">{name}</span>
        </span>
        <span className="flex items-center gap-1.5 text-[12.5px] text-muted">
          {type}
          <span className="rounded border border-border bg-panel-2 px-1.5 py-px text-[10.5px] font-medium">{scope}</span>
        </span>
        {children}
      </div>
      {error && <div className="mt-1 break-words pl-9 text-[11.5px] text-warning">{error}</div>}
    </div>
  )
}

export function McpDialog() {
  const { open, setOpen } = useMcpDialog()
  const project = useApp(selectActiveProject)
  const openSettings = useApp((s) => s.openSettings)
  const [global, setGlobal] = useState<McpServerStatus[] | null>(null)
  const [proj, setProj] = useState<ProjectMcpView | null>(null)
  const [busy, setBusy] = useState<string | null>(null)

  const load = useCallback((): void => {
    void call('mcp:list').then((r) => setGlobal(r.status)).catch((e) => toast.error(errorMessage(e)))
    if (project) void call('mcp:project', { projectId: project.id }).then(setProj).catch((e) => toast.error(errorMessage(e)))
    else setProj(null)
  }, [project])

  useEffect(() => {
    if (!open) return
    load()
    // Bağlantı durumları arka planda değişir (bağlanıyor → bağlı/hata)
    const t = setInterval(load, 2000)
    return () => clearInterval(t)
  }, [open, load])

  const run = async (key: string, fn: () => Promise<unknown>): Promise<void> => {
    setBusy(key)
    try {
      await fn()
    } catch (err) {
      toast.error(errorMessage(err))
    } finally {
      setBusy(null)
      load()
    }
  }

  const pending = proj?.exists && proj.decision === 'pending' && proj.servers.length > 0
  return (
    <Dialog
      open={open}
      onOpenChange={setOpen}
      title="MCP sunucuları"
      description={project?.path}
      wide
      footer={
        <>
          <Button
            variant="secondary"
            onClick={() => {
              setOpen(false)
              openSettings('mcp')
            }}
          >
            Sunucuları yönet
          </Button>
          <div className="flex-1" />
          <Button variant="primary" onClick={() => setOpen(false)} data-testid="mcp-done">
            Tamamlandı
          </Button>
        </>
      }
    >
      <div data-testid="mcp-dialog" className="w-[640px] max-w-full">
        {pending && (
          <div data-testid="mcp-trust" className="mb-3 rounded-lg border border-warning/40 bg-warning/10 p-3 text-[12.5px]">
            <div className="flex items-start gap-2">
              <ShieldQuestion className="mt-0.5 size-4 shrink-0 text-warning" />
              <div className="min-w-0">
                <p className="font-medium text-fg">Bu projenin .mcp.json dosyası {proj!.servers.length} MCP sunucusu tanımlıyor.</p>
                <p className="mt-0.5 text-muted">Yerel komutlar bilgisayarınızda çalışır. Yalnızca güvendiğiniz projelerde onaylayın; dosya değişirse yeniden sorulur.</p>
                <ul className="mt-1.5 space-y-0.5 font-mono text-[11.5px] text-muted">
                  {proj!.servers.map((s) => (
                    <li key={s.name} className="break-all">
                      <span className="text-fg">{s.name}</span>: {s.detail}
                    </li>
                  ))}
                </ul>
                <div className="mt-2 flex gap-2">
                  <Button size="sm" variant="primary" data-testid="mcp-trust-approve" disabled={!!busy} onClick={() => void run('trust', () => call('mcp:approveProject', { projectId: project!.id, approve: true, hash: proj?.hash ?? '' }))}>
                    Onayla ve bağlan
                  </Button>
                  <Button size="sm" variant="ghost" data-testid="mcp-trust-deny" disabled={!!busy} onClick={() => void run('trust', () => call('mcp:approveProject', { projectId: project!.id, approve: false, hash: proj?.hash ?? '' }))}>
                    Reddet
                  </Button>
                </div>
              </div>
            </div>
          </div>
        )}
        <div className="grid grid-cols-[1fr_auto_auto] gap-3 px-2 pb-1 text-[11.5px] font-medium text-subtle">
          <span>Sunucu</span>
          <span>Tür</span>
          <span className="text-right">Durum</span>
        </div>
        <div className="flex flex-col">
          {proj?.servers.map((s) => (
            <Row key={`p-${s.name}`} name={s.name} type={TYPE_LABEL[s.transport]} scope="Proje" error={s.status?.state === 'error' ? s.status.error : null}>
              {proj.decision === 'approved' ? (
                <StateCell s={s.status} busy={busy === `p-${s.name}`} onReconnect={() => void run(`p-${s.name}`, () => call('mcp:reconnectProject', { projectId: project!.id, name: s.name }))} />
              ) : (
                <span className={cn('text-right text-[12px]', proj.decision === 'denied' ? 'text-subtle' : 'text-warning')}>{proj.decision === 'denied' ? 'Reddedildi' : 'Onay bekliyor'}</span>
              )}
            </Row>
          ))}
          {global?.map((s) => (
            <Row key={s.id} name={s.name} type={TYPE_LABEL[s.transport ?? 'stdio']} scope="Genel" error={s.state === 'error' ? s.error : null}>
              <StateCell s={s} busy={busy === s.id} onReconnect={() => void run(s.id, () => call('mcp:reconnect', { id: s.id }))} />
            </Row>
          ))}
          {global && !global.length && !proj?.servers.length && (
            <p className="px-2 py-4 text-[12.5px] text-muted">
              MCP sunucusu yok. "Sunucuları yönet" ile genel sunucu ekleyebilir ya da proje klasörüne <span className="font-mono">.mcp.json</span> koyabilirsiniz.
            </p>
          )}
        </div>
        {proj?.error && <p className="mt-2 px-2 text-[11.5px] text-warning">.mcp.json: {proj.error}</p>}
        {proj?.decision === 'denied' && (
          <button className="mt-2 px-2 text-[12px] text-accent hover:underline" onClick={() => void run('trust', () => call('mcp:approveProject', { projectId: project!.id, approve: true, hash: proj?.hash ?? '' }))}>
            Proje sunucularını yine de onayla
          </button>
        )}
      </div>
    </Dialog>
  )
}

/** Composer'daki düğme: bağlı / toplam sunucu */
export function McpButton() {
  const setOpen = useMcpDialog((s) => s.setOpen)
  const project = useApp(selectActiveProject)
  const [count, setCount] = useState<{ ok: number; total: number; warn: boolean } | null>(null)
  useEffect(() => {
    let alive = true
    const tick = async (): Promise<void> => {
      try {
        const g = await call('mcp:list')
        const p = project ? await call('mcp:project', { projectId: project.id }) : null
        const all = [...g.status.filter((s) => s.state !== 'disabled'), ...(p?.decision === 'approved' ? p.servers.map((s) => s.status).filter((s): s is McpServerStatus => !!s) : [])]
        const total = all.length + (p?.decision === 'approved' ? p.servers.filter((s) => !s.status).length : 0)
        if (alive) setCount({ ok: all.filter((s) => s.state === 'connected').length, total, warn: all.some((s) => s.state === 'error') || p?.decision === 'pending' })
      } catch {
        if (alive) setCount(null)
      }
    }
    void tick()
    const t = setInterval(() => void tick(), 10_000)
    return () => {
      alive = false
      clearInterval(t)
    }
  }, [project?.id])
  return (
    <button
      data-testid="mcp-button"
      onClick={() => setOpen(true)}
      className="flex h-7 items-center gap-1 rounded-md border border-border bg-panel-2 px-2 text-[11.5px] text-muted hover:border-border-strong hover:text-fg"
      title="MCP sunucuları (/mcp)"
    >
      <Plug className="size-3.5" />
      MCP
      {count && count.total > 0 && <span className="tabular-nums text-subtle">{count.ok}/{count.total}</span>}
      {count?.warn && <AlertTriangle className="size-3 text-warning" />}
    </button>
  )
}
