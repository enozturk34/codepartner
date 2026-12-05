// Sohbette sesli okuma: yanıt konuşma parçalarına bölünür, parçalar sırayla üretilip çalınır.
// Bir parça çalarken sonraki parça üretilir (ilk ses kısa sürede başlar). Tek oynatıcı; yeni okuma öncekini durdurur.
import { create } from 'zustand'
import { call, errorMessage } from '../lib/api'
import { splitForSpeech, toSpeechText } from '@shared/speech-text'
import { t, useLang } from '../lib/i18n'
import { toast } from './toast'

type Status = 'idle' | 'loading' | 'playing'

interface SpeechState {
  /** Ses ortamı kurulu mu (null: henüz bilinmiyor) */
  installed: boolean | null
  messageId: string | null
  status: Status
  /** Okunan parça / toplam */
  part: number
  parts: number
  refreshStatus(): Promise<void>
  speak(messageId: string, markdown: string): Promise<void>
  stop(): void
}

let audio: HTMLAudioElement | null = null
let token = 0
let currentUrl: string | null = null
/** Çalan parçanın bekleyen sözü (durdurulunca çözülür, döngü takılı kalmaz) */
let finishPlaying: (() => void) | null = null

function player(): HTMLAudioElement {
  if (!audio) {
    audio = new Audio()
    audio.setAttribute('data-testid', 'speech-audio')
    audio.style.display = 'none'
    document.body.appendChild(audio)
  }
  return audio
}

function toUrl(b64: string): string {
  const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))
  return URL.createObjectURL(new Blob([bytes], { type: 'audio/wav' }))
}

function playUrl(url: string, my: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const a = player()
    if (currentUrl) URL.revokeObjectURL(currentUrl)
    currentUrl = url
    const done = (): void => {
      a.onended = null
      a.onerror = null
      finishPlaying = null
      resolve()
    }
    finishPlaying = done
    a.onended = done
    a.onerror = () => (my === token ? reject(new Error(t('chat2.speech.playFailed'))) : done())
    a.src = url
    a.play().catch((e: unknown) => (my === token ? reject(e instanceof Error ? e : new Error(String(e))) : done()))
  })
}

export const useSpeech = create<SpeechState>((set, get) => ({
  installed: null,
  messageId: null,
  status: 'idle',
  part: 0,
  parts: 0,

  async refreshStatus() {
    try {
      const st = await call('voice:status', {})
      set({ installed: st.installed })
    } catch {
      set({ installed: false })
    }
  },

  async speak(messageId, markdown) {
    get().stop()
    const my = ++token
    const parts = splitForSpeech(toSpeechText(markdown, useLang.getState().lang))
    if (!parts.length) return
    set({ messageId, status: 'loading', part: 0, parts: parts.length })
    const synth = (i: number): Promise<string> => call('voice:read', { text: parts[i]!.slice(0, 2000) }).then((r) => toUrl(r.wavBase64))
    try {
      let next: Promise<string> | null = synth(0)
      for (let i = 0; i < parts.length && next; i++) {
        const url = await next
        if (my !== token) {
          URL.revokeObjectURL(url)
          return
        }
        // Bu parça çalarken sonraki üretilir
        next = i + 1 < parts.length ? synth(i + 1) : null
        next?.catch(() => {})
        set({ status: 'playing', part: i + 1 })
        await playUrl(url, my)
        if (my !== token) return
      }
    } catch (e) {
      if (my === token) toast.error(t('chat2.speech.error', { error: errorMessage(e) }))
    } finally {
      if (my === token) set({ messageId: null, status: 'idle', part: 0, parts: 0 })
    }
  },

  stop() {
    token++
    finishPlaying?.()
    if (audio) {
      audio.pause()
      audio.removeAttribute('src')
      audio.load()
    }
    if (currentUrl) {
      URL.revokeObjectURL(currentUrl)
      currentUrl = null
    }
    set({ messageId: null, status: 'idle', part: 0, parts: 0 })
  }
}))
