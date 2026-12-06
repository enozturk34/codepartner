// Aşama 10.8: Creative Studio. Yaratıcı yetenek kaydını kategorilere göre gösterir. Yalnızca gerçekten entegre
// edilmiş ve kullanılabilir yetenekler "Aktif" görünür; entegre olmayanlar ayrı listede, nedenleriyle durur.
import { useCallback, useEffect, useState } from 'react'
import { AlertTriangle, CheckCircle2, ChevronDown, Download, Loader2, Palette, RefreshCw, Square, Stethoscope, XCircle } from 'lucide-react'
import {
  CREATIVE_CATEGORIES,
  CREATIVE_CATEGORY_LABEL,
  CREATIVE_TASKS,
  type CreativeAvailability,
  type CreativeCapability,
  type CreativeRouteDecision,
  type CreativeStatus,
  type CreativeTask
} from '@shared/creative-types'
import { call, errorMessage, subscribe } from '../../lib/api'
import { toast } from '../../stores/toast'
import { cn, relativeTime } from '../../lib/utils'
import { t as tg, useT } from '../../lib/i18n'
import { useApp } from '../../stores/app'
import { Button } from '../ui/button'
import { Badge, Switch } from '../ui/primitives'
import { Card } from '../agents/charts'

const availLabel = (a: CreativeAvailability): string => tg(`misc.Creative.avail.${a}`)
const taskLabel = (task: CreativeTask): string => tg(`misc.Creative.task.${task}`)
const AVAIL_TONE: Record<CreativeAvailability, 'ok' | 'neutral' | 'warn' | 'danger'> = { available: 'ok', disabled: 'neutral', missing_deps: 'warn', not_integrated: 'neutral', error: 'danger' }
const execLabel = (m: CreativeCapability['execMode']): string => tg(`misc.Creative.exec.${m}`)
const costLabel = (c: CreativeCapability['cost']): string => tg(`misc.Creative.cost.${c}`)

/** Kayıt durumu (olaylarla canlı) — Creative Studio ve Ajan Merkezi ortak kullanır */
export function useCreative(): { st: CreativeStatus | null; err: string | null; load(rescan?: boolean): void; setEnabled(c: CreativeCapability, v: boolean): void } {
  const [st, setSt] = useState<CreativeStatus | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const load = useCallback((rescan = false): void => {
    void call('creative:status', { rescan })
      .then((s) => {
        setSt(s)
        setErr(null)
      })
      .catch((e) => setErr(errorMessage(e)))
  }, [])
  useEffect(() => {
    load()
    const off = subscribe('creative:event', () => load())
    const t = setInterval(() => load(), 5000)
    return () => {
      off()
      clearInterval(t)
    }
  }, [load])
  const setEnabled = (c: CreativeCapability, v: boolean): void => {
    void call('creative:setEnabled', { id: c.id, enabled: v })
      .then((s) => {
        setSt(s)
        toast.info(tg(v ? 'misc.Creative.enabledToast' : 'misc.Creative.disabledToast', { name: c.name }))
      })
      .catch((e) => toast.error(errorMessage(e)))
  }
  return { st, err, load, setEnabled }
}

function Chip({ children, tone = 'neutral', title }: { children: React.ReactNode; tone?: 'neutral' | 'ok' | 'warn' | 'danger' | 'accent'; title?: string }) {
  return (
    <span title={title}>
      <Badge tone={tone}>{children}</Badge>
    </span>
  )
}

/** Z-Image Turbo: ComfyUI + model kurulumu ve "Görsel üretimi" ayarı doğrudan karttan (Ayarlar'a gitmeden) */
function ZImageSetup({ c, onDone }: { c: CreativeCapability; onDone(): void }) {
  const t = useT()
  const update = useApp((x) => x.updateSettings)
  const [busy, setBusy] = useState(false)
  const [confirm, setConfirm] = useState(false)
  const [gb, setGb] = useState<number | null>(null)
  const [progress, setProgress] = useState<string | null>(null)
  const installed = c.dependencies.find((d) => d.id === 'comfyui')?.ok ?? false
  const enabled = c.dependencies.find((d) => d.id === 'setting')?.ok ?? false
  useEffect(() => {
    void call('image:status')
      .then((s) => {
        setGb(s.downloadGB)
        if (s.installing) setBusy(true)
      })
      .catch(() => {})
    return subscribe('localAi:event', (ev) => {
      if (ev.type === 'image-download') setProgress(`${ev.name} ${Math.round((ev.done / Math.max(1, ev.total)) * 100)}%`)
      if (ev.type === 'image-install') setProgress(ev.line.slice(0, 120))
      if (ev.type === 'image-install-done') {
        setBusy(false)
        setProgress(null)
        if (ev.ok) {
          // Kurulum bitince görsel üretimi otomatik açılır: kullanıcı ek bir ayar aramak zorunda kalmaz
          void update({ image: { enabled: true } }).finally(onDone)
          toast.success(t('misc.Creative.zimageReady'))
        } else {
          toast.error(ev.error ?? t('set1.Image.installFailed'))
          onDone()
        }
      }
    })
  }, [])
  if (installed && enabled) return null
  if (installed)
    return (
      <Button size="sm" variant="secondary" data-testid="creative-zimage-enable" onClick={() => void update({ image: { enabled: true } }).then(onDone)}>
        <CheckCircle2 /> {t('misc.Creative.zimageEnable')}
      </Button>
    )
  if (busy)
    return (
      <span className="flex min-w-0 items-center gap-1 text-[11.5px] text-muted" data-testid="creative-zimage-progress">
        <Loader2 className="size-3.5 shrink-0 animate-spin" /> <span className="truncate">{progress ?? t('misc.Creative.installing')}</span>
      </span>
    )
  if (confirm)
    return (
      <span className="flex flex-wrap items-center gap-1.5 text-[11.5px]">
        <span className="text-muted">{t('misc.Creative.zimageConfirm', { gb: gb ?? 16 })}</span>
        <Button
          size="sm"
          variant="primary"
          data-testid="creative-zimage-confirm"
          onClick={() => {
            setConfirm(false)
            setBusy(true)
            void call('image:install').catch((e) => {
              setBusy(false)
              toast.error(errorMessage(e))
            })
          }}
        >
          <Download /> {t('misc.Creative.zimageStart')}
        </Button>
        <Button size="sm" variant="ghost" onClick={() => setConfirm(false)}>
          {t('misc.Creative.cancel')}
        </Button>
      </span>
    )
  return (
    <Button size="sm" variant="primary" data-testid="creative-zimage-install" onClick={() => setConfirm(true)} title={t('misc.Creative.zimageTitle')}>
      <Download /> {t('misc.Creative.zimageInstall', { gb: gb ?? 16 })}
    </Button>
  )
}

function CapabilityCard({ c, onToggle, onChecked }: { c: CreativeCapability; onToggle(v: boolean): void; onChecked(): void }) {
  const t = useT()
  const [open, setOpen] = useState(false)
  const [checking, setChecking] = useState<null | 'deps' | 'deep'>(null)
  const adapter = c.integration === 'adapter'
  const [installing, setInstalling] = useState(false)
  // Otomatik kurulum yalnızca kütüphane klasörü bulunmuşken ve npm/Playwright bağımlılığı eksikken sunulur
  const installable = (c.id === 'lemo-opuscar' || c.id === 'mg-styles') && !!c.location && c.dependencies.some((d) => !d.ok && d.required && ['playwright', 'headless-shell', 'puppeteer'].includes(d.id))
  const install = (): void => {
    setInstalling(true)
    void call('creative:install', { id: c.id })
      .then((r) => (r.ok ? toast.success(`${c.name}: ${r.detail}`) : toast.error(`${c.name}: ${r.detail}`)))
      .catch((e) => toast.error(errorMessage(e)))
      .finally(() => {
        setInstalling(false)
        onChecked()
      })
  }
  const check = (deep: boolean): void => {
    setChecking(deep ? 'deep' : 'deps')
    void call('creative:check', { id: c.id, deep })
      .then((h) => {
        if (h.ok) toast.success(`${c.name}: ${h.detail}`)
        // Eksik bağımlılık bir hata değil: kısa uyarı verip eksik listesini (ve kurulum düğmesini) kartta açarız
        else if (h.level === 'deps') {
          toast.info(t('misc.Creative.depsMissingToast', { name: c.name }))
          setOpen(true)
        } else toast.error(`${c.name}: ${h.detail}`)
      })
      .catch((e) => toast.error(errorMessage(e)))
      .finally(() => {
        setChecking(null)
        onChecked()
      })
  }
  return (
    <div data-testid={`creative-cap-${c.id}`} data-availability={c.availability} className={cn('rounded-lg border border-border bg-panel p-3', !adapter && 'opacity-80')}>
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="truncate text-[13px] font-semibold" title={c.name}>
            {c.name}
          </div>
          <div className="text-[11px] text-subtle">{c.tasks.map((x) => taskLabel(x)).join(' · ')}</div>
        </div>
        <div className="flex items-center gap-2">
          <span data-testid={`creative-state-${c.id}`}>
            <Badge tone={AVAIL_TONE[c.availability]}>{availLabel(c.availability)}</Badge>
          </span>
          {adapter && <Switch checked={c.enabled} onCheckedChange={onToggle} id={`creative-toggle-${c.id}`} />}
        </div>
      </div>
      <p className="mt-1.5 text-[12px] leading-relaxed text-muted">{c.description}</p>
      <div className="mt-2 flex flex-wrap gap-1">
        <Chip tone={c.execMode === 'local' ? 'ok' : 'warn'}>{execLabel(c.execMode)}</Chip>
        <Chip tone={c.cost === 'free' ? 'ok' : c.cost === 'paid' ? 'danger' : 'warn'}>{costLabel(c.cost)}</Chip>
        <Chip tone={c.internet ? 'warn' : 'neutral'}>{c.internet ? t('misc.Creative.needsInternet') : t('misc.Creative.offlineOk')}</Chip>
        <Chip tone={c.license.commercial === 'allowed' ? 'ok' : 'warn'} title={c.license.note}>
          {t('misc.Creative.license', { id: c.license.id })}
          {c.license.commercial === 'allowed' ? t('misc.Creative.commercialAllowed') : c.license.commercial === 'restricted' ? t('misc.Creative.commercialRestricted') : t('misc.Creative.commercialUnknown')}
        </Chip>
        {c.resources.gpu && <Chip title={c.resources.basis}>GPU ≈{c.resources.vramMB >= 1024 ? `${(c.resources.vramMB / 1024).toFixed(1)} GB` : `${c.resources.vramMB} MB`}</Chip>}
        {c.styles !== null && <Chip tone="accent">{t('misc.Creative.styles', { n: c.styles })}</Chip>}
      </div>
      {c.reason && c.availability !== 'available' && (
        <div data-testid={`creative-reason-${c.id}`} className="mt-2 flex gap-1.5 break-words text-[11.5px] text-warning">
          <AlertTriangle className="mt-0.5 size-3.5 shrink-0" /> {c.reason}
        </div>
      )}
      {adapter && (
        <dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-0.5 text-[11.5px]">
          <dt className="text-muted">{t('misc.Creative.boundModel')}</dt>
          <dd className="truncate text-right" title={c.models.join(', ')}>
            {c.models.join(', ') || '—'}
          </dd>
          <dt className="text-muted">{t('misc.Creative.activeJob')}</dt>
          <dd className="text-right tabular-nums">{c.stats.activeJobs}</dd>
          <dt className="text-muted">{t('misc.Creative.lastRun')}</dt>
          <dd className="text-right">{c.stats.lastRunAt ? `${relativeTime(c.stats.lastRunAt)}${c.stats.lastDurationMs !== null ? ` · ${t('misc.Creative.seconds', { n: (c.stats.lastDurationMs / 1000).toFixed(1) })}` : ''}` : '—'}</dd>
          <dt className="text-muted">{t('misc.Creative.runsFails')}</dt>
          <dd className="text-right tabular-nums">
            {c.stats.runs} / {c.stats.failures}
          </dd>
          <dt className="text-muted">{t('misc.Creative.health')}</dt>
          <dd className="truncate text-right" title={c.health?.detail ?? ''}>
            {c.health ? `${c.health.ok ? '✓' : '✗'} ${c.health.level === 'deep' ? t('misc.Creative.healthDeep') : t('misc.Creative.healthDeps')} · ${relativeTime(c.health.at)}` : t('misc.Creative.notChecked')}
          </dd>
        </dl>
      )}
      {c.stats.lastError && <div className="mt-1.5 break-words text-[11px] text-danger">{t('misc.Creative.lastError', { error: c.stats.lastError })}</div>}
      <div className="mt-2 flex flex-wrap items-center gap-1.5">
        <button className="flex items-center gap-1 text-[11.5px] text-muted hover:text-fg" onClick={() => setOpen(!open)} data-testid={`creative-deps-${c.id}`}>
          <ChevronDown className={cn('size-3.5 transition-transform', !open && '-rotate-90')} /> {t('misc.Creative.deps', { ok: c.dependencies.filter((d) => d.ok).length, total: c.dependencies.length })}
        </button>
        <div className="flex-1" />
        {adapter && c.id === 'z-image' && <ZImageSetup c={c} onDone={onChecked} />}
        {adapter && installable && (
          <Button size="sm" variant="secondary" data-testid={`creative-install-${c.id}`} disabled={installing || !!checking} onClick={install} title={t('misc.Creative.installTitle')}>
            {installing ? <Loader2 className="animate-spin" /> : <Download />} {installing ? t('misc.Creative.installing') : c.id === 'lemo-opuscar' ? t('misc.Creative.installChrome') : t('misc.Creative.installDeps')}
          </Button>
        )}
        {adapter && (
          <>
            <Button size="sm" variant="ghost" disabled={!!checking} onClick={() => check(false)} title={t('misc.Creative.checkTitle')}>
              {checking === 'deps' ? <Loader2 className="animate-spin" /> : <Stethoscope />} {t('misc.Creative.check')}
            </Button>
            {c.id !== 'z-image' && c.id !== 'composition-analysis' && (
              <Button size="sm" variant="ghost" data-testid={`creative-deep-${c.id}`} disabled={!!checking || c.availability === 'missing_deps'} onClick={() => check(true)} title={t('misc.Creative.deepTitle')}>
                {checking === 'deep' ? <Loader2 className="animate-spin" /> : <CheckCircle2 />} {t('misc.Creative.deepCheck')}
              </Button>
            )}
          </>
        )}
      </div>
      {open && (
        <ul className="mt-1.5 flex flex-col gap-0.5 text-[11.5px]">
          {c.dependencies.map((d) => (
            <li key={d.id} className="flex gap-1.5" data-dep={d.id} data-ok={String(d.ok)}>
              {d.ok ? <CheckCircle2 className="mt-0.5 size-3.5 shrink-0 text-ok" /> : <XCircle className={cn('mt-0.5 size-3.5 shrink-0', d.required ? 'text-danger' : 'text-subtle')} />}
              <span className="min-w-0 break-words">
                <span className="text-fg">{d.label}</span>
                {!d.required && <span className="text-subtle">{t('misc.Creative.optional')}</span>}: <span className="text-muted">{d.detail}</span>
                {!d.ok && d.fix && (
                  <span className="mt-0.5 block whitespace-pre-wrap break-words text-subtle" data-testid={`creative-fix-${d.id}`}>
                    {t('misc.Creative.howToFix')} <code className="select-text rounded bg-surface-2 px-1 py-0.5 text-fg">{d.fix}</code>
                  </span>
                )}
              </span>
            </li>
          ))}
          {c.location && <li className="break-all text-subtle">{t('misc.Creative.location', { path: c.location })}</li>}
          <li className="break-words text-subtle">{t('misc.Creative.license', { id: c.license.note })}</li>
        </ul>
      )}
    </div>
  )
}

function RoutePreview({ caps }: { caps: CreativeCapability[] }) {
  const t = useT()
  const [task, setTask] = useState<CreativeTask>('social_visual')
  const [mode, setMode] = useState<'manual' | 'intelligent' | 'free'>('intelligent')
  const [d, setD] = useState<CreativeRouteDecision | null>(null)
  useEffect(() => {
    void call('creative:route', { task, mode })
      .then(setD)
      .catch((e) => toast.error(errorMessage(e)))
  }, [task, mode, caps])
  const name = (id: string | null): string => caps.find((c) => c.id === id)?.name ?? id ?? '—'
  return (
    <Card title={t('misc.Creative.routeTitle')} testId="creative-route">
      <div className="flex flex-wrap items-center gap-2 text-[12px]">
        <select data-testid="creative-route-task" value={task} onChange={(e) => setTask(e.target.value as CreativeTask)} className="h-7 rounded-md border border-border bg-panel-2 px-1.5 text-[12px] text-fg outline-none">
          {CREATIVE_TASKS.map((x) => (
            <option key={x} value={x}>
              {taskLabel(x)}
            </option>
          ))}
        </select>
        <select data-testid="creative-route-mode" value={mode} onChange={(e) => setMode(e.target.value as typeof mode)} className="h-7 rounded-md border border-border bg-panel-2 px-1.5 text-[12px] text-fg outline-none">
          <option value="manual">Manual</option>
          <option value="intelligent">Intelligent</option>
          <option value="free">Free</option>
        </select>
        {d && (
          <span data-testid="creative-route-chosen" data-chosen={d.chosen ?? ''} className={cn('font-medium', d.chosen ? 'text-fg' : 'text-warning')}>
            → {d.chosen ? name(d.chosen) : t('misc.Creative.noChoice')}
          </span>
        )}
      </div>
      {d && (
        <>
          <p data-testid="creative-route-note" className="mt-1.5 text-[11.5px] text-muted">
            {d.note}
          </p>
          {d.candidates.length > 0 && (
            <ul className="mt-1.5 flex flex-col gap-0.5 text-[11.5px]">
              {d.candidates.map((x) => (
                <li key={x.id} className={cn('break-words', x.eligible ? 'text-fg' : 'text-subtle line-through decoration-subtle/40')}>
                  {t('misc.Creative.candidate', { name: name(x.id), score: x.score, reasons: x.reasons.join('; ') })}
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </Card>
  )
}

function ManualChoices({ st, reload }: { st: CreativeStatus; reload(): void }) {
  const t = useT()
  const adapters = st.capabilities.filter((c) => c.integration === 'adapter')
  const tasks = CREATIVE_TASKS.filter((x) => adapters.some((c) => c.tasks.includes(x)))
  const set = (task: CreativeTask, id: string): void => {
    void call('creative:setManual', { task, id: id || null })
      .then(() => toast.info(`${taskLabel(task)}: ${id ? t('misc.Creative.manualSet', { id }) : t('misc.Creative.manualCleared')}`))
      .catch((e) => toast.error(errorMessage(e)))
      .finally(reload)
  }
  return (
    <Card title={t('misc.Creative.manualTitle')} testId="creative-manual">
      <p className="mb-2 text-[11.5px] text-muted">{t('misc.Creative.manualDesc')}</p>
      <div className="grid grid-cols-1 gap-1.5 md:grid-cols-2">
        {tasks.map((x) => (
          <label key={x} className="flex items-center justify-between gap-2 text-[12px]">
            <span className="text-muted">{taskLabel(x)}</span>
            <select data-testid={`creative-manual-${x}`} value={st.settings.manual[x] ?? ''} onChange={(e) => set(x, e.target.value)} className="h-7 max-w-[220px] rounded-md border border-border bg-panel-2 px-1.5 text-[12px] text-fg outline-none">
              <option value="">{t('misc.Creative.noneOption')}</option>
              {adapters
                .filter((c) => c.tasks.includes(x))
                .map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                    {c.availability !== 'available' ? ` (${availLabel(c.availability)})` : ''}
                  </option>
                ))}
            </select>
          </label>
        ))}
      </div>
    </Card>
  )
}

export function CreativeStudioView() {
  const t = useT()
  const { st, err, load, setEnabled } = useCreative()
  if (!st) return <div className="flex flex-1 items-center justify-center text-[13px] text-muted">{err ? t('misc.Creative.loadFailed', { error: err }) : t('misc.Creative.scanning')}</div>
  const active = st.capabilities.filter((c) => c.integration === 'adapter' && c.availability === 'available').length
  const running = st.recent.filter((r) => r.status === 'running')
  return (
    <div data-testid="creative-view" className="min-h-0 flex-1 overflow-y-auto p-5">
      <div className="mx-auto flex max-w-6xl flex-col gap-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-[12px] text-muted">
            <Palette className="mr-1 inline size-3.5 text-accent" />
            {t('misc.Creative.summary', { active, total: st.capabilities.length, time: relativeTime(st.scannedAt || Date.now()) })}
          </p>
          <Button size="sm" variant="ghost" data-testid="creative-rescan" onClick={() => load(true)} title={t('misc.Creative.rescanTitle')}>
            <RefreshCw /> {t('misc.Creative.rescan')}
          </Button>
        </div>

        {running.length > 0 && (
          <Card title={t('misc.Creative.running', { n: running.length })} testId="creative-running">
            {running.map((r) => (
              <div key={r.id} className="flex items-center justify-between text-[12px]">
                <span>
                  {r.capabilityId}
                  {r.task ? ` · ${taskLabel(r.task)}` : ''} · {relativeTime(r.startedAt)}
                </span>
                <Button size="sm" variant="ghost" onClick={() => void call('creative:cancel', { runId: r.id }).then(() => load())}>
                  <Square /> {t('misc.Creative.cancel')}
                </Button>
              </div>
            ))}
          </Card>
        )}

        {CREATIVE_CATEGORIES.map((cat) => {
          // Her yetenek yalnızca ANA kategorisinde kart olarak; diğer kategorilerinde kısa satır olarak görünür
          const caps = st.capabilities.filter((c) => c.categories.includes(cat))
          const allIntegrated = caps.filter((c) => c.integration === 'adapter')
          const integrated = allIntegrated.filter((c) => c.category === cat)
          const also = allIntegrated.filter((c) => c.category !== cat)
          const discovered = caps.filter((c) => c.integration !== 'adapter' && c.category === cat)
          const activeN = allIntegrated.filter((c) => c.availability === 'available').length
          return (
            <section key={cat} data-testid={`creative-cat-${cat}`} data-active={activeN}>
              <h3 className="mb-2 flex items-center gap-2 text-[13px] font-semibold">
                {CREATIVE_CATEGORY_LABEL[cat]}
                <span className="text-[11px] font-normal text-subtle">
                  {t('misc.Creative.catCount', { active: activeN, total: allIntegrated.length })}
                </span>
              </h3>
              {also.length > 0 && (
                <div data-testid={`creative-also-${cat}`} className="mb-2 flex flex-wrap items-center gap-1.5 text-[12px] text-muted">
                  {t('misc.Creative.alsoUsed')}
                  {also.map((c) => (
                    <span key={c.id} data-cap={c.id} title={c.reason ?? c.description}>
                      <Badge tone={AVAIL_TONE[c.availability]}>
                        {c.name} · {availLabel(c.availability)}
                      </Badge>
                    </span>
                  ))}
                </div>
              )}
              {allIntegrated.length === 0 && (
                <div data-testid={`creative-empty-${cat}`} className="mb-2 rounded-lg border border-dashed border-border p-3 text-[12px] text-muted">
                  {t('misc.Creative.noneIntegrated')}{cat === 'image_editing' ? ` ${t('misc.Creative.gap.image_editing')}` : ''}
                </div>
              )}
              <div className="grid grid-cols-1 gap-2 lg:grid-cols-2">
                {integrated.map((c) => (
                  <CapabilityCard key={c.id} c={c} onToggle={(v) => setEnabled(c, v)} onChecked={() => load()} />
                ))}
              </div>
              {discovered.length > 0 && (
                <div className="mt-2">
                  <div className="mb-1 text-[11.5px] text-subtle">{t('misc.Creative.discovered')}</div>
                  <div className="grid grid-cols-1 gap-2 lg:grid-cols-2">
                    {discovered.map((c) => (
                      <CapabilityCard key={c.id} c={c} onToggle={() => {}} onChecked={() => load()} />
                    ))}
                  </div>
                </div>
              )}
            </section>
          )
        })}

        <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
          <RoutePreview caps={st.capabilities} />
          <ManualChoices st={st} reload={() => load()} />
        </div>

        <Card title={t('misc.Creative.recent', { n: st.recent.length })} testId="creative-recent">
          {st.recent.length === 0 ? (
            <p className="text-[12px] text-subtle">{t('misc.Creative.noRuns')}</p>
          ) : (
            <ul className="flex flex-col gap-1 text-[12px]">
              {st.recent.map((r) => (
                <li key={r.id} className="flex flex-wrap gap-x-2 break-words">
                  <Badge tone={r.status === 'ok' ? 'ok' : r.status === 'running' ? 'accent' : r.status === 'cancelled' ? 'neutral' : 'danger'}>{t(`misc.Creative.run.${r.status}`)}</Badge>
                  <span className="font-medium">{r.capabilityId}</span>
                  {r.task && <span className="text-muted">{taskLabel(r.task)}</span>}
                  <span className="text-subtle">{relativeTime(r.startedAt)}</span>
                  {r.finishedAt && <span className="text-subtle">{t('misc.Creative.seconds', { n: ((r.finishedAt - r.startedAt) / 1000).toFixed(1) })}</span>}
                  <span className="text-subtle">${r.costUsd.toFixed(2)}</span>
                  {r.outputs.length > 0 && <span className="text-muted">→ {r.outputs.slice(0, 3).join(', ')}{r.outputs.length > 3 ? ` +${r.outputs.length - 3}` : ''}</span>}
                  {r.error && <span className="text-danger">{r.error}</span>}
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </div>
  )
}

/** Ajan Yönetim Merkezi → Yaratıcı yetenekler sekmesi: kompakt tablo + etkinleştir/devre dışı bırak */
export function CreativeCapabilitiesTable() {
  const t = useT()
  const { st, err, setEnabled } = useCreative()
  if (!st) return <p className="p-6 text-[12px] text-subtle">{err ?? t('misc.Creative.loading')}</p>
  return (
    <div data-testid="agents-creative" className="h-full overflow-auto p-4">
      <table className="w-full border-collapse text-[12px]">
        <thead>
          <tr className="border-b border-border text-left text-[11px] text-subtle">
            <th className="py-1.5 pr-2 font-medium">{t('misc.Creative.th.cap')}</th>
            <th className="pr-2 font-medium">{t('misc.Creative.th.state')}</th>
            <th className="pr-2 font-medium">{t('misc.Creative.th.model')}</th>
            <th className="pr-2 font-medium">{t('misc.Creative.th.exec')}</th>
            <th className="pr-2 font-medium">{t('misc.Creative.th.cost')}</th>
            <th className="pr-2 font-medium">{t('misc.Creative.th.gpu')}</th>
            <th className="pr-2 font-medium">{t('misc.Creative.th.active')}</th>
            <th className="pr-2 font-medium">{t('misc.Creative.th.lastRun')}</th>
            <th className="pr-2 font-medium">{t('misc.Creative.th.lastError')}</th>
            <th className="font-medium">{t('misc.Creative.th.enabled')}</th>
          </tr>
        </thead>
        <tbody>
          {st.capabilities.map((c) => (
            <tr key={c.id} data-testid={`agents-creative-${c.id}`} data-availability={c.availability} className="border-b border-border/60 align-top">
              <td className="py-1.5 pr-2">
                <div className="font-medium">{c.name}</div>
                <div className="text-[11px] text-subtle">{c.categories.map((x) => CREATIVE_CATEGORY_LABEL[x]).join(', ')}</div>
              </td>
              <td className="pr-2" title={c.reason ?? ''}>
                <Badge tone={AVAIL_TONE[c.availability]}>{availLabel(c.availability)}</Badge>
              </td>
              <td className="max-w-[200px] truncate pr-2" title={c.models.join(', ')}>
                {c.models.join(', ') || '—'}
              </td>
              <td className="pr-2">{execLabel(c.execMode)}</td>
              <td className="pr-2">{costLabel(c.cost)}</td>
              <td className="pr-2" title={c.resources.basis}>
                {c.resources.gpu ? `≈${c.resources.vramMB} MB` : t('misc.Creative.noGpu')}
              </td>
              <td className="pr-2 tabular-nums">{c.stats.activeJobs}</td>
              <td className="pr-2">{c.stats.lastRunAt ? relativeTime(c.stats.lastRunAt) : '—'}</td>
              <td className="max-w-[220px] truncate pr-2 text-danger" title={c.stats.lastError ?? ''}>
                {c.stats.lastError ?? '—'}
              </td>
              <td>{c.integration === 'adapter' ? <Switch checked={c.enabled} onCheckedChange={(v) => setEnabled(c, v)} id={`agents-creative-toggle-${c.id}`} /> : <span className="text-[11px] text-subtle">—</span>}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
