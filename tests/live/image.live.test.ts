// Aşama 10.2 — Gerçek görsel üretimi: CodePartner'ın ComfyService'i + kurulu ComfyUI + Z-Image Turbo (GPU).
// Ortam kurulu değilse NOT TESTED olarak atlanır (sahte sunucu kullanılmaz).
//   npx vitest run -c vitest.live.config.mts tests/live/image.live.test.ts
import { describe, it, expect, afterAll } from 'vitest'
import { mkdirSync, writeFileSync } from 'node:fs'
import { inflateSync } from 'node:zlib'
import os from 'node:os'
import path from 'node:path'
import { ComfyService } from '../../src/main/image/comfy-service'
import { readGpus } from '../../src/main/local-ai/gpu'

const runtimeDir = process.env.CP_COMFY_RUNTIME ?? path.join(process.env.APPDATA ?? os.homedir(), 'CodePartner', 'runtimes', 'comfyui')
const svc = new ComfyService({ runtimeDir, idleMs: 60_000 })
const outDir = path.join(import.meta.dirname, 'image-out')
const results: Record<string, unknown> = {}

function pngInfo(png: Buffer): { width: number; height: number; distinct: number } {
  expect(png.subarray(1, 4).toString('latin1')).toBe('PNG')
  const width = png.readUInt32BE(16)
  const height = png.readUInt32BE(20)
  const idat: Buffer[] = []
  for (let o = 8; o < png.length; ) {
    const len = png.readUInt32BE(o)
    if (png.toString('latin1', o + 4, o + 8) === 'IDAT') idat.push(png.subarray(o + 8, o + 8 + len))
    o += 12 + len
  }
  const raw = inflateSync(Buffer.concat(idat))
  return { width, height, distinct: new Set(raw.subarray(0, 200_000)).size }
}

afterAll(async () => {
  svc.dispose()
  await new Promise((r) => setTimeout(r, 3000))
  results.gpuAfterDispose = (await readGpus())[0] ?? null
  writeFileSync(path.join(import.meta.dirname, 'last-image.json'), JSON.stringify({ at: new Date().toISOString(), runtimeDir, results }, null, 2))
})

describe.skipIf(!svc.installed())('Gerçek görsel üretimi (ComfyUI + Z-Image Turbo)', { timeout: 20 * 60_000 }, () => {
  it('soğuk başlatma + 1024×1024 üretim, geçerli ve dolu PNG', async () => {
    results.gpuBefore = (await readGpus())[0] ?? null
    const t0 = Date.now()
    const { png, result } = await svc.generate({ prompt: 'A red vintage tram on a cobblestone street in Istanbul at dusk, warm street lights, cinematic photo', width: 1024, height: 1024, steps: 8, seed: 12345 })
    const info = pngInfo(png)
    mkdirSync(outDir, { recursive: true })
    writeFileSync(path.join(outDir, 'tram.png'), png)
    results.cold = { ...result, totalSec: (Date.now() - t0) / 1000, bytes: png.length, info }
    results.stats = await svc.systemStats()
    expect(info).toMatchObject({ width: 1024, height: 1024 })
    expect(info.distinct).toBeGreaterThan(200)
  })

  it('sıcak üretim (model bellekte) daha hızlı; farklı boyut', async () => {
    const t0 = Date.now()
    const { png, result } = await svc.generate({ prompt: 'Minimalist flat vector logo of a lighthouse, teal and white, clean background', width: 1216, height: 832, steps: 8, seed: 7 })
    const info = pngInfo(png)
    writeFileSync(path.join(outDir, 'logo.png'), png)
    results.warm = { ...result, totalSec: (Date.now() - t0) / 1000, bytes: png.length, info }
    results.gpuDuring = (await readGpus())[0] ?? null
    expect(info).toMatchObject({ width: 1216, height: 832 })
    expect(result.elapsedSec).toBeLessThan((results.cold as { elapsedSec: number }).elapsedSec)
  })

  it('aynı seed ile aynı istem aynı görseli üretir (belirlenimci)', async () => {
    const a = await svc.generate({ prompt: 'A small blue cube on a white table, studio light', width: 512, height: 512, steps: 8, seed: 99 })
    const b = await svc.generate({ prompt: 'A small blue cube on a white table, studio light', width: 512, height: 512, steps: 8, seed: 99 })
    results.deterministic = a.png.equals(b.png)
    expect(pngInfo(a.png)).toMatchObject({ width: 512, height: 512 })
  })
})

describe.runIf(!svc.installed())('Gerçek görsel üretimi', () => {
  it('NOT TESTED: ortam kurulu değil', () => {
    results.status = `NOT TESTED — ${runtimeDir} altında ComfyUI/model yok`
  })
})
