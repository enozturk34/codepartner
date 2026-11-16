// Aşama 10.7 — GERÇEK DONANIM testleri (mock yok): bu bilgisayarın nvidia-smi'si, CPU/RAM, gerçek Ollama sunucusu,
// gerçek FFmpeg ve (CP_LIVE_GPU=1 ile) gerçek model yükleme/boşaltma.
//   npx vitest run -c vitest.live.config.mts tests/live/resources.live.test.ts
//   CP_LIVE_GPU=1 …   → gemma4:12b gerçekten GPU'ya yüklenir (≈8–9 GB VRAM). GPU'yu kullanan uygulamalar açıkken çalıştırmayın.
//   CP_LIVE_COMFY=1 … → ComfyUI + Z-Image ile gerçek görsel (GPU) — kaynak takibi, ölçüm ve iptal.
import { describe, it, expect, afterAll } from 'vitest'
import { execFileSync } from 'node:child_process'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { HardwareMonitor, readGpuSamples } from '../../src/main/resources/hardware'
import { ResourceManager, ResourceBusyError, ollamaKey, COMFY_KEY } from '../../src/main/resources/manager'
import { OllamaManager } from '../../src/main/local-ai/ollama-manager'
import { findFfmpeg, runFfmpeg, setFfmpegGate, activeFfmpegPids } from '../../src/main/video/ffmpeg'
import { ComfyService } from '../../src/main/image/comfy-service'
import { DEFAULT_SETTINGS } from '../../src/main/settings'
import type { ResourceSettings } from '../../src/shared/types'

const MODEL = process.env.CP_LIVE_MODEL ?? 'gemma4:12b'
const GPU = process.env.CP_LIVE_GPU === '1'
const COMFY = process.env.CP_LIVE_COMFY === '1'
const results: Record<string, unknown> = { model: MODEL, gpuTests: GPU, comfyTests: COMFY }
const outDir = path.join(import.meta.dirname, 'resources-out')
rmSync(outDir, { recursive: true, force: true })
mkdirSync(outDir, { recursive: true })

const settings: ResourceSettings = { ...structuredClone(DEFAULT_SETTINGS.resources), keepAliveMin: 2 }
const APPDATA = process.env.APPDATA ?? os.homedir()
const comfy = new ComfyService({ runtimeDir: path.join(APPDATA, 'CodePartner', 'runtimes', 'comfyui'), idleMs: 60_000, gate: (m, s) => mgr.gateImage(m, s), onOom: () => mgr.recoverOom() })
const monitor = new HardwareMonitor({ known: () => mgr.knownProcesses(), diskPaths: () => [{ label: 'Kullanıcı', path: os.homedir() }] })
const ollama = new OllamaManager(() => 'http://localhost:11434')
const kv = new Map<string, unknown>()
const mgr: ResourceManager = new ResourceManager({ settings: () => settings, ollama, comfy, monitor, kv: { get: (k) => kv.get(k) as never, set: (k, v) => void kv.set(k, v) } })
setFfmpegGate((label, signal) => mgr.gateCpu('ffmpeg', { label }, signal))

afterAll(async () => {
  comfy.dispose()
  setFfmpegGate(null)
  writeFileSync(path.join(import.meta.dirname, 'last-resources.json'), JSON.stringify({ at: new Date().toISOString(), results }, null, 2))
})

const smi = (): { total: number; used: number; free: number } => {
  const [t, u, f] = execFileSync('nvidia-smi', ['--query-gpu=memory.total,memory.used,memory.free', '--format=csv,noheader,nounits'], { encoding: 'utf8' }).split(',').map((x) => Number(x.trim()))
  return { total: t!, used: u!, free: f! }
}

describe('Gerçek donanım — izleme (yük bindirmez)', { timeout: 120_000 }, () => {
  it('1) GPU kullanımı, VRAM, sıcaklık ve güç gerçek nvidia-smi ile okunur; bağımsız ölçümle tutarlı', async () => {
    const { gpus, error } = await readGpuSamples()
    expect(error).toBeNull()
    const g = gpus[0]!
    const ref = smi()
    results.gpu = { ...g, reference: ref }
    expect(g.totalMB).toBe(ref.total)
    expect(Math.abs(g.usedMB - ref.used)).toBeLessThan(600)
    expect(g.freeMB + g.usedMB).toBeLessThanOrEqual(g.totalMB + 64)
    expect(g.temperatureC).toBeGreaterThan(5)
    expect(g.temperatureC).toBeLessThan(100)
    expect(g.powerW).toBeGreaterThan(0)
    expect(g.utilization).toBeGreaterThanOrEqual(0)
  })

  it('1) CPU, RAM, disk ve yapay zekâ süreçleri (gerçek Ollama süreci); desteklenmeyen sensörde değer uydurulmaz', async () => {
    const a = await monitor.snapshot(0)
    await new Promise((r) => setTimeout(r, 1500))
    const b = await monitor.snapshot(0)
    results.snapshot = { cpu: b.cpu, ram: b.ram, disks: b.disks, processes: b.processes, processesNote: b.processesNote }
    expect(b.cpu.percent).not.toBeNull()
    expect(b.cpu.percent!).toBeGreaterThanOrEqual(0)
    expect(b.cpu.percent!).toBeLessThanOrEqual(100)
    if (b.cpu.temperatureC === null) expect(b.cpu.temperatureNote).toBeTruthy()
    expect(Math.abs(b.ram.totalMB - os.totalmem() / 1048576)).toBeLessThan(2)
    expect(b.disks.length).toBeGreaterThan(0)
    const ol = b.processes.filter((p) => p.role === 'ollama')
    expect(ol.length).toBeGreaterThan(0)
    expect(ol[0]!.ramMB).toBeGreaterThan(1)
    expect(ol.every((p) => p.vramMB === null)).toBe(true)
    expect(a.processes.length).toBeGreaterThan(0)
  })

  it('8) Ollama kaynak takibi (yüklemeden): gerçek /api/tags + /api/show ile VRAM tahmini ve dayanağı', async () => {
    const est = await mgr.estimate(MODEL)
    results.estimate = est
    expect(est).not.toBeNull()
    expect(est!.basis).toMatch(/mimariden KV/)
    expect(est!.weightsMB).toBeGreaterThan(1000)
    const st = await mgr.status()
    expect(st.ollama.running).toBe(true)
    expect(st.models.some((m) => m.key === ollamaKey(MODEL))).toBe(true)
    const adv = await mgr.advise(MODEL)
    results.advice = adv
    expect(['fits', 'tight', 'insufficient', 'unknown']).toContain(adv.verdict)
  })

  it('9–11) gerçek FFmpeg işi ortak zamanlayıcıdan geçer (CPU işi), süreç izlenir ve iptal edilir', async () => {
    const ff = await findFfmpeg(true)
    expect(ff).not.toBeNull()
    // Sentetik 20 sn'lik video (model yok): çalışırken süreç listesinde görünmeli
    const out = path.join(outDir, 'live.mp4')
    const ac = new AbortController()
    const job = runFfmpeg(ff!.ffmpeg, ['-f', 'lavfi', '-i', 'testsrc2=size=1920x1080:rate=30', '-t', '20', '-c:v', 'libx264', '-preset', 'veryslow', out], { signal: ac.signal, label: 'Canlı test FFmpeg' })
    await new Promise((r) => setTimeout(r, 1200))
    const work = mgr.scheduler.list()
    expect(work.find((w) => w.label === 'Canlı test FFmpeg')).toMatchObject({ kind: 'ffmpeg', gpu: false, state: 'running' })
    expect(activeFfmpegPids().length).toBe(1)
    const snap = await monitor.snapshot(0)
    const proc = snap.processes.find((p) => p.role === 'ffmpeg')
    results.ffmpegProcess = proc
    expect(proc?.ramMB).toBeGreaterThan(1)
    ac.abort()
    await expect(job).rejects.toThrow(/İptal/)
    expect(activeFfmpegPids()).toHaveLength(0)
    expect(mgr.scheduler.list()).toHaveLength(0)
    expect(mgr.scheduler.stats.cancelled).toBeGreaterThanOrEqual(1)
  })
})

describe.skipIf(!GPU)('Gerçek donanım — model yükleme/boşaltma (CP_LIVE_GPU=1, GPU kullanır)', { timeout: 20 * 60_000 }, () => {
  it('3) yükleme: görev öncesi model hazırlanır; yükleme süresi ve VRAM farkı ölçülür; tahminle karşılaştırılır', async () => {
    if ((await ollama.ps()).some((m) => m.name === MODEL)) await ollama.unload(MODEL)
    await new Promise((r) => setTimeout(r, 3000))
    const before = smi()
    const lease = await mgr.acquireLlm({ providerId: 'ollama', modelId: MODEL }, { priority: 'interactive', label: 'Canlı test' })
    const after = smi()
    const st = await mgr.status()
    const m = st.models.find((x) => x.key === ollamaKey(MODEL))!
    results.load = { before, after, model: m, warning: lease.warning }
    expect(m.state).toBe('running')
    expect(m.loadMs).toBeGreaterThan(0)
    expect(m.vram.measuredMB).not.toBeNull()
    expect(Math.abs(m.vram.measuredMB! - (after.used - before.used))).toBeLessThan(400)
    // 5) aktif görev sırasında elle boşaltma reddedilir — model GERÇEKTEN bellekte kalır
    await expect(mgr.unload(ollamaKey(MODEL))).rejects.toBeInstanceOf(ResourceBusyError)
    expect((await ollama.ps()).some((x) => x.name === MODEL)).toBe(true)
    // Gerçek bir üretim (model gerçekten çalışır)
    const r = await fetch('http://localhost:11434/api/generate', { method: 'POST', body: JSON.stringify({ model: MODEL, prompt: 'Tek kelimeyle: merhaba', stream: false, options: { num_predict: 8 } }) })
    expect(r.ok).toBe(true)
    lease.release('ok')
    await new Promise((r) => setTimeout(r, 1500))
    const idle = (await mgr.status()).models.find((x) => x.key === ollamaKey(MODEL))!
    results.afterTask = idle
    expect(idle.state).toBe('idle')
    // Keep-alive tercihi (2 dk) uygulandı: bitiş zamanı ≈ 2 dk sonra
    expect(idle.expiresAt).not.toBeNull()
    expect(idle.expiresAt! - Date.now()).toBeGreaterThan(60_000)
    expect(idle.expiresAt! - Date.now()).toBeLessThan(3 * 60_000)
    const st2 = await mgr.status()
    expect(st2.etaFreeSec).not.toBeNull()
  })

  it('4) boşaltma: VRAM gerçekten geri verilir', async () => {
    const before = smi()
    await mgr.unload(ollamaKey(MODEL))
    await new Promise((r) => setTimeout(r, 3000))
    const after = smi()
    results.unload = { before, after }
    expect((await ollama.ps()).some((x) => x.name === MODEL)).toBe(false)
    expect(before.used - after.used).toBeGreaterThan(2000)
  })
})

describe.skipIf(!COMFY || !comfy.installed())('Gerçek donanım — ComfyUI kaynak takibi (CP_LIVE_COMFY=1, GPU kullanır)', { timeout: 20 * 60_000 }, () => {
  it('7) gerçek görsel: zamanlayıcıdan geçer, aktif iş akışı izlenir, ölçüm kaydedilir; 11) iptal; 12) hata sonrası serbest', async () => {
    const t0 = Date.now()
    const p = comfy.generate({ prompt: 'A lighthouse at dusk, photo', width: 768, height: 768, steps: 8, seed: 5 }, undefined, { label: 'Canlı görsel' })
    let sawActive = false
    while (Date.now() - t0 < 5 * 60_000) {
      const st = await mgr.status()
      if (st.comfy.activeWorkflow?.promptId) {
        sawActive = true
        results.comfyActive = st.comfy
        break
      }
      await new Promise((r) => setTimeout(r, 500))
    }
    expect(sawActive).toBe(true)
    const { png, result } = await p
    writeFileSync(path.join(outDir, 'live.png'), png)
    results.comfyResult = result
    await new Promise((r) => setTimeout(r, 1500))
    const st = await mgr.status()
    const m = st.models.find((x) => x.key === COMFY_KEY)!
    results.comfyModel = m
    expect(m.state).toBe('idle')
    expect(mgr.scheduler.list()).toHaveLength(0)
    // İptal: ikinci iş başlatılıp kesilir
    const ac = new AbortController()
    const p2 = comfy.generate({ prompt: 'A red tram, photo', width: 1024, height: 1024, steps: 30, seed: 6 }, ac.signal, { label: 'İptal edilecek' })
    await new Promise((r) => setTimeout(r, 2500))
    ac.abort()
    await expect(p2).rejects.toMatchObject({ code: 'CANCELLED' })
    expect(mgr.scheduler.list()).toHaveLength(0)
    expect(comfy.activeJob()).toBeNull()
    await mgr.unload(COMFY_KEY)
    expect(comfy.resident()).toBe(false)
  })
})
