// Aşama 10.1: yerel model yöneticisi (GPU/VRAM + Ollama) ve Türkçe ses ayarları.
import { useEffect, useRef, useState } from 'react'
import { Download, Loader2, Play, Power, PowerOff, RefreshCw, Trash2, X } from 'lucide-react'
import type { LocalAiStatus, OllamaPullProgress, TtsResult, VoiceStatus } from '@shared/types'
import { TTS_STYLES, TTS_STYLE_LABEL } from '@shared/types'
import { call, errorMessage, subscribe } from '../../lib/api'
import { cn, formatBytes } from '../../lib/utils'
import { toast } from '../../stores/toast'
import { useApp } from '../../stores/app'
import { useModels } from '../../stores/models'
import { useSpeech } from '../../stores/speech'
import { Button } from '../ui/button'
import { Badge, Input, Switch } from '../ui/primitives'
import { Card, Row, Segmented, Title } from './parts'

function VramBar({ total, used }: { total: number; used: number }) {
  const pct = Math.min(100, Math.round((used / Math.max(1, total)) * 100))
  return (
    <div className="h-2 w-full overflow-hidden rounded bg-panel-2" title={`${used} / ${total} MB`}>
      <div className={cn('h-full', pct > 90 ? 'bg-danger' : pct > 70 ? 'bg-warn' : 'bg-accent')} style={{ width: `${pct}%` }} />
    </div>
  )
}

const pctOf = (p: OllamaPullProgress | undefined): number | null => (p?.total && p.completed !== null ? Math.round((p.completed / p.total) * 100) : null)

/** GPU durumu + Ollama modelleri: indirme, yükleme/boşaltma, silme (ad yazılarak onay) */
export function LocalModelManager() {
  const [st, setSt] = useState<LocalAiStatus | null>(null)
  const [loading, setLoading] = useState(false)
  const [pullName, setPullName] = useState('')
  const [pulls, setPulls] = useState<Record<string, OllamaPullProgress>>({})
  const [busy, setBusy] = useState<string | null>(null)
  const [confirmDel, setConfirmDel] = useState<{ name: string; typed: string } | null>(null)
  const refreshModels = useModels((s) => s.refresh)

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
        if (ev.ok) toast.success(`${ev.name} indirildi`)
        else toast.error(`${ev.name}: ${ev.error ?? 'indirilemedi'}`)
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

  const gpu = st?.gpus[0]
  return (
    <div className="mb-6" data-testid="local-model-manager">
      <div className="mb-2 flex items-center justify-between">
        <h3 className="text-[13px] font-semibold">GPU ve model yöneticisi</h3>
        <Button size="sm" onClick={load} disabled={loading}>
          <RefreshCw className={cn(loading && 'animate-spin')} /> GPU ve Ollama durumunu yenile
        </Button>
      </div>
      <Card>
        <Row
          label={gpu ? gpu.name : 'GPU'}
          desc={
            gpu
              ? `${gpu.usedMB.toLocaleString('tr-TR')} / ${gpu.totalMB.toLocaleString('tr-TR')} MB kullanımda · boş ${gpu.freeMB.toLocaleString('tr-TR')} MB${gpu.utilization !== null ? ` · yük %${gpu.utilization}` : ''}${gpu.driver ? ` · sürücü ${gpu.driver}` : ''}`
              : 'NVIDIA GPU bilgisi okunamadı (nvidia-smi yok). Modeller CPU ile çalışabilir.'
          }
        >
          <div className="w-48" data-testid="vram-bar">{gpu && <VramBar total={gpu.totalMB} used={gpu.usedMB} />}</div>
        </Row>
        {gpu && gpu.freeMB < 4000 && (
          <div className="border-b border-border py-2 text-[12px] text-warn last:border-b-0">
            Boş VRAM az. Başka bir uygulama (oyun, 3B/video düzenleyici) GPU'yu kullanıyor olabilir; yerel modeller kısmen CPU'da çalışıp yavaşlar.
          </div>
        )}
        <Row label="Ollama" desc={st ? (st.ollama.running ? `Sürüm ${st.ollama.version} · ${st.ollama.baseUrl}` : `${st.ollama.baseUrl} adresinde çalışmıyor. Ollama uygulamasını başlatın.`) : '…'}>
          <Badge tone={st?.ollama.running ? 'ok' : 'warn'}>{st?.ollama.running ? 'çalışıyor' : 'kapalı'}</Badge>
        </Row>
      </Card>

      {st?.ollama.running && (
        <>
          <div className="mt-3 flex gap-2">
            <Input
              data-testid="pull-name"
              placeholder="Model adı, ör. gemma4:12b"
              value={pullName}
              onChange={(e) => setPullName(e.target.value)}
              className="flex-1"
            />
            <Button
              data-testid="pull-start"
              disabled={!pullName.trim() || !!pulls[pullName.trim()]}
              onClick={() => {
                const name = pullName.trim()
                void call('localAi:pull', { name })
                  .then((r) => {
                    if (r.started) setPulls((p) => ({ ...p, [name]: { status: 'başlatılıyor', digest: null, total: null, completed: null, error: null } }))
                  })
                  .catch((e) => toast.error(errorMessage(e)))
              }}
            >
              <Download /> İndir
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
                  <Button size="icon-sm" variant="ghost" title="İptal" onClick={() => void call('localAi:cancelPull', { name })}>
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
          <div className="mt-3 overflow-hidden rounded-lg border border-border">
            {st.ollama.models.length === 0 && <div className="px-4 py-3 text-[12px] text-muted">Kurulu model yok.</div>}
            {st.ollama.models.map((m) => {
              const needMB = m.sizeBytes ? (m.sizeBytes / 1048576) * 1.2 : null
              const fit = gpu && needMB ? (gpu.freeMB + (m.loaded ? (m.loaded.vramBytes ?? 0) / 1048576 : 0) >= needMB ? 'ok' : 'partial') : null
              return (
                <div key={m.name} className="border-b border-border px-4 py-2.5 last:border-b-0" data-testid="local-model-row">
                  <div className="flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 text-[13px] font-medium">
                        <span className="font-mono">{m.name}</span>
                        {m.loaded && <Badge tone="ok">bellekte</Badge>}
                        {fit === 'partial' && !m.loaded && (
                          <Badge tone="warn" title="Şu anki boş VRAM'e tamamen sığmaz; kısmen CPU'da çalışır">
                            VRAM yetersiz
                          </Badge>
                        )}
                      </div>
                      <div className="text-[12px] text-muted">
                        {[m.parameterSize, m.quantization, m.sizeBytes ? formatBytes(m.sizeBytes) : null, m.loaded?.contextLength ? `bağlam ${m.loaded.contextLength.toLocaleString('tr-TR')}` : null].filter(Boolean).join(' · ')}
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-1">
                      {m.loaded ? (
                        <Button size="sm" variant="ghost" disabled={busy === m.name} onClick={() => void act(m.name, () => call('localAi:unload', { name: m.name }), `${m.name} bellekten boşaltıldı`)}>
                          <PowerOff /> Boşalt
                        </Button>
                      ) : (
                        <Button size="sm" variant="ghost" disabled={busy === m.name} onClick={() => void act(m.name, () => call('localAi:load', { name: m.name }), `${m.name} belleğe yüklendi`)}>
                          {busy === m.name ? <Loader2 className="animate-spin" /> : <Power />} Yükle
                        </Button>
                      )}
                      <Button size="icon-sm" variant="ghost" title="Modeli sil" aria-label="Modeli sil" onClick={() => setConfirmDel({ name: m.name, typed: '' })}>
                        <Trash2 />
                      </Button>
                    </div>
                  </div>
                  {confirmDel?.name === m.name && (
                    <div className="mt-2 flex items-center gap-2 rounded-md border border-danger/40 bg-danger/5 p-2 text-[12px]">
                      <span className="text-danger">Geri alınamaz. Onay için adı yazın:</span>
                      <Input className="h-7 flex-1" value={confirmDel.typed} onChange={(e) => setConfirmDel({ name: m.name, typed: e.target.value })} placeholder={m.name} />
                      <Button
                        size="sm"
                        variant="danger"
                        disabled={confirmDel.typed !== m.name}
                        onClick={() => {
                          const name = m.name
                          setConfirmDel(null)
                          void act(name, () => call('localAi:delete', { name, confirmName: name }), `${name} silindi`)
                        }}
                      >
                        Sil
                      </Button>
                      <Button size="sm" variant="ghost" onClick={() => setConfirmDel(null)}>
                        Vazgeç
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
  const v = useApp((s) => s.settings?.voice)
  const update = useApp((s) => s.updateSettings)
  const [st, setSt] = useState<VoiceStatus | null>(null)
  const [log, setLog] = useState<string[]>([])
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
        if (ev.ok) toast.success('Türkçe ses ortamı kuruldu')
        else toast.error(ev.error ?? 'Kurulum başarısız')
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
      <Title desc="Türkçe metinden konuşma tamamen bu bilgisayarda üretilir (internet gerekmez; ilk kullanımda model ağırlıkları bir kez indirilir). Ses CPU'da çalışır, GPU belleğini yerel dil modeline bırakır.">
        Ses (Türkçe)
      </Title>
      <Card>
        <Row
          label="Ses ortamı"
          desc={
            st?.installed
              ? `Kurulu · ${st.runtimeDir}${st.health ? ` · Python ${st.health.python}, torch ${st.health.torch ?? '?'}` : ''}`
              : 'Kurulu değil. Kurulum ≈300 MB indirir (PyTorch CPU, EMA Lightning, Ahenk metin normalleştirici), diskte ≈1 GB yer kaplar. Python 3.11–3.13 gerekir.'
          }
        >
          {st?.installed ? (
            <Button size="sm" onClick={() => load(true)} data-testid="voice-health">
              Sağlık kontrolü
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
              {installing ? <Loader2 className="animate-spin" /> : <Download />} Kur
            </Button>
          )}
        </Row>
        {st?.error && <div className="border-b border-border py-2 text-[12px] text-danger">{st.error}</div>}
        <Row label="Ajan seslendirebilsin" desc="Açıkken ajan text_to_speech aracıyla proje içinde yeni .wav dosyaları oluşturabilir (yazma izni kuralları geçerlidir).">
          <Switch checked={v.enabled} disabled={!st?.installed} onCheckedChange={(enabled) => void update({ voice: { enabled } })} />
        </Row>
        <Row label="Yanıtları otomatik sesli oku" desc="Açıkken açık sohbetteki tamamlanan asistan yanıtları otomatik okunur. Her yanıtın altındaki 'Sesli oku' düğmesi her zaman kullanılabilir.">
          <div data-testid="voice-auto-read" data-checked={v.autoRead}>
            <Switch checked={v.autoRead} disabled={!st?.installed} onCheckedChange={(autoRead) => void update({ voice: { autoRead } })} />
          </div>
        </Row>
        <Row label="Motor" desc={v.engine === 'ema' ? 'EMA Lightning: tek nötr ses, çok hızlı (Apache-2.0).' : 'Ahenk Cep: duygu stilleri (CC BY 4.0, atıf gerekir).'}>
          <Segmented value={v.engine} options={[{ value: 'ema', label: 'EMA Lightning' }, { value: 'ahenk-cep', label: 'Ahenk Cep' }]} onChange={(engine) => void update({ voice: { engine } })} />
        </Row>
        {v.engine === 'ahenk-cep' && (
          <>
            <Row label="Duygu" desc="Varsayılan stil; ajan görev başına farklı stil seçebilir.">
              <select
                className="h-8 rounded-md border border-border bg-panel-2 px-2 text-[13px]"
                value={v.style}
                onChange={(e) => void update({ voice: { style: e.target.value as typeof v.style } })}
              >
                {TTS_STYLES.map((s) => (
                  <option key={s} value={s}>
                    {TTS_STYLE_LABEL[s]}
                  </option>
                ))}
              </select>
            </Row>
            <Row label="Kalite" desc="16 adım en doğal, 8 adım ≈2 kat hızlı, 4 adım belirgin şekilde daha az doğal.">
              <Segmented value={v.steps} options={[{ value: 16, label: '16' }, { value: 8, label: '8' }, { value: 4, label: '4' }]} onChange={(steps) => void update({ voice: { steps } })} />
            </Row>
          </>
        )}
        <Row label="Hız" desc={`${v.speed.toFixed(2)}×`}>
          <input type="range" min={0.5} max={2} step={0.05} value={v.speed} onChange={(e) => void update({ voice: { speed: Number(e.target.value) } })} className="w-40" />
        </Row>
        <Row label="CPU iş parçacığı" desc="Oyun veya ağır uygulamalar açıkken düşük tutun.">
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
          <h3 className="mb-2 text-[13px] font-semibold">Dene</h3>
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
              {previewing ? <Loader2 className="animate-spin" /> : <Play />} Dinle
            </Button>
          </div>
          <audio ref={audioRef} controls className="mt-2 w-full" data-testid="voice-audio" />
          {last && (
            <div className="mt-1 text-[12px] text-muted" data-testid="voice-result">
              {last.durationSec.toFixed(1)} sn ses · {last.elapsedSec.toFixed(1)} sn'de üretildi{last.rtf ? ` (gerçek zamanın ${(1 / last.rtf).toFixed(1)}×)` : ''} · {last.engine}
              {last.style ? ` · ${TTS_STYLE_LABEL[last.style]}` : ''}
            </div>
          )}
        </div>
      )}
      <p className="mt-4 text-[11px] text-subtle">{st?.attribution}</p>
    </>
  )
}
