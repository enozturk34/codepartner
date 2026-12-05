// 1.0.6 — Kurulum merkezi: CodePartner'ın tam kapasite çalışması için gereken yerel bileşenler.
// Eksik olanlar işaretlenir, "Seçilenleri kur" ile sırayla indirilip kurulur (iptal edilebilir).
import { useEffect, useMemo, useState } from 'react'
import { CheckCircle2, CircleAlert, CircleSlash, Download, LogIn, RefreshCw, Square } from 'lucide-react'
import type { SetupComponent, SetupComponentId } from '@shared/types'
import { useSetup, type ItemProgress } from '../../stores/setup'
import { useApp } from '../../stores/app'
import { cn } from '../../lib/utils'
import { useT } from '../../lib/i18n'
import { Button } from '../ui/button'
import { useClaudeLogin } from '../settings/ClaudeLoginDialog'

const gb = (n: number): string => (n >= 1 ? `${n.toFixed(1)} GB` : `${Math.max(1, Math.round(n * 1000))} MB`)

function StateBadge({ c }: { c: SetupComponent }) {
  const t = useT()
  const map = {
    installed: { icon: CheckCircle2, text: t('shell.SetupView.stateInstalled'), cls: 'bg-success/15 text-success' },
    missing: { icon: CircleAlert, text: t('shell.SetupView.stateMissing'), cls: 'bg-warning/15 text-warning' },
    unsupported: { icon: CircleSlash, text: t('shell.SetupView.stateUnsupported'), cls: 'bg-panel text-subtle' },
    'needs-login': { icon: LogIn, text: t('shell.SetupView.stateNeedsLogin'), cls: 'bg-warning/15 text-warning' }
  } as const
  const m = map[c.state]
  const Icon = m.icon
  return (
    <span data-testid={`setup-state-${c.id}`} data-state={c.state} className={cn('inline-flex items-center gap-1 rounded px-1.5 py-px text-[10.5px] font-medium', m.cls)}>
      <Icon className="size-3" /> {m.text}
    </span>
  )
}

function Bar({ p }: { p: ItemProgress }) {
  const pct = p.total ? Math.min(100, Math.round((p.done / p.total) * 100)) : 0
  return (
    <div className="mt-1.5">
      <div className="h-1.5 overflow-hidden rounded bg-panel">
        <div className="h-full bg-accent transition-[width]" style={{ width: `${pct}%` }} />
      </div>
      <div className="mt-0.5 text-[10.5px] text-subtle">
        {p.label} · %{pct} ({gb(p.done / 1e9)} / {gb(p.total / 1e9)})
      </div>
    </div>
  )
}

export function SetupView() {
  const t = useT()
  const { status, loading, running, current, queue, logs, progress, results, refresh, install, cancel } = useSetup()
  const [picked, setPicked] = useState<Set<SetupComponentId> | null>(null)
  const [openLog, setOpenLog] = useState<SetupComponentId | null>(null)

  // Açılışta ve Claude girişi değişince yeniden denetlenir
  const loginVersion = useClaudeLogin((s) => s.version)
  useEffect(() => {
    void refresh(true)
  }, [refresh, loginVersion])

  // Varsayılan seçim: önerilen ve eksik olanlar
  const sel = useMemo(() => picked ?? new Set((status?.components ?? []).filter((c) => c.recommended && c.state === 'missing').map((c) => c.id)), [picked, status])
  const comps = status?.components ?? []
  const installable = comps.filter((c) => c.state === 'missing')
  const total = installable.filter((c) => sel.has(c.id)).reduce((a, c) => a + c.downloadGB, 0)
  const toggle = (id: SetupComponentId): void => {
    const n = new Set(sel)
    if (n.has(id)) n.delete(id)
    else n.add(id)
    setPicked(n)
  }

  return (
    <div data-testid="setup-view" className="min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto max-w-3xl p-5">
        <div className="mb-1 flex items-center gap-2">
          <h1 className="text-[16px] font-semibold">{t('shell.Sidebar.setup')}</h1>
          <Button variant="ghost" size="sm" className="ml-auto" onClick={() => void refresh(true)} disabled={loading} title={t('shell.SetupView.recheck')}>
            <RefreshCw className={cn(loading && 'animate-spin')} /> {t('shell.SetupView.recheck')}
          </Button>
        </div>
        <p className="mb-3 text-[12.5px] text-muted">
          {t('shell.SetupView.intro')}
        </p>
        {status && (
          <div data-testid="setup-hardware" className="mb-3 flex flex-wrap gap-x-4 gap-y-1 rounded-md border border-border bg-panel-2 px-3 py-2 text-[11.5px] text-subtle">
            <span>{t('shell.SetupView.gpu')} {status.hardware.gpu ? `${status.hardware.gpu} (${status.hardware.vramGB} GB)` : t('shell.SetupView.noNvidia')}</span>
            <span>RAM: {status.hardware.ramGB} GB</span>
            <span>{t('shell.SetupView.freeDisk')} {status.freeDiskGB !== null ? `${status.freeDiskGB} GB` : '—'}</span>
          </div>
        )}

        <div className="space-y-2">
          {comps.map((c) => {
            const p = progress[c.id]
            const r = results[c.id]
            const isCur = running && current === c.id
            const queued = running && queue.includes(c.id) && !r && !isCur
            const lines = logs[c.id] ?? []
            return (
              <div key={c.id} data-testid={`setup-item-${c.id}`} className={cn('rounded-md border bg-panel-2 p-3', isCur ? 'border-accent/60' : 'border-border')}>
                <div className="flex items-start gap-2.5">
                  <input
                    type="checkbox"
                    data-testid={`setup-pick-${c.id}`}
                    className="mt-0.5 size-4 accent-[var(--color-accent)]"
                    checked={c.state === 'missing' && sel.has(c.id)}
                    disabled={c.state !== 'missing' || running}
                    onChange={() => toggle(c.id)}
                    aria-label={t('shell.SetupView.installAria', { title: c.title })}
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-[13px] font-medium">{c.title}</span>
                      <StateBadge c={c} />
                      {c.recommended && c.state !== 'installed' && <span className="text-[10.5px] text-accent">{t('shell.SetupView.recommended')}</span>}
                      {c.state === 'missing' && c.downloadGB > 0 && <span className="ml-auto text-[11px] text-subtle">≈{gb(c.downloadGB)}</span>}
                    </div>
                    <div className="mt-0.5 text-[12px] text-muted">{c.purpose}</div>
                    {(c.detail || c.license) && (
                      <div className="mt-0.5 text-[11px] text-subtle">
                        {c.detail}
                        {c.detail && c.license ? ' · ' : ''}
                        {c.license && t('shell.SetupView.license', { license: c.license })}
                      </div>
                    )}
                    {c.state === 'needs-login' && (
                      <Button size="sm" className="mt-1.5" data-testid="setup-claude-login" onClick={() => useClaudeLogin.getState().start('claudeai')}>
                        <LogIn /> {t('shell.SetupView.claudeLogin')}
                      </Button>
                    )}
                    {queued && <div className="mt-1 text-[11px] text-subtle">{t('shell.SetupView.queued')}</div>}
                    {isCur && !p && <div className="mt-1 text-[11px] text-accent">{t('shell.SetupView.installing')}</div>}
                    {isCur && p && p.done < p.total && <Bar p={p} />}
                    {r && (
                      <div data-testid={`setup-result-${c.id}`} className={cn('mt-1 text-[11.5px]', r.ok ? 'text-success' : 'text-danger')}>
                        {r.ok ? `✔ ${t('shell.SetupView.installed')}` : `✖ ${r.error ?? t('shell.SetupView.failed')}`}
                      </div>
                    )}
                    {(isCur || lines.length > 0) && (
                      <div className="mt-1">
                        {isCur && lines.length > 0 && openLog !== c.id && <div className="truncate font-mono text-[10.5px] text-subtle">{lines[lines.length - 1]}</div>}
                        {lines.length > 0 && (
                          <button className="text-[10.5px] text-accent hover:underline" onClick={() => setOpenLog(openLog === c.id ? null : c.id)}>
                            {openLog === c.id ? t('shell.SetupView.hideDetails') : t('shell.SetupView.details')}
                          </button>
                        )}
                        {openLog === c.id && (
                          <pre data-testid={`setup-log-${c.id}`} className="mt-1 max-h-48 overflow-auto whitespace-pre-wrap rounded bg-panel p-2 font-mono text-[10.5px] text-subtle">
                            {lines.join('\n')}
                          </pre>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              </div>
            )
          })}
        </div>

        <div className="sticky bottom-0 mt-3 flex items-center gap-2 border-t border-border bg-bg py-3">
          {running ? (
            <>
              <span className="text-[12px] text-muted">{t('shell.SetupView.installingNow', { name: comps.find((c) => c.id === current)?.title ?? t('shell.SetupView.preparing') })}</span>
              <Button variant="danger" size="sm" className="ml-auto" data-testid="setup-cancel" onClick={() => void cancel()}>
                <Square /> {t('shell.SetupView.cancel')}
              </Button>
            </>
          ) : installable.length === 0 && status ? (
            <span data-testid="setup-all-done" className="text-[12.5px] text-success">
              {t('shell.SetupView.allDone')}
            </span>
          ) : (
            <>
              <span className="text-[12px] text-muted">{sel.size ? t('shell.SetupView.totalDownload', { size: gb(total) }) : t('shell.SetupView.pickToInstall')}</span>
              <Button className="ml-auto" data-testid="setup-install" disabled={!status || ![...sel].some((id) => installable.some((c) => c.id === id))} onClick={() => void install([...sel])}>
                <Download /> {t('shell.SetupView.installSelected')}
              </Button>
            </>
          )}
        </div>
      </div>
    </div>
  )
}

/** Sohbet ekranının üstünde: önerilen bileşen eksikse kısa uyarı (kapatılabilir) */
export function SetupBanner() {
  const t = useT()
  const status = useSetup((s) => s.status)
  const running = useSetup((s) => s.running)
  const dismiss = useSetup((s) => s.dismissPrompt)
  const dismissed = useApp((s) => s.settings?.setup?.promptDismissedAt ?? null)
  const openView = useApp((s) => s.openView)
  const missing = (status?.components ?? []).filter((c) => c.recommended && c.state === 'missing')
  if (!missing.length || dismissed || running) return null
  return (
    <div data-testid="setup-banner" className="flex items-center gap-2 border-b border-warning/30 bg-warning/10 px-3 py-1.5 text-[12px]">
      <CircleAlert className="size-3.5 shrink-0 text-warning" />
      <span className="min-w-0 truncate">
        {t('shell.SetupView.bannerText', { n: missing.length, list: missing.map((c) => c.title.replace(/\s*\(.*\)$/, '')).join(', ') })}
      </span>
      <Button size="sm" className="ml-auto h-6" data-testid="setup-banner-open" onClick={() => openView('setup')}>
        {t('shell.SetupView.bannerInstall')}
      </Button>
      <Button variant="ghost" size="sm" className="h-6" data-testid="setup-banner-dismiss" onClick={() => void dismiss()}>
        {t('shell.SetupView.bannerLater')}
      </Button>
    </div>
  )
}
