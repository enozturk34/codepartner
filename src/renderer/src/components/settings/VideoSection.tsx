// Anlatımlı video (Aşama 10.3): durum, ayarlar ve sahne düzenleyicili deneme.
import { useEffect, useRef, useState } from 'react'
import { Clapperboard, Loader2, Plus, Square, Trash2 } from 'lucide-react'
import type { VideoFormat, VideoResult, VideoStatus } from '@shared/types'
import { call, errorMessage, subscribe } from '../../lib/api'
import { toast } from '../../stores/toast'
import { useApp } from '../../stores/app'
import { Button } from '../ui/button'
import { Badge, Input, Switch } from '../ui/primitives'
import { Card, Row, Segmented, Title } from './parts'

interface DraftScene {
  narration: string
  imagePrompt: string
}

const EXAMPLE: DraftScene[] = [
  { narration: 'Güne bir bardak çayla başlamak gibisi yok.', imagePrompt: 'A steaming cup of Turkish tea in a tulip glass by the Bosphorus at sunrise, photo' },
  { narration: 'Boğaz, sabahın ilk ışıklarıyla uyanıyor.', imagePrompt: 'Seagulls flying over the Bosphorus bridge at sunrise, cinematic photo' }
]

export function VideoSection() {
  const v = useApp((s) => s.settings?.video)
  const update = useApp((s) => s.updateSettings)
  const [st, setSt] = useState<VideoStatus | null>(null)
  const [scenes, setScenes] = useState<DraftScene[]>(EXAMPLE)
  const [busy, setBusy] = useState(false)
  const [progress, setProgress] = useState('')
  const [res, setRes] = useState<{ result: VideoResult; path: string; url: string } | null>(null)
  const urlRef = useRef<string | null>(null)

  useEffect(() => {
    void call('video:status').then(setSt).catch((e) => toast.error(errorMessage(e)))
    const off = subscribe('localAi:event', (ev) => {
      if (ev.type === 'video-progress') setProgress(ev.message)
    })
    return () => {
      off()
      if (urlRef.current) URL.revokeObjectURL(urlRef.current)
    }
  }, [])

  if (!v) return null
  const ready = !!st?.ffmpeg && st.voiceInstalled
  const canRun = ready && st!.imageInstalled && scenes.every((s) => s.imagePrompt.trim().length >= 3)
  const patch = (i: number, p: Partial<DraftScene>): void => setScenes((l) => l.map((s, j) => (j === i ? { ...s, ...p } : s)))

  const run = (): void => {
    setBusy(true)
    setRes(null)
    setProgress('Başlatılıyor…')
    void call('video:create', { scenes: scenes.map((s) => ({ narration: s.narration.trim() || undefined, imagePrompt: s.imagePrompt.trim() })), format: v.format, subtitles: v.subtitles, motion: v.motion })
      .then(({ result, path, mp4Base64 }) => {
        const bytes = Uint8Array.from(atob(mp4Base64), (c) => c.charCodeAt(0))
        if (urlRef.current) URL.revokeObjectURL(urlRef.current)
        urlRef.current = URL.createObjectURL(new Blob([bytes], { type: 'video/mp4' }))
        setRes({ result, path, url: urlRef.current })
      })
      .catch((e) => toast.error(errorMessage(e)))
      .finally(() => {
        setBusy(false)
        setProgress('')
      })
  }

  return (
    <>
      <Title desc="Sahnelerden Türkçe anlatımlı video: her sahneye yerel görsel (Z-Image) ve yerel Türkçe ses, altyazı ve yavaş kamera hareketi eklenir; FFmpeg ile MP4 olarak birleştirilir. Tamamen bu bilgisayarda çalışır.">
        Video üretimi
      </Title>
      <Card>
        <Row label="FFmpeg" desc={st?.ffmpeg ? <span className="break-all">{`${st.ffmpeg.version} · ${st.ffmpeg.path}`}</span> :'Bulunamadı. FFmpeg kurun (ör. winget install Gyan.FFmpeg) ve CodePartner\'ı yeniden başlatın.'}>
          <Badge tone={st?.ffmpeg ? 'ok' : 'warn'}>{st?.ffmpeg ? 'hazır' : 'yok'}</Badge>
        </Row>
        <Row label="Türkçe ses" desc="Anlatım için gerekli (Ayarlar → Ses).">
          <Badge tone={st?.voiceInstalled ? 'ok' : 'warn'}>{st?.voiceInstalled ? 'hazır' : 'kurulu değil'}</Badge>
        </Row>
        <Row label="Görsel üretimi" desc="İstemle görsel üretmek için gerekli (Ayarlar → Görsel üretimi). Ajan projedeki görselleri de kullanabilir.">
          <Badge tone={st?.imageInstalled ? 'ok' : 'warn'}>{st?.imageInstalled ? 'hazır' : 'kurulu değil'}</Badge>
        </Row>
        <Row label="Ajan video üretebilsin" desc="Açıkken ajan create_video aracıyla proje içinde yeni .mp4 (ve .srt) oluşturabilir (yazma izni kuralları geçerlidir).">
          <div data-testid="video-enabled" data-checked={v.enabled}>
            <Switch checked={v.enabled} disabled={!ready} onCheckedChange={(enabled) => void update({ video: { enabled } })} />
          </div>
        </Row>
        <Row label="Biçim" desc="16:9 yatay (YouTube/web), 9:16 dikey (Reels/Shorts), 1:1 kare.">
          <Segmented value={v.format} options={(['16:9', '9:16', '1:1'] as VideoFormat[]).map((f) => ({ value: f, label: f }))} onChange={(format) => void update({ video: { format } })} />
        </Row>
        <Row label="Altyazı" desc="Anlatım videoya yazılır; aynı adla .srt dosyası da kaydedilir.">
          <Switch checked={v.subtitles} onCheckedChange={(subtitles) => void update({ video: { subtitles } })} />
        </Row>
        <Row label="Kamera hareketi" desc="Görsellerde yavaş yakınlaşma/uzaklaşma.">
          <Switch checked={v.motion} onCheckedChange={(motion) => void update({ video: { motion } })} />
        </Row>
      </Card>

      {ready && st!.imageInstalled && (
        <div className="mt-4" data-testid="video-editor">
          <h3 className="mb-2 text-[13px] font-semibold">Dene</h3>
          {scenes.map((s, i) => (
            <div key={i} className="mb-2 rounded-lg border border-border bg-panel p-2" data-testid="video-scene">
              <div className="mb-1 flex items-center justify-between text-[12px] text-muted">
                <span>Sahne {i + 1}</span>
                <Button size="icon-sm" variant="ghost" aria-label="Sahneyi sil" disabled={scenes.length <= 1 || busy} onClick={() => setScenes((l) => l.filter((_, j) => j !== i))}>
                  <Trash2 />
                </Button>
              </div>
              <Input placeholder="Anlatım (Türkçe)" value={s.narration} maxLength={1500} onChange={(e) => patch(i, { narration: e.target.value })} className="mb-1" data-testid="scene-narration" />
              <Input placeholder="Görsel istemi (İngilizce önerilir)" value={s.imagePrompt} maxLength={4000} onChange={(e) => patch(i, { imagePrompt: e.target.value })} data-testid="scene-prompt" />
            </div>
          ))}
          <div className="flex gap-2">
            <Button size="sm" disabled={scenes.length >= 12 || busy} onClick={() => setScenes((l) => [...l, { narration: '', imagePrompt: '' }])}>
              <Plus /> Sahne ekle
            </Button>
            <div className="flex-1" />
            {busy && (
              <Button size="sm" variant="ghost" onClick={() => void call('video:cancel')}>
                <Square /> İptal
              </Button>
            )}
            <Button variant="primary" disabled={busy || !canRun} onClick={run} data-testid="video-create">
              {busy ? <Loader2 className="animate-spin" /> : <Clapperboard />} Video oluştur
            </Button>
          </div>
          {busy && (
            <p className="mt-2 text-[12px] text-muted" data-testid="video-progress">
              {progress} — sahne başına ≈10–45 sn (ilk görselde ComfyUI başlar)
            </p>
          )}
          {res && (
            <figure className="mt-3" data-testid="video-result">
              <video src={res.url} controls preload="metadata" className="max-h-[480px] rounded-lg border border-border" />
              <figcaption className="mt-1 text-[12px] text-muted">
                {res.result.durationSec.toFixed(1)} sn · {res.result.width}×{res.result.height} · {res.result.scenes} sahne · {(res.result.sizeBytes / 1048576).toFixed(1)} MB · {res.result.elapsedSec.toFixed(0)} sn'de üretildi
                <span className="block font-mono text-subtle">{res.path}</span>
              </figcaption>
            </figure>
          )}
        </div>
      )}
    </>
  )
}
