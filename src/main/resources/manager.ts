// Kaynak yöneticisi (Aşama 10.7): donanım izleme + VRAM planlama + model yaşam döngüsü + iş zamanlayıcıyı birleştirir.
// Mevcut altyapının üzerine kurulur: Ollama'nın kendi API'si (/api/ps, keep_alive, /api/generate ile yükle/boşalt),
// ComfyUI'nin kendi uç noktaları (/queue, /interrupt, /free) ve mevcut servisler (ComfyService, TtsService, FFmpeg).
// Kurallar:
// - Aktif görevi olan model boşaltılmaz (elle boşaltma da reddedilir); çalışan iş sonlandırılmaz.
// - Model kendiliğinden başka modelle değiştirilmez (öneriler yalnızca bilgi); Free Mode denetimi bu katmandan ÖNCE çalışır.
// - Veri alınamıyorsa sahte değer üretilmez (tahmin ≠ ölçüm; ikisi ayrı alanlarda ve dayanağıyla gösterilir).
import os from 'node:os'
import type { ComfyService } from '../image/comfy-service'
import type { TtsService } from '../voice/tts-service'
import type { OllamaManager } from '../local-ai/ollama-manager'
import { activeFfmpegPids, killActiveFfmpeg } from '../video/ffmpeg'
import { ZIMAGE_FILES } from '../image/comfy-install'
import type { HardwareMonitor } from './hardware'
import { adviseVram, estimateOllamaVram, parseArchInfo, type ArchInfo } from './vram'
import { WorkloadScheduler, type Lease, type Probe, type ResidentModel } from './scheduler'
import { createLogger } from '../logger'
import type { ManagedModelView, ModelState, ResourceEvent, ResourceSettings, ResourceStatus, VramAdvice, VramEstimate, WorkloadPriority } from '@shared/types'

const log = createLogger('resources')

export const COMFY_KEY = 'comfyui:z-image-turbo'
export const TTS_KEY = 'tts:local'
/** Z-Image Turbo (int8 UNet + fp8 metin kodlayıcı + VAE) için planlama değeri; ölçüm varsa o kullanılır */
export const COMFY_EST_MB = 7500
/** Ollama sunucusunun bağlam uzunluğu bilinmiyorsa (hiç model yüklenmemişse) varsayılan */
const DEFAULT_CTX = 4096

export class ResourceBusyError extends Error {
  readonly code = 'RESOURCE_BUSY'
}

export const ollamaKey = (name: string): string => `ollama:${name}`

interface Measurement {
  vramMB: number | null
  loadMs: number | null
  at: number
  basis: string
}

interface ModelInfoCache {
  sizeBytes: number
  quantization: string | null
  arch: ArchInfo | null
  digest: string | null
  embedding: boolean
}

interface Transient {
  state: Extract<ModelState, 'loading' | 'unloading' | 'error'>
  error?: string
}

export interface KvLike {
  get<T>(key: string): T | undefined
  set(key: string, value: unknown): void
}

export interface ResourceManagerDeps {
  settings: () => ResourceSettings
  /** Görsel üretiminden önce yerel LLM'i boşaltma izni (Ayarlar → Görsel üretimi) */
  imageMayUnloadLlm?: () => boolean
  ollama: OllamaManager
  comfy?: ComfyService
  tts?: TtsService
  monitor: HardwareMonitor
  kv?: KvLike
  emit?: (ev: ResourceEvent) => void
  now?: () => number
  tickMs?: number
}

export interface LlmLease {
  warning: string | null
  waitedMs: number
  release(outcome?: 'ok' | 'failed' | 'cancelled'): void
}

const MEASURE_KEY = 'resources.measurements'
const CTX_KEY = 'resources.ollamaCtx'

export class ResourceManager {
  readonly scheduler: WorkloadScheduler
  private readonly info = new Map<string, ModelInfoCache>()
  private readonly transient = new Map<string, Transient>()
  private readonly lastUsed = new Map<string, number>()
  private readonly loadedAt = new Map<string, number>()
  private readonly usedSinceLoad = new Set<string>()
  private measurements: Record<string, Measurement>
  private serverCtx: number | null
  private ollamaError: string | null = null
  private psCache: { at: number; list: Awaited<ReturnType<OllamaManager['ps']>> } | null = null
  /** Kapanışta boşaltılacak, sürekli bellekte tuttuğumuz modeller */
  private readonly pinnedByUs = new Set<string>()

  constructor(private readonly d: ResourceManagerDeps) {
    this.measurements = d.kv?.get<Record<string, Measurement>>(MEASURE_KEY) ?? {}
    this.serverCtx = d.kv?.get<number>(CTX_KEY) ?? null
    this.scheduler = new WorkloadScheduler({
      settings: d.settings,
      probe: () => this.probe(),
      evict: (key, reason) => this.evict(key, reason),
      onEvent: (e) => d.emit?.({ type: 'workload', workload: e.workload, phase: e.phase }),
      now: d.now,
      tickMs: d.tickMs
    })
  }

  private now(): number {
    return this.d.now?.() ?? Date.now()
  }

  // ---------------- Ölçüm ----------------

  private async ps(maxAgeMs = 500): Promise<Awaited<ReturnType<OllamaManager['ps']>>> {
    if (this.psCache && this.now() - this.psCache.at < maxAgeMs) return this.psCache.list
    try {
      const list = await this.d.ollama.ps()
      this.ollamaError = null
      this.psCache = { at: this.now(), list }
      const ctx = list.find((m) => m.contextLength)?.contextLength
      if (ctx && ctx !== this.serverCtx) {
        this.serverCtx = ctx
        this.d.kv?.set(CTX_KEY, ctx)
      }
      return list
    } catch (err) {
      this.ollamaError = err instanceof Error ? err.message.slice(0, 200) : String(err)
      this.psCache = { at: this.now(), list: [] }
      return []
    }
  }

  private async gpuUsedMB(): Promise<number | null> {
    const g = (await this.d.monitor.gpus()).gpus[0]
    return g ? g.usedMB : null
  }

  private record(key: string, m: Partial<Measurement> & { basis: string }): void {
    const prev = this.measurements[key]
    this.measurements[key] = { vramMB: m.vramMB ?? prev?.vramMB ?? null, loadMs: m.loadMs ?? prev?.loadMs ?? null, at: this.now(), basis: m.basis }
    this.d.kv?.set(MEASURE_KEY, this.measurements)
  }

  /** Ollama modelinin boyut/niceleme/mimari bilgisi (önbellekli) */
  private async modelInfo(name: string): Promise<ModelInfoCache | null> {
    const c = this.info.get(name)
    if (c) return c
    try {
      const tags = await this.d.ollama.list()
      const t = tags.find((m) => m.name === name)
      if (!t?.sizeBytes) return null
      const sh = await this.d.ollama.show(name).catch(() => null)
      const v: ModelInfoCache = { sizeBytes: t.sizeBytes, quantization: sh?.quantization ?? t.quantization, arch: parseArchInfo(sh?.modelInfo), digest: t.digest, embedding: !!sh && sh.capabilities.includes('embedding') && !sh.capabilities.includes('completion') }
      this.info.set(name, v)
      return v
    } catch {
      return null
    }
  }

  ctxForPlanning(): { ctx: number; known: boolean } {
    return this.serverCtx ? { ctx: this.serverCtx, known: true } : { ctx: DEFAULT_CTX, known: false }
  }

  async estimate(name: string): Promise<VramEstimate | null> {
    const i = await this.modelInfo(name)
    if (!i) return null
    const c = this.ctxForPlanning()
    const e = estimateOllamaVram({ sizeBytes: i.sizeBytes, quantization: i.quantization, arch: i.arch, contextLength: c.ctx })
    // Ollama sunucusunun bağlam uzunluğu yalnızca bir model yüklüyken (/api/ps) görülebilir
    return c.known ? e : { ...e, basis: `${e.basis} — sunucu bağlamı henüz gözlenmedi, ${c.ctx} varsayıldı` }
  }

  /** Planlamada kullanılan ihtiyaç: ölçüm varsa ölçüm, yoksa tahmin */
  private async needFor(key: string): Promise<number> {
    const m = this.measurements[key]?.vramMB
    if (m && m > 0) return m
    if (key === COMFY_KEY) return COMFY_EST_MB
    if (key.startsWith('ollama:')) return (await this.estimate(key.slice(7)))?.totalMB ?? 0
    return 0
  }

  async probe(): Promise<Probe> {
    const [gpus, ps] = await Promise.all([this.d.monitor.gpus(), this.ps()])
    const pinned = new Set(this.d.settings().pinned)
    const resident: ResidentModel[] = []
    for (const p of ps) {
      const key = ollamaKey(p.name)
      const measured = this.measurements[key]?.vramMB ?? null
      const vram = measured ?? (p.vramBytes ? p.vramBytes / 1048576 : (await this.needFor(key)))
      resident.push({ key, vramMB: vram, pinned: pinned.has(key), lastUsed: this.lastUsed.get(key) ?? 0 })
    }
    if (this.d.comfy?.resident()) resident.push({ key: COMFY_KEY, vramMB: this.measurements[COMFY_KEY]?.vramMB ?? COMFY_EST_MB, pinned: pinned.has(COMFY_KEY), lastUsed: this.lastUsed.get(COMFY_KEY) ?? 0 })
    const total = os.totalmem()
    return { gpu: gpus.gpus[0] ?? null, ramPercent: ((total - os.freemem()) / total) * 100, resident }
  }

  // ---------------- Yaşam döngüsü ----------------

  private setTransient(key: string, t: Transient | null): void {
    if (t) this.transient.set(key, t)
    else this.transient.delete(key)
    this.psCache = null
    this.d.emit?.({ type: 'model', key, state: t?.state ?? 'loaded', ...(t?.error ? { error: t.error } : {}) })
  }

  private keepAliveFor(key: string): string | number {
    const s = this.d.settings()
    if (s.pinned.includes(key)) return -1
    return `${s.keepAliveMin}m`
  }

  /** Ollama modelini yükler; süre ve VRAM farkını ölçer */
  private async loadOllama(name: string, signal?: AbortSignal): Promise<void> {
    const key = ollamaKey(name)
    this.setTransient(key, { state: 'loading' })
    const before = await this.gpuUsedMB()
    const t0 = this.now()
    try {
      const ka = this.keepAliveFor(key)
      await this.d.ollama.load(name, ka, signal)
      if (ka === -1) this.pinnedByUs.add(name)
      const loadMs = this.now() - t0
      const after = await this.gpuUsedMB()
      const delta = before !== null && after !== null ? after - before : null
      // Fark yalnızca anlamlıysa ölçüm sayılır (model zaten yüklüyse ya da başka uygulama aynı anda bellek değiştirdiyse güvenilmez)
      this.record(key, delta !== null && delta > 256 ? { vramMB: delta, loadMs, basis: 'yükleme öncesi/sonrası GPU belleği farkı (nvidia-smi)' } : { loadMs, basis: this.measurements[key]?.basis ?? 'yükleme süresi ölçüldü; VRAM farkı güvenilir değildi' })
      this.loadedAt.set(key, this.now())
      this.usedSinceLoad.delete(key)
      this.setTransient(key, null)
    } catch (err) {
      const msg = err instanceof Error ? err.message.slice(0, 300) : String(err)
      this.setTransient(key, { state: 'error', error: msg })
      throw err
    }
  }

  private async unloadOllama(name: string): Promise<void> {
    const key = ollamaKey(name)
    this.setTransient(key, { state: 'unloading' })
    try {
      await this.d.ollama.unload(name)
      this.pinnedByUs.delete(name)
      this.loadedAt.delete(key)
      this.setTransient(key, null)
    } catch (err) {
      this.setTransient(key, { state: 'error', error: err instanceof Error ? err.message.slice(0, 300) : String(err) })
      throw err
    }
  }

  /** Zamanlayıcının yer açma çağrısı: yalnızca boştaki model */
  private async evict(key: string, reason: string): Promise<boolean> {
    if (this.scheduler.leases(key) > 0) return false
    try {
      if (key.startsWith('ollama:')) {
        if (this.d.imageMayUnloadLlm && !this.d.imageMayUnloadLlm() && this.scheduler.list().some((w) => w.state === 'queued' && w.kind === 'image')) return false
        await this.unloadOllama(key.slice(7))
      } else if (key === COMFY_KEY) {
        if (!(await this.d.comfy?.freeMemory())) return false
      } else return false
      log.info(`boşaltıldı: ${key} (${reason})`)
      this.d.emit?.({ type: 'evicted', key, reason })
      return true
    } catch (err) {
      log.warn(`boşaltılamadı ${key}: ${err instanceof Error ? err.message : String(err)}`)
      return false
    }
  }

  /**
   * LLM çağrısı öncesi: zamanlayıcıdan izin al, model bellekte değilse yükle (görev başlamadan hazır olsun).
   * Yalnızca Ollama modelleri yönetilir; diğer sağlayıcılar için hemen döner.
   */
  async acquireLlm(
    ref: { providerId: string; modelId: string },
    o: { priority: WorkloadPriority; label: string; owner?: string | null; signal?: AbortSignal; abort?: () => void; onQueued?: (reason: string) => void }
  ): Promise<LlmLease> {
    if (ref.providerId !== 'ollama') return { warning: null, waitedMs: 0, release: () => {} }
    const key = ollamaKey(ref.modelId)
    const need = await this.needFor(key)
    let notified = false
    const off = o.onQueued
      ? setTimeout(() => {
          const w = this.scheduler.list().find((x) => x.model === key && x.state === 'queued' && x.label === o.label)
          if (w?.reason && !notified) {
            notified = true
            o.onQueued!(w.reason)
          }
        }, 300)
      : null
    let lease: Lease
    try {
      lease = await this.scheduler.acquire({ kind: 'llm', priority: o.priority, label: o.label, model: key, gpu: true, needMB: need, owner: o.owner, abort: o.abort }, o.signal)
    } finally {
      if (off) clearTimeout(off)
    }
    this.lastUsed.set(key, this.now())
    try {
      const loaded = (await this.ps(0)).some((m) => m.name === ref.modelId)
      // Ollama'ya ulaşılamıyorsa (ps 3 sn'de yanıt vermedi) önceden yükleme denenmez: istek sağlayıcının kendi hatasıyla sonuçlanır
      if (!loaded && !this.ollamaError) await this.loadOllama(ref.modelId, o.signal)
    } catch (err) {
      // Yükleme hatası görevi burada durdurmaz: asıl istek sağlayıcının kendi hata iletisiyle sonuçlanır
      log.warn(`model önceden yüklenemedi ${ref.modelId}: ${err instanceof Error ? err.message : String(err)}`)
    }
    lease.markLoaded()
    this.usedSinceLoad.add(key)
    return {
      warning: lease.warning,
      waitedMs: lease.waitedMs,
      release: (outcome) => {
        lease.release(outcome)
        this.lastUsed.set(key, this.now())
        void this.afterTask(ref.modelId)
      }
    }
  }

  /** Görev bitti: model bellekte kalsın mı? (sabitli → süresiz; keep-alive 0 → boşalt; değilse keep-alive süresi) */
  private async afterTask(name: string): Promise<void> {
    const key = ollamaKey(name)
    if (this.scheduler.leases(key) > 0) return
    const s = this.d.settings()
    try {
      if (!(await this.ps(0)).some((m) => m.name === name)) return
      if (this.scheduler.leases(key) > 0) return
      if (!s.pinned.includes(key) && s.keepAliveMin === 0 && s.autoUnload) await this.unloadOllama(name)
      else {
        // Sohbet isteği (OpenAI uyumlu uç nokta) Ollama'nın varsayılan keep-alive'ını uygular; tercih yeniden yazılır
        const ka = this.keepAliveFor(key)
        await this.d.ollama.load(name, ka)
        if (ka === -1) this.pinnedByUs.add(name)
      }
    } catch (err) {
      log.warn(`keep-alive uygulanamadı ${name}: ${err instanceof Error ? err.message : String(err)}`)
    } finally {
      this.psCache = null
      this.scheduler.kick()
    }
  }

  /** Medya işi kapısı (ComfyUI / TTS / FFmpeg servislerine verilir) */
  gateImage(meta: { label: string; priority?: WorkloadPriority }, signal?: AbortSignal): Promise<{ markLoaded(): void; release(outcome?: 'ok' | 'failed' | 'cancelled'): void }> {
    return this.gateGpu(COMFY_KEY, 'image', meta, signal)
  }

  private async gateGpu(key: string, kind: 'image', meta: { label: string; priority?: WorkloadPriority }, signal?: AbortSignal): Promise<{ markLoaded(): void; release(outcome?: 'ok' | 'failed' | 'cancelled'): void }> {
    const need = await this.needFor(key)
    const lease = await this.scheduler.acquire({ kind, priority: meta.priority ?? 'media', label: meta.label, model: key, gpu: true, needMB: need }, signal)
    const wasResident = !!this.d.comfy?.resident()
    const before = wasResident ? null : await this.gpuUsedMB()
    const t0 = this.now()
    this.lastUsed.set(key, this.now())
    let measured = false
    return {
      markLoaded: () => {
        lease.markLoaded()
        if (measured || wasResident) return
        measured = true
        // Üretim bitti, ağırlıklar hâlâ GPU'da: fark = modelin kapladığı bellek (ComfyUI süreç payı dahil)
        void this.gpuUsedMB().then((after) => {
          const delta = before !== null && after !== null ? after - before : null
          this.loadedAt.set(key, this.now())
          this.record(key, delta !== null && delta > 512 ? { vramMB: delta, loadMs: this.now() - t0, basis: 'ilk üretim öncesi/sonrası GPU belleği farkı (nvidia-smi; süreç payı dahil)' } : { loadMs: this.now() - t0, basis: this.measurements[key]?.basis ?? 'soğuk başlatma + üretim süresi' })
        })
      },
      release: (outcome) => {
        lease.release(outcome)
        this.lastUsed.set(key, this.now())
      }
    }
  }

  /** Aşama 10.8: ölçülmüş VRAM (MB) — yoksa null */
  measuredMB(key: string): number | null {
    return this.measurements[key]?.vramMB ?? null
  }

  /** Aşama 10.8: yönlendirici için kullanılabilir VRAM (VRAM hedefiyle); GPU okunamıyorsa null */
  async availableVramMB(): Promise<number | null> {
    const p = await this.probe()
    if (!p.gpu) return null
    return Math.max(0, Math.min(p.gpu.freeMB, (p.gpu.totalMB * this.d.settings().maxGpuPercent) / 100 - p.gpu.usedMB))
  }

  /** Aşama 10.8: yaratıcı yetenek işi (kendi kapısı olmayan adaptörler; ör. headless Chrome oluşturucusu) */
  gateCreative(meta: { label: string; gpu: boolean; needMB: number; priority?: WorkloadPriority }, signal?: AbortSignal): Promise<Lease> {
    return this.scheduler.acquire({ kind: 'creative', priority: meta.priority ?? 'media', label: meta.label, model: null, gpu: meta.gpu, needMB: meta.gpu ? meta.needMB : 0 }, signal)
  }

  gateCpu(kind: 'tts' | 'ffmpeg', meta: { label: string; priority?: WorkloadPriority }, signal?: AbortSignal): Promise<Lease> {
    return this.scheduler.acquire({ kind, priority: meta.priority ?? 'media', label: meta.label, model: kind === 'tts' ? TTS_KEY : null, gpu: false, needMB: 0 }, signal)
  }

  /** ComfyUI bellek yetersizliği kurtarması: boştaki Ollama modellerini ve ComfyUI önbelleğini boşalt */
  async recoverOom(): Promise<void> {
    for (const p of await this.ps(0)) {
      const key = ollamaKey(p.name)
      if (this.scheduler.leases(key) === 0 && !this.d.settings().pinned.includes(key)) await this.evict(key, 'görsel üretiminde bellek yetersizliği').catch(() => false)
    }
  }

  // ---------------- Kullanıcı işlemleri ----------------

  /** Elle yükleme (Model yöneticisi / panel) — zamanlayıcıdan geçer */
  async load(name: string): Promise<void> {
    const key = ollamaKey(name)
    const lease = await this.scheduler.acquire({ kind: 'llm', priority: 'interactive', label: `Elle yükleme: ${name}`, model: key, gpu: true, needMB: await this.needFor(key) })
    try {
      if (!(await this.ps(0)).some((m) => m.name === name)) await this.loadOllama(name)
      else await this.d.ollama.load(name, this.keepAliveFor(key))
      lease.markLoaded()
      lease.release('ok')
    } catch (err) {
      lease.release('failed')
      throw err
    }
  }

  /** Elle boşaltma: aktif görev varsa reddedilir */
  async unload(key: string): Promise<void> {
    const n = this.scheduler.leases(key)
    if (n > 0) throw new ResourceBusyError(`Bu modelin ${n} aktif görevi var (${this.scheduler.activeLabels(key).join(', ')}). Görev bitmeden boşaltılamaz.`)
    if (key.startsWith('ollama:')) await this.unloadOllama(key.slice(7))
    else if (key === COMFY_KEY) {
      if (this.d.comfy?.activeJob()) throw new ResourceBusyError('Görsel üretimi sürüyor; bitmeden boşaltılamaz.')
      if (!(await this.d.comfy?.freeMemory())) this.d.comfy?.dispose()
    } else if (key === TTS_KEY) this.d.tts?.dispose()
    else throw new Error('Bilinmeyen model')
    this.scheduler.kick()
  }

  /** Silme öncesi denetim (dosya silme IPC katmanında, kullanıcı onayıyla) */
  assertIdle(key: string): void {
    const n = this.scheduler.leases(key)
    if (n > 0) throw new ResourceBusyError(`Bu modelin ${n} aktif görevi var; görev bitmeden işlem yapılamaz.`)
  }

  /** Sürekli bellekte tut / bırak — ayar main tarafında kaydedilir, burada keep-alive uygulanır */
  async applyPin(key: string, pinned: boolean): Promise<void> {
    if (!key.startsWith('ollama:')) return
    const name = key.slice(7)
    if (!(await this.ps(0)).some((m) => m.name === name)) return
    await this.d.ollama.load(name, pinned ? -1 : `${this.d.settings().keepAliveMin}m`)
    if (pinned) this.pinnedByUs.add(name)
    else this.pinnedByUs.delete(name)
    this.psCache = null
  }

  /** Bir modelin yüklenmesi için VRAM değerlendirmesi ve öneriler */
  async advise(name: string): Promise<VramAdvice & { estimate: VramEstimate | null }> {
    const key = ollamaKey(name)
    const [probe, est] = await Promise.all([this.probe(), this.estimate(name)])
    const s = this.d.settings()
    if (probe.resident.some((r) => r.key === key)) return { verdict: 'fits', needMB: 0, availableMB: null, message: 'Model zaten bellekte.', suggestions: [], estimate: est }
    const need = await this.needFor(key)
    const gpu = probe.gpu
    const available = gpu ? Math.min(gpu.freeMB, (gpu.totalMB * s.maxGpuPercent) / 100 - gpu.usedMB) : null
    const idle = probe.resident.filter((r) => this.scheduler.leases(r.key) === 0 && !r.pinned).map((r) => ({ key: r.key, name: r.key.replace(/^ollama:/, ''), vramMB: r.vramMB }))
    const alternatives: Array<{ name: string; needMB: number }> = []
    for (const m of await this.d.ollama.list().catch(() => [])) {
      if (m.name === name) continue
      const i = await this.modelInfo(m.name)
      if (!i || i.embedding) continue
      alternatives.push({ name: m.name, needMB: this.measurements[ollamaKey(m.name)]?.vramMB ?? estimateOllamaVram({ sizeBytes: i.sizeBytes, quantization: i.quantization, arch: i.arch, contextLength: this.ctxForPlanning().ctx }).totalMB })
    }
    const busy = this.scheduler.list().some((w) => w.state === 'running' && w.gpu)
    const info = await this.modelInfo(name)
    return { ...adviseVram({ model: name, needMB: need, estimate: est, arch: info?.arch ?? null, availableMB: available === null ? null : Math.max(0, available), idle, alternatives, busyWillRelease: busy }), estimate: est }
  }

  // ---------------- Durum ----------------

  async status(): Promise<ResourceStatus> {
    const [snapshot, ps, tags, comfyQueue] = await Promise.all([
      this.d.monitor.snapshot(),
      this.ps(0),
      this.d.ollama.list().catch((err: unknown) => {
        this.ollamaError ??= err instanceof Error ? err.message.slice(0, 200) : String(err)
        return null
      }),
      this.d.comfy?.queue() ?? Promise.resolve(null)
    ])
    const s = this.d.settings()
    const models: ManagedModelView[] = []
    const now = this.now()
    let eta: { at: number; basis: string } | null = null
    const consider = (at: number | null, basis: string): void => {
      if (at && at > now && at - now < 24 * 3600_000 && (!eta || at < eta.at)) eta = { at, basis }
    }
    for (const t of tags ?? []) {
      const key = ollamaKey(t.name)
      const p = ps.find((m) => m.name === t.name)
      const leases = this.scheduler.leases(key)
      const tr = this.transient.get(key)
      const state: ModelState = tr?.state ?? (p ? (leases > 0 ? 'running' : this.usedSinceLoad.has(key) ? 'idle' : 'loaded') : 'unloaded')
      const est = await this.estimate(t.name).catch(() => null)
      const meas = this.measurements[key]
      const measuredMB = meas?.vramMB ?? (p?.vramBytes ? Math.round(p.vramBytes / 1048576) : null)
      if (p && leases === 0 && !s.pinned.includes(key)) consider(p.expiresAt, `${t.name} keep-alive süresi dolunca boşalır`)
      models.push({
        key,
        provider: 'ollama',
        name: t.name,
        state,
        gpu: true,
        vram: { estimatedMB: est?.totalMB ?? null, measuredMB, measuredBasis: meas?.vramMB ? meas.basis : p?.vramBytes ? 'Ollama /api/ps (size_vram)' : null },
        contextLength: p?.contextLength ?? null,
        activeTasks: this.scheduler.activeLabels(key),
        queued: this.scheduler.queuedFor(key),
        loadMs: meas?.loadMs ?? null,
        loadedAt: p ? (this.loadedAt.get(key) ?? null) : null,
        expiresAt: p && p.expiresAt && p.expiresAt - now < 365 * 24 * 3600_000 ? p.expiresAt : null,
        pinned: s.pinned.includes(key),
        error: tr?.error ?? null
      })
    }
    const comfy = this.d.comfy
    if (comfy) {
      const active = comfy.activeJob()
      const running = comfy.running()
      const installed = comfy.installed()
      // Kurulu değilse "hata" değil: model yalnızca bellekte değil (kurulum Ayarlar → Görsel üretimi)
      const state: ModelState = comfy.isStarting() ? 'loading' : active ? 'running' : comfy.resident() ? 'idle' : installed && !running && comfy.lastError ? 'error' : 'unloaded'
      const meas = this.measurements[COMFY_KEY]
      consider(comfy.idleExpiresAt(), 'ComfyUI boşta kapanınca')
      models.push({
        key: COMFY_KEY,
        provider: 'comfyui',
        name: installed ? 'Z-Image Turbo (ComfyUI)' : 'Z-Image Turbo (ComfyUI) — kurulu değil',
        state,
        gpu: true,
        vram: { estimatedMB: COMFY_EST_MB, measuredMB: meas?.vramMB ?? null, measuredBasis: meas?.vramMB ? meas.basis : null },
        contextLength: null,
        activeTasks: this.scheduler.activeLabels(COMFY_KEY),
        queued: this.scheduler.queuedFor(COMFY_KEY),
        loadMs: meas?.loadMs ?? null,
        loadedAt: this.loadedAt.get(COMFY_KEY) ?? null,
        expiresAt: comfy.idleExpiresAt(),
        pinned: false,
        error: installed ? comfy.lastError : null
      })
    }
    const tts = this.d.tts
    if (tts) {
      const leases = this.scheduler.leases(TTS_KEY)
      models.push({
        key: TTS_KEY,
        provider: 'tts',
        name: 'Türkçe ses (EMA Lightning / Ahenk Cep, CPU)',
        state: leases > 0 ? 'running' : tts.running() ? 'idle' : 'unloaded',
        gpu: false,
        vram: { estimatedMB: 0, measuredMB: null, measuredBasis: 'CPU üzerinde çalışır; VRAM kullanmaz' },
        contextLength: null,
        activeTasks: this.scheduler.activeLabels(TTS_KEY),
        queued: this.scheduler.queuedFor(TTS_KEY),
        loadMs: null,
        loadedAt: null,
        expiresAt: null,
        pinned: false,
        error: null
      })
    }
    const e = eta as { at: number; basis: string } | null
    return {
      snapshot,
      models,
      workloads: this.scheduler.list(),
      comfy: {
        installed: !!comfy?.installed(),
        running: !!comfy?.running(),
        pid: comfy?.pid() ?? null,
        activeWorkflow: comfy?.activeJob() ?? null,
        checkpoints: ZIMAGE_FILES.map((f) => ({ name: f.name, sizeMB: Math.round(f.size / 1048576) })),
        queue: comfyQueue,
        lastError: comfy?.installed() ? comfy.lastError : null,
        idleExpiresAt: comfy?.idleExpiresAt() ?? null
      },
      ollama: { running: tags !== null, contextLength: this.serverCtx, error: tags === null ? this.ollamaError : null },
      etaFreeSec: e ? Math.round((e.at - now) / 1000) : null,
      etaFreeBasis: e ? e.basis : null,
      settings: s,
      stats: { ...this.scheduler.stats }
    }
  }

  /** İzleme için bilinen süreç kimlikleri */
  knownProcesses(): { comfyui: number | null; tts: number | null; ffmpeg: number[] } {
    return { comfyui: this.d.comfy?.pid() ?? null, tts: this.d.tts?.pid() ?? null, ffmpeg: activeFfmpegPids() }
  }

  /**
   * Uygulama kapanışı: bekleyen işler reddedilir, çalışanlar iptal edilir, FFmpeg süreçleri sonlandırılır ve
   * sürekli bellekte tuttuğumuz (keep_alive=-1) Ollama modelleri boşaltılır (yoksa CodePartner kapandıktan sonra da VRAM'de kalırlar).
   */
  async shutdown(timeoutMs = 3000): Promise<{ unloaded: string[]; ffmpegKilled: number }> {
    this.scheduler.dispose()
    const ffmpegKilled = killActiveFfmpeg()
    const names = [...this.pinnedByUs]
    const unloaded: string[] = []
    await Promise.race([
      Promise.all(
        names.map((n) =>
          this.d.ollama
            .unload(n)
            .then(() => unloaded.push(n))
            .catch(() => {})
        )
      ),
      new Promise((r) => setTimeout(r, timeoutMs))
    ])
    return { unloaded, ffmpegKilled }
  }
}
