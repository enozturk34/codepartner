// Eşzamanlı iş zamanlayıcı (Aşama 10.7): LLM, görsel, ses ve FFmpeg işlerini GPU/RAM durumuna göre başlatır ya da sıraya alır.
// - GPU işleri (model yüklenmesi gereken LLM/görsel) VRAM hedefi ve eşzamanlı model sınırıyla planlanır; sıra öncelik + geliş zamanıdır.
//   Öndeki GPU işi bekliyorsa arkadaki GPU işleri onu atlayamaz (aç kalma olmaz).
// - GPU kullanmayan işler (TTS — CPU torch, FFmpeg) GPU kuyruğuna girmez; yalnızca medya sınırı ve RAM hedefiyle planlanır.
// - Yer açmak için yalnızca BOŞTAKİ (çalışan işi olmayan) ve sabitlenmemiş modeller boşaltılır; çalışan iş asla sonlandırılmaz.
// - Bekletmek yalnızca bizim çalışan işlerimiz bitince yer açılacaksa anlamlıdır; açılmayacaksa (ör. VRAM'i başka uygulama
//   kullanıyor) iş uyarıyla başlar — sonsuza dek bekleyen kuyruk oluşmaz.
import type { GpuSample, ResourceSettings, WorkloadKind, WorkloadPriority, WorkloadView } from '@shared/types'

export interface JobSpec {
  kind: WorkloadKind
  priority: WorkloadPriority
  label: string
  /** Yönetilen model anahtarı (ör. "ollama:gemma4:12b", "comfyui:z-image-turbo"); yoksa null */
  model: string | null
  /** İş GPU kullanıyor mu */
  gpu: boolean
  /** Model bellekte değilse gereken VRAM (MB); bellekteyse 0 sayılır */
  needMB: number
  owner?: string | null
  /** Panelden "iptal" için: çalışan işi durdurur (sahibinin AbortController'ı) */
  abort?: () => void
}

export interface ResidentModel {
  key: string
  vramMB: number
  pinned: boolean
  lastUsed: number
}

export interface Probe {
  gpu: GpuSample | null
  ramPercent: number | null
  resident: ResidentModel[]
}

export type Decision = { action: 'run'; evict: string[]; warning: string | null } | { action: 'wait'; reason: string; cause: 'limit' | 'ram' | 'gpu' }

interface Job extends JobSpec {
  id: string
  state: 'queued' | 'running'
  enqueuedAt: number
  startedAt: number | null
  reason: string | null
  warning: string | null
  /** Yükleme bitene kadar ayrılan VRAM (çift sayımı önlemek için yükleme sonrası sıfırlanır) */
  reservedMB: number
  resolve(l: Lease): void
  reject(e: Error): void
  signal?: AbortSignal
  onAbort?: () => void
}

export interface Lease {
  id: string
  warning: string | null
  waitedMs: number
  /** Model yüklendi: ayrılan VRAM artık ölçümde görünür */
  markLoaded(): void
  release(outcome?: 'ok' | 'failed' | 'cancelled'): void
}

export class SchedulerError extends Error {
  constructor(
    message: string,
    readonly code: 'CANCELLED' | 'DISPOSED'
  ) {
    super(message)
  }
}

export interface DecideContext {
  settings: ResourceSettings
  probe: Probe
  running: Array<Pick<Job, 'kind' | 'model' | 'gpu' | 'reservedMB'>>
  /** Bu turda kabul edilip henüz ölçüme yansımamış ayırmalar */
  pendingMB: number
}

const isMedia = (k: WorkloadKind): boolean => k !== 'llm'

/** Saf karar fonksiyonu (birim testlerinin hedefi) */
export function decide(job: Pick<JobSpec, 'kind' | 'model' | 'gpu' | 'needMB'>, c: DecideContext): Decision {
  const s = c.settings
  const leased = new Set(c.running.map((r) => r.model).filter((m): m is string => !!m))
  const resident = c.probe.resident
  const isResident = !!job.model && resident.some((r) => r.key === job.model)
  // 1) Eşzamanlılık sınırları (her zaman bekletir; bunlar kesin üst sınırdır)
  if (job.kind === 'llm' && job.model && c.running.filter((r) => r.kind === 'llm' && r.model === job.model).length >= s.ollamaParallel) {
    return { action: 'wait', cause: 'limit', reason: `Aynı modele en fazla ${s.ollamaParallel} eşzamanlı istek` }
  }
  if (isMedia(job.kind) && c.running.filter((r) => isMedia(r.kind)).length >= s.maxConcurrentMedia) {
    return { action: 'wait', cause: 'limit', reason: `En fazla ${s.maxConcurrentMedia} eşzamanlı medya işi` }
  }
  const ourBusy = c.running.length > 0
  const warnings: string[] = []
  // 2) RAM hedefi: yeni model yüklemesi ya da medya işi
  if ((isMedia(job.kind) || !isResident) && c.probe.ramPercent !== null && c.probe.ramPercent > s.maxRamPercent) {
    if (ourBusy && s.autoQueue) return { action: 'wait', cause: 'ram', reason: `RAM %${Math.round(c.probe.ramPercent)} (hedef %${s.maxRamPercent}); çalışan işler bitince devam edecek` }
    warnings.push(`RAM %${Math.round(c.probe.ramPercent)} — hedef %${s.maxRamPercent} aşıldı`)
  }
  if (!job.gpu || isResident) return { action: 'run', evict: [], warning: warnings.join(' · ') || null }

  // 3) GPU: yüklü model sınırı ve VRAM
  const evictable = resident.filter((r) => !leased.has(r.key) && !r.pinned && r.key !== job.model).sort((a, b) => a.lastUsed - b.lastUsed)
  const evict: string[] = []
  const busyGpu = c.running.some((r) => r.gpu)
  if (resident.length >= s.maxConcurrentModels) {
    const over = resident.length - s.maxConcurrentModels + 1
    if (s.autoUnload && evictable.length >= over) evict.push(...evictable.slice(0, over).map((r) => r.key))
    else if (busyGpu && s.autoQueue) return { action: 'wait', cause: 'gpu', reason: `En fazla ${s.maxConcurrentModels} model aynı anda yüklü; çalışan model boşalınca devam edecek` }
    else warnings.push(`Yüklü model sınırı (${s.maxConcurrentModels}) aşılıyor`)
  }
  const gpu = c.probe.gpu
  if (gpu) {
    const cap = (gpu.totalMB * s.maxGpuPercent) / 100
    const evictedMB = (keys: string[]): number => keys.reduce((a, k) => a + (resident.find((r) => r.key === k)?.vramMB ?? 0), 0)
    const avail = (): number => Math.min(gpu.freeMB, cap - gpu.usedMB) + evictedMB(evict) - c.pendingMB - c.running.reduce((a, r) => a + r.reservedMB, 0)
    if (job.needMB > avail()) {
      if (s.autoUnload) for (const r of evictable) if (!evict.includes(r.key) && job.needMB > avail()) evict.push(r.key)
      if (job.needMB > avail()) {
        if (busyGpu && s.autoQueue) return { action: 'wait', cause: 'gpu', reason: `VRAM yetersiz (gereken ≈${Math.round(job.needMB)} MB, kullanılabilir ≈${Math.max(0, Math.round(avail()))} MB); çalışan GPU işleri bitince devam edecek` }
        warnings.push(`VRAM yetersiz (gereken ≈${Math.round(job.needMB)} MB, kullanılabilir ≈${Math.max(0, Math.round(avail()))} MB): model kısmen CPU'da çalışabilir`)
      }
    }
  }
  return { action: 'run', evict, warning: warnings.join(' · ') || null }
}

export interface SchedulerDeps {
  settings: () => ResourceSettings
  probe: () => Promise<Probe>
  /** Boştaki modeli boşaltır; çalışan iş varsa false döndürmelidir */
  evict: (key: string, reason: string) => Promise<boolean>
  onEvent?: (ev: { phase: 'queued' | 'started' | 'finished' | 'cancelled' | 'failed'; workload: WorkloadView }) => void
  now?: () => number
  /** Kuyruk doluyken dış değişiklikleri (keep-alive bitişi, başka uygulamanın VRAM'i) yakalamak için yeniden deneme aralığı */
  tickMs?: number
}

export class WorkloadScheduler {
  private readonly jobs = new Map<string, Job>()
  private seq = 0
  private pumping: Promise<void> | null = null
  private again = false
  private tick: NodeJS.Timeout | null = null
  private disposed = false
  readonly stats = { completed: 0, cancelled: 0, failed: 0, queuedTotal: 0, evictions: 0 }

  constructor(private readonly d: SchedulerDeps) {}

  private now(): number {
    return this.d.now?.() ?? Date.now()
  }

  acquire(spec: JobSpec, signal?: AbortSignal): Promise<Lease> {
    if (this.disposed) return Promise.reject(new SchedulerError('Uygulama kapanıyor', 'DISPOSED'))
    if (signal?.aborted) return Promise.reject(new SchedulerError('İptal edildi', 'CANCELLED'))
    return new Promise<Lease>((resolve, reject) => {
      const job: Job = { ...spec, id: `w${++this.seq}`, state: 'queued', enqueuedAt: this.now(), startedAt: null, reason: null, warning: null, reservedMB: 0, resolve, reject, signal }
      if (signal) {
        job.onAbort = () => {
          if (job.state === 'queued' && this.jobs.get(job.id) === job) {
            this.jobs.delete(job.id)
            this.stats.cancelled++
            this.d.onEvent?.({ phase: 'cancelled', workload: this.view(job) })
            reject(new SchedulerError('İptal edildi', 'CANCELLED'))
            this.kick()
          }
        }
        signal.addEventListener('abort', job.onAbort, { once: true })
      }
      this.jobs.set(job.id, job)
      this.kick()
    })
  }

  private ordered(): Job[] {
    const order = this.d.settings().priorities
    const rank = (p: WorkloadPriority): number => {
      const i = order.indexOf(p)
      return i < 0 ? order.length : i
    }
    return [...this.jobs.values()].filter((j) => j.state === 'queued').sort((a, b) => rank(a.priority) - rank(b.priority) || a.enqueuedAt - b.enqueuedAt || Number(a.id.slice(1)) - Number(b.id.slice(1)))
  }

  /** Kuyruğu değerlendir (seri çalışır; değerlendirme sürerken gelen istekler bir tur daha tetikler) */
  kick(): void {
    if (this.pumping) {
      this.again = true
      return
    }
    this.pumping = this.pump().finally(() => {
      this.pumping = null
      if (this.again) {
        this.again = false
        this.kick()
      } else this.arm()
    })
  }

  /** Değerlendirme bitene kadar bekle (testler) */
  async idle(): Promise<void> {
    while (this.pumping) await this.pumping
  }

  private arm(): void {
    if (this.tick) clearTimeout(this.tick)
    this.tick = null
    if (this.disposed || !this.ordered().length) return
    this.tick = setTimeout(() => this.kick(), this.d.tickMs ?? 3000)
    this.tick.unref?.()
  }

  private async pump(): Promise<void> {
    const queue = this.ordered()
    if (!queue.length) return
    let probe: Probe
    try {
      probe = await this.d.probe()
    } catch {
      probe = { gpu: null, ramPercent: null, resident: [] }
    }
    let pendingMB = 0
    let gpuBlocked = false
    for (const job of queue) {
      if (this.jobs.get(job.id) !== job || job.state !== 'queued') continue
      const needsLoad = job.gpu && !(job.model && probe.resident.some((r) => r.key === job.model))
      // Öndeki GPU işi bekliyorsa arkadakiler sırayı atlayamaz
      if (needsLoad && gpuBlocked) {
        this.setWaiting(job, 'Öncelikli GPU işi bekliyor')
        continue
      }
      const running = [...this.jobs.values()].filter((j) => j.state === 'running')
      const dec = decide(job, { settings: this.d.settings(), probe, running, pendingMB })
      if (dec.action === 'wait') {
        this.setWaiting(job, dec.reason)
        if (needsLoad && dec.cause === 'gpu') gpuBlocked = true
        continue
      }
      if (dec.evict.length) {
        let ok = true
        for (const key of dec.evict) {
          const done = await this.d.evict(key, `${job.label} için yer açılıyor`).catch(() => false)
          if (done) this.stats.evictions++
          else ok = false
        }
        // Boşaltma sonrası gerçek ölçümle yeniden karar ver
        try {
          probe = await this.d.probe()
        } catch {
          /* son ölçüm kullanılır */
        }
        if (!ok || this.jobs.get(job.id) !== job) {
          this.again = true
          if (needsLoad) gpuBlocked = true
          continue
        }
        const re = decide(job, { settings: this.d.settings(), probe, running: [...this.jobs.values()].filter((j) => j.state === 'running'), pendingMB })
        if (re.action === 'wait') {
          this.setWaiting(job, re.reason)
          if (needsLoad && re.cause === 'gpu') gpuBlocked = true
          continue
        }
        this.start(job, re.warning, needsLoad)
      } else this.start(job, dec.warning, needsLoad)
      if (needsLoad) pendingMB += job.needMB
    }
  }

  private setWaiting(job: Job, reason: string): void {
    const first = job.reason === null
    job.reason = reason
    if (first) {
      this.stats.queuedTotal++
      this.d.onEvent?.({ phase: 'queued', workload: this.view(job) })
    }
  }

  private start(job: Job, warning: string | null, needsLoad: boolean): void {
    job.state = 'running'
    job.startedAt = this.now()
    job.warning = warning
    job.reservedMB = needsLoad ? job.needMB : 0
    if (job.signal && job.onAbort) job.signal.removeEventListener('abort', job.onAbort)
    this.d.onEvent?.({ phase: 'started', workload: this.view(job) })
    let released = false
    job.resolve({
      id: job.id,
      warning,
      waitedMs: job.startedAt - job.enqueuedAt,
      markLoaded: () => {
        job.reservedMB = 0
      },
      release: (outcome = 'ok') => {
        if (released) return
        released = true
        this.jobs.delete(job.id)
        if (outcome === 'ok') this.stats.completed++
        else if (outcome === 'cancelled') this.stats.cancelled++
        else this.stats.failed++
        this.d.onEvent?.({ phase: outcome === 'ok' ? 'finished' : outcome, workload: this.view(job) })
        this.kick()
      }
    })
  }

  /** Panelden iptal: bekleyen iş kuyruktan çıkar; çalışan iş sahibinin iptal mekanizmasıyla durdurulur */
  cancel(id: string): boolean {
    const job = this.jobs.get(id)
    if (!job) return false
    if (job.state === 'queued') {
      this.jobs.delete(id)
      if (job.signal && job.onAbort) job.signal.removeEventListener('abort', job.onAbort)
      this.stats.cancelled++
      this.d.onEvent?.({ phase: 'cancelled', workload: this.view(job) })
      job.reject(new SchedulerError('Kullanıcı tarafından iptal edildi', 'CANCELLED'))
      this.kick()
      return true
    }
    if (!job.abort) return false
    job.abort()
    return true
  }

  /** Modelin çalışan iş sayısı (boşaltma öncesi denetim) */
  leases(model: string): number {
    return [...this.jobs.values()].filter((j) => j.state === 'running' && j.model === model).length
  }
  queuedFor(model: string): number {
    return [...this.jobs.values()].filter((j) => j.state === 'queued' && j.model === model).length
  }
  activeLabels(model: string): string[] {
    return [...this.jobs.values()].filter((j) => j.state === 'running' && j.model === model).map((j) => j.label)
  }

  list(): WorkloadView[] {
    const q = this.ordered()
    const run = [...this.jobs.values()].filter((j) => j.state === 'running').sort((a, b) => (a.startedAt ?? 0) - (b.startedAt ?? 0))
    return [...run, ...q].map((j) => this.view(j))
  }

  private view(j: Job): WorkloadView {
    return { id: j.id, kind: j.kind, priority: j.priority, label: j.label, model: j.model, gpu: j.gpu, needMB: Math.round(j.needMB), state: j.state, enqueuedAt: j.enqueuedAt, startedAt: j.startedAt, reason: j.state === 'queued' ? j.reason : null, warning: j.warning }
  }

  /** Kapanış: bekleyenler reddedilir, çalışanların iptal mekanizması tetiklenir */
  dispose(): void {
    this.disposed = true
    if (this.tick) clearTimeout(this.tick)
    for (const j of [...this.jobs.values()]) {
      if (j.state === 'queued') {
        this.jobs.delete(j.id)
        j.reject(new SchedulerError('Uygulama kapanıyor', 'DISPOSED'))
      } else j.abort?.()
    }
  }
}
