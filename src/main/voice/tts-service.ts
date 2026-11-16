// Türkçe TTS servisi (Aşama 10.1): ayrı bir Python sanal ortamında çalışan yardımcı süreç (tts_server.py).
// - Çalışma ortamı: <userData>/runtimes/tts/venv (CPU torch; VRAM'i yerel LLM'e bırakır)
// - Motorlar: EMA Lightning (Apache-2.0), Ahenk Cep (ağırlıklar CC BY 4.0 — atıf gerekir)
// - Süreç yalnızca ihtiyaç olduğunda başlar; boşta kalınca kapanır. Ortam değişkenleri en aza indirilir
//   (API anahtarları gibi sırlar yardımcı sürece aktarılmaz).
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { createInterface } from 'node:readline'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import SERVER_PY from './tts_server.py?raw'
import { createLogger } from '../logger'
import { minimalEnv } from '../local-ai/env'
import type { TtsEngine, TtsHealth, TtsResult, TtsStyle } from '@shared/types'

const log = createLogger('tts')
const PREFIX = '@@CPTTS@@'

export const AHENK_ATTRIBUTION =
  'Ahenk Cep ses modeli: Özgür Güler, CC BY 4.0 (huggingface.co/ozgurguler/ahenk-cep-tr) · EMA Lightning tabanı: Apache-2.0'

export class TtsError extends Error {
  constructor(
    message: string,
    readonly code: string
  ) {
    super(message)
  }
}

interface Pending {
  resolve(v: unknown): void
  reject(e: Error): void
  timer: NodeJS.Timeout
}

export interface TtsServiceOptions {
  runtimeDir: string
  /** Boşta bu süre sonra süreç kapanır (ms) */
  idleMs?: number
  /** CPU iş parçacığı sınırı (oyun/IDE açıkken bilgisayarı kilitlememek için) */
  threads?: number | (() => number)
  /** Testler için: python yolunu dışarıdan ver */
  pythonPath?: string
  /** Aşama 10.7: kaynak yöneticisi kapısı */
  gate?: (meta: { label: string; priority?: TtsPriority; engine: TtsEngine }, signal?: AbortSignal) => Promise<{ release(outcome?: 'ok' | 'failed' | 'cancelled'): void }>
}

export type TtsPriority = 'interactive' | 'orchestrator' | 'coding' | 'media' | 'background'

export class TtsService {
  private proc: ChildProcessWithoutNullStreams | null = null
  private ready: Promise<void> | null = null
  private seq = 0
  private readonly pending = new Map<number, Pending>()
  private idleTimer: NodeJS.Timeout | null = null
  private stderr = ''

  constructor(private readonly opts: TtsServiceOptions) {}

  get runtimeDir(): string {
    return this.opts.runtimeDir
  }

  /** Sanal ortamın python yorumlayıcısı (kurulu değilse null) */
  pythonPath(): string | null {
    if (this.opts.pythonPath) return existsSync(this.opts.pythonPath) ? this.opts.pythonPath : null
    const p = process.platform === 'win32' ? path.join(this.opts.runtimeDir, 'venv', 'Scripts', 'python.exe') : path.join(this.opts.runtimeDir, 'venv', 'bin', 'python')
    return existsSync(p) ? p : null
  }

  installed(): boolean {
    return this.pythonPath() !== null
  }

  /** Sırlar içermeyen asgari ortam */
  env(): Record<string, string> {
    return minimalEnv({
      PYTHONDONTWRITEBYTECODE: '1',
      HF_HOME: path.join(this.opts.runtimeDir, 'hf'),
      HF_HUB_DISABLE_TELEMETRY: '1',
      HF_HUB_DISABLE_PROGRESS_BARS: '1',
      CP_TTS_THREADS: String((typeof this.opts.threads === 'function' ? this.opts.threads() : this.opts.threads) ?? 8)
    })
  }

  private scriptPath(): string {
    mkdirSync(this.opts.runtimeDir, { recursive: true })
    const p = path.join(this.opts.runtimeDir, 'tts_server.py')
    const src = SERVER_PY.replace(/\r\n/g, '\n')
    let cur: string | null = null
    try {
      cur = readFileSync(p, 'utf8')
    } catch {
      /* yok */
    }
    if (cur !== src) writeFileSync(p, src, 'utf8')
    return p
  }

  private start(): Promise<void> {
    const py = this.pythonPath()
    if (!py) return Promise.reject(new TtsError('Türkçe ses ortamı kurulu değil. Ayarlar → Ses bölümünden kurabilirsiniz.', 'NOT_INSTALLED'))
    const proc = spawn(py, ['-u', this.scriptPath()], { windowsHide: true, env: this.env(), stdio: ['pipe', 'pipe', 'pipe'], cwd: this.opts.runtimeDir })
    this.proc = proc
    this.stderr = ''
    proc.stderr.on('data', (d: Buffer) => {
      this.stderr = (this.stderr + d.toString('utf8')).slice(-4000)
    })
    const ready = new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new TtsError(`Ses süreci başlatılamadı (zaman aşımı). ${this.stderr.trim().slice(-300)}`, 'START_TIMEOUT')), 60_000)
      this.pending.set(0, {
        resolve: () => {
          clearTimeout(timer)
          resolve()
        },
        reject: (e) => {
          clearTimeout(timer)
          reject(e)
        },
        timer
      })
    })
    createInterface({ input: proc.stdout }).on('line', (line) => {
      const i = line.indexOf(PREFIX)
      if (i < 0) return
      let msg: { id: number; ok: boolean; result?: unknown; error?: string; code?: string }
      try {
        msg = JSON.parse(line.slice(i + PREFIX.length))
      } catch {
        return
      }
      const p = this.pending.get(msg.id)
      if (!p) return
      this.pending.delete(msg.id)
      clearTimeout(p.timer)
      if (msg.ok) p.resolve(msg.result)
      else p.reject(new TtsError(msg.error ?? 'Ses üretilemedi', msg.code ?? 'ERROR'))
    })
    proc.on('error', (err) => log.warn(`TTS süreci hatası: ${err.message}`))
    proc.on('exit', (code) => {
      if (code) log.warn(`TTS süreci kapandı (kod ${code}) ${this.stderr.trim().slice(-500)}`)
      for (const [, p] of this.pending) {
        clearTimeout(p.timer)
        p.reject(new TtsError(`Ses süreci beklenmedik şekilde kapandı. ${this.stderr.trim().slice(-300)}`, 'HOST_EXIT'))
      }
      this.pending.clear()
      if (this.proc === proc) {
        this.proc = null
        this.ready = null
      }
    })
    return ready
  }

  private async call<T>(cmd: string, args: Record<string, unknown>, timeoutMs: number): Promise<T> {
    this.ready ??= this.start()
    try {
      await this.ready
    } catch (e) {
      this.dispose()
      throw e
    }
    const proc = this.proc
    if (!proc) throw new TtsError('Ses süreci çalışmıyor', 'HOST_EXIT')
    if (this.idleTimer) clearTimeout(this.idleTimer)
    const id = ++this.seq
    try {
      return await new Promise<T>((resolve, reject) => {
        const timer = setTimeout(() => {
          this.pending.delete(id)
          reject(new TtsError(`Ses işlemi zaman aşımına uğradı (${cmd})`, 'TIMEOUT'))
          this.dispose()
        }, timeoutMs)
        this.pending.set(id, { resolve: resolve as (v: unknown) => void, reject, timer })
        proc.stdin.write(JSON.stringify({ id, cmd, ...args }) + '\n', 'utf8')
      })
    } finally {
      this.armIdle()
    }
  }

  private armIdle(): void {
    if (this.idleTimer) clearTimeout(this.idleTimer)
    this.idleTimer = setTimeout(() => {
      if (this.pending.size === 0) this.dispose()
    }, this.opts.idleMs ?? 5 * 60_000)
    this.idleTimer.unref?.()
  }

  health(): Promise<TtsHealth> {
    return this.call<TtsHealth>('health', {}, 90_000)
  }

  warmup(engine: TtsEngine): Promise<{ engine: TtsEngine; loadSec: number }> {
    // İlk kullanımda ağırlıklar (≈34 MB) indirilebilir
    return this.call('warmup', { engine }, 10 * 60_000)
  }

  /** absPath: mutlak .wav yolu (çağıran doğrular) */
  async speak(req: { text: string; absPath: string; engine: TtsEngine; style?: TtsStyle; speed?: number; steps?: 4 | 8 | 16 }, meta?: { label?: string; priority?: TtsPriority; signal?: AbortSignal }): Promise<TtsResult> {
    const text = req.text.trim()
    // Süre bütçesi: yükleme + metin uzunluğuyla orantılı (CPU'da gerçek zamanın birkaç katı hız)
    const timeout = 5 * 60_000 + text.length * 200
    // Aşama 10.7: kaynak yöneticisi (CPU işi; GPU kuyruğuna girmez)
    const lease = this.opts.gate ? await this.opts.gate({ label: meta?.label ?? `Ses: ${text.slice(0, 40)}`, priority: meta?.priority, engine: req.engine }, meta?.signal) : null
    let outcome: 'ok' | 'failed' = 'failed'
    try {
      const r = await this.call<TtsResult>('say', { text, path: req.absPath, engine: req.engine, style: req.style, speed: req.speed ?? 1, steps: req.steps }, timeout)
      outcome = 'ok'
      return r
    } finally {
      lease?.release(outcome)
    }
  }

  running(): boolean {
    return this.proc !== null
  }
  pid(): number | null {
    return this.proc?.pid ?? null
  }

  dispose(): void {
    if (this.idleTimer) clearTimeout(this.idleTimer)
    this.idleTimer = null
    const p = this.proc
    this.proc = null
    this.ready = null
    if (p) {
      try {
        p.kill()
      } catch {
        /* zaten kapalı */
      }
    }
  }
}
