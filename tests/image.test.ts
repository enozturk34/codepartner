// Aşama 10.2: görsel üretimi — iş akışı, doğrulamalı indirme, ComfyUI istemcisi (yerel HTTP test sunucusu),
// VRAM boşaltma ve generate_image aracı.
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import http from 'node:http'
import { createHash } from 'node:crypto'
import type { AddressInfo } from 'node:net'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { comfyInstallPlan, downloadVerified, ZIMAGE_FILES, COMFY_VERSION } from '../src/main/image/comfy-install'
import { ComfyService, zImageWorkflow } from '../src/main/image/comfy-service'
import { freeVramFor } from '../src/main/local-ai/gpu'
import { createDefaultRegistry } from '../src/main/tools/registry'
import { ProjectFiles } from '../src/main/tools/project-files'
import { PtyManager } from '../src/main/terminal/pty-manager'
import { DEFAULT_SETTINGS } from '../src/main/settings'
import { invokeSchemas } from '../src/main/ipc/schemas'
import type { ImageContext, ToolContext } from '../src/main/tools/types'

// 1×1 PNG
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64')

describe('Z-Image Turbo iş akışı ve kurulum planı', () => {
  it('resmi şablonla aynı düğümler ve ayarlar', () => {
    const wf = zImageWorkflow({ prompt: 'kedi', width: 1216, height: 832, steps: 8, seed: 42, prefix: 'cp_1' }) as Record<string, { class_type: string; inputs: Record<string, unknown> }>
    const by = (t: string) => Object.values(wf).find((n) => n.class_type === t)!
    expect(by('UNETLoader').inputs).toEqual({ unet_name: 'z_image_turbo_int8_convrot.safetensors', weight_dtype: 'default' })
    expect(by('CLIPLoader').inputs).toEqual({ clip_name: 'qwen_3_4b_fp8_mixed.safetensors', type: 'lumina2', device: 'default' })
    expect(by('ModelSamplingAuraFlow').inputs.shift).toBe(3)
    expect(by('KSampler').inputs).toMatchObject({ seed: 42, steps: 8, cfg: 1, sampler_name: 'res_multistep', scheduler: 'simple', denoise: 1 })
    expect(by('EmptySD3LatentImage').inputs).toEqual({ width: 1216, height: 832, batch_size: 1 })
    expect(by('CLIPTextEncode').inputs.text).toBe('kedi')
    expect(wf['10']!.class_type).toBe('SaveImage')
  })

  it('kurulum planı sabit sürüm, CUDA indeksi ve kabuksuz argv', () => {
    const plan = comfyInstallPlan({ file: 'py', args: ['-3.12'] }, 'C:\\rt', false)
    expect(plan[0]!.args).toEqual(['clone', '--depth', '1', '--branch', COMFY_VERSION, 'https://github.com/comfyanonymous/ComfyUI', path.join('C:\\rt', 'ComfyUI')])
    expect(plan.flatMap((s) => s.args).join(' ')).toContain('--index-url https://download.pytorch.org/whl/cu130')
    expect(plan.flatMap((s) => s.args).join(' ')).not.toContain('--extra-index-url')
    expect(comfyInstallPlan({ file: 'py', args: [] }, 'C:\\rt', true)[0]!.title).not.toMatch(/indiriliyor/)
    // Model dosyaları sabit revizyondan, SHA-256 ile
    for (const f of ZIMAGE_FILES) {
      expect(f.url).toMatch(/\/resolve\/[0-9a-f]{40}\/split_files\//)
      expect(f.sha256).toMatch(/^[0-9a-f]{64}$/)
    }
  })
})

describe('downloadVerified', () => {
  let server: http.Server
  let base: string
  const body = Buffer.from('ağırlık-dosyası'.repeat(5000))
  const sha = createHash('sha256').update(body).digest('hex')
  let dir: string
  beforeAll(async () => {
    dir = mkdtempSync(path.join(os.tmpdir(), 'cp-dl-'))
    server = http.createServer((req, res) => {
      if (req.url === '/ok') {
        res.writeHead(200, { 'Content-Length': body.length })
        // Parçalı gönderim
        res.write(body.subarray(0, 1000))
        setTimeout(() => res.end(body.subarray(1000)), 10)
      } else if (req.url === '/redirect') {
        res.writeHead(302, { Location: '/ok' })
        res.end()
      } else {
        res.writeHead(404)
        res.end()
      }
    })
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  })
  afterAll(() => {
    server.close()
    rmSync(dir, { recursive: true, force: true })
  })

  it('indirir, yönlendirmeyi izler, SHA-256 doğrular; varsa yeniden indirmez', async () => {
    const dest = path.join(dir, 'm', 'a.safetensors')
    const prog: number[] = []
    expect(await downloadVerified({ url: `${base}/redirect`, size: body.length, sha256: sha }, dest, (d) => prog.push(d))).toBe('downloaded')
    expect(readFileSync(dest).equals(body)).toBe(true)
    expect(prog.at(-1)).toBe(body.length)
    expect(existsSync(`${dest}.part`)).toBe(false)
    expect(await downloadVerified({ url: `${base}/yok`, size: body.length, sha256: sha }, dest, () => {})).toBe('present')
  })

  it('yanlış özet veya boyutta dosyayı bırakmaz; HTTP hatası anlaşılır', async () => {
    const dest = path.join(dir, 'b.safetensors')
    await expect(downloadVerified({ url: `${base}/ok`, size: body.length, sha256: '0'.repeat(64) }, dest, () => {})).rejects.toThrow(/Doğrulama başarısız/)
    expect(existsSync(dest) || existsSync(`${dest}.part`)).toBe(false)
    await expect(downloadVerified({ url: `${base}/ok`, size: body.length + 1, sha256: sha }, dest, () => {})).rejects.toThrow(/boyut/)
    await expect(downloadVerified({ url: `${base}/yok`, size: 1, sha256: sha }, dest, () => {})).rejects.toThrow(/HTTP 404/)
  })
})

describe('ComfyService (yerel ComfyUI benzeri HTTP sunucusuna karşı)', () => {
  let server: http.Server
  let base: string
  const submitted: Array<Record<string, { class_type: string; inputs: Record<string, unknown> }>> = []
  let failNext = false
  let polls = 0
  beforeAll(async () => {
    server = http.createServer((req, res) => {
      let raw = ''
      req.on('data', (d) => (raw += d))
      req.on('end', () => {
        const json = (o: unknown, code = 200): void => {
          res.writeHead(code, { 'Content-Type': 'application/json' })
          res.end(JSON.stringify(o))
        }
        if (req.url === '/system_stats') return json({ system: { comfyui_version: '0.45.4' }, devices: [{ name: 'cuda:0', vram_total: 12e9, vram_free: 10e9 }] })
        if (req.url === '/prompt') {
          const b = JSON.parse(raw) as { prompt: (typeof submitted)[number] }
          submitted.push(b.prompt)
          return json({ prompt_id: `p${submitted.length}`, number: submitted.length, node_errors: {} })
        }
        if (req.url?.startsWith('/history/')) {
          const id = req.url.slice(9)
          if (++polls < 3) return json({})
          if (failNext) {
            failNext = false
            return json({ [id]: { status: { status_str: 'error', completed: false, messages: [['execution_error', { exception_message: 'CUDA out of memory' }]] }, outputs: {} } })
          }
          return json({ [id]: { status: { status_str: 'success', completed: true }, outputs: { '10': { images: [{ filename: 'cp_1_00001_.png', subfolder: '', type: 'output' }] } } } })
        }
        if (req.url?.startsWith('/view?')) {
          res.writeHead(200, { 'Content-Type': 'image/png' })
          return res.end(PNG)
        }
        json({ error: 'yok' }, 404)
      })
    })
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  })
  afterAll(() => server.close())

  it('işi gönderir, tamamlanana kadar bekler, PNG döndürür; önce VRAM boşaltılır', async () => {
    let freed = 0
    const svc = new ComfyService({ runtimeDir: 'C:\\yok', freeVram: async () => void freed++ })
    svc.baseOverride = base
    polls = 0
    const { png, result } = await svc.generate({ prompt: '  deniz feneri  ', width: 768, height: 768, steps: 8, seed: 7 })
    expect(png.subarray(1, 4).toString()).toBe('PNG')
    expect(result).toMatchObject({ width: 768, height: 768, steps: 8, seed: 7, model: 'Z-Image Turbo' })
    expect(freed).toBe(1)
    const wf = submitted.at(-1)!
    expect(Object.values(wf).find((n) => n.class_type === 'CLIPTextEncode')!.inputs.text).toBe('deniz feneri')
    svc.dispose()
  })

  it('ComfyUI yürütme hatasını anlaşılır biçimde iletir; boş istem reddedilir', async () => {
    const svc = new ComfyService({ runtimeDir: 'C:\\yok' })
    svc.baseOverride = base
    polls = 0
    failNext = true
    await expect(svc.generate({ prompt: 'x' })).rejects.toMatchObject({ code: 'EXECUTION_ERROR', message: expect.stringMatching(/CUDA out of memory/) })
    await expect(svc.generate({ prompt: '   ' })).rejects.toMatchObject({ code: 'EMPTY_PROMPT' })
    svc.dispose()
  })

  it('kurulu değilse NOT_INSTALLED', async () => {
    const svc = new ComfyService({ runtimeDir: mkdtempSync(path.join(os.tmpdir(), 'cp-comfy-')) })
    expect(svc.installed()).toBe(false)
    await expect(svc.generate({ prompt: 'x' })).rejects.toMatchObject({ code: 'NOT_INSTALLED' })
  })
})

describe('VRAM boşaltma', () => {
  it('boş VRAM yetmezse yalnızca yüklü Ollama modellerini boşaltır', async () => {
    const unloaded: string[] = []
    const gpu = (free: number) => async () => [{ name: 'g', totalMB: 12282, usedMB: 12282 - free, freeMB: free, utilization: 0, driver: null }]
    const deps = { loadedModels: async () => ['gemma4:12b'], unload: async (n: string) => void unloaded.push(n) }
    expect(await freeVramFor(7500, { ...deps, gpus: gpu(10000) })).toEqual([])
    expect(unloaded).toEqual([])
    expect(await freeVramFor(7500, { ...deps, gpus: gpu(2000) })).toEqual(['gemma4:12b'])
    expect(unloaded).toEqual(['gemma4:12b'])
    expect(await freeVramFor(7500, { ...deps, gpus: async () => [] })).toEqual([])
  })
})

describe('generate_image aracı', () => {
  const tool = createDefaultRegistry().get('generate_image')!
  const ptys = new PtyManager({ onData: () => {}, onExit: () => {} })
  let root: string
  const calls: unknown[] = []
  beforeAll(() => {
    root = path.join(realpathSync.native(mkdtempSync(path.join(os.tmpdir(), 'cp-img-tool-'))), 'p')
    mkdirSync(root, { recursive: true })
    writeFileSync(path.join(root, 'var.png'), 'x')
  })
  afterAll(() => {
    ptys.disposeAll()
    rmSync(path.dirname(root), { recursive: true, force: true })
  })
  const image = (png = PNG): ImageContext => ({
    settings: { ...DEFAULT_SETTINGS.image, enabled: true },
    async generate(r) {
      calls.push(r)
      return { png, result: { width: r.width ?? 1024, height: r.height ?? 1024, steps: r.steps ?? 8, seed: 1, elapsedSec: 2.5, model: 'Z-Image Turbo' } }
    }
  })
  const ctx = (img: ImageContext | undefined): ToolContext => ({
    projectRoot: root,
    projectId: 'p',
    sessionId: 's',
    toolCallId: 't',
    signal: new AbortController().signal,
    settings: DEFAULT_SETTINGS.agent,
    files: new ProjectFiles(root),
    ptys,
    recordChange: (c) => ({ id: 'fc', sessionId: 's', toolCallId: 't', projectId: 'p', path: c.path, newPath: null, op: c.op, createdAt: 0, additions: 0, deletions: 0, revertedAt: null, revertible: true }),
    backupFile: async () => 'y',
    allowedDirs: [],
    setPlan: () => {},
    image: img
  })

  it('yeni PNG yazar, ayardaki boyut/adımı kullanır', async () => {
    const r = await tool.execute(tool.schema.parse({ prompt: 'bir deniz feneri', path: 'assets/kapak.png' }), ctx(image()))
    expect(readFileSync(path.join(root, 'assets', 'kapak.png')).equals(PNG)).toBe(true)
    expect(r.output).toMatch(/assets\/kapak\.png \(1024×1024/)
    expect(calls.at(-1)).toMatchObject({ prompt: 'bir deniz feneri', width: 1024, height: 1024, steps: 8 })
  })

  it('var olan dosya, kapalı özellik, geçersiz PNG, proje dışı yol ve uzantı reddedilir', async () => {
    await expect(tool.execute(tool.schema.parse({ prompt: 'abc', path: 'var.png' }), ctx(image()))).rejects.toThrow(/zaten var/)
    await expect(tool.execute(tool.schema.parse({ prompt: 'abc', path: 'b.png' }), ctx(undefined))).rejects.toThrow(/kapalı veya kurulu değil/)
    await expect(tool.execute(tool.schema.parse({ prompt: 'abc', path: 'c.png' }), ctx(image(Buffer.from('not a png'))))).rejects.toThrow(/geçerli bir PNG/)
    expect(existsSync(path.join(root, 'c.png'))).toBe(false)
    expect(() => tool.risk(tool.schema.parse({ prompt: 'abc', path: '../d.png' }), { projectRoot: root, allowedDirs: [] })).toThrow(/Proje dışı/)
    expect(tool.schema.safeParse({ prompt: 'abc', path: 'a.jpg' }).success).toBe(false)
    expect(tool.schema.safeParse({ prompt: 'abc', path: 'a.png', width: 1000 }).success).toBe(false)
  })

  it('IPC: ayar ve üretim isteği doğrulanır', () => {
    expect(invokeSchemas['settings:update'].safeParse({ image: { width: 1216, height: 832, autoUnloadLlm: false } }).success).toBe(true)
    expect(invokeSchemas['settings:update'].safeParse({ image: { width: 1000 } }).success).toBe(false)
    expect(invokeSchemas['image:generate'].safeParse({ prompt: 'x', steps: 99 }).success).toBe(false)
    expect(invokeSchemas['image:generate'].safeParse({ prompt: '' }).success).toBe(false)
  })
})
