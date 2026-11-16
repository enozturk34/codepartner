// 1.0.2 — Gerçek sesli mesaj: CodePartner'ın Türkçe sesiyle (EMA, yerel TTS) bir cümle seslendirilir, ardından
// CodePartner'ın SpeechToText modülü bilgisayarda kurulu faster-whisper + önbellekteki "small" modeliyle yazıya çevirir.
// İndirme yapılmaz (HF_HUB_OFFLINE). Ortam yoksa NOT TESTED olarak atlanır.
//   npx vitest run -c vitest.live.config.mts tests/live/speech-to-text.live.test.ts
import { describe, it, expect, afterAll } from 'vitest'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { TtsService } from '../../src/main/voice/tts-service'
import { SpeechToText } from '../../src/main/voice/speech-to-text'
import { findFfmpeg, runFfmpeg } from '../../src/main/video/ffmpeg'

const runtimeDir = process.env.CP_TTS_RUNTIME ?? path.join(process.env.APPDATA ?? os.homedir(), 'CodePartner', 'runtimes', 'tts')
const tts = new TtsService({ runtimeDir, threads: 8, idleMs: 30_000 })
const stt = new SpeechToText()
const st = await stt.status()
const out = mkdtempSync(path.join(os.tmpdir(), 'cp-stt-live-'))
const results: Record<string, unknown> = { status: st }

const norm = (s: string): string[] =>
  s
    .toLocaleLowerCase('tr-TR')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .filter(Boolean)

afterAll(() => {
  tts.dispose()
  writeFileSync(path.join(import.meta.dirname, 'last-speech-to-text.json'), JSON.stringify({ at: new Date().toISOString(), results }, null, 2))
  rmSync(out, { recursive: true, force: true })
})

describe.skipIf(!st.available || !tts.installed())('gerçek sesli mesaj (yerel TTS → yerel Whisper)', { timeout: 10 * 60_000 }, () => {
  it('Türkçe cümle yazıya çevrilir; kelimelerin büyük çoğunluğu doğru', async () => {
    const sentence = 'Merhaba, proje klasöründeki raporu inceleyip kısa bir özet hazırlar mısın?'
    const wav = await tts.speak({ text: sentence, absPath: path.join(out, 'mesaj.wav'), engine: 'ema' })
    const r = await stt.transcribe(readFileSync(wav.path), 'audio/wav', 'tr')
    const want = norm(sentence)
    const got = new Set(norm(r.text))
    const hit = want.filter((w) => got.has(w)).length / want.length
    results.turkish = { sentence, transcript: r.text, seconds: r.seconds, elapsed: r.elapsed, language: r.language, wordMatch: Math.round(hit * 100) / 100 }
    console.log(JSON.stringify(results.turkish, null, 2))
    expect(r.language).toBe('tr')
    expect(hit).toBeGreaterThanOrEqual(0.7)
  })

  it('tarayıcı kayıt biçimi (WebM/Opus, MediaRecorder\'ın ürettiği): FFmpeg ile çözülüp yazıya çevrilir', async () => {
    const f = await findFfmpeg()
    expect(f, 'FFmpeg bulunamadı').toBeTruthy()
    const sentence = 'Bu dosyadaki hataları bul ve düzelt.'
    const wav = await tts.speak({ text: sentence, absPath: path.join(out, 'mesaj2.wav'), engine: 'ema' })
    const webm = path.join(out, 'mesaj2.webm')
    await runFfmpeg(f!.ffmpeg, ['-y', '-loglevel', 'error', '-i', wav.path, '-c:a', 'libopus', '-b:a', '32k', webm])
    const r = await stt.transcribe(readFileSync(webm), 'audio/webm', 'tr')
    const want = norm(sentence)
    const got = new Set(norm(r.text))
    const hit = want.filter((w) => got.has(w)).length / want.length
    results.webm = { sentence, transcript: r.text, seconds: r.seconds, elapsed: r.elapsed, wordMatch: Math.round(hit * 100) / 100 }
    console.log(JSON.stringify(results.webm, null, 2))
    expect(hit).toBeGreaterThanOrEqual(0.7)
  })
})
