// Anlatımlı video (Aşama 10.3): durum, ayarlar ve sahne düzenleyicili deneme.
import { useEffect, useRef, useState } from 'react'
import { Clapperboard, Loader2, Plus, Square, Trash2 } from 'lucide-react'
import type { VideoFormat, VideoResult, VideoStatus } from '@shared/types'
import { call, errorMessage, subscribe } from '../../lib/api'
import { useT } from '../../lib/i18n'
import { toast } from '../../stores/toast'
import { useApp } from '../../stores/app'
import { Button } from '../ui/button'
import { Badge, Input, Switch } from '../ui/primitives'
import { Card, Row, Segmented, Title } from './parts'

interface DraftScene {
  narration: string
  imagePrompt: string
}

// Örnek sahneler: anlatım sesi Türkçe olduğundan örnek metin bilerek Türkçe bırakılmıştır (içerik verisi, arayüz metni değil).
const EXAMPLE: DraftScene[] = [
  { narration: 'Güne bir bardak çayla başlamak gibisi yok.', imagePrompt: 'A steaming cup of Turkish tea in a tulip glass by the Bosphorus at sunrise, photo' },
  { narration: 'Boğaz, sabahın ilk ışıklarıyla uyanıyor.', imagePrompt: 'Seagulls flying over the Bosphorus bridge at sunrise, cinematic photo' }
]

export function VideoSection() {
  const t = useT()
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
    setProgress(t('set2.VideoSection.starting'))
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
      <Title desc={t('set2.VideoSection.titleDesc')}>{t('set2.VideoSection.title')}</Title>
      <Card>
        <Row label="FFmpeg" desc={st?.ffmpeg ? <span className="break-all">{`${st.ffmpeg.version} · ${st.ffmpeg.path}`}</span> : t('set2.VideoSection.ffmpegMissing')}>
          <Badge tone={st?.ffmpeg ? 'ok' : 'warn'}>{st?.ffmpeg ? t('set2.VideoSection.ready') : t('set2.VideoSection.none')}</Badge>
        </Row>
        <Row label={t('set2.VideoSection.voice')} desc={t('set2.VideoSection.voiceDesc')}>
          <Badge tone={st?.voiceInstalled ? 'ok' : 'warn'}>{st?.voiceInstalled ? t('set2.VideoSection.ready') : t('set2.VideoSection.notInstalled')}</Badge>
        </Row>
        <Row label={t('set2.VideoSection.image')} desc={t('set2.VideoSection.imageDesc')}>
          <Badge tone={st?.imageInstalled ? 'ok' : 'warn'}>{st?.imageInstalled ? t('set2.VideoSection.ready') : t('set2.VideoSection.notInstalled')}</Badge>
        </Row>
        <Row label={t('set2.VideoSection.agentVideo')} desc={t('set2.VideoSection.agentVideoDesc')}>
          <div data-testid="video-enabled" data-checked={v.enabled}>
            <Switch checked={v.enabled} disabled={!ready} onCheckedChange={(enabled) => void update({ video: { enabled } })} />
          </div>
        </Row>
        <Row label={t('set2.VideoSection.format')} desc={t('set2.VideoSection.formatDesc')}>
          <Segmented value={v.format} options={(['16:9', '9:16', '1:1'] as VideoFormat[]).map((f) => ({ value: f, label: f }))} onChange={(format) => void update({ video: { format } })} />
        </Row>
        <Row label={t('set2.VideoSection.subtitles')} desc={t('set2.VideoSection.subtitlesDesc')}>
          <Switch checked={v.subtitles} onCheckedChange={(subtitles) => void update({ video: { subtitles } })} />
        </Row>
        <Row label={t('set2.VideoSection.motion')} desc={t('set2.VideoSection.motionDesc')}>
          <Switch checked={v.motion} onCheckedChange={(motion) => void update({ video: { motion } })} />
        </Row>
      </Card>

      {ready && st!.imageInstalled && (
        <div className="mt-4" data-testid="video-editor">
          <h3 className="mb-2 text-[13px] font-semibold">{t('set2.VideoSection.try')}</h3>
          {scenes.map((s, i) => (
            <div key={i} className="mb-2 rounded-lg border border-border bg-panel p-2" data-testid="video-scene">
              <div className="mb-1 flex items-center justify-between text-[12px] text-muted">
                <span>{t('set2.VideoSection.scene', { n: i + 1 })}</span>
                <Button size="icon-sm" variant="ghost" aria-label={t('set2.VideoSection.deleteScene')} disabled={scenes.length <= 1 || busy} onClick={() => setScenes((l) => l.filter((_, j) => j !== i))}>
                  <Trash2 />
                </Button>
              </div>
              <Input placeholder={t('set2.VideoSection.narrationPh')} value={s.narration} maxLength={1500} onChange={(e) => patch(i, { narration: e.target.value })} className="mb-1" data-testid="scene-narration" />
              <Input placeholder={t('set2.VideoSection.promptPh')} value={s.imagePrompt} maxLength={4000} onChange={(e) => patch(i, { imagePrompt: e.target.value })} data-testid="scene-prompt" />
            </div>
          ))}
          <div className="flex gap-2">
            <Button size="sm" disabled={scenes.length >= 12 || busy} onClick={() => setScenes((l) => [...l, { narration: '', imagePrompt: '' }])}>
              <Plus /> {t('set2.VideoSection.addScene')}
            </Button>
            <div className="flex-1" />
            {busy && (
              <Button size="sm" variant="ghost" onClick={() => void call('video:cancel')}>
                <Square /> {t('set2.VideoSection.cancel')}
              </Button>
            )}
            <Button variant="primary" disabled={busy || !canRun} onClick={run} data-testid="video-create">
              {busy ? <Loader2 className="animate-spin" /> : <Clapperboard />} {t('set2.VideoSection.create')}
            </Button>
          </div>
          {busy && (
            <p className="mt-2 text-[12px] text-muted" data-testid="video-progress">
              {progress} — {t('set2.VideoSection.perScene')}
            </p>
          )}
          {res && (
            <figure className="mt-3" data-testid="video-result">
              <video src={res.url} controls preload="metadata" className="max-h-[480px] rounded-lg border border-border" />
              <figcaption className="mt-1 text-[12px] text-muted">
                {t('set2.VideoSection.result', {
                  duration: res.result.durationSec.toFixed(1),
                  width: res.result.width,
                  height: res.result.height,
                  scenes: res.result.scenes,
                  size: (res.result.sizeBytes / 1048576).toFixed(1),
                  elapsed: res.result.elapsedSec.toFixed(0)
                })}
                <span className="block font-mono text-subtle">{res.path}</span>
              </figcaption>
            </figure>
          )}
        </div>
      )}
    </>
  )
}
