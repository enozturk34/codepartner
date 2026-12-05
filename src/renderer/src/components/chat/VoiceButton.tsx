// Sesli mesaj (1.0.2): mikrofon kaydı → yerel Whisper ile yazıya çevirme → metin yazma kutusuna eklenir (gözden geçirip gönderilir).
// Ses bilgisayardan çıkmaz. Kayıt en fazla 5 dakika; Esc kaydı iptal eder.
import { useEffect, useRef, useState } from 'react'
import { Loader2, Mic, Square } from 'lucide-react'
import { call, errorMessage } from '../../lib/api'
import { useT } from '../../lib/i18n'
import { toast } from '../../stores/toast'
import { cn } from '../../lib/utils'

const MAX_SEC = 300

export async function blobToBase64(b: Blob): Promise<string> {
  const bytes = new Uint8Array(await b.arrayBuffer())
  let s = ''
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(s)
}

type Status = { available: boolean; reason: string | null } | null

export function VoiceButton({ onText, disabled }: { onText(text: string): void; disabled?: boolean }) {
  const tr = useT()
  const [status, setStatus] = useState<Status>(null)
  const [state, setState] = useState<'idle' | 'recording' | 'transcribing'>('idle')
  const [sec, setSec] = useState(0)
  const rec = useRef<{ mr: MediaRecorder; stream: MediaStream; chunks: Blob[]; cancelled: boolean; timer: ReturnType<typeof setInterval> } | null>(null)

  useEffect(() => {
    void call('voice:sttStatus', {})
      .then((s) => setStatus({ available: s.available, reason: s.reason }))
      .catch(() => setStatus({ available: false, reason: tr('chat2.VoiceButton.statusFailed') }))
    return () => {
      const r = rec.current
      if (r) {
        r.cancelled = true
        clearInterval(r.timer)
        r.stream.getTracks().forEach((t) => t.stop())
      }
    }
  }, [])

  const finish = async (chunks: Blob[], mime: string): Promise<void> => {
    setState('transcribing')
    try {
      const blob = new Blob(chunks, { type: mime })
      const r = await call('voice:transcribe', { audioBase64: await blobToBase64(blob), mime: mime.split(';')[0] ?? 'audio/webm', language: 'tr' })
      if (r.text.trim()) onText(r.text.trim())
      else toast.info(tr('chat2.VoiceButton.noSpeech'))
    } catch (err) {
      toast.error(errorMessage(err))
    } finally {
      setState('idle')
    }
  }

  const start = async (): Promise<void> => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } })
      const mime = MediaRecorder.isTypeSupported('audio/webm;codecs=opus') ? 'audio/webm;codecs=opus' : 'audio/webm'
      const mr = new MediaRecorder(stream, { mimeType: mime })
      const chunks: Blob[] = []
      const timer = setInterval(() => {
        setSec((s) => {
          if (s + 1 >= MAX_SEC) rec.current?.mr.stop()
          return s + 1
        })
      }, 1000)
      rec.current = { mr, stream, chunks, cancelled: false, timer }
      mr.ondataavailable = (e) => e.data.size && chunks.push(e.data)
      mr.onstop = () => {
        const r = rec.current
        clearInterval(timer)
        stream.getTracks().forEach((t) => t.stop())
        rec.current = null
        if (r?.cancelled) {
          setState('idle')
          return
        }
        void finish(chunks, mime)
      }
      setSec(0)
      mr.start(250)
      setState('recording')
    } catch (err) {
      const name = err instanceof DOMException ? err.name : ''
      toast.error(name === 'NotAllowedError' ? tr('chat2.VoiceButton.micDenied') : name === 'NotFoundError' ? tr('chat2.VoiceButton.micNotFound') : tr('chat2.VoiceButton.micFailed', { error: errorMessage(err) }))
      setState('idle')
    }
  }

  const stop = (cancel = false): void => {
    const r = rec.current
    if (!r) return
    r.cancelled = cancel
    r.mr.stop()
  }

  useEffect(() => {
    if (state !== 'recording') return
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') stop(true)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [state])

  const unavailable = status !== null && !status.available
  const title =
    state === 'recording'
      ? tr('chat2.VoiceButton.titleRecording')
      : state === 'transcribing'
        ? tr('chat2.VoiceButton.titleTranscribing')
        : unavailable
          ? tr('chat2.VoiceButton.titleUnavailable', { reason: status?.reason ?? '' })
          : tr('chat2.VoiceButton.titleIdle')
  return (
    <button
      type="button"
      data-testid="voice-button"
      data-state={state}
      data-available={status?.available ?? ''}
      disabled={disabled || unavailable || state === 'transcribing' || status === null}
      onClick={() => (state === 'recording' ? stop(false) : void start())}
      title={title}
      aria-label={state === 'recording' ? tr('chat2.VoiceButton.ariaStop') : tr('chat2.VoiceButton.ariaVoice')}
      className={cn(
        'flex h-8 shrink-0 items-center gap-1.5 rounded-md px-2 text-[12px] disabled:cursor-not-allowed disabled:opacity-45',
        state === 'recording' ? 'animate-pulse bg-danger/15 text-danger' : 'text-muted hover:bg-hover hover:text-fg'
      )}
    >
      {state === 'recording' ? <Square className="size-3.5 fill-current" /> : state === 'transcribing' ? <Loader2 className="size-4 animate-spin" /> : <Mic className="size-4" />}
      {state === 'recording' && `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`}
      {state === 'transcribing' && tr('chat2.VoiceButton.transcribing')}
    </button>
  )
}
