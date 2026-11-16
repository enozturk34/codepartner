// Aşama 10.7: GPU kaynak yöneticisi ve model zamanlayıcı.
// MOCK: nvidia-smi/PowerShell çıktıları sabit metin, Ollama sahte HTTP sunucusu (tests/mock-llm-server.mts),
// ComfyUI sahte nesne. Gerçek donanım testleri ayrı: tests/live/resources.live.test.ts.
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, realpathSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { parseGpuCsv, readGpuSamples, parseProcRows, parseAcpiTemp, CpuMeter, HardwareMonitor, type Exec } from '../src/main/resources/hardware'
import { parseArchInfo, kvCacheMB, estimateOllamaVram, adviseVram, requantizedMB, maxContextFitting } from '../src/main/resources/vram'
import { decide, WorkloadScheduler, SchedulerError, type Probe, type JobSpec } from '../src/main/resources/scheduler'
import { ResourceManager, ResourceBusyError, COMFY_KEY, ollamaKey } from '../src/main/resources/manager'
import { OllamaManager } from '../src/main/local-ai/ollama-manager'
import { startMockServer, type MockServer } from './mock-llm-server.mts'
import { DEFAULT_SETTINGS, SettingsService, settingsSchema } from '../src/main/settings'
import type { GpuSample, ResourceSettings } from '../src/shared/types'
import { openDatabase } from '../src/main/persistence/db'
import { createRepos } from '../src/main/persistence/repositories'
import { SecretStore, type Cipher } from '../src/main/security/secrets'
import { ProviderRegistry, secretNameFor } from '../src/main/providers/registry'
import { AgentRuntime, type StreamFn } from '../src/main/agent/runtime'
import { createDefaultRegistry } from '../src/main/tools/registry'
import { PermissionEngine } from '../src/main/permissions/permission-engine'
import { PtyManager } from '../src/main/terminal/pty-manager'
import { BackupStore } from '../src/main/changes/revert'
import { mapOpenRouterModel } from '../src/main/providers/openrouter'
import type { ModelCatalog } from '../src/main/providers/catalog'
import type { ProviderChatEvent } from '../src/main/providers/openai-compatible'
import type { ChatStreamEvent, ModelInfo, ProviderStatus } from '../src/shared/types'

const RS = (o: Partial<ResourceSettings> = {}): ResourceSettings => ({ ...structuredClone(DEFAULT_SETTINGS.resources), ...o })
const gpu = (o: Partial<GpuSample> = {}): GpuSample => ({ index: 0, name: 'RTX', totalMB: 12_000, usedMB: 2000, freeMB: 10_000, utilization: 5, memUtilization: 1, temperatureC: 40, powerW: 20, powerLimitW: 285, driver: '1', ...o })
const tick = (ms = 5): Promise<void> => new Promise((r) => setTimeout(r, ms))

// Bu bilgisayardaki gerçek nvidia-smi çıktısı (RTX 4070 Ti) ve gemma4:12b /api/show özeti
const REAL_SMI = '0, NVIDIA GeForce RTX 4070 Ti, 12282, 4216, 7779, 4, 1, 28, 5.99, 285.00, 621.14'
const GEMMA4_INFO: Record<string, unknown> = {
  'general.architecture': 'gemma4',
  'gemma4.block_count': 48,
  'gemma4.attention.head_count': 16,
  'gemma4.attention.head_count_kv': Array.from({ length: 48 }, (_, i) => (i % 6 === 5 ? 1 : 8)),
  'gemma4.attention.key_length': 512,
  'gemma4.attention.value_length': 512,
  'gemma4.attention.key_length_swa': 256,
  'gemma4.attention.value_length_swa': 256,
  'gemma4.attention.sliding_window': 1024,
  'gemma4.attention.sliding_window_pattern': Array.from({ length: 48 }, (_, i) => i % 6 !== 5),
  'gemma4.embedding_length': 3840,
  'gemma4.context_length': 262144
}

// ============================================================================================
describe('1) Donanım okuma — nvidia-smi, CPU, RAM, süreçler (sahte değer yok)', () => {
  it('nvidia-smi CSV doğru ayrıştırılır; [N/A] alanlar null olur', () => {
    const [g] = parseGpuCsv(REAL_SMI)
    expect(g).toEqual({ index: 0, name: 'NVIDIA GeForce RTX 4070 Ti', totalMB: 12282, usedMB: 4216, freeMB: 7779, utilization: 4, memUtilization: 1, temperatureC: 28, powerW: 5.99, powerLimitW: 285, driver: '621.14' })
    const [n] = parseGpuCsv('0, Tesla, 16000, 100, 15900, [N/A], [N/A], [Not Supported], [N/A], [N/A], 550')
    expect(n).toMatchObject({ utilization: null, memUtilization: null, temperatureC: null, powerW: null, powerLimitW: null })
    expect(parseGpuCsv('bozuk satır\n')).toEqual([])
  })

  it('nvidia-smi yoksa GPU listesi boş ve neden bildirilir (uydurma değer yok)', async () => {
    const enoent: Exec = async () => {
      throw Object.assign(new Error('spawn nvidia-smi ENOENT'), { code: 'ENOENT' })
    }
    expect(await readGpuSamples(enoent)).toEqual({ gpus: [], error: 'NVIDIA sürücüsü / nvidia-smi bulunamadı' })
    expect((await readGpuSamples(async () => '')).error).toMatch(/döndürmedi/)
  })

  it('CPU kullanımı iki örnek farkıyla; ACPI sıcaklığı ve süreç satırları ayrıştırılır', () => {
    const m = new CpuMeter()
    expect(m.sample()).toBeNull()
    const v = m.sample()
    expect(v === null || (v >= 0 && v <= 100)).toBe(true)
    expect(parseAcpiTemp('3132\r\n')).toBe(40.1)
    expect(parseAcpiTemp('0')).toBeNull()
    expect(parseProcRows('11516,ollama,51449856,49187\nbozuk\n2,ffmpeg,1048576,10')).toEqual([
      { pid: 11516, name: 'ollama', workingSet: 51449856, cpuMs: 49187 },
      { pid: 2, name: 'ffmpeg', workingSet: 1048576, cpuMs: 10 }
    ])
  })

  it('HardwareMonitor: süreç rolleri, CPU sıcaklığı desteklenmiyorsa null + not ve bir daha denenmez', async () => {
    const calls: string[] = []
    let procCpu = 1000
    const exec: Exec = async (file, args) => {
      calls.push(file === 'nvidia-smi' ? 'smi' : /Thermal/.test(args.join(' ')) ? 'temp' : 'proc')
      if (file === 'nvidia-smi') return REAL_SMI
      if (/Thermal/.test(args.join(' '))) throw new Error('Get-CimInstance : Access denied')
      procCpu += 500
      return `11516,ollama,52428800,${procCpu}\n4242,python,734003200,${procCpu}\n77,ffmpeg,10485760,5\n999,chrome,1,1`
    }
    let now = 1_000_000
    const mon = new HardwareMonitor({ exec, platform: 'win32', now: () => now, known: () => ({ comfyui: 4242, tts: null, ffmpeg: [77] }), diskPaths: () => [{ label: 'Proje', path: process.cwd() }] })
    const a = await mon.snapshot()
    expect(a.gpus[0]!.temperatureC).toBe(28)
    expect(a.cpu.temperatureC).toBeNull()
    expect(a.cpu.temperatureNote).toMatch(/yönetici izni/)
    expect(a.processes.map((p) => [p.pid, p.role])).toEqual([
      [11516, 'ollama'],
      [4242, 'comfyui'],
      [77, 'ffmpeg']
    ])
    // Süreç başına VRAM uydurulmaz; ilk örnekte CPU yüzdesi bilinmez
    expect(a.processes.every((p) => p.vramMB === null && p.cpuPercent === null)).toBe(true)
    expect(a.processes[1]!.ramMB).toBe(700)
    expect(a.disks).toHaveLength(1)
    now += 2000
    const b = await mon.snapshot()
    expect(b.processes[0]!.cpuPercent).not.toBeNull()
    expect(calls.filter((c) => c === 'temp')).toHaveLength(1)
    expect(b.ram.totalMB).toBeGreaterThan(0)
  })
})

// ============================================================================================
describe('2) VRAM ölçümü ve tahmini', () => {
  it('gemma4 mimarisinden KV önbelleği: kayan pencereli katmanlar pencereyle sınırlı', () => {
    const a = parseArchInfo(GEMMA4_INFO)!
    expect(a.blockCount).toBe(48)
    // 8 küresel katman × 32768 × 1 KV başlığı × (512+512) × 2 B = 512 MiB; 40 yerel katman × 1024 × 8 × (256+256) × 2 B = 320 MiB
    expect(kvCacheMB(a, 32768)).toBeCloseTo(832, 0)
    expect(kvCacheMB(a, 8192)).toBeCloseTo(128 + 320, 0)
    const e = estimateOllamaVram({ sizeBytes: 8_021_618_941, quantization: 'Q4_K_M', arch: a, contextLength: 32768 })
    expect(e.weightsMB).toBe(7650)
    expect(e.totalMB).toBe(7650 + 832 + 600)
    expect(e.basis).toMatch(/mimariden KV/)
    // Mimari bilgisi yoksa kaba tahmin olduğu açıkça yazılır
    expect(estimateOllamaVram({ sizeBytes: 1048576 * 1000, quantization: null, arch: null, contextLength: 4096 }).basis).toMatch(/kaba tahmin/)
    expect(parseArchInfo({ 'gemma4.context_length': 1 })).toBeNull()
  })

  it('düşük niceleme ve bağlam düşürme hesapları', () => {
    const a = parseArchInfo(GEMMA4_INFO)!
    const e = estimateOllamaVram({ sizeBytes: 8_021_618_941, quantization: 'Q4_K_M', arch: a, contextLength: 32768 })
    expect(requantizedMB(e, 'Q3_K_M')).toBeLessThan(e.totalMB)
    expect(requantizedMB(e, 'BILINMEYEN')).toBeNull()
    const ctx = maxContextFitting(e, a, e.weightsMB + e.overheadMB + kvCacheMB(a, 16384) + 1)
    expect(ctx).toBe(16384)
  })
})

// ============================================================================================
describe('6) VRAM yetersizliğinde kontrollü davranış', () => {
  const base = { model: 'gemma4:12b', estimate: null, arch: null, idle: [], alternatives: [], busyWillRelease: false }
  it('sığar / sınırda / bilinmiyor', () => {
    expect(adviseVram({ ...base, needMB: 4000, availableMB: 8000 }).verdict).toBe('fits')
    expect(adviseVram({ ...base, needMB: 7800, availableMB: 8000 }).verdict).toBe('tight')
    expect(adviseVram({ ...base, needMB: 4000, availableMB: null })).toMatchObject({ verdict: 'unknown', suggestions: [] })
  })
  it('yetersiz: boştaki model, sıraya alma, bağlam, niceleme ve küçük model önerileri — model kendiliğinden değiştirilmez', () => {
    const a = parseArchInfo(GEMMA4_INFO)!
    const est = estimateOllamaVram({ sizeBytes: 8_021_618_941, quantization: 'Q4_K_M', arch: a, contextLength: 32768 })
    const adv = adviseVram({ ...base, needMB: est.totalMB, estimate: est, arch: a, availableMB: 8800, idle: [{ key: 'ollama:x', name: 'x', vramMB: 3000 }], alternatives: [{ name: 'gemma4:4b', needMB: 4000 }, { name: 'dev:30b', needMB: 20000 }], busyWillRelease: true })
    expect(adv.verdict).toBe('insufficient')
    expect(adv.message).toMatch(/kısmen CPU/)
    const kinds = adv.suggestions.map((s) => s.kind)
    expect(kinds).toEqual(['unload-idle', 'queue', 'reduce-context', 'lower-quant', 'smaller-model'])
    expect(adv.suggestions.find((s) => s.kind === 'smaller-model')!.model).toBe('gemma4:4b')
    expect(adv.suggestions.find((s) => s.kind === 'smaller-model')!.text).toMatch(/kendiliğinden değiştirilmez/)
    expect(adv.suggestions.find((s) => s.kind === 'lower-quant')!.text).toMatch(/kurulu değil/)
  })

  it('zamanlayıcı kararı: bizim işimiz yer açacaksa bekler, açmayacaksa (başka uygulama VRAM\'i tutuyor) uyarıyla başlar — sonsuz kuyruk yok', () => {
    const probe: Probe = { gpu: gpu({ usedMB: 9000, freeMB: 3000 }), ramPercent: 40, resident: [] }
    const job = { kind: 'llm' as const, model: 'ollama:big', gpu: true, needMB: 8000 }
    const busy = decide(job, { settings: RS(), probe, running: [{ kind: 'image', model: COMFY_KEY, gpu: true, reservedMB: 0 }], pendingMB: 0 })
    expect(busy).toMatchObject({ action: 'wait', cause: 'gpu' })
    const alone = decide(job, { settings: RS(), probe, running: [], pendingMB: 0 })
    expect(alone.action).toBe('run')
    expect(alone.action === 'run' && alone.warning).toMatch(/VRAM yetersiz/)
    // Otomatik sıralama kapalıysa beklemez, uyarıyla başlar
    expect(decide(job, { settings: RS({ autoQueue: false }), probe, running: [{ kind: 'image', model: COMFY_KEY, gpu: true, reservedMB: 0 }], pendingMB: 0 }).action).toBe('run')
  })

  it('yer açma: yalnızca boştaki ve sabitlenmemiş model boşaltılır; VRAM hedefi (maxGpuPercent) uygulanır', () => {
    const probe: Probe = {
      gpu: gpu({ usedMB: 9500, freeMB: 2500 }),
      ramPercent: 40,
      resident: [
        { key: 'ollama:a', vramMB: 3000, pinned: false, lastUsed: 1 },
        { key: 'ollama:b', vramMB: 3000, pinned: true, lastUsed: 0 },
        { key: COMFY_KEY, vramMB: 4000, pinned: false, lastUsed: 2 }
      ]
    }
    const running = [{ kind: 'llm' as const, model: COMFY_KEY, gpu: true, reservedMB: 0 }]
    const d = decide({ kind: 'llm', model: 'ollama:c', gpu: true, needMB: 4000 }, { settings: RS({ maxConcurrentModels: 4, maxGpuPercent: 90 }), probe, running, pendingMB: 0 })
    // a boşta → boşaltılır; b sabit, comfy çalışıyor → dokunulmaz. 12000×0.9−9500 = 1300 + 3000 = 4300 ≥ 4000
    expect(d).toEqual({ action: 'run', evict: ['ollama:a'], warning: null })
    const noAuto = decide({ kind: 'llm', model: 'ollama:c', gpu: true, needMB: 4000 }, { settings: RS({ maxConcurrentModels: 4, autoUnload: false }), probe, running, pendingMB: 0 })
    expect(noAuto).toMatchObject({ action: 'wait' })
  })

  it('eşzamanlı model sınırı: boştaki en eski model boşaltılır; zaten yüklü modelin işi beklemez', () => {
    const probe: Probe = { gpu: gpu(), ramPercent: 40, resident: [{ key: 'ollama:a', vramMB: 1000, pinned: false, lastUsed: 5 }, { key: 'ollama:b', vramMB: 1000, pinned: false, lastUsed: 1 }] }
    expect(decide({ kind: 'llm', model: 'ollama:c', gpu: true, needMB: 1000 }, { settings: RS({ maxConcurrentModels: 2 }), probe, running: [], pendingMB: 0 })).toEqual({ action: 'run', evict: ['ollama:b'], warning: null })
    expect(decide({ kind: 'llm', model: 'ollama:a', gpu: true, needMB: 9999 }, { settings: RS({ maxConcurrentModels: 1 }), probe, running: [], pendingMB: 0 })).toEqual({ action: 'run', evict: [], warning: null })
  })

  it('RAM hedefi: bizim işlerimiz varsa medya işi bekler; GPU bilgisi yoksa yalnızca sınırlar uygulanır', () => {
    const probe: Probe = { gpu: null, ramPercent: 93, resident: [] }
    expect(decide({ kind: 'ffmpeg', model: null, gpu: false, needMB: 0 }, { settings: RS(), probe, running: [{ kind: 'llm', model: 'ollama:x', gpu: true, reservedMB: 0 }], pendingMB: 0 })).toMatchObject({ action: 'wait', cause: 'ram' })
    expect(decide({ kind: 'llm', model: 'ollama:x', gpu: true, needMB: 99_999 }, { settings: RS({ maxRamPercent: 95 }), probe, running: [], pendingMB: 0 })).toEqual({ action: 'run', evict: [], warning: null })
  })
})

// ============================================================================================
describe('9–12) Zamanlayıcı: paralel işler, kuyruk, iptal, hata sonrası serbest bırakma', () => {
  const mk = (s: Partial<ResourceSettings> = {}, probe?: () => Promise<Probe>) => {
    const events: string[] = []
    const evicted: string[] = []
    const settings = RS(s)
    const sch = new WorkloadScheduler({
      settings: () => settings,
      probe: probe ?? (async () => ({ gpu: gpu(), ramPercent: 40, resident: [] })),
      evict: async (k) => {
        evicted.push(k)
        return true
      },
      onEvent: (e) => events.push(`${e.phase}:${e.workload.label}`),
      tickMs: 20
    })
    return { sch, events, evicted, settings }
  }
  const job = (label: string, o: Partial<JobSpec> = {}): JobSpec => ({ kind: 'ffmpeg', priority: 'media', label, model: null, gpu: false, needMB: 0, ...o })

  it('9) paralel: GPU kullanmayan işler (TTS, FFmpeg) GPU işini beklemez; medya sınırı içinde aynı anda çalışır', async () => {
    let resident: Probe['resident'] = []
    const { sch } = mk({ maxConcurrentMedia: 2 }, async () => ({ gpu: gpu({ usedMB: 11_000, freeMB: 1000 }), ramPercent: 40, resident }))
    const gpuJob = await sch.acquire(job('görsel', { kind: 'image', model: COMFY_KEY, gpu: true, needMB: 7500 }))
    resident = [{ key: COMFY_KEY, vramMB: 7500, pinned: false, lastUsed: 1 }]
    // VRAM dolu ama TTS ve FFmpeg CPU işi: beklemeden başlar (medya sınırı 2: görsel + tts)
    const tts = await sch.acquire(job('ses', { kind: 'tts', model: 'tts:local' }))
    expect(sch.list().filter((w) => w.state === 'running').map((w) => w.label)).toEqual(['görsel', 'ses'])
    // Üçüncü medya işi sınırda bekler
    const ff = sch.acquire(job('ffmpeg'))
    await sch.idle()
    expect(sch.list().find((w) => w.label === 'ffmpeg')).toMatchObject({ state: 'queued', reason: expect.stringMatching(/2 eşzamanlı medya/) })
    tts.release()
    const f = await ff
    expect(f.waitedMs).toBeGreaterThanOrEqual(0)
    f.release()
    gpuJob.release()
    expect(sch.stats.completed).toBe(3)
  })

  it('9) Ollama paralel istek sınırı: aynı modele en fazla N istek; farklı modeller birbirini beklemez', async () => {
    const resident = [{ key: 'ollama:a', vramMB: 1000, pinned: false, lastUsed: 1 }, { key: 'ollama:b', vramMB: 1000, pinned: false, lastUsed: 1 }]
    const { sch } = mk({ ollamaParallel: 1 }, async () => ({ gpu: gpu(), ramPercent: 40, resident }))
    const a1 = await sch.acquire(job('a1', { kind: 'llm', model: 'ollama:a', gpu: true, needMB: 1000, priority: 'interactive' }))
    const a2 = sch.acquire(job('a2', { kind: 'llm', model: 'ollama:a', gpu: true, needMB: 1000, priority: 'coding' }))
    const b1 = await sch.acquire(job('b1', { kind: 'llm', model: 'ollama:b', gpu: true, needMB: 1000, priority: 'coding' }))
    await sch.idle()
    expect(sch.leases('ollama:a')).toBe(1)
    expect(sch.queuedFor('ollama:a')).toBe(1)
    a1.release()
    ;(await a2).release()
    b1.release()
    expect(sch.leases('ollama:a')).toBe(0)
  })

  it('10) kuyruk: öncelik sırasına göre başlar (kullanıcı sırayı değiştirebilir); GPU işi öndekini atlayamaz', async () => {
    const { sch, settings } = mk({ maxConcurrentMedia: 1 })
    const first = await sch.acquire(job('çalışan'))
    const order: string[] = []
    const waiters = (['background', 'media', 'interactive', 'coding'] as const).map((p) => sch.acquire(job(p, { priority: p })).then((l) => (order.push(p), l.release())))
    await sch.idle()
    expect(sch.list().filter((w) => w.state === 'queued').map((w) => w.label)).toEqual(['interactive', 'coding', 'media', 'background'])
    first.release()
    await Promise.all(waiters)
    expect(order).toEqual(['interactive', 'coding', 'media', 'background'])
    // Öncelikleri kullanıcı değiştirir: arka plan en üste
    settings.priorities = ['background', 'interactive', 'orchestrator', 'coding', 'media']
    const f2 = await sch.acquire(job('çalışan2'))
    const o2: string[] = []
    const w2 = (['interactive', 'background'] as const).map((p) => sch.acquire(job(p, { priority: p })).then((l) => (o2.push(p), l.release())))
    await sch.idle()
    f2.release()
    await Promise.all(w2)
    expect(o2).toEqual(['background', 'interactive'])
  })

  it('10) yüklenmesi gereken GPU işi beklerken daha düşük öncelikli GPU işi onu atlayamaz', async () => {
    let free = 1000
    const { sch } = mk({}, async () => ({ gpu: gpu({ usedMB: 12_000 - free, freeMB: free }), ramPercent: 40, resident: [] }))
    const holder = await sch.acquire(job('tutan', { kind: 'image', model: COMFY_KEY, gpu: true, needMB: 500 }))
    const big = sch.acquire(job('büyük', { kind: 'llm', model: 'ollama:big', gpu: true, needMB: 6000, priority: 'interactive' }))
    const small = sch.acquire(job('küçük', { kind: 'llm', model: 'ollama:small', gpu: true, needMB: 200, priority: 'background' }))
    await sch.idle()
    expect(sch.list().filter((w) => w.state === 'queued').map((w) => [w.label, w.reason])).toEqual([
      ['büyük', expect.stringMatching(/VRAM yetersiz/)],
      ['küçük', 'Öncelikli GPU işi bekliyor']
    ])
    free = 9000
    holder.release()
    ;(await big).release()
    ;(await small).release()
  })

  it('11) iptal: sıradaki iş sinyalle ya da panelden iptal edilir; çalışan iş sahibinin iptaliyle durur', async () => {
    const { sch, events } = mk({ maxConcurrentMedia: 1 })
    let aborted = 0
    const run = await sch.acquire(job('uzun', { abort: () => aborted++ }))
    const ac = new AbortController()
    const q1 = sch.acquire(job('sinyal'), ac.signal)
    const q2 = sch.acquire(job('panel'))
    await sch.idle()
    ac.abort()
    await expect(q1).rejects.toMatchObject({ code: 'CANCELLED' })
    const id2 = sch.list().find((w) => w.label === 'panel')!.id
    expect(sch.cancel(id2)).toBe(true)
    await expect(q2).rejects.toBeInstanceOf(SchedulerError)
    // Çalışan işi iptal: sahibinin abort'u çağrılır, kuyruktan zorla silinmez
    expect(sch.cancel(run.id)).toBe(true)
    expect(aborted).toBe(1)
    run.release('cancelled')
    expect(sch.stats.cancelled).toBe(3)
    expect(events).toContain('cancelled:sinyal')
    expect(sch.list()).toHaveLength(0)
    // İptal edilmiş sinyal → hemen reddedilir
    await expect(sch.acquire(job('x'), ac.signal)).rejects.toMatchObject({ code: 'CANCELLED' })
  })

  it('12) hata sonrası kaynaklar serbest bırakılır: başarısız iş sırayı açar; çift release sayılmaz', async () => {
    const { sch } = mk({ maxConcurrentMedia: 1 })
    const a = await sch.acquire(job('hatalı'))
    const b = sch.acquire(job('sıradaki'))
    a.release('failed')
    a.release('failed')
    const lb = await b
    lb.release()
    expect(sch.stats).toMatchObject({ failed: 1, completed: 1 })
  })

  it('13) kapanış: bekleyenler reddedilir, çalışanların iptali tetiklenir, yeni iş kabul edilmez', async () => {
    const { sch } = mk({ maxConcurrentMedia: 1 })
    let aborted = false
    await sch.acquire(job('çalışan', { abort: () => (aborted = true) }))
    const q = sch.acquire(job('bekleyen'))
    await sch.idle()
    sch.dispose()
    await expect(q).rejects.toMatchObject({ code: 'DISPOSED' })
    expect(aborted).toBe(true)
    await expect(sch.acquire(job('yeni'))).rejects.toMatchObject({ code: 'DISPOSED' })
  })

  it('kuyruk dış değişiklikleri periyodik olarak yeniden değerlendirir (ör. başka uygulama VRAM\'i bıraktı)', async () => {
    let free = 500
    let n = 0
    const { sch } = mk({}, async () => ({ gpu: gpu({ usedMB: 12_000 - free, freeMB: free }), ramPercent: 40, resident: [] }))
    const holder = await sch.acquire(job('tutan', { kind: 'image', model: COMFY_KEY, gpu: true, needMB: 100 }))
    const w = sch.acquire(job('bekleyen', { kind: 'llm', model: 'ollama:x', gpu: true, needMB: 5000 })).then((l) => (n++, l))
    await sch.idle()
    expect(n).toBe(0)
    free = 9000
    const l = await w
    expect(n).toBe(1)
    l.release()
    holder.release()
  })
})

// ============================================================================================
describe('3–8, 13) ResourceManager — sahte Ollama sunucusu (mock entegrasyon)', () => {
  let srv: MockServer
  beforeEach(async () => {
    srv = await startMockServer()
  })
  afterEach(async () => {
    await srv.close()
  })

  const mkMgr = (s: Partial<ResourceSettings> = {}, o: { comfy?: unknown; gpuUsed?: () => number } = {}) => {
    const settings = RS(s)
    const kv = new Map<string, unknown>()
    const gpuUsed = o.gpuUsed ?? (() => 2000)
    const monitor = {
      gpus: async () => ({ gpus: [gpu({ usedMB: gpuUsed(), freeMB: 12_000 - gpuUsed() })], error: null }),
      snapshot: async () => ({ at: Date.now(), gpus: [gpu({ usedMB: gpuUsed(), freeMB: 12_000 - gpuUsed() })], gpuError: null, cpu: { model: 'x', cores: 8, percent: 10, temperatureC: null, temperatureNote: 'yok' }, ram: { totalMB: 32000, usedMB: 8000, percent: 25 }, disks: [], processes: [], processesNote: null })
    }
    const events: string[] = []
    const mgr = new ResourceManager({
      settings: () => settings,
      ollama: new OllamaManager(() => srv.url),
      comfy: o.comfy as never,
      monitor: monitor as never,
      kv: { get: (k) => kv.get(k) as never, set: (k, v) => void kv.set(k, v) },
      emit: (e) => events.push(e.type === 'model' ? `model:${e.key}:${e.state}` : e.type === 'evicted' ? `evicted:${e.key}` : `work:${e.phase}`),
      tickMs: 20
    })
    const gen = () => srv.requests.filter((r) => r.url === '/api/generate').map((r) => r.body as { model: string; keep_alive: unknown })
    return { mgr, settings, kv, events, gen }
  }
  const state = async (mgr: ResourceManager, name: string) => (await mgr.status()).models.find((m) => m.key === ollamaKey(name))!

  it('3) model yükleme: görev öncesi model hazırlanır (keep-alive ayardan), yükleme süresi ve VRAM farkı ölçülür', async () => {
    let used = 2000
    const { mgr, kv, gen, events } = mkMgr({ keepAliveMin: 15 }, { gpuUsed: () => used })
    expect((await state(mgr, 'gemma4:12b')).state).toBe('unloaded')
    // Yükleme sırasında GPU kullanımı artıyor (sahte monitör)
    const origLoad = OllamaManager.prototype.load
    const spy = async function (this: OllamaManager, ...a: Parameters<OllamaManager['load']>) {
      await origLoad.apply(this, a)
      used = 10_300
    }
    const om = (mgr as unknown as { d: { ollama: OllamaManager } }).d.ollama
    om.load = spy
    const lease = await mgr.acquireLlm({ providerId: 'ollama', modelId: 'gemma4:12b' }, { priority: 'interactive', label: 'Sohbet · gemma4:12b' })
    expect(gen()[0]).toEqual({ model: 'gemma4:12b', keep_alive: '15m' })
    const m = await state(mgr, 'gemma4:12b')
    expect(m.state).toBe('running')
    expect(m.activeTasks).toEqual(['Sohbet · gemma4:12b'])
    expect(m.vram.measuredMB).toBe(8300)
    expect(m.vram.measuredBasis).toMatch(/GPU belleği farkı/)
    expect(m.loadMs).not.toBeNull()
    expect((kv.get('resources.measurements') as Record<string, { vramMB: number }>)[ollamaKey('gemma4:12b')]!.vramMB).toBe(8300)
    expect(events).toContain(`model:${ollamaKey('gemma4:12b')}:loading`)
    lease.release('ok')
    await tick(30)
    // Görev bitti: model bellekte, boşta; keep-alive tercihi yeniden yazıldı (sohbet isteği varsayılanı uygulamış olabilir)
    expect((await state(mgr, 'gemma4:12b')).state).toBe('idle')
    expect(gen().at(-1)).toEqual({ model: 'gemma4:12b', keep_alive: '15m' })
    // Zaten yüklüyse tekrar yükleme isteği gitmez
    const n = gen().length
    const l2 = await mgr.acquireLlm({ providerId: 'ollama', modelId: 'gemma4:12b' }, { priority: 'coding', label: 'ajan' })
    expect(gen().length).toBe(n)
    l2.release()
    // Diğer sağlayıcılar yönetilmez (hemen döner)
    const cloud = await mgr.acquireLlm({ providerId: 'openrouter', modelId: 'x' }, { priority: 'interactive', label: 'bulut' })
    expect(mgr.scheduler.list()).toHaveLength(0)
    cloud.release()
  })

  it('4) model boşaltma (elle): Ollama keep_alive=0 ile; dosya silinmez; durum Bellekte değil', async () => {
    const { mgr, gen } = mkMgr()
    await mgr.load('gemma4:12b')
    expect((await state(mgr, 'gemma4:12b')).state).toBe('loaded')
    await mgr.unload(ollamaKey('gemma4:12b'))
    expect(gen().at(-1)).toEqual({ model: 'gemma4:12b', keep_alive: 0 })
    expect((await state(mgr, 'gemma4:12b')).state).toBe('unloaded')
    expect(srv.requests.some((r) => r.url === '/api/delete')).toBe(false)
  })

  it('5) aktif görev sırasında model boşaltılmaz (elle, otomatik ve silme öncesi); görev bitince boşaltılabilir', async () => {
    const { mgr, gen } = mkMgr()
    const lease = await mgr.acquireLlm({ providerId: 'ollama', modelId: 'gemma4:12b' }, { priority: 'interactive', label: 'Sohbet' })
    await expect(mgr.unload(ollamaKey('gemma4:12b'))).rejects.toBeInstanceOf(ResourceBusyError)
    await expect(mgr.unload(ollamaKey('gemma4:12b'))).rejects.toThrow(/aktif görevi var \(Sohbet\)/)
    expect(() => mgr.assertIdle(ollamaKey('gemma4:12b'))).toThrow(ResourceBusyError)
    // Otomatik yer açma da çalışan modele dokunmaz
    expect(await (mgr as unknown as { evict: (k: string, r: string) => Promise<boolean> }).evict(ollamaKey('gemma4:12b'), 'test')).toBe(false)
    expect(gen().some((g) => g.keep_alive === 0)).toBe(false)
    lease.release()
    await tick(30)
    await mgr.unload(ollamaKey('gemma4:12b'))
    expect(gen().at(-1)!.keep_alive).toBe(0)
  })

  it('3) görev sonrası karar: keep-alive 0 → hemen boşaltılır; sabitlenen model süresiz tutulur ve kapanışta boşaltılır', async () => {
    const { mgr, gen, settings } = mkMgr({ keepAliveMin: 0 })
    const l = await mgr.acquireLlm({ providerId: 'ollama', modelId: 'gemma4:12b' }, { priority: 'interactive', label: 'a' })
    expect(gen()[0]!.keep_alive).toBe('0m')
    l.release()
    await tick(30)
    expect(gen().at(-1)!.keep_alive).toBe(0)
    expect((await state(mgr, 'gemma4:12b')).state).toBe('unloaded')
    settings.pinned = [ollamaKey('gemma4:12b')]
    const l2 = await mgr.acquireLlm({ providerId: 'ollama', modelId: 'gemma4:12b' }, { priority: 'interactive', label: 'b' })
    expect(gen().at(-1)!.keep_alive).toBe(-1)
    l2.release()
    await tick(30)
    expect((await state(mgr, 'gemma4:12b')).state).toBe('idle')
    expect((await state(mgr, 'gemma4:12b')).pinned).toBe(true)
    // 13) kapanış: sabitlediğimiz model boşaltılır, bekleyen iş reddedilir
    const r = await mgr.shutdown(2000)
    expect(r.unloaded).toEqual(['gemma4:12b'])
    expect(gen().at(-1)).toEqual({ model: 'gemma4:12b', keep_alive: 0 })
    await expect(mgr.acquireLlm({ providerId: 'ollama', modelId: 'gemma4:12b' }, { priority: 'interactive', label: 'c' })).rejects.toMatchObject({ code: 'DISPOSED' })
  })

  it('8) Ollama kaynak takibi: /api/ps bağlam uzunluğu, keep-alive bitişi, tahmini boşalma süresi; erişilemezse hata gösterilir', async () => {
    const { mgr } = mkMgr()
    await mgr.load('gemma4:12b')
    const st = await mgr.status()
    const m = st.models.find((x) => x.key === ollamaKey('gemma4:12b'))!
    expect(m.contextLength).toBe(32768)
    expect(st.ollama).toMatchObject({ running: true, contextLength: 32768 })
    expect(mgr.ctxForPlanning()).toEqual({ ctx: 32768, known: true })
    // Sahte sunucu expires_at vermiyor → güvenilir veri yok → tahmini boşalma gösterilmez
    expect(st.etaFreeSec).toBeNull()
    expect(st.models.find((x) => x.key === ollamaKey('nomic-embed-text:latest'))!.state).toBe('unloaded')
    await srv.close()
    const down = await mgr.status()
    expect(down.ollama.running).toBe(false)
    expect(down.ollama.error).toBeTruthy()
    srv = await startMockServer()
  })

  it('6) VRAM yetersizken: önce boştaki model boşaltılır (otomatik), olay kaydedilir; görsel işi LLM\'i boşaltma izni yoksa beklemez-boşaltmaz', async () => {
    let used = 2000
    const { mgr, gen, events } = mkMgr({ maxConcurrentModels: 1 }, { gpuUsed: () => used })
    await mgr.load('gemma4:12b')
    used = 10_000
    // Eşzamanlı model sınırı 1: yeni model için boştaki gemma boşaltılır
    srv.requests.length = 0
    const l = await mgr.acquireLlm({ providerId: 'ollama', modelId: 'gemma4:4b-test' }, { priority: 'interactive', label: 'yeni' })
    expect(gen()[0]).toEqual({ model: 'gemma4:12b', keep_alive: 0 })
    expect(events).toContain(`evicted:${ollamaKey('gemma4:12b')}`)
    expect(mgr.scheduler.stats.evictions).toBe(1)
    l.release()
  })

  it('7) ComfyUI kaynak takibi: aktif iş akışı, kuyruk, sabit model dosyaları, son hata; boşta kapanma zamanı; elle boşaltma çalışırken reddedilir', async () => {
    let active: unknown = { label: 'Görsel: deniz', promptId: 'p1', steps: 8, startedAt: Date.now() }
    let resident = true
    let installed = false
    const comfy = {
      installed: () => installed,
      running: () => true,
      pid: () => 4242,
      isStarting: () => false,
      activeJob: () => active,
      resident: () => resident,
      idleExpiresAt: () => (active ? null : Date.now() + 60_000),
      queue: async () => ({ running: active ? 1 : 0, pending: 0 }),
      freeMemory: async () => {
        resident = false
        return true
      },
      dispose: () => {},
      lastError: null as string | null
    }
    const { mgr } = mkMgr({}, { comfy })
    // Kurulu değilken önceki "kurulu değil" hatası model hatası olarak gösterilmez
    comfy.lastError = 'Görsel üretimi ortamı kurulu değil.'
    let st = await mgr.status()
    expect(st.models.find((m) => m.key === COMFY_KEY)!.error).toBeNull()
    expect(st.models.find((m) => m.key === COMFY_KEY)!.name).toMatch(/kurulu değil/)
    expect(st.comfy.lastError).toBeNull()
    installed = true
    comfy.lastError = null
    st = await mgr.status()
    expect(st.comfy).toMatchObject({ installed: true, running: true, pid: 4242, queue: { running: 1, pending: 0 }, activeWorkflow: { label: 'Görsel: deniz', steps: 8 } })
    expect(st.comfy.checkpoints.map((c) => c.name)).toEqual(expect.arrayContaining([expect.stringMatching(/z_image_turbo/i)]))
    expect(st.models.find((m) => m.key === COMFY_KEY)!.state).toBe('running')
    await expect(mgr.unload(COMFY_KEY)).rejects.toThrow(/sürüyor/)
    active = null
    comfy.lastError = 'Görsel üretilemedi: x'
    st = await mgr.status()
    expect(st.models.find((m) => m.key === COMFY_KEY)).toMatchObject({ state: 'idle', error: 'Görsel üretilemedi: x', vram: { estimatedMB: 7500, measuredMB: null } })
    expect(st.etaFreeSec).toBeGreaterThan(50)
    expect(st.etaFreeBasis).toMatch(/ComfyUI/)
    await mgr.unload(COMFY_KEY)
    expect(resident).toBe(false)
    expect((await mgr.status()).models.find((m) => m.key === COMFY_KEY)!.state).toBe('unloaded')
  })

  it('Ollama erişilemezken görev öncesi yükleme denenmez (istek sağlayıcının kendi hatasıyla sonuçlanır); izin yine serbest bırakılır', async () => {
    const { mgr } = mkMgr()
    await srv.close()
    const t0 = Date.now()
    const l = await mgr.acquireLlm({ providerId: 'ollama', modelId: 'gemma4:12b' }, { priority: 'interactive', label: 'x' })
    expect(Date.now() - t0).toBeLessThan(5000)
    expect(mgr.scheduler.leases(ollamaKey('gemma4:12b'))).toBe(1)
    l.release('failed')
    expect(mgr.scheduler.leases(ollamaKey('gemma4:12b'))).toBe(0)
    expect(mgr.scheduler.stats.failed).toBe(1)
    srv = await startMockServer()
  })

  it('advise: kurulu küçük model ve boştaki modeller öneri olarak gelir; tahmin dayanağı açık', async () => {
    let used = 2000
    const { mgr } = mkMgr({}, { gpuUsed: () => used })
    await mgr.load('gemma4:12b')
    used = 11_500
    const a = await mgr.advise('nomic-embed-text:latest')
    expect(a.estimate).not.toBeNull()
    expect(['fits', 'tight', 'insufficient']).toContain(a.verdict)
    const b = await mgr.advise('gemma4:12b')
    expect(b.message).toBe('Model zaten bellekte.')
  })
})

// ============================================================================================
describe('Ayarlar: güvenlik sınırları şemayla korunur', () => {
  it('varsayılanlar geçerli; aralık dışı değerler ve eksik öncelik sırası reddedilir', () => {
    expect(settingsSchema.safeParse(DEFAULT_SETTINGS).success).toBe(true)
    const bad = (r: Partial<ResourceSettings>) => settingsSchema.safeParse({ ...DEFAULT_SETTINGS, resources: { ...DEFAULT_SETTINGS.resources, ...r } }).success
    expect(bad({ maxGpuPercent: 99 })).toBe(false)
    expect(bad({ maxGpuPercent: 40 })).toBe(false)
    expect(bad({ maxConcurrentModels: 0 })).toBe(false)
    expect(bad({ keepAliveMin: -1 })).toBe(false)
    expect(bad({ priorities: ['interactive', 'interactive', 'coding', 'media', 'background'] })).toBe(false)
    expect(bad({ pinned: ['rastgele'] })).toBe(false)
    expect(bad({ maxGpuPercent: 75, priorities: ['background', 'media', 'coding', 'orchestrator', 'interactive'] })).toBe(true)
  })

  it('12) tercihler kalıcıdır: yeniden açılışta aynı değerler yüklenir', () => {
    const db = openDatabase(':memory:').db
    const repos = createRepos(db)
    const s1 = new SettingsService(repos.kv)
    s1.update({ resources: { maxGpuPercent: 80, keepAliveMin: 30, pinned: ['ollama:gemma4:12b'], priorities: ['coding', 'interactive', 'orchestrator', 'media', 'background'] } })
    const s2 = new SettingsService(repos.kv)
    expect(s2.get().resources).toMatchObject({ maxGpuPercent: 80, keepAliveMin: 30, pinned: ['ollama:gemma4:12b'], priorities: ['coding', 'interactive', 'orchestrator', 'media', 'background'] })
    expect(() => s2.update({ resources: { maxConcurrentMedia: 99 } })).toThrow()
  })
})

// ============================================================================================
describe('12, 14) Gerçek AgentRuntime + kaynak yöneticisi (betiklenmiş model, mock)', () => {
  const cipher: Cipher = { isEncryptionAvailable: () => true, encryptString: (s) => Buffer.from(s).reverse(), decryptString: (b) => Buffer.from(b).reverse().toString() }
  const say = (t: string): ProviderChatEvent[] => [{ type: 'text', delta: t }, { type: 'usage', promptTokens: 10, completionTokens: 5 }, { type: 'done', finishReason: 'stop' }]
  const local = (id: string): ModelInfo => ({ providerId: 'ollama', id, displayName: id, parameterSize: '12B', capabilities: { text: true, tools: 'yes', streaming: 'yes', vision: 'no', reasoning: 'no', contextLength: 64_000 } })
  let base: string
  let ptys: PtyManager
  beforeEach(() => {
    base = realpathSync.native(mkdtempSync(path.join(os.tmpdir(), 'cp-res-')))
    ptys = new PtyManager({ onData: () => {}, onExit: () => {} })
  })
  afterEach(() => {
    ptys.disposeAll()
    rmSync(base, { recursive: true, force: true })
  })

  const setup = (o: { session: { providerId: string; modelId: string }; local?: ModelInfo[]; or?: ModelInfo[]; settings?: Parameters<SettingsService['update']>[0]; fail?: boolean }) => {
    const root = path.join(base, 'proj')
    mkdirSync(root, { recursive: true })
    writeFileSync(path.join(root, 'README.md'), '# demo\n')
    const db = openDatabase(':memory:').db
    const repos = createRepos(db)
    const settings = new SettingsService(repos.kv)
    settings.update({ permissions: { defaultMode: 'auto' }, agent: { toolsEnabled: false }, ...(o.settings ?? {}) })
    const secrets = new SecretStore(db, cipher)
    secrets.set(secretNameFor('openrouter'), 'sk-or-v1-test-0000000000')
    const log: string[] = []
    const acquired: Array<{ ref: string; priority: string; label: string }> = []
    const resources = {
      acquireLlm: async (ref: { providerId: string; modelId: string }, x: { priority: string; label: string }) => {
        acquired.push({ ref: `${ref.providerId}/${ref.modelId}`, priority: x.priority, label: x.label })
        log.push('acquire')
        return { warning: null, waitedMs: 0, release: (outcome?: string) => void log.push(`release:${outcome}`) }
      }
    }
    const stream: StreamFn = async function* (opts) {
      log.push(`stream:${opts.model}`)
      if (o.fail) throw new Error('bağlantı koptu')
      for (const e of say('tamam')) yield e
    }
    const statuses: ProviderStatus[] = [
      { providerId: 'ollama', kind: 'ollama', name: 'Ollama', locality: 'local', enabled: true, baseUrl: 'http://localhost:11434', connected: true, models: o.local ?? [], checkedAt: Date.now() },
      { providerId: 'openrouter', kind: 'openrouter', name: 'OpenRouter', locality: 'cloud', enabled: true, baseUrl: 'https://openrouter.ai/api/v1', connected: true, hasKey: true, needsKey: false, models: [], checkedAt: Date.now() }
    ]
    const all = (): ModelInfo[] => [...(o.local ?? []), ...(o.or ?? [])]
    const catalog = {
      find: async (ref: { providerId: string; modelId: string }) => all().find((m) => m.providerId === ref.providerId && m.id === ref.modelId) ?? null,
      status: async () => statuses,
      openRouterCatalog: async () => o.or ?? []
    } as unknown as ModelCatalog
    const events: ChatStreamEvent[] = []
    const agent = new AgentRuntime({
      repos,
      settings,
      catalog,
      registry: createDefaultRegistry(),
      permissions: new PermissionEngine(),
      ptys,
      backups: new BackupStore(path.join(base, 'backups')),
      providers: new ProviderRegistry(settings, secrets, repos.customProviders),
      stream,
      resources,
      freeEndpoints: async () => [{ name: 'e', providerName: 'P', pricing: { prompt: '0.000002', completion: '0.000008' }, status: 0 }],
      emit: (e) => events.push(e)
    })
    const p = repos.projects.upsert('proj', root)
    const s = repos.sessions.create(p.id, 'Yeni sohbet', o.session.providerId, o.session.modelId)
    const run = async (task: string) => {
      const r = agent.send(s.id, task)
      await r.done
    }
    return { run, log, acquired, events, repos, sessionId: s.id }
  }

  it('LLM çağrısı kaynak yöneticisinden geçer: izin → akış → serbest bırakma; etkileşimli öncelik, model değişmez', async () => {
    const e = setup({ session: { providerId: 'ollama', modelId: 'gemma4:12b' }, local: [local('gemma4:12b')] })
    await e.run('Merhaba, kısa bir yanıt ver')
    expect(e.log).toEqual(['acquire', 'stream:gemma4:12b', 'release:ok'])
    expect(e.acquired[0]).toMatchObject({ ref: 'ollama/gemma4:12b', priority: 'interactive', label: 'Sohbet · gemma4:12b' })
  })

  it('12) akış hata verirse izin "failed" olarak serbest bırakılır (kaynak sızmaz)', async () => {
    const e = setup({ session: { providerId: 'ollama', modelId: 'gemma4:12b' }, local: [local('gemma4:12b')], fail: true })
    await e.run('Merhaba')
    expect(e.log.filter((x) => x.startsWith('acquire')).length).toBe(e.log.filter((x) => x.startsWith('release')).length)
    expect(e.log).toContain('release:failed')
  })

  it('14) Free Mode kuralları korunur: ücretli model güvenlik katmanında engellenir — kaynak yöneticisine ve sağlayıcıya hiç ulaşılmaz', async () => {
    const paid = mapOpenRouterModel({ id: 'paid/big', name: 'paid', context_length: 128_000, pricing: { prompt: '0.000002', completion: '0.000008' } as never, architecture: { input_modalities: ['text'], output_modalities: ['text'] }, supported_parameters: ['tools'] })
    const e = setup({ session: { providerId: 'openrouter', modelId: 'paid/big' }, or: [paid], settings: { modes: { default: 'free', free: { allowCloud: true, cloudAck: true, allowMcp: false } } } })
    await e.run('Bu fonksiyondaki küçük hatayı düzelt')
    expect(e.acquired).toHaveLength(0)
    expect(e.log.some((x) => x.startsWith('stream'))).toBe(false)
  })

  it('14) Free Mode + yerel model: kaynak yöneticisi yalnızca Free Mode\'un seçtiği yerel modeli hazırlar (ücretliye geçiş yok)', async () => {
    const paid = mapOpenRouterModel({ id: 'paid/big', name: 'paid', context_length: 128_000, pricing: { prompt: '0.000002', completion: '0.000008' } as never, architecture: { input_modalities: ['text'], output_modalities: ['text'] }, supported_parameters: ['tools'] })
    const e = setup({ session: { providerId: 'openrouter', modelId: 'paid/big' }, local: [local('gemma4:12b')], or: [paid], settings: { modes: { default: 'free', free: { allowCloud: false, cloudAck: false, allowMcp: false } } } })
    await e.run('Bu fonksiyondaki küçük hatayı düzelt')
    expect(e.acquired.length).toBeGreaterThan(0)
    expect(e.acquired.every((a) => a.ref === 'ollama/gemma4:12b')).toBe(true)
    expect(e.log.filter((x) => x.startsWith('stream')).every((x) => x === 'stream:gemma4:12b')).toBe(true)
  })
})
