// Görsel üretimi (Aşama 10.2): ComfyUI + Z-Image Turbo kurulumu, ayarlar ve deneme.
import { useEffect, useState } from 'react'
import { Download, Loader2, Play } from 'lucide-react'
import type { ImageResult, ImageStatus } from '@shared/types'
import { call, errorMessage, subscribe } from '../../lib/api'
import { formatBytes } from '../../lib/utils'
import { toast } from '../../stores/toast'
import { useApp } from '../../stores/app'
import { Button } from '../ui/button'
import { Input, Switch } from '../ui/primitives'
import { Card, Row, Segmented, Title } from './parts'

const SIZES = ['1024x1024', '1216x832', '832x1216', '768x768']

export function ImageSection() {
  const s = useApp((x) => x.settings?.image)
  const update = useApp((x) => x.updateSettings)
  const [st, setSt] = useState<ImageStatus | null>(null)
  const [log, setLog] = useState<string[]>([])
  const [dl, setDl] = useState<Record<string, { done: number; total: number }>>({})
  const [prompt, setPrompt] = useState('A cozy Istanbul street at dusk, warm lights, red tram, cinematic photo')
  const [busy, setBusy] = useState(false)
  const [img, setImg] = useState<{ src: string; result: ImageResult } | null>(null)

  const load = (): void => void call('image:status').then(setSt).catch((e) => toast.error(errorMessage(e)))
  useEffect(() => {
    load()
    return subscribe('localAi:event', (ev) => {
      if (ev.type === 'image-install') setLog((l) => [...l.slice(-200), ev.line])
      if (ev.type === 'image-download') setDl((d) => ({ ...d, [ev.name]: { done: ev.done, total: ev.total } }))
      if (ev.type === 'image-install-done') {
        if (ev.ok) toast.success('Görsel üretimi ortamı kuruldu')
        else toast.error(ev.error ?? 'Kurulum başarısız')
        load()
      }
    })
  }, [])

  if (!s) return null
  const ready = !!st?.appInstalled && !!st.modelsInstalled
  const generate = (): void => {
    setBusy(true)
    void call('image:generate', { prompt })
      .then(({ pngBase64, result }) => setImg({ src: `data:image/png;base64,${pngBase64}`, result }))
      .catch((e) => toast.error(errorMessage(e)))
      .finally(() => {
        setBusy(false)
        load()
      })
  }

  return (
    <>
      <Title desc="Görseller tamamen bu bilgisayarda, ComfyUI ve Z-Image Turbo ile üretilir. ComfyUI yalnızca kullanıldığında arka planda başlar ve 10 dakika boşta kalınca kapanır.">
        Görsel üretimi
      </Title>
      <Card>
        <Row
          label="Ortam"
          desc={
            ready
              ? `Kurulu · ${st!.runtimeDir}${st!.running ? ' · çalışıyor' : ''}`
              : `Kurulu değil. Kurulum ≈${st?.downloadGB ?? 16} GB indirir (ComfyUI, CUDA PyTorch, Z-Image Turbo int8, Qwen3-4B fp8, VAE); model dosyaları SHA-256 ile doğrulanır.`
          }
        >
          {!ready && (
            <Button
              size="sm"
              variant="primary"
              disabled={!!st?.installing}
              data-testid="image-install"
              onClick={() => {
                setLog([])
                void call('image:install').catch((e) => toast.error(errorMessage(e)))
                setSt((x) => (x ? { ...x, installing: true } : x))
              }}
            >
              {st?.installing ? <Loader2 className="animate-spin" /> : <Download />} Kur
            </Button>
          )}
        </Row>
        <Row label="Ajan görsel üretebilsin" desc="Açıkken ajan generate_image aracıyla proje içinde yeni .png dosyaları oluşturabilir (yazma izni kuralları geçerlidir).">
          <div data-testid="image-enabled" data-checked={s.enabled}>
            <Switch checked={s.enabled} disabled={!ready} onCheckedChange={(enabled) => void update({ image: { enabled } })} />
          </div>
        </Row>
        <Row label="Varsayılan boyut" desc="Z-Image Turbo 1024×1024 civarında en iyi sonucu verir.">
          <Segmented
            value={`${s.width}x${s.height}`}
            options={SIZES.map((v) => ({ value: v, label: v.replace('x', '×') }))}
            onChange={(v) => {
              const [w, h] = v.split('x').map(Number)
              void update({ image: { width: w!, height: h! } })
            }}
          />
        </Row>
        <Row label="Adım sayısı" desc="Turbo model için 8 önerilir; daha fazlası belirgin iyileşme sağlamaz.">
          <Segmented value={s.steps} options={[4, 8, 12].map((n) => ({ value: n, label: String(n) }))} onChange={(steps) => void update({ image: { steps } })} />
        </Row>
        <Row label="Gerekirse yerel LLM'i bellekten boşalt" desc="Boş VRAM yetmezse bellekteki Ollama modeli boşaltılır; sonraki sohbet isteğinde Ollama onu yeniden yükler.">
          <Switch checked={s.autoUnloadLlm} onCheckedChange={(autoUnloadLlm) => void update({ image: { autoUnloadLlm } })} />
        </Row>
      </Card>

      {Object.entries(dl).map(([name, d]) => (
        <div key={name} className="mt-2 text-[12px] text-muted" data-testid="image-download">
          <div className="flex justify-between">
            <span className="font-mono">{name}</span>
            <span>
              {formatBytes(d.done)} / {formatBytes(d.total)}
            </span>
          </div>
          <div className="mt-1 h-1.5 overflow-hidden rounded bg-panel-2">
            <div className="h-full bg-accent" style={{ width: `${Math.round((d.done / d.total) * 100)}%` }} />
          </div>
        </div>
      ))}
      {log.length > 0 && (
        <pre className="mt-3 max-h-48 overflow-auto rounded-lg border border-border bg-panel-2 p-2 font-mono text-[11px] text-muted" data-testid="image-install-log">
          {log.join('\n')}
        </pre>
      )}

      {ready && (
        <div className="mt-4">
          <h3 className="mb-2 text-[13px] font-semibold">Dene</h3>
          <div className="flex gap-2">
            <Input value={prompt} onChange={(e) => setPrompt(e.target.value)} className="flex-1" maxLength={4000} data-testid="image-prompt" />
            <Button variant="primary" disabled={busy || !prompt.trim()} data-testid="image-generate" onClick={generate}>
              {busy ? <Loader2 className="animate-spin" /> : <Play />} Üret
            </Button>
          </div>
          {busy && <p className="mt-2 text-[12px] text-muted">İlk üretimde ComfyUI başlatılır ve model belleğe yüklenir; bu 30–90 sn sürebilir.</p>}
          {img && (
            <figure className="mt-3" data-testid="image-result">
              <img src={img.src} alt={prompt} className="max-h-[480px] rounded-lg border border-border" />
              <figcaption className="mt-1 text-[12px] text-muted">
                {img.result.width}×{img.result.height} · {img.result.steps} adım · seed {img.result.seed} · {img.result.elapsedSec.toFixed(1)} sn · {img.result.model}
              </figcaption>
            </figure>
          )}
        </div>
      )}
      <p className="mt-4 text-[11px] text-subtle">{st?.license}</p>
    </>
  )
}
