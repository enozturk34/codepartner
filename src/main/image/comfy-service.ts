// ComfyUI servisi (Aşama 10.2): yerel ComfyUI sürecini yönetir ve HTTP API'siyle görsel üretir.
// - Süreç yalnızca 127.0.0.1'de, rastgele boş bir portta, ihtiyaç olduğunda başlar; boşta kalınca kapanır (VRAM/RAM boşalır).
// - Asgari ortam: API anahtarları gibi sırlar aktarılmaz. Özel düğüm (custom node) kurulmaz/yüklenmez.
// - İş akışı (workflow) CodePartner tarafında sabit şablondan üretilir; kullanıcıdan/modelden ham workflow alınmaz.
import { spawn, type ChildProcess } from 'node:child_process'
import { createServer } from 'node:net'
import { existsSync, mkdirSync } from 'node:fs'
import path from 'node:path'
import { comfyPaths, modelsInstalled, ZIMAGE_FILES } from './comfy-install'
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
}

export class ComfyService {
  private proc: ChildProcess | null = null
  private base: string | null = null
  private starting: Promise<string> | null = null
  private idleTimer: NodeJS.Timeout | null = null
  private stderr = ''
  private busy = 0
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

  private outputDir(): string {
    return path.join(this.opts.runtimeDir, 'output')
  }

  private async start(): Promise<string> {
    if (this.baseOverride) return this.baseOverride
    if (!this.installed()) throw new ImageError('Görsel üretimi ortamı kurulu değil. Ayarlar → Görsel üretimi bölümünden kurabilirsiniz.', 'NOT_INSTALLED')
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
      }
    })
    const base = `http://127.0.0.1:${port}`
    const deadline = Date.now() + 180_000
    while (Date.now() < deadline) {
      if (!this.proc) throw new ImageError(`ComfyUI başlatılamadı. ${this.stderr.trim().slice(-400)}`, 'START_FAILED')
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
    throw new ImageError(`ComfyUI 3 dakikada hazır olmadı. ${this.stderr.trim().slice(-400)}`, 'START_TIMEOUT')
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
  async generate(req: ImageRequest, signal?: AbortSignal): Promise<{ png: Buffer; result: ImageResult }> {
    const prompt = req.prompt.trim()
    if (!prompt) throw new ImageError('İstem boş', 'EMPTY_PROMPT')
    const width = req.width ?? 1024
    const height = req.height ?? 1024
    const steps = req.steps ?? 8
    const seed = req.seed ?? Math.floor(Math.random() * 2 ** 48)
    this.busy++
    if (this.idleTimer) clearTimeout(this.idleTimer)
    const t0 = Date.now()
    try {
      if (this.opts.freeVram) await this.opts.freeVram().catch((e: unknown) => log.warn(`VRAM boşaltılamadı: ${String(e)}`))
      const base = await this.ensure()
      const clientId = `cp-${process.pid}-${Date.now()}`
      const prefix = `cp_${Date.now()}`
      const wf = zImageWorkflow({ prompt, width, height, steps, seed, prefix })
      const sub = await fetch(`${base}/prompt`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ prompt: wf, client_id: clientId }), signal })
      const subJson = (await sub.json()) as { prompt_id?: string; error?: { message?: string }; node_errors?: unknown }
      if (!sub.ok || !subJson.prompt_id) throw new ImageError(`ComfyUI işi reddetti: ${subJson.error?.message ?? sub.status} ${JSON.stringify(subJson.node_errors ?? '').slice(0, 300)}`, 'REJECTED')
      const id = subJson.prompt_id
      const deadline = Date.now() + 15 * 60_000
      for (;;) {
        if (signal?.aborted) {
          await fetch(`${base}/interrupt`, { method: 'POST' }).catch(() => {})
          throw new ImageError('İptal edildi', 'CANCELLED')
        }
        if (Date.now() > deadline) throw new ImageError('Görsel üretimi zaman aşımına uğradı', 'TIMEOUT')
        const h = (await (await fetch(`${base}/history/${id}`)).json()) as Record<
          string,
          { status?: { status_str?: string; completed?: boolean; messages?: Array<[string, { exception_message?: string }]> }; outputs?: Record<string, { images?: Array<{ filename: string; subfolder: string; type: string }> }> }
        >
        const e = h[id]
        if (e?.status?.status_str === 'error') {
          const msg = e.status.messages?.find((m) => m[0] === 'execution_error')?.[1]?.exception_message
          throw new ImageError(`Görsel üretilemedi: ${msg ?? 'ComfyUI hatası'}`, 'EXECUTION_ERROR')
        }
        const img = e?.outputs?.['10']?.images?.[0]
        if (e?.status?.completed && img) {
          const q = new URLSearchParams({ filename: img.filename, subfolder: img.subfolder, type: img.type })
          const r = await fetch(`${base}/view?${q}`)
          if (!r.ok) throw new ImageError(`Görsel alınamadı: HTTP ${r.status}`, 'FETCH_FAILED')
          const png = Buffer.from(await r.arrayBuffer())
          return { png, result: { width, height, steps, seed, elapsedSec: Math.round((Date.now() - t0) / 100) / 10, model: 'Z-Image Turbo' } }
        }
        await new Promise((r) => setTimeout(r, 400))
      }
    } finally {
      this.busy--
      this.armIdle()
    }
  }

  private armIdle(): void {
    if (this.idleTimer) clearTimeout(this.idleTimer)
    this.idleTimer = setTimeout(() => {
      if (this.busy === 0) this.dispose()
    }, this.opts.idleMs ?? 10 * 60_000)
    this.idleTimer.unref?.()
  }

  dispose(): void {
    if (this.idleTimer) clearTimeout(this.idleTimer)
    this.idleTimer = null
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
