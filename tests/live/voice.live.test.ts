// Aşama 10.1 — Gerçek Türkçe TTS: CodePartner'ın TtsService'i, kurulu ses ortamı (<userData>/runtimes/tts) ve
// gerçek model ağırlıklarıyla. Ortam kurulu değilse NOT TESTED olarak atlanır (sahte model kullanılmaz).
//   npx vitest run -c vitest.live.config.mts tests/live/voice.live.test.ts
// Ortam yolu: CP_TTS_RUNTIME (varsayılan %APPDATA%\CodePartner\runtimes\tts)
import { describe, it, expect, afterAll } from 'vitest'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { TtsService } from '../../src/main/voice/tts-service'

const runtimeDir = process.env.CP_TTS_RUNTIME ?? path.join(process.env.APPDATA ?? os.homedir(), 'CodePartner', 'runtimes', 'tts')
const tts = new TtsService({ runtimeDir, threads: 8, idleMs: 60_000 })
const out = mkdtempSync(path.join(os.tmpdir(), 'cp-voice-live-'))
const results: Record<string, unknown> = {}

/** WAV başlığı: RIFF/WAVE, PCM, örnekleme hızı, süre */
function wavInfo(file: string): { sampleRate: number; channels: number; bits: number; seconds: number; peak: number } {
  const b = readFileSync(file)
  expect(b.toString('ascii', 0, 4)).toBe('RIFF')
  expect(b.toString('ascii', 8, 12)).toBe('WAVE')
  const channels = b.readUInt16LE(22)
  const sampleRate = b.readUInt32LE(24)
  const bits = b.readUInt16LE(34)
  let o = 12
  while (o < b.length - 8 && b.toString('ascii', o, o + 4) !== 'data') o += 8 + b.readUInt32LE(o + 4)
  const size = b.readUInt32LE(o + 4)
  let peak = 0
  for (let i = o + 8; i < o + 8 + size; i += 2) peak = Math.max(peak, Math.abs(b.readInt16LE(i)))
  return { sampleRate, channels, bits, seconds: size / (sampleRate * channels * (bits / 8)), peak }
}

afterAll(() => {
  tts.dispose()
  const file = path.join(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), 'last-voice.json')
  writeFileSync(file, JSON.stringify({ at: new Date().toISOString(), runtimeDir, results }, null, 2))
  rmSync(out, { recursive: true, force: true })
})

describe.skipIf(!tts.installed())('Gerçek Türkçe TTS (yerel)', { timeout: 15 * 60_000 }, () => {
  it('sağlık: Python, torch (CPU) ve iki motor', async () => {
    const h = await tts.health()
    results.health = h
    expect(h.engines.ema?.available).toBe(true)
    expect(h.engines['ahenk-cep']?.available).toBe(true)
  })

  it('EMA Lightning: soğuk ve sıcak üretim, geçerli 48 kHz WAV', async () => {
    const a = await tts.speak({ text: 'Merhaba, ben CodePartner. Randevunuz 14.10.2026 saat 09:30\'da; ücret 1.250 TL.', absPath: path.join(out, 'ema1.wav'), engine: 'ema' })
    const b = await tts.speak({ text: 'İkinci cümle model bellekteyken daha hızlı üretilmeli.', absPath: path.join(out, 'ema2.wav'), engine: 'ema', speed: 1.2 })
    const w = wavInfo(a.path)
    results.ema = { cold: a, warm: b, wav: w }
    expect(w).toMatchObject({ sampleRate: 48000, channels: 1, bits: 16 })
    expect(w.seconds).toBeGreaterThan(3)
    expect(w.peak).toBeGreaterThan(1000) // sessizlik değil
    expect(Math.abs(w.seconds - a.durationSec)).toBeLessThan(0.05)
    expect(b.elapsedSec).toBeLessThan(a.elapsedSec)
  })

  it('Ahenk Cep: duygu stilleri ve adım sayısı', async () => {
    const r: unknown[] = []
    for (const [style, steps] of [['cheerful', 16], ['sad', 8], ['surprised', 4]] as const) {
      const x = await tts.speak({ text: 'Testlerin hepsi geçti, harika bir gün!', absPath: path.join(out, `cep-${style}.wav`), engine: 'ahenk-cep', style, steps })
      const w = wavInfo(x.path)
      expect(x.style).toBe(style)
      expect(w.sampleRate).toBe(48000)
      expect(w.peak).toBeGreaterThan(1000)
      r.push({ ...x, wav: w, steps })
    }
    results.cep = r
  })

  it('geçersiz istekler yardımcı süreçte reddedilir, süreç ayakta kalır', async () => {
    await expect(tts.speak({ text: 'x', absPath: path.join(out, 'a.mp3'), engine: 'ema' })).rejects.toMatchObject({ code: 'BAD_PATH' })
    await expect(tts.speak({ text: 'x', absPath: path.join(out, 'b.wav'), engine: 'ema', speed: 5 })).rejects.toMatchObject({ code: 'BAD_SPEED' })
    await expect(tts.speak({ text: 'x'.repeat(5001), absPath: path.join(out, 'c.wav'), engine: 'ema' })).rejects.toMatchObject({ code: 'TOO_LONG' })
    expect(tts.running()).toBe(true)
    const ok = await tts.speak({ text: 'Hâlâ çalışıyorum.', absPath: path.join(out, 'ok.wav'), engine: 'ema' })
    expect(ok.durationSec).toBeGreaterThan(0.3)
  })
})

describe.runIf(!tts.installed())('Gerçek Türkçe TTS', () => {
  it('NOT TESTED: ses ortamı kurulu değil', () => {
    results.status = `NOT TESTED — ${runtimeDir} altında venv yok`
  })
})
