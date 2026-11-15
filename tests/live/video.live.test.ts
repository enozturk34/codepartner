// Aşama 10.3 — Gerçek anlatımlı video hattı: gerçek FFmpeg + gerçek Türkçe TTS (+ ortam varsa gerçek Z-Image).
//   npx vitest run -c vitest.live.config.mts tests/live/video.live.test.ts
import { describe, it, expect, afterAll } from 'vitest'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createVideo } from '../../src/main/video/video-service'
import { findFfmpeg, probe, runFfmpeg } from '../../src/main/video/ffmpeg'
import { TtsService } from '../../src/main/voice/tts-service'
import { ComfyService } from '../../src/main/image/comfy-service'

const APPDATA = process.env.APPDATA ?? os.homedir()
const tts = new TtsService({ runtimeDir: path.join(APPDATA, 'CodePartner', 'runtimes', 'tts'), threads: 8 })
const comfy = new ComfyService({ runtimeDir: path.join(APPDATA, 'CodePartner', 'runtimes', 'comfyui'), idleMs: 60_000 })
const outDir = path.join(import.meta.dirname, 'video-out')
const imgDir = path.join(import.meta.dirname, 'image-out')
const results: Record<string, unknown> = {}
// Önceki çalıştırmanın çıktıları silinir (servis var olan .srt'nin üzerine yazmaz)
rmSync(outDir, { recursive: true, force: true })
mkdirSync(outDir, { recursive: true })

afterAll(() => {
  tts.dispose()
  comfy.dispose()
  writeFileSync(path.join(import.meta.dirname, 'last-video.json'), JSON.stringify({ at: new Date().toISOString(), results }, null, 2))
})

const deps = {
  speak: (r: Parameters<TtsService['speak']>[0]) => tts.speak(r),
  generateImage: comfy.installed() ? (r: Parameters<ComfyService['generate']>[0], s?: AbortSignal) => comfy.generate(r, s) : undefined,
  voice: { engine: 'ema' as const, style: 'neutral' as const, speed: 1, steps: 16 as const },
  imageSteps: 8
}

describe.skipIf(!tts.installed())('Gerçek anlatımlı video', { timeout: 30 * 60_000 }, () => {
  it('FFmpeg bulunur (PATH olmasa da kayıt defteri/winget)', async () => {
    const ff = await findFfmpeg(true)
    results.ffmpeg = ff
    expect(ff?.version).toMatch(/^\d+\./)
  })

  it.runIf(existsSync(path.join(imgDir, 'tram.png')))('var olan görseller + EMA anlatım + altyazı + kamera hareketi → 16:9 MP4', async () => {
    const out = path.join(outDir, 'hazir-gorseller.mp4')
    const stages: string[] = []
    const r = await createVideo(
      {
        scenes: [
          { image: path.join(imgDir, 'tram.png'), narration: "İstanbul'un tarihi tramvayı, akşam ışıkları altında Taksim'den Tünel'e doğru ilerliyor." },
          { image: path.join(imgDir, 'logo.png'), narration: 'CodePartner, bu videoyu tamamen yerel modellerle hazırladı. Ücret: 0 TL.' },
          { image: path.join(imgDir, 'logo.png') }
        ],
        format: '16:9',
        subtitles: true,
        motion: true
      },
      out,
      deps,
      (p) => stages.push(`${p.stage}:${p.scene}`)
    )
    const pr = await probe((await findFfmpeg())!.ffprobe, out)
    results.prepared = { ...r, probe: pr, stages }
    expect(pr.video).toMatchObject({ codec: 'h264', width: 1920, height: 1080, fps: 30 })
    expect(pr.audio).toMatchObject({ codec: 'aac', sampleRate: 48000, channels: 2 })
    expect(Math.abs(pr.durationSec - r.durationSec)).toBeLessThan(0.4)
    expect(r.srtPath && readFileSync(r.srtPath, 'utf8')).toMatch(/00:00:00,050 --> [\s\S]*tramvay/)
    expect(stages).toEqual(['voice:1', 'clip:1', 'voice:2', 'clip:2', 'clip:3', 'concat:3'])
    // Kare örnekleri (görsel inceleme için)
    const ff = (await findFfmpeg())!
    for (const [sec, name] of [[2, 'kare-1.png'], [r.durationSec - 4.5, 'kare-2.png']] as const) {
      await runFfmpeg(ff.ffmpeg, ['-ss', String(sec), '-i', out, '-frames:v', '1', path.join(outDir, name)])
    }
  })

  it.runIf(comfy.installed())('Z-Image ile üretilen görseller + dikey 9:16 + Ahenk Cep yok (EMA)', async () => {
    const out = path.join(outDir, 'uretilen-dikey.mp4')
    const r = await createVideo(
      {
        scenes: [
          { imagePrompt: 'A steaming cup of Turkish tea in a tulip glass on a wooden table by the Bosphorus at sunrise, photo', narration: 'Güne bir bardak çayla başlamak gibisi yok.' },
          { imagePrompt: 'Seagulls flying over the Bosphorus bridge at sunrise, wide cinematic photo', narration: 'Boğaz, sabahın ilk ışıklarıyla uyanıyor.' }
        ],
        format: '9:16',
        subtitles: true,
        motion: true
      },
      out,
      deps
    )
    const pr = await probe((await findFfmpeg())!.ffprobe, out)
    results.generated = { ...r, probe: pr }
    expect(pr.video).toMatchObject({ width: 1080, height: 1920 })
    expect(pr.durationSec).toBeGreaterThan(4)
    const ff = (await findFfmpeg())!
    await runFfmpeg(ff.ffmpeg, ['-ss', '1.5', '-i', out, '-frames:v', '1', path.join(outDir, 'kare-dikey.png')])
  })
})
