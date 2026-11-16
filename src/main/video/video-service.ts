// Anlatımlı video hattı (Aşama 10.3): sahne başına görsel (Z-Image veya var olan görsel) + Türkçe anlatım (yerel TTS)
// + isteğe bağlı kamera hareketi → klipler → birleştirme (+ altyazı) → MP4. Tamamen yerel; geçici dosyalar silinir.
import { mkdtempSync, rmSync, statSync, writeFileSync, existsSync, copyFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { ImageRequest, ImageResult, TtsEngine, TtsResult, TtsStyle, VideoRequest, VideoResult, VideoScene } from '@shared/types'
import { buildSrt, concatArgs, concatList, CUE_CHARS, FORMATS, sceneClipArgs, sceneCues, SILENT_SCENE_SEC, TAIL_PAD_SEC } from './compose'
import { findFfmpeg, runFfmpeg, type FfmpegInfo } from './ffmpeg'

export const MAX_SCENES = 12

export interface VideoDeps {
  ffmpeg?: () => Promise<FfmpegInfo | null>
  speak?: (r: { text: string; absPath: string; engine: TtsEngine; style?: TtsStyle; speed?: number; steps?: 4 | 8 | 16 }) => Promise<TtsResult>
  generateImage?: (r: ImageRequest, signal?: AbortSignal) => Promise<{ png: Buffer; result: ImageResult }>
  voice: { engine: TtsEngine; style: TtsStyle; speed: number; steps: 4 | 8 | 16 }
  imageSteps: number
}

export type VideoProgress = (p: { stage: 'image' | 'voice' | 'clip' | 'concat'; scene: number; scenes: number; message: string }) => void

export class VideoError extends Error {
  constructor(
    message: string,
    readonly code: string
  ) {
    super(message)
  }
}

/** İstek kendi içinde tutarlı mı (dış kaynak gerektirmeyen denetimler) */
export function validateScenes(scenes: VideoScene[]): void {
  if (!scenes.length) throw new VideoError('En az bir sahne gerekli', 'NO_SCENES')
  if (scenes.length > MAX_SCENES) throw new VideoError(`En fazla ${MAX_SCENES} sahne olabilir`, 'TOO_MANY_SCENES')
  scenes.forEach((s, i) => {
    if (!s.image && !s.imagePrompt?.trim()) throw new VideoError(`Sahne ${i + 1}: görsel (image) veya görsel istemi (imagePrompt) gerekli`, 'NO_IMAGE')
    if (s.image && s.imagePrompt) throw new VideoError(`Sahne ${i + 1}: image ve imagePrompt birlikte verilemez`, 'AMBIGUOUS_IMAGE')
  })
}

/** scenes[].image mutlak ve var olan dosya olmalı (çağıran proje sınırını doğrular) */
export async function createVideo(req: VideoRequest, outAbs: string, deps: VideoDeps, onProgress: VideoProgress = () => {}, signal?: AbortSignal): Promise<VideoResult> {
  const t0 = Date.now()
  validateScenes(req.scenes)
  const ff = await (deps.ffmpeg ?? findFfmpeg)()
  if (!ff) throw new VideoError('FFmpeg bulunamadı. FFmpeg kurun (ör. winget install Gyan.FFmpeg) ve CodePartner\'ı yeniden başlatın.', 'NO_FFMPEG')
  if (req.scenes.some((s) => s.narration?.trim()) && !deps.speak) throw new VideoError('Anlatım için Türkçe ses ortamı gerekli (Ayarlar → Ses).', 'NO_VOICE')
  if (req.scenes.some((s) => s.imagePrompt) && !deps.generateImage) throw new VideoError('Görsel istemi için görsel üretimi gerekli (Ayarlar → Görsel üretimi).', 'NO_IMAGE_GEN')
  const fmt = FORMATS[req.format ?? '16:9']
  const motion = req.motion ?? true
  const subtitles = req.subtitles ?? true
  const work = mkdtempSync(path.join(os.tmpdir(), 'cp-video-'))
  const N = req.scenes.length
  const check = (): void => {
    if (signal?.aborted) throw new VideoError('İptal edildi', 'CANCELLED')
  }
  try {
    const clips: string[] = []
    const cues: Array<{ start: number; end: number; text: string }> = []
    let t = 0
    for (let i = 0; i < N; i++) {
      check()
      const s = req.scenes[i]!
      // 1) Görsel
      let image: string
      if (s.image) {
        if (!existsSync(s.image)) throw new VideoError(`Sahne ${i + 1}: görsel bulunamadı`, 'IMAGE_NOT_FOUND')
        image = s.image
      } else {
        onProgress({ stage: 'image', scene: i + 1, scenes: N, message: `Sahne ${i + 1}/${N}: görsel üretiliyor` })
        const { png } = await deps.generateImage!({ prompt: s.imagePrompt!, width: fmt.image.width, height: fmt.image.height, steps: deps.imageSteps }, signal)
        image = path.join(work, `img${i}.png`)
        writeFileSync(image, png)
      }
      check()
      // 2) Anlatım
      let audio: string | null = null
      let speechSec = 0
      const text = s.narration?.trim()
      if (text) {
        onProgress({ stage: 'voice', scene: i + 1, scenes: N, message: `Sahne ${i + 1}/${N}: anlatım seslendiriliyor` })
        audio = path.join(work, `voice${i}.wav`)
        const r = await deps.speak!({ text, absPath: audio, engine: deps.voice.engine, style: deps.voice.engine === 'ahenk-cep' ? (s.style ?? deps.voice.style) : undefined, speed: deps.voice.speed, steps: deps.voice.steps })
        speechSec = r.durationSec
      }
      const dur = text ? speechSec + TAIL_PAD_SEC : SILENT_SCENE_SEC
      if (text && subtitles) cues.push(...sceneCues(text, t + 0.05, speechSec, CUE_CHARS[req.format ?? '16:9']))
      check()
      // 3) Klip
      onProgress({ stage: 'clip', scene: i + 1, scenes: N, message: `Sahne ${i + 1}/${N}: klip oluşturuluyor` })
      const clip = path.join(work, `clip${i}.mp4`)
      await runFfmpeg(ff.ffmpeg, sceneClipArgs({ image, audio, durationSec: dur, width: fmt.width, height: fmt.height, motion, zoomIn: i % 2 === 0, out: clip }), { cwd: work, signal, label: `Video sahne klibi ${i + 1}/${N}` })
      clips.push(clip)
      t += dur
    }
    // 4) Birleştirme (+ altyazı)
    check()
    onProgress({ stage: 'concat', scene: N, scenes: N, message: 'Klipler birleştiriliyor' })
    writeFileSync(path.join(work, 'list.txt'), concatList(clips))
    const burn = subtitles && cues.length > 0
    if (burn) writeFileSync(path.join(work, 'subs.srt'), buildSrt(cues), 'utf8')
    const tmpOut = path.join(work, 'out.mp4')
    await runFfmpeg(ff.ffmpeg, concatArgs('list.txt', tmpOut, burn, fmt.height), { cwd: work, signal, label: 'Video birleştirme' })
    copyFileSync(tmpOut, outAbs)
    let srtPath: string | null = null
    if (burn) {
      srtPath = outAbs.replace(/\.mp4$/i, '.srt')
      if (!existsSync(srtPath)) copyFileSync(path.join(work, 'subs.srt'), srtPath)
      else srtPath = null
    }
    return { durationSec: Math.round(t * 100) / 100, width: fmt.width, height: fmt.height, scenes: N, sizeBytes: statSync(outAbs).size, elapsedSec: Math.round((Date.now() - t0) / 100) / 10, srtPath }
  } finally {
    rmSync(work, { recursive: true, force: true })
  }
}
