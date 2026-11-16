// Sesli mesaj (1.0.2): mikrofon kaydı yerel faster-whisper ile yazıya çevrilir. Ses bilgisayardan çıkmaz, ücret yoktur.
// Yeni indirme/kurulum yapılmaz: bilgisayarda faster-whisper kurulu bir Python ortamı ve önbellekte Whisper modeli aranır
// (HF_HUB_OFFLINE=1, local_files_only). Çeviri CPU'da (int8) çalışır; GPU/VRAM kullanılmaz, yerel LLM'lerle yarışmaz.
// Ses çözme Python ortamının PyAV'ına bırakılmaz (sürüm uyumsuzluğu gerçek testte görüldü): kayıt önce CodePartner'ın
// kullandığı FFmpeg ile 16 kHz mono PCM WAV'a çevrilir, Python yalnızca standart `wave` + numpy ile okur.
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { findFfmpeg, runFfmpeg } from '../video/ffmpeg'

export interface SttStatus {
  available: boolean
  python: string | null
  model: string
  reason: string | null
}

export interface SttResult {
  text: string
  /** Ses süresi (sn) */
  seconds: number
  language: string
  /** Yazıya çevirme süresi (sn) */
  elapsed: number
}

type Runner = (python: string, args: string[], timeoutMs: number) => Promise<{ code: number | null; stdout: string; stderr: string }>
/** Kaydı 16 kHz mono PCM WAV'a çevirir; FFmpeg yoksa null döner */
type Converter = (input: string, output: string) => Promise<boolean>

const defaultConvert: Converter = async (input, output) => {
  const f = await findFfmpeg()
  if (!f) return false
  await runFfmpeg(f.ffmpeg, ['-y', '-hide_banner', '-loglevel', 'error', '-i', input, '-ac', '1', '-ar', '16000', '-c:a', 'pcm_s16le', output], { label: 'Sesli mesaj' })
  return true
}

const CHECK = [
  'import sys, json',
  'from faster_whisper.utils import download_model',
  'p = download_model(sys.argv[1], local_files_only=True)',
  'print(json.dumps({"path": p}))'
].join('\n')

const TRANSCRIBE = [
  'import sys, json, time, wave',
  'import numpy as np',
  'from faster_whisper import WhisperModel',
  'path, lang, model = sys.argv[1], sys.argv[2], sys.argv[3]',
  't = time.time()',
  'with wave.open(path, "rb") as w:',
  '    sr, ch, sw, raw = w.getframerate(), w.getnchannels(), w.getsampwidth(), w.readframes(w.getnframes())',
  'a = np.frombuffer(raw, dtype={2: np.int16, 4: np.int32}[sw]).astype(np.float32) / float(2 ** (8 * sw - 1))',
  'if ch > 1: a = a.reshape(-1, ch).mean(axis=1)',
  'if sr != 16000: a = np.interp(np.arange(0, len(a) / sr, 1 / 16000), np.arange(len(a)) / sr, a).astype(np.float32)',
  'm = WhisperModel(model, device="cpu", compute_type="int8", local_files_only=True)',
  'segs, info = m.transcribe(a, language=(None if lang == "auto" else lang), vad_filter=True, beam_size=5)',
  'text = " ".join(s.text.strip() for s in segs).strip()',
  'print(json.dumps({"text": text, "seconds": info.duration, "language": info.language, "elapsed": time.time() - t}, ensure_ascii=False))'
].join('\n')

const defaultRunner: Runner = (python, args, timeoutMs) =>
  new Promise((resolve) => {
    const child = spawn(python, args, {
      windowsHide: true,
      // Model asla indirilmez; çıktı UTF-8
      env: { ...process.env, HF_HUB_OFFLINE: '1', TRANSFORMERS_OFFLINE: '1', PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1' }
    })
    let stdout = ''
    let stderr = ''
    child.stdout.on('data', (d) => (stdout += d))
    child.stderr.on('data', (d) => (stderr += d))
    const timer = setTimeout(() => child.kill(), timeoutMs)
    child.on('error', (e) => {
      clearTimeout(timer)
      resolve({ code: -1, stdout, stderr: stderr + String(e) })
    })
    child.on('close', (code) => {
      clearTimeout(timer)
      resolve({ code, stdout, stderr })
    })
  })

/** faster-whisper aranacak Python ortamları (ilk uygun olan kullanılır) */
export function defaultSttCandidates(): string[] {
  const home = os.homedir()
  const appData = process.env.APPDATA ?? path.join(home, 'AppData', 'Roaming')
  return [
    process.env.CODEPARTNER_STT_PYTHON ?? '',
    path.join(appData, 'CodePartner', 'runtimes', 'stt', 'venv', 'Scripts', 'python.exe'),
    path.join(appData, 'CodePartner', 'runtimes', 'tts', 'venv', 'Scripts', 'python.exe'),
    // Kullanıcının bilgisayarında zaten kurulu yaratıcı araç ortamı (Aşama 10.8 keşfi)
    path.join(home, 'lemo-opuscar', '.venv', 'Scripts', 'python.exe')
  ].filter(Boolean)
}

const lastLine = (s: string): string => s.trim().split(/\r?\n/).filter(Boolean).pop() ?? ''

export class SpeechToText {
  private cached: SttStatus | null = null
  private chain: Promise<unknown> = Promise.resolve()

  constructor(
    private readonly o: { candidates?: () => string[]; model?: string; tmpDir?: string; run?: Runner; exists?: (p: string) => boolean; convert?: Converter } = {}
  ) {}

  private get model(): string {
    return this.o.model ?? 'small'
  }

  async status(refresh = false): Promise<SttStatus> {
    if (this.cached && !refresh) return this.cached
    const run = this.o.run ?? defaultRunner
    const exists = this.o.exists ?? existsSync
    const cands = (this.o.candidates ?? defaultSttCandidates)().filter((p) => exists(p))
    let reason = cands.length ? null : 'faster-whisper kurulu bir Python ortamı bulunamadı.'
    for (const py of cands) {
      const r = await run(py, ['-c', CHECK, this.model], 60_000)
      if (r.code === 0 && /"path"/.test(r.stdout)) {
        this.cached = { available: true, python: py, model: this.model, reason: null }
        return this.cached
      }
      reason = /No module named/.test(r.stderr)
        ? 'faster-whisper kurulu bir Python ortamı bulunamadı.'
        : `Whisper "${this.model}" modeli bu bilgisayarda yok (indirme yapılmaz).`
    }
    this.cached = { available: false, python: null, model: this.model, reason }
    return this.cached
  }

  /** Ses kaydını yazıya çevirir. Aynı anda tek çeviri çalışır (sıraya alınır). */
  transcribe(audio: Buffer, mime: string, language = 'tr'): Promise<SttResult> {
    const job = this.chain.then(() => this.run(audio, mime, language))
    this.chain = job.catch(() => {})
    return job
  }

  private async run(audio: Buffer, mime: string, language: string): Promise<SttResult> {
    const st = await this.status()
    if (!st.available || !st.python) throw new Error(`Sesli mesaj kullanılamıyor: ${st.reason ?? 'bilinmeyen neden'}`)
    if (audio.length < 1000) throw new Error('Kayıt çok kısa; tekrar deneyin.')
    const ext = /wav/.test(mime) ? 'wav' : /ogg/.test(mime) ? 'ogg' : /mp4|m4a|aac/.test(mime) ? 'm4a' : 'webm'
    const dir = this.o.tmpDir ?? path.join(os.tmpdir(), 'codepartner-stt')
    mkdirSync(dir, { recursive: true })
    const id = randomUUID()
    const file = path.join(dir, `${id}.${ext}`)
    const pcm = path.join(dir, `${id}.16k.wav`)
    writeFileSync(file, audio)
    try {
      let converted = false
      try {
        converted = await (this.o.convert ?? defaultConvert)(file, pcm)
      } catch (err) {
        throw new Error(`Ses kaydı çözülemedi: ${err instanceof Error ? err.message.slice(0, 200) : String(err)}`)
      }
      if (!converted && ext !== 'wav') throw new Error('Sesli mesaj için FFmpeg gerekli (kayıt çözülemiyor). Ayarlar → Video üretimi bölümünden FFmpeg durumunu kontrol edin.')
      const r = await (this.o.run ?? defaultRunner)(st.python, ['-c', TRANSCRIBE, converted ? pcm : file, language, this.model], 180_000)
      if (r.code !== 0) throw new Error(`Yazıya çevrilemedi: ${lastLine(r.stderr).slice(0, 300) || `çıkış kodu ${r.code}`}`)
      const j = JSON.parse(lastLine(r.stdout)) as { text: string; seconds: number; language: string; elapsed: number }
      return { text: j.text, seconds: Math.round(j.seconds * 10) / 10, language: j.language, elapsed: Math.round(j.elapsed * 10) / 10 }
    } finally {
      rmSync(file, { force: true })
      rmSync(pcm, { force: true })
    }
  }
}
