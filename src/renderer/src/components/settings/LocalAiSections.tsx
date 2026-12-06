// Aşama 10.1: yerel model yöneticisi (GPU/VRAM + Ollama) ve Türkçe ses ayarları.
import { useEffect, useRef, useState } from 'react'
import { Download, Loader2, Play, Power, PowerOff, RefreshCw, Trash2, X } from 'lucide-react'
import type { LocalAiStatus, OllamaPullProgress, TtsResult, TtsStyle, VoiceStatus } from '@shared/types'
import { TTS_STYLES } from '@shared/types'
import { LOCAL_MODEL_CATALOG, localModelFit, type LocalModelFit, type LocalModelUse } from '@shared/local-model-catalog'
import { call, errorMessage, subscribe } from '../../lib/api'
import { cn, formatBytes } from '../../lib/utils'
import { t as tt, useLang, useT, type MessageKey } from '../../lib/i18n'
import { toast } from '../../stores/toast'
import { useApp } from '../../stores/app'
import { useModels } from '../../stores/models'
import { useSpeech } from '../../stores/speech'
import { Button } from '../ui/button'
import { Badge, Input, Switch } from '../ui/primitives'
import { Card, Row, Segmented, Title } from './parts'

/** Sayı biçimlendirme yerel ayarı: arayüz diline göre */
const numLocale = (): string => (useLang.getState().lang === 'tr' ? 'tr-TR' : 'en-US')

/** Ses stili etiketleri (arayüz dili); ana süreç için @shared/types içindeki TTS_STYLE_LABEL kullanılmaya devam eder */
const STYLE_LABEL: Record<TtsStyle, MessageKey> = {
  neutral: 'set1.Voice.style.neutral',
  calm: 'set1.Voice.style.calm',
  cheerful: 'set1.Voice.style.cheerful',
  empathetic: 'set1.Voice.style.empathetic',
  sad: 'set1.Voice.style.sad',
  surprised: 'set1.Voice.style.surprised',
  angry: 'set1.Voice.style.angry'
}

function VramBar({ total, used }: { total: number; used: number }) {
  const pct = Math.min(100, Math.round((used / Math.max(1, total)) * 100))
  return (
    <div className="h-2 w-full overflow-hidden rounded bg-panel-2" title={`${used} / ${total} MB`}>
      <div className={cn('h-full', pct > 90 ? 'bg-danger' : pct > 70 ? 'bg-warn' : 'bg-accent')} style={{ width: `${pct}%` }} />
    </div>
  )
}

const USE_LABEL: Record<LocalModelUse, MessageKey> = {
  general: 'set1.Local.use.general',
  vision: 'set1.Local.use.vision',
  code: 'set1.Local.use.code',
  reasoning: 'set1.Local.use.reasoning'
}
const FIT_BADGE: Record<LocalModelFit, { tone: 'ok' | 'warn'; label: MessageKey; tip: MessageKey }> = {
  gpu: { tone: 'ok', label: 'set1.Local.fit.gpu', tip: 'set1.Local.fit.gpuTip' },
  partial: { tone: 'warn', label: 'set1.Local.fit.partial', tip: 'set1.Local.fit.partialTip' },
  cpu: { tone: 'warn', label: 'set1.Local.fit.cpu', tip: 'set1.Local.fit.cpuTip' }
}

const pctOf = (p: OllamaPullProgress | undefined): number | null => (p?.total && p.completed !== null ? Math.round((p.completed / p.total) * 100) : null)

/** GPU durumu + Ollama modelleri: indirme, yükleme/boşaltma, silme (ad yazılarak onay) */
export function LocalModelManager() {
  const t = useT()
  const [st, setSt] = useState<LocalAiStatus | null>(null)
  const [loading, setLoading] = useState(false)
  const [pullName, setPullName] = useState('')
  const [pulls, setPulls] = useState<Record<string, OllamaPullProgress>>({})
  const [busy, setBusy] = useState<string | null>(null)
  const [confirmDel, setConfirmDel] = useState<{ name: string; typed: string } | null>(null)
  const refreshModels = useModels((s) => s.refresh)
  const localContext = useApp((s) => s.settings?.agent.localContext ?? 0)
  const updateSettings = useApp((s) => s.updateSettings)

  const load = (): void => {
    setLoading(true)
    void call('localAi:status')
      .then(setSt)
      .catch((e) => toast.error(errorMessage(e)))
      .finally(() => setLoading(false))
  }
  useEffect(() => {
    load()
    return subscribe('localAi:event', (ev) => {
      if (ev.type === 'pull') setPulls((p) => ({ ...p, [ev.name]: ev.progress }))
      if (ev.type === 'pull-done') {
        setPulls((p) => {
          const n = { ...p }
          delete n[ev.name]
          return n
        })
        if (ev.ok) toast.success(tt('set1.Local.pulled', { name: ev.name }))
        else toast.error(tt('set1.Local.pullFailed', { name: ev.name, error: ev.error ?? tt('set1.Local.couldNotPull') }))
        load()
        void refreshModels(true)
      }
    })
  }, [])

  const act = async (name: string, fn: () => Promise<unknown>, ok: string): Promise<void> => {
    setBusy(name)
    try {
      await fn()
      toast.success(ok)
      load()
    } catch (e) {
      toast.error(errorMessage(e))
    } finally {
      setBusy(null)
    }
  }

  const startPull = (name: string): void => {
    void call('localAi:pull', { name })
      .then((r) => {
        if (r.started) setPulls((p) => ({ ...p, [name]: { status: t('set1.Local.starting'), digest: null, total: null, completed: null, error: null } }))
      })
      .catch((e) => toast.error(errorMessage(e)))
  }

  const gpu = st?.gpus[0]
  const nf = (n: number): string => n.toLocaleString(numLocale())
  return (
    <div className="mb-6" data-testid="local-model-manager">
      <div className="mb-2 flex items-center justify-between">
        <h3 className="text-[13px] font-semibold">{t('set1.Local.title')}</h3>
        <Button size="sm" onClick={load} disabled={loading}>
          <RefreshCw className={cn(loading && 'animate-spin')} /> {t('set1.Local.refresh')}
        </Button>
      </div>
      <Card>
        <Row
          label={gpu ? gpu.name : 'GPU'}
          desc={
            gpu
              ? t('set1.Local.gpuDesc', {
                  used: nf(gpu.usedMB),
                  total: nf(gpu.totalMB),
                  free: nf(gpu.freeMB),
                  util: gpu.utilization !== null ? t('set1.Local.gpuUtil', { n: gpu.utilization }) : '',
                  driver: gpu.driver ? t('set1.Local.gpuDriver', { driver: gpu.driver }) : ''
                })
              : t('set1.Local.noGpu')
          }
        >
          <div className="w-48" data-testid="vram-bar">{gpu && <VramBar total={gpu.totalMB} used={gpu.usedMB} />}</div>
        </Row>
        {gpu && gpu.freeMB < 4000 && (
          <div className="border-b border-border py-2 text-[12px] text-warn last:border-b-0">
            {t('set1.Local.lowVram')}
          </div>
        )}
        <Row
          label="Ollama"
          desc={st ? (st.ollama.running ? t('set1.Local.ollamaVersion', { version: st.ollama.version ?? '', url: st.ollama.baseUrl }) : t('set1.Local.ollamaDown', { url: st.ollama.baseUrl })) : '…'}
        >
          <Badge tone={st?.ollama.running ? 'ok' : 'warn'}>{st?.ollama.running ? t('set1.Local.running') : t('set1.Local.off')}</Badge>
        </Row>
        {/* 2.1: Ollama bağlam penceresi (num_ctx). Küçük pencere = eski konuşma görülmez; büyük pencere = daha çok ekran kartı belleği */}
        <Row label={t('set1.Local.ctxTitle')} desc={t('set1.Local.ctxDesc')}>
          <div data-testid="local-context">
            <Segmented
              value={localContext}
              options={[
                { value: 0, label: t('set1.Local.ctxAuto') },
                { value: 8192, label: '8K' },
                { value: 16384, label: '16K' },
                { value: 32768, label: '32K' }
              ]}
              onChange={(v) => void updateSettings({ agent: { localContext: v } })}
            />
          </div>
        </Row>
      </Card>

      {st?.ollama.running && (
        <>
          <div className="mt-3 flex gap-2">
            <Input
              data-testid="pull-name"
              placeholder={t('set1.Local.pullPh')}
              value={pullName}
              onChange={(e) => setPullName(e.target.value)}
              className="flex-1"
            />
            <Button
              data-testid="pull-start"
              disabled={!pullName.trim() || !!pulls[pullName.trim()]}
              onClick={() => startPull(pullName.trim())}
            >
              <Download /> {t('set1.Local.pull')}
            </Button>
          </div>
          {Object.entries(pulls).map(([name, p]) => (
            <div key={name} className="mt-2 rounded-lg border border-border bg-panel px-3 py-2 text-[12px]" data-testid="pull-progress">
              <div className="flex items-center justify-between">
                <span className="font-mono">{name}</span>
                <span className="flex items-center gap-2 text-muted">
                  {p.status}
                  {pctOf(p) !== null && ` · %${pctOf(p)}`}
                  {p.total ? ` · ${formatBytes(p.completed ?? 0)} / ${formatBytes(p.total)}` : ''}
                  <Button size="icon-sm" variant="ghost" title={t('set1.Local.cancel')} onClick={() => void call('localAi:cancelPull', { name })}>
                    <X />
                  </Button>
                </span>
              </div>
              {pctOf(p) !== null && (
                <div className="mt-1 h-1.5 overflow-hidden rounded bg-panel-2">
                  <div className="h-full bg-accent" style={{ width: `${pctOf(p)}%` }} />
                </div>
              )}
            </div>
          ))}
          <div className="mt-4 mb-1 text-[13px] font-semibold">{t('set1.Local.recTitle')}</div>
          <div className="mb-2 text-[12px] text-muted">{gpu ? t('set1.Local.recDesc', { vram: nf(gpu.totalMB) }) : t('set1.Local.recDescNoGpu')}</div>
          <div className="overflow-hidden rounded-lg border border-border" data-testid="model-catalog">
            {LOCAL_MODEL_CATALOG.map((c) => {
              const installed = st.ollama.models.some((m) => m.name === c.name)
              const fit = FIT_BADGE[localModelFit(c.sizeGB, gpu?.totalMB ?? null)]
              return (
                <div key={c.name} className="flex items-center justify-between gap-3 border-b border-border px-4 py-2.5 last:border-b-0" data-testid="catalog-model-row">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 text-[13px] font-medium">
                      <span className="font-mono">{c.name}</span>
                      <Badge tone={fit.tone} title={t(fit.tip)}>
                        {t(fit.label)}
                      </Badge>
                    </div>
                    <div className="text-[12px] text-muted">{[...c.uses.map((u) => t(USE_LABEL[u])), formatBytes(c.sizeGB * 1e9)].join(' · ')}</div>
                  </div>
                  {installed ? (
                    <Badge tone="ok">{t('set1.Local.installed')}</Badge>
                  ) : (
                    <Button size="sm" variant="ghost" data-testid="catalog-pull" disabled={!!pulls[c.name]} onClick={() => startPull(c.name)}>
                      {pulls[c.name] ? <Loader2 className="animate-spin" /> : <Download />} {t('set1.Local.pull')}
                    </Button>
                  )}
                </div>
              )
            })}
          </div>
          <div className="mt-4 mb-1 text-[13px] font-semibold">{t('set1.Local.installedTitle')}</div>
          <div className="overflow-hidden rounded-lg border border-border">
            {st.ollama.models.length === 0 && <div className="px-4 py-3 text-[12px] text-muted">{t('set1.Local.noModels')}</div>}
            {st.ollama.models.map((m) => {
              const needMB = m.sizeBytes ? (m.sizeBytes / 1048576) * 1.2 : null
              const fit = gpu && needMB ? (gpu.freeMB + (m.loaded ? (m.loaded.vramBytes ?? 0) / 1048576 : 0) >= needMB ? 'ok' : 'partial') : null
              return (
                <div key={m.name} className="border-b border-border px-4 py-2.5 last:border-b-0" data-testid="local-model-row">
                  <div className="flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 text-[13px] font-medium">
                        <span className="font-mono">{m.name}</span>
                        {m.loaded && <Badge tone="ok">{t('set1.Local.inMemory')}</Badge>}
                        {fit === 'partial' && !m.loaded && (
                          <Badge tone="warn" title={t('set1.Local.vramTooltip')}>
                            {t('set1.Local.vramShort')}
                          </Badge>
                        )}
                      </div>
                      <div className="text-[12px] text-muted">
                        {[m.parameterSize, m.quantization, m.sizeBytes ? formatBytes(m.sizeBytes) : null, m.loaded?.contextLength ? t('set1.Local.context', { n: nf(m.loaded.contextLength) }) : null].filter(Boolean).join(' · ')}
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-1">
                      {m.loaded ? (
                        <Button size="sm" variant="ghost" disabled={busy === m.name} onClick={() => void act(m.name, () => call('localAi:unload', { name: m.name }), t('set1.Local.unloaded', { name: m.name }))}>
                          <PowerOff /> {t('set1.Local.unload')}
                        </Button>
                      ) : (
                        <Button size="sm" variant="ghost" disabled={busy === m.name} onClick={() => void act(m.name, () => call('localAi:load', { name: m.name }), t('set1.Local.loadedToast', { name: m.name }))}>
                          {busy === m.name ? <Loader2 className="animate-spin" /> : <Power />} {t('set1.Local.load')}
                        </Button>
                      )}
                      <Button size="icon-sm" variant="ghost" title={t('set1.Local.deleteModel')} aria-label={t('set1.Local.deleteModel')} onClick={() => setConfirmDel({ name: m.name, typed: '' })}>
                        <Trash2 />
                      </Button>
                    </div>
                  </div>
                  {confirmDel?.name === m.name && (
                    <div className="mt-2 flex items-center gap-2 rounded-md border border-danger/40 bg-danger/5 p-2 text-[12px]">
                      <span className="text-danger">{t('set1.Local.confirmType')}</span>
                      <Input className="h-7 flex-1" value={confirmDel.typed} onChange={(e) => setConfirmDel({ name: m.name, typed: e.target.value })} placeholder={m.name} />
                      <Button
                        size="sm"
                        variant="danger"
                        disabled={confirmDel.typed !== m.name}
                        onClick={() => {
                          const name = m.name
                          setConfirmDel(null)
                          void act(name, () => call('localAi:delete', { name, confirmName: name }), t('set1.Local.deleted', { name }))
                        }}
                      >
                        {t('set1.Common.delete')}
                      </Button>
                      <Button size="sm" variant="ghost" onClick={() => setConfirmDel(null)}>
                        {t('set1.Common.cancel')}
                      </Button>
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        </>
      )}
    </div>
  )
}

/** Türkçe ses ayarları: ortam kurulumu, motor/stil/hız, önizleme */
export function VoiceSection() {
  const t = useT()
  const v = useApp((s) => s.settings?.voice)
  const update = useApp((s) => s.updateSettings)
  const [st, setSt] = useState<VoiceStatus | null>(null)
  const [log, setLog] = useState<string[]>([])
  // Örnek metin Türkçe ses motoruna okutulur; bilerek Türkçe bırakıldı (çevrilmez)
  const [text, setText] = useState('Merhaba! Ben CodePartner. Randevunuz 14.10.2026 saat 09:30\'da.')
  const [previewing, setPreviewing] = useState(false)
  const [last, setLast] = useState<TtsResult | null>(null)
  const audioRef = useRef<HTMLAudioElement>(null)
  const urlRef = useRef<string | null>(null)

  const load = (health = false): void => void call('voice:status', { health }).then(setSt).catch((e) => toast.error(errorMessage(e)))
  useEffect(() => {
    load(false)
    const off = subscribe('localAi:event', (ev) => {
      if (ev.type === 'voice-install') setLog((l) => [...l.slice(-200), ev.line])
      if (ev.type === 'voice-install-done') {
        if (ev.ok) toast.success(tt('set1.Voice.installed'))
        else toast.error(ev.error ?? tt('set1.Voice.installFailed'))
        load(true)
        void useSpeech.getState().refreshStatus()
      }
    })
    return () => {
      off()
      if (urlRef.current) URL.revokeObjectURL(urlRef.current)
    }
  }, [])

  if (!v) return null
  const installing = st?.installing || (log.length > 0 && !log.some((l) => l.startsWith('✔')) && st?.installed === false)
  return (
    <>
      <Title desc={t('set1.Voice.desc')}>{t('set1.Voice.title')}</Title>
      <Card>
        <Row
          label={t('set1.Voice.env')}
          desc={
            st?.installed
              ? t('set1.Voice.envReady', {
                  dir: st.runtimeDir,
                  health: st.health ? t('set1.Voice.envHealth', { python: st.health.python, torch: st.health.torch ?? '?' }) : ''
                })
              : t('set1.Voice.envNotReady')
          }
        >
          {st?.installed ? (
            <Button size="sm" onClick={() => load(true)} data-testid="voice-health">
              {t('set1.Voice.healthCheck')}
            </Button>
          ) : (
            <Button
              size="sm"
              variant="primary"
              disabled={!!installing}
              data-testid="voice-install"
              onClick={() => {
                setLog([])
                void call('voice:install').catch((e) => toast.error(errorMessage(e)))
                setSt((s) => (s ? { ...s, installing: true } : s))
              }}
            >
              {installing ? <Loader2 className="animate-spin" /> : <Download />} {t('set1.Voice.install')}
            </Button>
          )}
        </Row>
        {st?.error && <div className="border-b border-border py-2 text-[12px] text-danger">{st.error}</div>}
        <Row label={t('set1.Voice.agentCan')} desc={t('set1.Voice.agentCanDesc')}>
          <Switch checked={v.enabled} disabled={!st?.installed} onCheckedChange={(enabled) => void update({ voice: { enabled } })} />
        </Row>
        <Row label={t('set1.Voice.autoRead')} desc={t('set1.Voice.autoReadDesc')}>
          <div data-testid="voice-auto-read" data-checked={v.autoRead}>
            <Switch checked={v.autoRead} disabled={!st?.installed} onCheckedChange={(autoRead) => void update({ voice: { autoRead } })} />
          </div>
        </Row>
        <Row label={t('set1.Voice.engine')} desc={v.engine === 'ema' ? t('set1.Voice.engineEma') : t('set1.Voice.engineAhenk')}>
          <Segmented value={v.engine} options={[{ value: 'ema', label: 'EMA Lightning' }, { value: 'ahenk-cep', label: 'Ahenk Cep' }]} onChange={(engine) => void update({ voice: { engine } })} />
        </Row>
        {v.engine === 'ahenk-cep' && (
          <>
            <Row label={t('set1.Voice.emotion')} desc={t('set1.Voice.emotionDesc')}>
              <select
                className="h-8 rounded-md border border-border bg-panel-2 px-2 text-[13px]"
                value={v.style}
                onChange={(e) => void update({ voice: { style: e.target.value as typeof v.style } })}
              >
                {TTS_STYLES.map((s) => (
                  <option key={s} value={s}>
                    {t(STYLE_LABEL[s])}
                  </option>
                ))}
              </select>
            </Row>
            <Row label={t('set1.Voice.quality')} desc={t('set1.Voice.qualityDesc')}>
              <Segmented value={v.steps} options={[{ value: 16, label: '16' }, { value: 8, label: '8' }, { value: 4, label: '4' }]} onChange={(steps) => void update({ voice: { steps } })} />
            </Row>
          </>
        )}
        <Row label={t('set1.Voice.speed')} desc={`${v.speed.toFixed(2)}×`}>
          <input type="range" min={0.5} max={2} step={0.05} value={v.speed} onChange={(e) => void update({ voice: { speed: Number(e.target.value) } })} className="w-40" />
        </Row>
        <Row label={t('set1.Voice.threads')} desc={t('set1.Voice.threadsDesc')}>
          <Segmented value={v.threads} options={[2, 4, 8, 12].map((n) => ({ value: n, label: String(n) }))} onChange={(threads) => void update({ voice: { threads } })} />
        </Row>
      </Card>

      {log.length > 0 && (
        <pre className="mt-3 max-h-48 overflow-auto rounded-lg border border-border bg-panel-2 p-2 font-mono text-[11px] text-muted" data-testid="voice-install-log">
          {log.join('\n')}
        </pre>
      )}

      {st?.installed && (
        <div className="mt-4">
          <h3 className="mb-2 text-[13px] font-semibold">{t('set1.Voice.try')}</h3>
          <div className="flex gap-2">
            <Input value={text} onChange={(e) => setText(e.target.value)} className="flex-1" maxLength={1000} data-testid="voice-text" />
            <Button
              variant="primary"
              disabled={previewing || !text.trim()}
              data-testid="voice-preview"
              onClick={() => {
                setPreviewing(true)
                void call('voice:preview', { text })
                  .then(({ result, wavBase64 }) => {
                    setLast(result)
                    const bytes = Uint8Array.from(atob(wavBase64), (c) => c.charCodeAt(0))
                    if (urlRef.current) URL.revokeObjectURL(urlRef.current)
                    urlRef.current = URL.createObjectURL(new Blob([bytes], { type: 'audio/wav' }))
                    if (audioRef.current) {
                      audioRef.current.src = urlRef.current
                      void audioRef.current.play().catch(() => {})
                    }
                  })
                  .catch((e) => toast.error(errorMessage(e)))
                  .finally(() => setPreviewing(false))
              }}
            >
              {previewing ? <Loader2 className="animate-spin" /> : <Play />} {t('set1.Voice.listen')}
            </Button>
          </div>
          <audio ref={audioRef} controls className="mt-2 w-full" data-testid="voice-audio" />
          {last && (
            <div className="mt-1 text-[12px] text-muted" data-testid="voice-result">
              {t('set1.Voice.result', {
                duration: last.durationSec.toFixed(1),
                elapsed: last.elapsedSec.toFixed(1),
                rtf: last.rtf ? t('set1.Voice.resultRtf', { x: (1 / last.rtf).toFixed(1) }) : '',
                engine: last.engine
              })}
              {last.style ? ` · ${t(STYLE_LABEL[last.style])}` : ''}
            </div>
          )}
        </div>
      )}
      <p className="mt-4 text-[11px] text-subtle">{st?.attribution}</p>
    </>
  )
}
