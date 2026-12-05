// ComfyUI servisi (Aşama 10.2): yerel ComfyUI sürecini yönetir ve HTTP API'siyle görsel üretir.
// - Süreç yalnızca 127.0.0.1'de, rastgele boş bir portta, ihtiyaç olduğunda başlar; boşta kalınca kapanır (VRAM/RAM boşalır).
// - Asgari ortam: API anahtarları gibi sırlar aktarılmaz. Özel düğüm (custom node) kurulmaz/yüklenmez.
// - İş akışı (workflow) CodePartner tarafında sabit şablondan üretilir; kullanıcıdan/modelden ham workflow alınmaz.
import { spawn, type ChildProcess } from 'node:child_process'
import { createServer } from 'node:net'
import { existsSync, mkdirSync } from 'node:fs'
import path from 'node:path'
import { comfyPaths, modelsInstalled, ZIMAGE_FILES } from './comfy-install'
import { mt } from '../agent/orchestrator/i18n'
import { minimalEnv } from '../local-ai/env'
import { createLogger } from '../logger'
import type { ImageRequest, ImageResult } from '@shared/types'

const log = createLogger('comfy')

export class ImageError extends Error {
  constructor(
    message: string,
    readonly code: string
  ) {
    super(message)
  }
}

/** Z-Image Turbo metinden görsel iş akışı (ComfyUI API biçimi) */
export function zImageWorkflow(r: Required<Pick<ImageRequest, 'prompt' | 'width' | 'height' | 'steps' | 'seed'>> & { prefix: string }): Record<string, unknown> {
  const [unet, clip, vae] = ZIMAGE_FILES
  return {
    '1': { class_type: 'UNETLoader', inputs: { unet_name: unet!.name, weight_dtype: 'default' } },
    '2': { class_type: 'CLIPLoader', inputs: { clip_name: clip!.name, type: 'lumina2', device: 'default' } },
    '3': { class_type: 'VAELoader', inputs: { vae_name: vae!.name } },
    '4': { class_type: 'ModelSamplingAuraFlow', inputs: { model: ['1', 0], shift: 3 } },
    '5': { class_type: 'CLIPTextEncode', inputs: { clip: ['2', 0], text: r.prompt } },
    '6': { class_type: 'ConditioningZeroOut', inputs: { conditioning: ['5', 0] } },
    '7': { class_type: 'EmptySD3LatentImage', inputs: { width: r.width, height: r.height, batch_size: 1 } },
    '8': {
      class_type: 'KSampler',
      inputs: { model: ['4', 0], positive: ['5', 0], negative: ['6', 0], latent_image: ['7', 0], seed: r.seed, steps: r.steps, cfg: 1, sampler_name: 'res_multistep', scheduler: 'simple', denoise: 1 }
    },
    '9': { class_type: 'VAEDecode', inputs: { samples: ['8', 0], vae: ['3', 0] } },
    '10': { class_type: 'SaveImage', inputs: { images: ['9', 0], filename_prefix: r.prefix } }
  }
}

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const s = createServer()
    s.unref()
    s.on('error', reject)
    s.listen(0, '127.0.0.1', () => {
      const port = (s.address() as { port: number }).port
      s.close(() => resolve(port))
    })
  })
}

export interface ComfyServiceOptions {
  runtimeDir: string
  /** Boşta bu süre sonra süreç kapanır (ms) */
  idleMs?: number
  /** Üretimden önce VRAM gerekiyorsa çağrılır (ör. yerel LLM'i bellekten boşalt) */
  freeVram?: () => Promise<void>
  /** Aşama 10.7: kaynak yöneticisi kapısı — iş zamanlayıcıdan izin alınmadan üretim başlamaz */
  gate?: (meta: ComfyJobMeta, signal?: AbortSignal) => Promise<{ markLoaded(): void; release(outcome?: 'ok' | 'failed' | 'cancelled'): void }>
  /** Bellek yetersizliği (OOM) sonrası kurtarma: boştaki modelleri boşalt; ardından iş bir kez yeniden denenir */
  onOom?: () => Promise<void>
}

export interface ComfyJobMeta {
  label: string
  priority?: 'interactive' | 'orchestrator' | 'coding' | 'media' | 'background'
  steps: number
}

export interface ComfyActiveJob {
  label: string
  promptId: string | null
  steps: number
  startedAt: number
}

const OOM_RE = /out of memory|OutOfMemory|CUDA error: out of memory|allocation on device/i

export class ComfyService {
  private proc: ChildProcess | null = null
  private base: string | null = null
  private starting: Promise<string> | null = null
  private idleTimer: NodeJS.Timeout | null = null
  private stderr = ''
  private busy = 0
  private active: ComfyActiveJob | null = null
  private idleAt: number | null = null
  /** Z-Image ağırlıkları GPU'da mı (kabul edilmiş bir üretimden sonra; /free veya süreç kapanınca false) */
  private modelsResident = false
  lastError: string | null = null
  /** Testler için: sunucu adresini dışarıdan ver (süreç başlatılmaz) */
  baseOverride: string | null = null

  constructor(private readonly opts: ComfyServiceOptions) {}

  get runtimeDir(): string {
    return this.opts.runtimeDir
  }
  appInstalled(): boolean {
    const p = comfyPaths(this.opts.runtimeDir)
    return existsSync(p.python) && existsSync(path.join(p.app, 'main.py'))
  }
  installed(): boolean {
    return this.appInstalled() && modelsInstalled(this.opts.runtimeDir)
  }
  running(): boolean {
    return this.proc !== null || !!this.baseOverride
  }
  pid(): number | null {
    return this.proc?.pid ?? null
  }
  /** Süreç başlatılıyor (henüz hazır değil) */
  isStarting(): boolean {
    return !!this.starting && !this.base
  }
  activeJob(): ComfyActiveJob | null {
    return this.active ? { ...this.active } : null
  }
  /** Z-Image modelleri GPU belleğinde mi */
  resident(): boolean {
    return this.running() && this.modelsResident
  }
  idleExpiresAt(): number | null {
    return this.busy === 0 && this.running() ? this.idleAt : null
  }

  /** ComfyUI kuyruğu (yalnızca süreç çalışıyorsa; süreç başlatılmaz) */
  async queue(): Promise<{ running: number; pending: number } | null> {
    const base = this.baseOverride ?? this.base
    if (!base) return null
    try {
      const r = await fetch(`${base}/queue`, { signal: AbortSignal.timeout(2000) })
      const j = (await r.json()) as { queue_running?: unknown[]; queue_pending?: unknown[] }
      return { running: j.queue_running?.length ?? 0, pending: j.queue_pending?.length ?? 0 }
    } catch {
      return null
    }
  }

  /** ComfyUI'nin kendi /free uç noktasıyla modelleri GPU'dan boşaltır (süreç açık kalır). Üretim sürerken yapılmaz. */
  async freeMemory(): Promise<boolean> {
    const base = this.baseOverride ?? this.base
    if (!base || this.busy > 0) return false
    const r = await fetch(`${base}/free`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ unload_models: true, free_memory: true }), signal: AbortSignal.timeout(10_000) })
    if (!r.ok) return false
    this.modelsResident = false
    return true
  }

  private outputDir(): string {
    return path.join(this.opts.runtimeDir, 'output')
  }

  private async start(): Promise<string> {
    if (this.baseOverride) return this.baseOverride
    if (!this.installed()) throw new ImageError(mt('mm4.img.notInstalled'), 'NOT_INSTALLED')
    const p = comfyPaths(this.opts.runtimeDir)
    const port = await freePort()
    // ComfyUI bu klasörlerin önceden var olmasını ister (yoksa argüman hatasıyla kapanır)
    for (const d of [this.outputDir(), path.join(this.opts.runtimeDir, 'temp'), path.join(this.opts.runtimeDir, 'user')]) mkdirSync(d, { recursive: true })
    const args = [
      '-s',
      path.join(p.app, 'main.py'),
      '--listen',
      '127.0.0.1',
      '--port',
      String(port),
      '--disable-auto-launch',
      '--disable-all-custom-nodes',
      '--output-directory',
      this.outputDir(),
      '--temp-directory',
      path.join(this.opts.runtimeDir, 'temp'),
      '--user-directory',
      path.join(this.opts.runtimeDir, 'user')
    ]
    const proc = spawn(p.python, args, { cwd: p.app, windowsHide: true, env: minimalEnv({ HF_HUB_DISABLE_TELEMETRY: '1', DO_NOT_TRACK: '1' }), stdio: ['ignore', 'pipe', 'pipe'] })
    this.proc = proc
    this.stderr = ''
    const feed = (d: Buffer): void => {
      this.stderr = (this.stderr + d.toString('utf8')).slice(-6000)
    }
    proc.stdout?.on('data', feed)
    proc.stderr?.on('data', feed)
    proc.on('exit', (code) => {
      if (code) log.warn(`ComfyUI kapandı (kod ${code}) ${this.stderr.trim().slice(-600)}`)
      if (this.proc === proc) {
        this.proc = null
        this.base = null
        this.starting = null
        this.modelsResident = false
        if (code) this.lastError = mt('mm4.img.crashed', { code })
      }
    })
    const base = `http://127.0.0.1:${port}`
    const deadline = Date.now() + 180_000
    while (Date.now() < deadline) {
      if (!this.proc) throw new ImageError(mt('mm4.img.startFailed', { err: this.stderr.trim().slice(-400) }), 'START_FAILED')
      try {
        const r = await fetch(`${base}/system_stats`, { signal: AbortSignal.timeout(2000) })
        if (r.ok) {
          this.base = base
          log.info(`ComfyUI hazır: ${base}`)
          return base
        }
      } catch {
        /* henüz hazır değil */
      }
      await new Promise((r) => setTimeout(r, 500))
    }
    this.dispose()
    throw new ImageError(mt('mm4.img.startTimeout', { err: this.stderr.trim().slice(-400) }), 'START_TIMEOUT')
  }

  private async ensure(): Promise<string> {
    if (this.base) return this.base
    this.starting ??= this.start().catch((e: unknown) => {
      this.starting = null
      throw e
    })
    return this.starting
  }

  async systemStats(): Promise<{ comfyui_version?: string; devices?: Array<{ name: string; vram_total: number; vram_free: number }> }> {
    const base = await this.ensure()
    const r = await fetch(`${base}/system_stats`)
    return (await r.json()) as never
  }

  /** Görsel üretir; PNG baytlarını döndürür */
  async generate(req: ImageRequest, signal?: AbortSignal, meta?: { label?: string; priority?: ComfyJobMeta['priority'] }): Promise<{ png: Buffer; result: ImageResult }> {
    const prompt = req.prompt.trim()
    if (!prompt) throw new ImageError(mt('mm4.img.emptyPrompt'), 'EMPTY_PROMPT')
    const width = req.width ?? 1024
    const height = req.height ?? 1024
    const steps = req.steps ?? 8
    const seed = req.seed ?? Math.floor(Math.random() * 2 ** 48)
    const label = meta?.label ?? mt('mm4.img.label', { prompt: prompt.slice(0, 40) })
    // Kaynak yöneticisi izni (sırada beklerken iptal edilebilir)
    const lease = this.opts.gate ? await this.opts.gate({ label, priority: meta?.priority, steps }, signal) : null
    this.busy++
    if (this.idleTimer) clearTimeout(this.idleTimer)
    this.idleAt = null
    const t0 = Date.now()
    this.active = { label, promptId: null, steps, startedAt: t0 }
    let outcome: 'ok' | 'failed' | 'cancelled' = 'failed'
    try {
      if (this.opts.freeVram) await this.opts.freeVram().catch((e: unknown) => log.warn(`VRAM boşaltılamadı: ${String(e)}`))
      let png: Buffer
      try {
        png = await this.runOnce({ prompt, width, height, steps, seed }, signal)
      } catch (err) {
        // Hata kurtarma: bellek yetersizliğinde boştaki modeller boşaltılıp bir kez yeniden denenir
        if (!(err instanceof ImageError) || err.code !== 'EXECUTION_ERROR' || !OOM_RE.test(err.message) || signal?.aborted) throw err
        log.warn(`ComfyUI bellek yetersizliği; boştaki modeller boşaltılıp yeniden deneniyor: ${err.message.slice(0, 200)}`)
        await this.opts.onOom?.().catch(() => {})
        png = await this.runOnce({ prompt, width, height, steps, seed }, signal)
      }
      lease?.markLoaded()
      outcome = 'ok'
      this.lastError = null
      return { png, result: { width, height, steps, seed, elapsedSec: Math.round((Date.now() - t0) / 100) / 10, model: 'Z-Image Turbo' } }
    } catch (err) {
      if (signal?.aborted || (err instanceof ImageError && err.code === 'CANCELLED')) outcome = 'cancelled'
      else this.lastError = err instanceof Error ? err.message.slice(0, 300) : String(err)
      throw err
    } finally {
      this.active = null
      this.busy--
      this.armIdle()
      lease?.release(outcome)
    }
  }

  private async runOnce(r: { prompt: string; width: number; height: number; steps: number; seed: number }, signal?: AbortSignal): Promise<Buffer> {
    const base = await this.ensure()
    const clientId = `cp-${process.pid}-${Date.now()}`
    const prefix = `cp_${Date.now()}`
    const wf = zImageWorkflow({ ...r, prefix })
    const sub = await fetch(`${base}/prompt`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ prompt: wf, client_id: clientId }), signal })
    const subJson = (await sub.json()) as { prompt_id?: string; error?: { message?: string }; node_errors?: unknown }
    if (!sub.ok || !subJson.prompt_id) throw new ImageError(mt('mm4.img.rejected', { detail: `${subJson.error?.message ?? sub.status} ${JSON.stringify(subJson.node_errors ?? '').slice(0, 300)}` }), 'REJECTED')
    const id = subJson.prompt_id
    if (this.active) this.active.promptId = id
    // İş kabul edildi: ağırlıklar GPU'ya yükleniyor/yüklü
    this.modelsResident = true
    const deadline = Date.now() + 15 * 60_000
    for (;;) {
      if (signal?.aborted) {
        // İptal: çalışan iş kesilir, sıradaysa ComfyUI kuyruğundan silinir
        await fetch(`${base}/interrupt`, { method: 'POST' }).catch(() => {})
        await fetch(`${base}/queue`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ delete: [id] }) }).catch(() => {})
        throw new ImageError(mt('mm4.img.cancelled'), 'CANCELLED')
      }
      if (Date.now() > deadline) throw new ImageError(mt('mm4.img.timeout'), 'TIMEOUT')
      const h = (await (await fetch(`${base}/history/${id}`)).json()) as Record<
        string,
        { status?: { status_str?: string; completed?: boolean; messages?: Array<[string, { exception_message?: string }]> }; outputs?: Record<string, { images?: Array<{ filename: string; subfolder: string; type: string }> }> }
      >
      const e = h[id]
      if (e?.status?.status_str === 'error') {
        const msg = e.status.messages?.find((m) => m[0] === 'execution_error')?.[1]?.exception_message
        throw new ImageError(mt('mm4.img.execError', { msg: msg ?? mt('mm4.img.comfyError') }), 'EXECUTION_ERROR')
      }
      const img = e?.outputs?.['10']?.images?.[0]
      if (e?.status?.completed && img) {
        const q = new URLSearchParams({ filename: img.filename, subfolder: img.subfolder, type: img.type })
        const resp = await fetch(`${base}/view?${q}`)
        if (!resp.ok) throw new ImageError(mt('mm4.img.fetchFailed', { status: resp.status }), 'FETCH_FAILED')
        return Buffer.from(await resp.arrayBuffer())
      }
      await new Promise((res) => setTimeout(res, 400))
    }
  }

  private armIdle(): void {
    if (this.idleTimer) clearTimeout(this.idleTimer)
    this.idleAt = Date.now() + (this.opts.idleMs ?? 10 * 60_000)
    this.idleTimer = setTimeout(() => {
      if (this.busy === 0) this.dispose()
    }, this.opts.idleMs ?? 10 * 60_000)
    this.idleTimer.unref?.()
  }

  dispose(): void {
    if (this.idleTimer) clearTimeout(this.idleTimer)
    this.idleTimer = null
    this.idleAt = null
    this.modelsResident = false
    const p = this.proc
    this.proc = null
    this.base = null
    this.starting = null
    if (p && p.pid) {
      // ComfyUI alt süreçleriyle birlikte sonlandırılır
      if (process.platform === 'win32') spawn('taskkill', ['/pid', String(p.pid), '/T', '/F'], { windowsHide: true })
      else p.kill()
    }
  }
}
