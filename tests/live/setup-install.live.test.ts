// 1.0.6 — GERÇEK kurulum: boş bir uygulama klasörüne FFmpeg + sesli mesaj ortamı (uv → Python 3.12 → faster-whisper)
// kurulur, sonra kurulan ortamla gerçek bir ses kaydı yazıya çevrilir. Sistemdeki Python/FFmpeg kullanılmaz.
// İndirme ≈270 MB (uv 15 MB, Python ≈30 MB, paketler ≈110 MB, FFmpeg 115 MB). Whisper modeli Hugging Face
// önbelleğinde varsa yeniden indirilmez.
//   npx vitest run -c vitest.live.config.mts tests/live/setup-install.live.test.ts
import { describe, it, expect, afterAll } from 'vitest'
import { mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { SetupService } from '../../src/main/setup/setup-service'
import { SpeechToText } from '../../src/main/voice/speech-to-text'
import { minimalEnv } from '../../src/main/local-ai/env'
import { runProcess } from '../../src/main/setup/helpers'
import type { SetupEvent } from '../../src/shared/types'

const base = mkdtempSync(path.join(os.tmpdir(), 'cp-live-setup-'))
const rt = path.join(base, 'runtimes')
const ffDir = path.join(rt, 'ffmpeg', 'bin')
const venv = path.join(rt, 'stt', 'venv')
const results: Record<string, unknown> = {}
afterAll(() => {
  writeFileSync(path.join(import.meta.dirname, 'last-setup-install.json'), JSON.stringify({ at: new Date().toISOString(), results }, null, 2))
  rmSync(base, { recursive: true, force: true })
})

describe('gerçek kurulum: FFmpeg + sesli mesaj (boş klasöre)', { timeout: 30 * 60_000 }, () => {
  it('indirir, doğrular, kurar; kurulan ortam gerçek kaydı yazıya çevirir', async () => {
    // Yalnızca uygulamanın klasöründeki FFmpeg aranır (sistemdeki winget FFmpeg'i bilerek yok sayılır)
    const findFf = async (): Promise<{ ffmpeg: string; ffprobe: string; version: string } | null> => {
      const f = path.join(ffDir, 'ffmpeg.exe')
      if (!existsSync(f)) return null
      const r = await runProcess(f, ['-hide_banner', '-version'], { env: minimalEnv() })
      const v = /ffmpeg version (\S+)/.exec(r.out)?.[1]
      return v ? { ffmpeg: f, ffprobe: path.join(ffDir, 'ffprobe.exe'), version: v } : null
    }
    const py = path.join(venv, 'Scripts', 'python.exe')
    const stt = new SpeechToText({
      candidates: () => [py],
      tmpDir: path.join(base, 'stt-tmp'),
      convert: async (input, output) => {
        const ff = await findFf()
        if (!ff) return false
        const r = await runProcess(ff.ffmpeg, ['-hide_banner', '-loglevel', 'error', '-nostdin', '-y', '-i', input, '-ac', '1', '-ar', '16000', output], { env: minimalEnv() })
        return r.code === 0
      }
    })
    const events: SetupEvent[] = []
    const svc = new SetupService({
      dirs: { runtimes: rt, downloads: path.join(rt, '.downloads') },
      env: () => minimalEnv(),
      ollama: { version: async () => '0', list: async () => [], pull: async () => {} },
      ffmpeg: { find: () => findFf(), dir: ffDir },
      stt: { status: (r) => stt.status(r), venvDir: venv },
      tts: { installed: () => true, install: async () => {} },
      image: { installed: () => true, install: async () => {} },
      claude: async () => ({ installed: true, path: 'x', version: '1', auth: { loggedIn: true, authMethod: null, apiProvider: null } }),
      gpus: async () => [],
      emit: (e) => {
        events.push(e)
        if (e.type === 'log' && e.line.startsWith('▶')) console.log(`[${e.id}] ${e.line}`)
        if (e.type === 'item-done') console.log(`[${e.id}] ${e.ok ? 'tamam' : `HATA: ${e.error}`}`)
      }
    })
    const before = await svc.status(true)
    expect(before.components.find((c) => c.id === 'ffmpeg')!.state).toBe('missing')
    expect(before.components.find((c) => c.id === 'stt')!.state).toBe('missing')
    const t0 = Date.now()
    const r = await svc.install(['stt'])
    expect(r.queue).toEqual(['ffmpeg', 'stt'])
    await new Promise<void>((resolve) => {
      const t = setInterval(() => events.some((e) => e.type === 'finished') && (clearInterval(t), resolve()), 200)
    })
    const done = events.filter((e) => e.type === 'item-done')
    results.items = done
    results.minutes = Math.round((Date.now() - t0) / 600) / 100
    expect(done).toEqual([
      { type: 'item-done', id: 'ffmpeg', ok: true },
      { type: 'item-done', id: 'stt', ok: true }
    ])
    // uv'nin kendi Python'u kullanıldı (sistem Python'u değil): venv'in temel yorumlayıcısı uygulama klasöründe
    const cfg = readFileSync(path.join(venv, 'pyvenv.cfg'), 'utf8')
    results.pyvenv = cfg
    expect(cfg.toLowerCase()).toContain(path.join(rt, 'python').toLowerCase())
    const after = await svc.status(true)
    expect(after.components.find((c) => c.id === 'ffmpeg')!.state).toBe('installed')
    expect(after.components.find((c) => c.id === 'stt')!.state).toBe('installed')
    expect(existsSync(path.join(rt, '.downloads'))).toBe(false)
    // Kurulan ortamla gerçek çeviri (WAV → kurulan FFmpeg → kurulan Whisper)
    const wav = readFileSync(path.join(import.meta.dirname, '..', 'fixtures', 'sesli-mesaj.wav'))
    const tr = await stt.transcribe(wav, 'audio/wav', 'tr')
    results.transcript = tr
    console.log(JSON.stringify(tr))
    expect(tr.text.trim().length).toBeGreaterThan(3)
  })
})
