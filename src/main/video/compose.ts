// Anlatımlı video için saf yardımcılar (Aşama 10.3): biçimler, sahne klibi ve birleştirme FFmpeg argümanları,
// altyazı (SRT) üretimi. Dosya sistemi veya süreç erişimi yok — birim testleriyle doğrulanır.
import type { VideoFormat } from '@shared/types'

export const FORMATS: Record<VideoFormat, { width: number; height: number; image: { width: number; height: number } }> = {
  // Z-Image ≈1 MP'de en iyi; görsel en-boy oranına uygun üretilip videoya ölçeklenir
  '16:9': { width: 1920, height: 1080, image: { width: 1344, height: 768 } },
  '9:16': { width: 1080, height: 1920, image: { width: 768, height: 1344 } },
  '1:1': { width: 1080, height: 1080, image: { width: 1024, height: 1024 } }
}
/** Altyazı parçası en fazla bu kadar karakter (2 satır); dar biçimlerde satırlar kısalır */
export const CUE_CHARS: Record<VideoFormat, number> = { '16:9': 84, '9:16': 56, '1:1': 64 }
export const FPS = 30
/** Anlatımsız sahnenin süresi ve anlatım sonrası boşluk (sn) */
export const SILENT_SCENE_SEC = 3
export const TAIL_PAD_SEC = 0.5
const FADE_SEC = 0.3

const n = (x: number): string => (Math.round(x * 1000) / 1000).toString()

export interface ClipSpec {
  image: string
  audio: string | null
  durationSec: number
  width: number
  height: number
  motion: boolean
  /** Ken Burns yönü: içeri yakınlaşma (true) / uzaklaşma (false) */
  zoomIn: boolean
  out: string
}

/** Tek sahne: görsel (+ isteğe bağlı kamera hareketi) + ses → H.264/AAC klip */
export function sceneClipArgs(c: ClipSpec): string[] {
  const { width: W, height: H } = c
  const frames = Math.max(1, Math.ceil(c.durationSec * FPS))
  const fadeOut = Math.max(0, c.durationSec - FADE_SEC)
  const video = c.motion
    ? `[0:v]scale=${W * 2}:${H * 2}:force_original_aspect_ratio=increase,crop=${W * 2}:${H * 2},` +
      `zoompan=z='${c.zoomIn ? `min(1+0.10*on/${frames},1.10)` : `max(1.10-0.10*on/${frames},1.0)`}':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=${frames}:s=${W}x${H}:fps=${FPS},`
    : `[0:v]scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H},fps=${FPS},`
  const vf = `${video}format=yuv420p,fade=t=in:st=0:d=${FADE_SEC},fade=t=out:st=${n(fadeOut)}:d=${FADE_SEC}[v]`
  const af = `[1:a]aresample=48000,aformat=channel_layouts=stereo,apad[a]`
  return [
    ...(c.motion ? ['-framerate', String(FPS), '-i', c.image] : ['-loop', '1', '-framerate', String(FPS), '-i', c.image]),
    ...(c.audio ? ['-i', c.audio] : ['-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo']),
    '-filter_complex',
    `${vf};${af}`,
    '-map',
    '[v]',
    '-map',
    '[a]',
    '-t',
    n(c.durationSec),
    '-r',
    String(FPS),
    '-c:v',
    'libx264',
    '-preset',
    'veryfast',
    '-crf',
    '20',
    '-pix_fmt',
    'yuv420p',
    '-c:a',
    'aac',
    '-b:a',
    '192k',
    '-ar',
    '48000',
    '-ac',
    '2',
    c.out
  ]
}

/** Klipleri birleştirir; altyazı isteniyorsa yakılır (subs.srt çalışma klasöründe — Windows yol kaçışından kaçınılır) */
export function concatArgs(listFile: string, out: string, burnSubtitles: boolean, height: number): string[] {
  // libass SRT için varsayılan PlayResY 288: yazı boyutu dikey videoda biraz küçültülür
  const size = height > 1500 ? 11 : 16
  return [
    '-f',
    'concat',
    '-safe',
    '0',
    '-i',
    listFile,
    ...(burnSubtitles
      ? ['-vf', `subtitles=subs.srt:force_style='FontName=Segoe UI,FontSize=${size},PrimaryColour=&H00FFFFFF,OutlineColour=&H80000000,BorderStyle=1,Outline=2,Shadow=0,MarginV=${height > 1500 ? 60 : 24}'`, '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-pix_fmt', 'yuv420p', '-c:a', 'copy']
      : ['-c', 'copy']),
    '-movflags',
    '+faststart',
    out
  ]
}

/** concat demuxer listesi; yollar tek tırnakla, içteki tırnaklar kaçışlı */
export function concatList(files: string[]): string {
  return files.map((f) => `file '${f.replace(/\\/g, '/').replace(/'/g, "'\\''")}'`).join('\n') + '\n'
}

export function srtTime(sec: number): string {
  const ms = Math.max(0, Math.round(sec * 1000))
  const h = Math.floor(ms / 3_600_000)
  const m = Math.floor((ms % 3_600_000) / 60_000)
  const s = Math.floor((ms % 60_000) / 1000)
  const pad = (x: number, w = 2): string => String(x).padStart(w, '0')
  return `${pad(h)}:${pad(m)}:${pad(s)},${pad(ms % 1000, 3)}`
}

/** Anlatımı altyazı parçalarına böler (en fazla 2 satır × ~42 karakter), süreyi uzunlukla orantılı dağıtır */
export function sceneCues(text: string, start: number, speechSec: number, maxChars = 84): Array<{ start: number; end: number; text: string }> {
  const words = text.replace(/\s+/g, ' ').trim().split(' ').filter(Boolean)
  if (!words.length || speechSec <= 0) return []
  const chunks: string[] = []
  let cur = ''
  for (const w of words) {
    const next = cur ? `${cur} ${w}` : w
    // Cümle sonunda, sınır yakınsa yeni parçaya geç
    if (next.length > maxChars && cur) {
      chunks.push(cur)
      cur = w
    } else if (/[.!?…]$/.test(w) && next.length > maxChars * 0.5) {
      chunks.push(next)
      cur = ''
    } else cur = next
  }
  if (cur) chunks.push(cur)
  const total = chunks.reduce((a, c) => a + c.length, 0)
  let t = start
  return chunks.map((c) => {
    const d = (c.length / total) * speechSec
    const cue = { start: t, end: t + d, text: twoLines(c, maxChars / 2) }
    t += d
    return cue
  })
}

function twoLines(s: string, lineMax: number): string {
  if (s.length <= lineMax) return s
  // Ortaya en yakın boşlukta böl
  const mid = s.length / 2
  let best = -1
  for (let i = 0; i < s.length; i++) if (s[i] === ' ' && (best < 0 || Math.abs(i - mid) < Math.abs(best - mid))) best = i
  return best < 0 ? s : `${s.slice(0, best)}\n${s.slice(best + 1)}`
}

export function buildSrt(cues: Array<{ start: number; end: number; text: string }>): string {
  return cues.map((c, i) => `${i + 1}\n${srtTime(c.start)} --> ${srtTime(c.end)}\n${c.text}\n`).join('\n')
}
