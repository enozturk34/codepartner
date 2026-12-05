// GPU ve sistem kaynakları paneli (Aşama 10.7): canlı donanım ölçümleri, aktif modeller, iş kuyruğu ve medya işlemleri.
// Değer okunamıyorsa "—" ve nedeni gösterilir; tahmin ve ölçüm ayrı etiketlenir.
import { useCallback, useEffect, useState } from 'react'
import { Cpu, HardDrive, Loader2, MemoryStick, Pin, PinOff, RefreshCw, Square, Thermometer, Zap } from 'lucide-react'
import type { ManagedModelView, ModelState, ResourceStatus, VramAdvice, VramEstimate, WorkloadView } from '@shared/types'
import type { WorkloadPriority } from '@shared/resource-types'
import { call, errorMessage, subscribe } from '../../lib/api'
import { toast } from '../../stores/toast'
import { useApp } from '../../stores/app'
import { cn } from '../../lib/utils'
import { t as tg, useLang, useT, type MessageKey } from '../../lib/i18n'
import { Button } from '../ui/button'
import { Badge } from '../ui/primitives'
import { Card } from '../agents/charts'

const mb = (v: number | null | undefined): string => (v === null || v === undefined ? '—' : v >= 1024 ? `${(v / 1024).toFixed(1)} GB` : `${Math.round(v)} MB`)
const pct = (v: number | null | undefined): string => (v === null || v === undefined ? '—' : `%${Math.round(v)}`)
const secs = (s: number): string =>
  s < 60 ? `${s} ${tg('common.secondsShort')}` : s < 3600 ? `${Math.floor(s / 60)} ${tg('shell.ResourcesView.minShort')} ${s % 60} ${tg('common.secondsShort')}` : `${(s / 3600).toFixed(1)} ${tg('shell.ResourcesView.hourShort')}`
const since = (ts: number | null): string => (ts ? secs(Math.max(0, Math.round((Date.now() - ts) / 1000))) : '—')

const STATE_TONE: Record<ModelState, 'neutral' | 'accent' | 'ok' | 'warn' | 'danger'> = {
  unloaded: 'neutral',
  loading: 'warn',
  loaded: 'ok',
  running: 'accent',
  idle: 'ok',
  unloading: 'warn',
  error: 'danger'
}
const STATE_KEY: Record<ModelState, MessageKey> = {
  unloaded: 'shell.ResourcesView.stateUnloaded',
  loading: 'shell.ResourcesView.stateLoading',
  loaded: 'shell.ResourcesView.stateLoaded',
  running: 'shell.ResourcesView.stateRunning',
  idle: 'shell.ResourcesView.stateIdle',
  unloading: 'shell.ResourcesView.stateUnloading',
  error: 'shell.ResourcesView.stateError'
}
const PRIORITY_KEY: Record<WorkloadPriority, MessageKey> = {
  interactive: 'shell.ResourcesView.prioInteractive',
  orchestrator: 'shell.ResourcesView.prioOrchestrator',
  coding: 'shell.ResourcesView.prioCoding',
  media: 'shell.ResourcesView.prioMedia',
  background: 'shell.ResourcesView.prioBackground'
}
const KIND_KEY: Record<WorkloadView['kind'], MessageKey> = {
  llm: 'shell.ResourcesView.kindLlm',
  image: 'shell.ResourcesView.kindImage',
  tts: 'shell.ResourcesView.kindTts',
  ffmpeg: 'shell.ResourcesView.kindFfmpeg',
  creative: 'shell.ResourcesView.kindCreative'
}

function Bar({ value, max, warnAt }: { value: number; max: number; warnAt?: number }) {
  const p = max > 0 ? Math.min(100, (value / max) * 100) : 0
  return (
    <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded bg-panel-2">
      <div className={cn('h-full rounded', warnAt !== undefined && p >= warnAt ? 'bg-warning' : 'bg-accent')} style={{ width: `${p}%` }} />
    </div>
  )
}

function Kpi({ icon, label, value, sub, testId, children }: { icon: React.ReactNode; label: string; value: string; sub?: string; testId?: string; children?: React.ReactNode }) {
  return (
    <div data-testid={testId} className="rounded-lg border border-border bg-panel p-3">
      <div className="flex items-center gap-1.5 text-[11px] text-subtle [&_svg]:size-3.5">
        {icon} {label}
      </div>
      <div className="mt-1 text-[16px] font-semibold tabular-nums">{value}</div>
      {sub && <div className="mt-0.5 text-[11px] text-muted">{sub}</div>}
      {children}
    </div>
  )
}

function ModelCard({ m, onUnload, onPin, busy }: { m: ManagedModelView; onUnload(): void; onPin(v: boolean): void; busy: boolean }) {
  const t = useT()
  const lang = useLang((s) => s.lang)
  const active = m.state === 'running' || m.activeTasks.length > 0
  const inMemory = m.state !== 'unloaded' && m.state !== 'error'
  return (
    <div data-testid={`res-model-${m.key}`} className="rounded-lg border border-border bg-panel p-3">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="truncate text-[13px] font-semibold" title={m.name}>
            {m.name}
          </div>
          <div className="text-[11px] text-subtle">{m.provider === 'ollama' ? 'Ollama' : m.provider === 'comfyui' ? 'ComfyUI' : t('shell.ResourcesView.providerTts')}{m.gpu ? ' · GPU' : ' · CPU'}</div>
        </div>
        <span data-testid={`res-state-${m.key}`}>
          <Badge tone={STATE_TONE[m.state]}>
            {t(STATE_KEY[m.state])}
          </Badge>
        </span>
      </div>
      <dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1 text-[12px]">
        <dt className="text-muted">{t('shell.ResourcesView.vramMeasured')}</dt>
        <dd className="text-right tabular-nums" title={m.vram.measuredBasis ?? t('shell.ResourcesView.notMeasured')}>
          {m.gpu ? mb(m.vram.measuredMB) : t('shell.ResourcesView.noGpuUse')}
        </dd>
        <dt className="text-muted">{t('shell.ResourcesView.vramEstimated')}</dt>
        <dd className="text-right tabular-nums">{m.gpu ? mb(m.vram.estimatedMB) : '—'}</dd>
        <dt className="text-muted">{t('shell.ResourcesView.activeTask')}</dt>
        <dd className="truncate text-right" title={m.activeTasks.join(', ')}>
          {m.activeTasks.length ? m.activeTasks.join(', ') : t('shell.ResourcesView.none')}
          {m.queued ? ` · ${t('shell.ResourcesView.queuedN', { n: m.queued })}` : ''}
        </dd>
        <dt className="text-muted">{t('shell.ResourcesView.loadTime')}</dt>
        <dd className="text-right tabular-nums">{m.loadMs === null ? '—' : `${(m.loadMs / 1000).toFixed(1)} ${t('common.secondsShort')}`}</dd>
        {m.contextLength !== null && (
          <>
            <dt className="text-muted">{t('shell.ResourcesView.context')}</dt>
            <dd className="text-right tabular-nums">{m.contextLength.toLocaleString(lang === 'en' ? 'en-US' : 'tr-TR')}</dd>
          </>
        )}
        {m.expiresAt !== null && inMemory && !active && (
          <>
            <dt className="text-muted">{t('shell.ResourcesView.expires')}</dt>
            <dd className="text-right tabular-nums">{t('shell.ResourcesView.afterTime', { time: secs(Math.max(0, Math.round((m.expiresAt - Date.now()) / 1000))) })}</dd>
          </>
        )}
        {m.loadedAt !== null && inMemory && (
          <>
            <dt className="text-muted">{t('shell.ResourcesView.inMemory')}</dt>
            <dd className="text-right tabular-nums">{since(m.loadedAt)}</dd>
          </>
        )}
      </dl>
      {m.error && <div className="mt-2 break-words text-[11px] text-danger">{m.error}</div>}
      <div className="mt-2 flex gap-1.5">
        {inMemory && (
          <Button size="sm" variant="ghost" data-testid={`res-unload-${m.key}`} disabled={active || busy || m.state === 'unloading'} title={active ? t('shell.ResourcesView.unloadBusyTip') : t('shell.ResourcesView.unloadTip')} onClick={onUnload}>
            {busy ? <Loader2 className="animate-spin" /> : <Square />} {t('shell.ResourcesView.unload')}
          </Button>
        )}
        {m.provider === 'ollama' && (
          <Button size="sm" variant="ghost" data-testid={`res-pin-${m.key}`} onClick={() => onPin(!m.pinned)} title={m.pinned ? t('shell.ResourcesView.unpinTip') : t('shell.ResourcesView.pinTip')}>
            {m.pinned ? <PinOff /> : <Pin />} {m.pinned ? t('shell.ResourcesView.unpin') : t('shell.ResourcesView.pin')}
          </Button>
        )}
      </div>
    </div>
  )
}

export function ResourcesView() {
  const t = useT()
  const [st, setSt] = useState<ResourceStatus | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [advice, setAdvice] = useState<Record<string, VramAdvice & { estimate: VramEstimate | null }>>({})
  const [showAll, setShowAll] = useState(false)
  const openSettings = useApp((x) => x.openSettings)

  const load = useCallback((): void => {
    void call('resources:status')
      .then((s) => {
        setSt(s)
        setErr(null)
      })
      .catch((e) => setErr(errorMessage(e)))
  }, [])

  useEffect(() => {
    load()
    const timer = setInterval(load, 2000)
    const off = subscribe('resources:event', () => load())
    return () => {
      clearInterval(timer)
      off()
    }
  }, [load])

  if (!st) return <div className="flex flex-1 items-center justify-center text-[13px] text-muted">{err ? t('shell.ResourcesView.loadError', { error: err }) : t('shell.ResourcesView.measuring')}</div>

  const g = st.snapshot.gpus[0] ?? null
  const cap = st.settings.maxGpuPercent
  const inMem = st.models.filter((m) => m.state !== 'unloaded' || m.pinned || m.provider !== 'ollama')
  const others = st.models.filter((m) => !inMem.includes(m))
  const running = st.workloads.filter((w) => w.state === 'running')
  const queued = st.workloads.filter((w) => w.state === 'queued')
  const media = running.filter((w) => w.kind !== 'llm')

  const unload = (m: ManagedModelView): void => {
    setBusy(m.key)
    void call('resources:unload', { key: m.key })
      .then(() => toast.success(t('shell.ResourcesView.unloadedToast', { name: m.name })))
      .catch((e) => toast.error(errorMessage(e)))
      .finally(() => {
        setBusy(null)
        load()
      })
  }
  const pin = (m: ManagedModelView, v: boolean): void => {
    void call('resources:pin', { key: m.key, pinned: v })
      .then(() => toast.info(v ? t('shell.ResourcesView.pinToast', { name: m.name }) : t('shell.ResourcesView.unpinToast', { name: m.name })))
      .catch((e) => toast.error(errorMessage(e)))
      .finally(load)
  }
  const advise = (name: string): void => {
    void call('resources:advise', { name })
      .then((a) => setAdvice((x) => ({ ...x, [name]: a })))
      .catch((e) => toast.error(errorMessage(e)))
  }

  return (
    <div data-testid="resources-view" className="min-h-0 flex-1 overflow-y-auto p-5">
      <div className="mx-auto flex max-w-6xl flex-col gap-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-[12px] text-muted">
            {t('shell.ResourcesView.refreshNote')} {st.snapshot.gpus.length ? `GPU: ${g!.name}${g!.driver ? ` · ${t('shell.ResourcesView.driver', { driver: g!.driver })}` : ''}` : (st.snapshot.gpuError ?? t('shell.ResourcesView.noGpu'))}
          </p>
          <div className="flex gap-1.5">
            <Button size="sm" variant="ghost" onClick={() => openSettings('resources')}>
              {t('shell.ResourcesView.settings')}
            </Button>
            <Button size="sm" variant="ghost" onClick={load} title={t('common.refresh')}>
              <RefreshCw />
            </Button>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-2 md:grid-cols-4 xl:grid-cols-7">
          <Kpi testId="res-gpu-util" icon={<Zap />} label={t('shell.ResourcesView.kpiGpuUtil')} value={pct(g?.utilization)} sub={g ? t('shell.ResourcesView.memController', { pct: pct(g.memUtilization) }) : (st.snapshot.gpuError ?? undefined)} />
          <Kpi testId="res-vram" icon={<MemoryStick />} label="VRAM" value={g ? `${mb(g.usedMB)} / ${mb(g.totalMB)}` : '—'} sub={g ? t('shell.ResourcesView.vramSub', { pct: Math.round((g.usedMB / g.totalMB) * 100), cap }) : undefined}>
            {g && <Bar value={g.usedMB} max={g.totalMB} warnAt={cap} />}
          </Kpi>
          <Kpi testId="res-gpu-temp" icon={<Thermometer />} label={t('shell.ResourcesView.kpiGpuTemp')} value={g?.temperatureC != null ? `${g.temperatureC} °C` : '—'} sub={g?.powerW != null ? `${g.powerW.toFixed(0)} W${g.powerLimitW ? ` / ${g.powerLimitW.toFixed(0)} W` : ''}` : t('shell.ResourcesView.powerUnread')} />
          <Kpi testId="res-cpu" icon={<Cpu />} label="CPU" value={pct(st.snapshot.cpu.percent)} sub={t('shell.ResourcesView.cores', { n: st.snapshot.cpu.cores })} />
          <Kpi testId="res-cpu-temp" icon={<Thermometer />} label={t('shell.ResourcesView.kpiCpuTemp')} value={st.snapshot.cpu.temperatureC != null ? `${st.snapshot.cpu.temperatureC} °C` : '—'} sub={st.snapshot.cpu.temperatureNote ?? undefined} />
          <Kpi testId="res-ram" icon={<MemoryStick />} label="RAM" value={`${mb(st.snapshot.ram.usedMB)} / ${mb(st.snapshot.ram.totalMB)}`} sub={t('shell.ResourcesView.ramSub', { pct: Math.round(st.snapshot.ram.percent), cap: st.settings.maxRamPercent })}>
            <Bar value={st.snapshot.ram.usedMB} max={st.snapshot.ram.totalMB} warnAt={st.settings.maxRamPercent} />
          </Kpi>
          <Kpi
            testId="res-eta"
            icon={<HardDrive />}
            label={t('shell.ResourcesView.etaTitle')}
            value={st.etaFreeSec !== null ? secs(st.etaFreeSec) : '—'}
            sub={st.etaFreeBasis ?? (running.some((w) => w.gpu) ? t('shell.ResourcesView.etaUnknown') : t('shell.ResourcesView.etaNone'))}
          />
        </div>

        <Card title={t('shell.ResourcesView.activeModels', { n: inMem.length })} testId="res-models">
          {!st.ollama.running && <div className="mb-2 text-[12px] text-warning">{t('shell.ResourcesView.ollamaDown')}{st.ollama.error ? `: ${st.ollama.error}` : ''}</div>}
          <div className="grid grid-cols-1 gap-2 md:grid-cols-2 xl:grid-cols-3">
            {inMem.map((m) => (
              <ModelCard key={m.key} m={m} busy={busy === m.key} onUnload={() => unload(m)} onPin={(v) => pin(m, v)} />
            ))}
          </div>
          {others.length > 0 && (
            <div className="mt-3">
              <button className="text-[12px] text-muted hover:text-fg" onClick={() => setShowAll((v) => !v)}>
                {showAll ? '▾' : '▸'} {t('shell.ResourcesView.notInMemory', { n: others.length })}
              </button>
              {showAll && (
                <ul className="mt-2 flex flex-col gap-1.5">
                  {others.map((m) => {
                    const a = advice[m.name]
                    return (
                      <li key={m.key} className="rounded border border-border px-2.5 py-2 text-[12px]" data-testid={`res-other-${m.key}`}>
                        <div className="flex items-center justify-between gap-2">
                          <span className="truncate">{m.name}</span>
                          <span className="flex items-center gap-2">
                            <span className="text-muted tabular-nums">{t('shell.ResourcesView.estimatedLabel', { v: mb(m.vram.estimatedMB) })}{m.vram.measuredMB ? ` · ${t('shell.ResourcesView.measuredLabel', { v: mb(m.vram.measuredMB) })}` : ''}</span>
                            <Button size="sm" variant="ghost" data-testid={`res-advise-${m.key}`} onClick={() => advise(m.name)}>
                              {t('shell.ResourcesView.assess')}
                            </Button>
                          </span>
                        </div>
                        {a && (
                          <div className="mt-1.5 text-[12px]" data-testid={`res-advice-${m.key}`}>
                            <div className={cn(a.verdict === 'insufficient' ? 'text-warning' : 'text-muted')}>{a.message}</div>
                            {a.estimate && <div className="text-[11px] text-subtle">{t('shell.ResourcesView.basis', { basis: a.estimate.basis, w: mb(a.estimate.weightsMB), kv: mb(a.estimate.kvCacheMB) })}</div>}
                            {a.suggestions.length > 0 && (
                              <ul className="mt-1 list-disc pl-4 text-muted">
                                {a.suggestions.map((s, i) => (
                                  <li key={i}>{s.text}</li>
                                ))}
                              </ul>
                            )}
                          </div>
                        )}
                      </li>
                    )
                  })}
                </ul>
              )}
            </div>
          )}
        </Card>

        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <Card title={t('shell.ResourcesView.jobsTitle', { running: running.length, queued: queued.length })} testId="res-workloads">
            {st.workloads.length === 0 ? (
              <div className="text-[12px] text-muted">{t('shell.ResourcesView.noJobs')}</div>
            ) : (
              <ul className="flex flex-col gap-1.5">
                {st.workloads.map((w) => (
                  <li key={w.id} data-testid={`res-work-${w.state}`} className="rounded border border-border px-2.5 py-2 text-[12px]">
                    <div className="flex items-center justify-between gap-2">
                      <span className="flex min-w-0 items-center gap-1.5">
                        <Badge tone={w.state === 'running' ? 'accent' : 'warn'}>{w.state === 'running' ? t('shell.ResourcesView.stateRunning') : t('shell.ResourcesView.queued')}</Badge>
                        <Badge>{t(KIND_KEY[w.kind])}</Badge>
                        <span className="truncate" title={w.label}>
                          {w.label}
                        </span>
                      </span>
                      <Button size="sm" variant="ghost" title={t('shell.ResourcesView.cancel')} onClick={() => void call('resources:cancel', { id: w.id }).then((ok) => !ok && toast.info(t('shell.ResourcesView.cancelFail'))).finally(load)}>
                        <Square />
                      </Button>
                    </div>
                    <div className="mt-0.5 text-[11px] text-subtle">
                      {t(PRIORITY_KEY[w.priority])} · {w.state === 'running' ? t('shell.ResourcesView.startedAgo', { time: since(w.startedAt) }) : t('shell.ResourcesView.waiting', { time: since(w.enqueuedAt) })}
                      {w.gpu && w.needMB > 0 ? ` · ${t('shell.ResourcesView.vramApprox', { v: mb(w.needMB) })}` : ''}
                    </div>
                    {w.reason && <div className="mt-0.5 text-[11px] text-warning">{w.reason}</div>}
                    {w.warning && <div className="mt-0.5 text-[11px] text-warning">{w.warning}</div>}
                  </li>
                ))}
              </ul>
            )}
            <div className="mt-2 text-[11px] text-subtle">
              {t('shell.ResourcesView.totals', { completed: st.stats.completed, queued: st.stats.queuedTotal, cancelled: st.stats.cancelled, failed: st.stats.failed, evictions: st.stats.evictions, media: media.length })}
            </div>
          </Card>

          <Card title={t('shell.ResourcesView.comfyTitle')} testId="res-comfy">
            <dl className="grid grid-cols-2 gap-x-3 gap-y-1 text-[12px]">
              <dt className="text-muted">{t('shell.ResourcesView.comfyStatus')}</dt>
              <dd className="text-right">{!st.comfy.installed ? t('shell.ResourcesView.notInstalled') : st.comfy.running ? `${t('shell.ResourcesView.stateRunning')}${st.comfy.pid ? ` (PID ${st.comfy.pid})` : ''}` : t('shell.ResourcesView.closed')}</dd>
              <dt className="text-muted">{t('shell.ResourcesView.activeWorkflow')}</dt>
              <dd className="truncate text-right" title={st.comfy.activeWorkflow?.label}>
                {st.comfy.activeWorkflow ? t('shell.ResourcesView.workflowInfo', { label: st.comfy.activeWorkflow.label, steps: st.comfy.activeWorkflow.steps, since: since(st.comfy.activeWorkflow.startedAt) }) : t('shell.ResourcesView.none')}
              </dd>
              <dt className="text-muted">{t('shell.ResourcesView.queue')}</dt>
              <dd className="text-right">{st.comfy.queue ? t('shell.ResourcesView.queueInfo', { running: st.comfy.queue.running, pending: st.comfy.queue.pending }) : '—'}</dd>
              <dt className="text-muted">{t('shell.ResourcesView.idleClose')}</dt>
              <dd className="text-right">{st.comfy.idleExpiresAt ? t('shell.ResourcesView.afterTime', { time: secs(Math.max(0, Math.round((st.comfy.idleExpiresAt - Date.now()) / 1000))) }) : '—'}</dd>
            </dl>
            <div className="mt-2 text-[11px] text-subtle">{t('shell.ResourcesView.modelFiles')} {st.comfy.checkpoints.map((c) => `${c.name} (${mb(c.sizeMB)})`).join(' · ')}</div>
            {st.comfy.lastError && <div className="mt-1 break-words text-[11px] text-danger">{t('shell.ResourcesView.lastError', { error: st.comfy.lastError })}</div>}
          </Card>

          <Card title={t('shell.ResourcesView.procsTitle')} testId="res-procs">
            {st.snapshot.processes.length === 0 ? (
              <div className="text-[12px] text-muted">{t('shell.ResourcesView.noProcs')}</div>
            ) : (
              <table className="w-full text-[12px]">
                <thead className="text-left text-subtle">
                  <tr>
                    <th className="font-normal">{t('shell.ResourcesView.colProcess')}</th>
                    <th className="font-normal">PID</th>
                    <th className="text-right font-normal">RAM</th>
                    <th className="text-right font-normal">CPU</th>
                  </tr>
                </thead>
                <tbody>
                  {st.snapshot.processes.map((p) => (
                    <tr key={p.pid}>
                      <td>
                        {p.role === 'ollama' ? 'Ollama' : p.role === 'comfyui' ? 'ComfyUI' : p.role === 'tts' ? 'TTS' : 'FFmpeg'} <span className="text-subtle">({p.name})</span>
                      </td>
                      <td className="tabular-nums">{p.pid}</td>
                      <td className="text-right tabular-nums">{mb(p.ramMB)}</td>
                      <td className="text-right tabular-nums">{pct(p.cpuPercent)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            {st.snapshot.processesNote && <div className="mt-2 text-[11px] text-subtle">{st.snapshot.processesNote}</div>}
          </Card>

          <Card title={t('shell.ResourcesView.disksTitle')} testId="res-disks">
            {st.snapshot.disks.length === 0 ? (
              <div className="text-[12px] text-muted">{t('shell.ResourcesView.noDisks')}</div>
            ) : (
              <ul className="flex flex-col gap-2 text-[12px]">
                {st.snapshot.disks.map((d) => (
                  <li key={d.path}>
                    <div className="flex justify-between">
                      <span>
                        {d.path} <span className="text-subtle">({d.label})</span>
                      </span>
                      <span className="tabular-nums text-muted">
                        {t('shell.ResourcesView.diskFree', { free: d.freeGB, total: d.totalGB })}
                      </span>
                    </div>
                    <Bar value={d.totalGB - d.freeGB} max={d.totalGB} warnAt={90} />
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      </div>
    </div>
  )
}
