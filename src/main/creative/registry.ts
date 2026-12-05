// Aşama 10.8: Merkezi Yaratıcı Yetenek Kaydı. Her skill için ayrı entegrasyon kodu yerine tek kayıt:
// keşif (önbellekli), bağımlılık/kullanılabilirlik, etkinleştirme, girdi doğrulama, kaynak kapısı, istatistik,
// sağlık kontrolü ve HATA YALITIMI (bir adaptörün hatası ya da çökmesi kaydı ve diğer adaptörleri etkilemez).
import { randomUUID } from 'node:crypto'
import type { ToolRisk } from '@shared/types'
import type {
  CreativeAvailability,
  CreativeCapability,
  CreativeHealth,
  CreativeRouteDecision,
  CreativeRunRecord,
  CreativeSettings,
  CreativeStats,
  CreativeStatus,
  CreativeStyle,
  CreativeTask
} from '@shared/creative-types'
import { CreativeError, type AdapterResult, type AdapterRunContext, type CreativeAdapter, type Discovery } from './adapter'
import { discoveredCapabilities } from './discovered'
import { runInstall } from './installer'
import { routeCreative } from './select'

export interface KvLike {
  get<T>(key: string): T | undefined
  set(key: string, value: unknown): void
}

export interface CreativeGate {
  release(outcome?: 'ok' | 'failed' | 'cancelled'): void
}

export interface CreativeRegistryDeps {
  adapters: CreativeAdapter[]
  settings(): CreativeSettings
  kv?: KvLike
  now?(): number
  /** GPU kullanan ve kendi kapısı olmayan adaptörler için kaynak yöneticisi kapısı */
  gate?(meta: { label: string; gpu: boolean; needMB: number }, signal: AbortSignal): Promise<CreativeGate>
  /** Yönlendirici için kullanılabilir VRAM (MB); bilinmiyorsa null */
  freeVramMB?(): Promise<number | null>
  onChange?(): void
}

const SCAN_TTL_MS = 30_000
const STATS_KEY = 'creative.stats'
const HEALTH_KEY = 'creative.health'

const emptyStats = (): CreativeStats => ({ activeJobs: 0, runs: 0, failures: 0, lastRunAt: null, lastDurationMs: null, lastError: null, lastErrorAt: null })

export interface ExecuteMeta {
  task: CreativeTask | null
  sessionId: string | null
  /** Çalıştırmadan hemen önce çağrılır (Free Mode denetimi, Manual seçim kuralı); hata fırlatırsa çalıştırılmaz */
  assertAllowed?(c: CreativeCapability): void
}

export class CreativeRegistry {
  private readonly adapters = new Map<string, CreativeAdapter>()
  private readonly disc = new Map<string, { at: number; d: Discovery }>()
  private readonly stats = new Map<string, CreativeStats>()
  private readonly health = new Map<string, CreativeHealth>()
  private readonly recent: CreativeRunRecord[] = []
  private readonly running = new Map<string, AbortController>()
  /** Süren derin sağlık kontrolleri (kapanışta iptal için) */
  private readonly checks = new Set<AbortController>()
  private readonly installing = new Set<string>()
  private scannedAt = 0

  constructor(private readonly d: CreativeRegistryDeps) {
    for (const a of d.adapters) this.adapters.set(a.info.id, a)
    const s = d.kv?.get<Record<string, CreativeStats>>(STATS_KEY) ?? {}
    for (const [k, v] of Object.entries(s)) this.stats.set(k, { ...emptyStats(), ...v, activeJobs: 0 })
    const h = d.kv?.get<Record<string, CreativeHealth>>(HEALTH_KEY) ?? {}
    for (const [k, v] of Object.entries(h)) this.health.set(k, v)
  }

  private now(): number {
    return this.d.now?.() ?? Date.now()
  }

  /** Keşif (önbellekli). Adaptörün keşfi hata fırlatırsa yalnızca o yetenek "hata" olur. */
  discovery(id: string, force = false): Discovery {
    const a = this.adapters.get(id)
    if (!a) throw new CreativeError(`Bilinmeyen yaratıcı yetenek: ${id}`, 'not_found')
    const c = this.disc.get(id)
    if (c && !force && this.now() - c.at < SCAN_TTL_MS) return c.d
    let d: Discovery
    try {
      d = a.discover()
    } catch (err) {
      d = {
        location: null,
        license: { id: 'bilinmiyor', commercial: 'unknown', note: 'keşif başarısız', source: null },
        dependencies: [{ id: 'discover', label: 'Keşif', ok: false, detail: err instanceof Error ? err.message : String(err), required: true }],
        styles: []
      }
    }
    this.disc.set(id, { at: this.now(), d })
    this.scannedAt = this.now()
    return d
  }

  rescan(): void {
    for (const id of this.adapters.keys()) this.discovery(id, true)
    this.d.onChange?.()
  }

  private statsOf(id: string): CreativeStats {
    let s = this.stats.get(id)
    if (!s) this.stats.set(id, (s = emptyStats()))
    return s
  }

  private persist(): void {
    if (!this.d.kv) return
    const s: Record<string, CreativeStats> = {}
    for (const [k, v] of this.stats) s[k] = { ...v, activeJobs: 0 }
    this.d.kv.set(STATS_KEY, s)
    this.d.kv.set(HEALTH_KEY, Object.fromEntries(this.health))
  }

  capability(id: string): CreativeCapability {
    const a = this.adapters.get(id)
    if (!a) {
      const disc = discoveredCapabilities().find((c) => c.id === id)
      if (disc) return disc
      throw new CreativeError(`Bilinmeyen yaratıcı yetenek: ${id}`, 'not_found')
    }
    const d = this.discovery(id)
    const enabled = !this.d.settings().disabled.includes(id)
    const missing = d.dependencies.filter((x) => x.required && !x.ok)
    const h = this.health.get(id) ?? null
    let availability: CreativeAvailability = 'available'
    let reason: string | null = null
    if (!enabled) {
      availability = 'disabled'
      reason = 'Kullanıcı tarafından devre dışı bırakıldı'
    } else if (missing.length) {
      availability = 'missing_deps'
      reason = `Eksik: ${missing.map((m) => `${m.label} (${m.detail})${m.fix ? ` → Çözüm: ${m.fix}` : ''}`).join('; ')}`
    } else if (h && !h.ok && h.level === 'deep') {
      availability = 'error'
      reason = `Son sağlık kontrolü başarısız: ${h.detail}`
    }
    const i = a.info
    return {
      id,
      name: i.name,
      description: i.description,
      category: i.category,
      categories: i.categories,
      tasks: i.tasks,
      quality: i.quality,
      integration: 'adapter',
      models: i.models,
      dependencies: d.dependencies,
      execMode: i.execMode,
      cost: i.cost,
      internet: i.internet,
      license: d.license,
      resources: i.resources,
      location: d.location,
      enabled,
      availability,
      reason,
      health: h,
      stats: { ...this.statsOf(id) },
      styles: d.styles.length ? d.styles.length : null
    }
  }

  list(): CreativeCapability[] {
    return [...[...this.adapters.keys()].map((id) => this.capability(id)), ...discoveredCapabilities()]
  }

  status(): CreativeStatus {
    return { capabilities: this.list(), recent: [...this.recent].reverse(), settings: this.d.settings(), scannedAt: this.scannedAt }
  }

  /** Görev için kullanılabilir mi (orchestrator yetenek durumu); neden ile */
  taskStatus(task: CreativeTask): { available: boolean; reason: string | null; capabilities: string[] } {
    const caps = this.list().filter((c) => c.tasks.includes(task))
    const ok = caps.filter((c) => c.integration === 'adapter' && c.availability === 'available')
    if (ok.length) return { available: true, reason: null, capabilities: ok.map((c) => c.id) }
    const r = routeCreative({ task, mode: 'intelligent', caps, manual: {}, freeVramMB: null })
    return { available: false, reason: r.note, capabilities: [] }
  }

  async route(task: CreativeTask, mode: 'manual' | 'intelligent' | 'free'): Promise<CreativeRouteDecision> {
    let free: number | null = null
    try {
      free = (await this.d.freeVramMB?.()) ?? null
    } catch {
      free = null
    }
    return routeCreative({ task, mode, caps: this.list(), manual: this.d.settings().manual, freeVramMB: free, now: this.now() })
  }

  styles(id: string): CreativeStyle[] {
    return this.adapters.has(id) ? this.discovery(id).styles : []
  }

  readStyle(id: string, styleId: string): string | null {
    const a = this.adapters.get(id)
    if (!a?.readStyle) return null
    return a.readStyle(this.discovery(id), styleId)
  }

  inputHelp(id: string): string | null {
    return this.adapters.get(id)?.inputHelp ?? null
  }

  /** İzin motoru girdisi (girdi şeması ve yol doğrulaması dahil) */
  risk(id: string, input: unknown, projectRoot: string): ToolRisk {
    const a = this.adapters.get(id)
    if (!a) throw new CreativeError(`Bilinmeyen ya da entegre edilmemiş yaratıcı yetenek: ${id}`, 'not_found')
    const p = a.schema.safeParse(input)
    if (!p.success) throw new CreativeError(`Geçersiz girdi: ${p.error.issues.map((x) => `${x.path.join('.') || 'input'}: ${x.message}`).join('; ')}`, 'invalid_input')
    return a.risk(p.data, projectRoot, this.discovery(id))
  }

  /** Bir yeteneği çalıştırır. Hata yalnızca bu çağrıyı etkiler; istatistik ve son hata kaydedilir. */
  async execute(id: string, input: unknown, ctx: AdapterRunContext, meta: ExecuteMeta): Promise<AdapterResult> {
    const a = this.adapters.get(id)
    if (!a) {
      const disc = discoveredCapabilities().find((c) => c.id === id)
      throw new CreativeError(disc ? `${disc.name} entegre değil: ${disc.reason}` : `Bilinmeyen yaratıcı yetenek: ${id}`, disc ? 'unavailable' : 'not_found')
    }
    const cap = this.capability(id)
    if (cap.availability === 'disabled') throw new CreativeError(`${cap.name} devre dışı (Creative Studio'dan etkinleştirilebilir)`, 'disabled')
    if (cap.availability === 'missing_deps') throw new CreativeError(`${cap.name} kullanılamıyor: ${cap.reason}`, 'unavailable')
    const p = a.schema.safeParse(input)
    if (!p.success) throw new CreativeError(`Geçersiz girdi: ${p.error.issues.map((x) => `${x.path.join('.') || 'input'}: ${x.message}`).join('; ')}`, 'invalid_input')
    if (meta.task && !cap.tasks.includes(meta.task)) throw new CreativeError(`${cap.name} "${meta.task}" görevini desteklemiyor (desteklenen: ${cap.tasks.join(', ')})`, 'invalid_input')
    meta.assertAllowed?.(cap)
    const pre = a.precheck?.(ctx)
    if (pre) throw new CreativeError(`${cap.name}: ${pre}`, 'unavailable')

    const rec: CreativeRunRecord = { id: randomUUID(), capabilityId: id, task: meta.task, sessionId: meta.sessionId, startedAt: this.now(), finishedAt: null, status: 'running', outputs: [], error: null, costUsd: 0, resource: null }
    this.recent.push(rec)
    if (this.recent.length > 30) this.recent.shift()
    const st = this.statsOf(id)
    st.activeJobs++
    const ac = new AbortController()
    const onAbort = (): void => ac.abort()
    ctx.signal.addEventListener('abort', onAbort, { once: true })
    if (ctx.signal.aborted) ac.abort()
    this.running.set(rec.id, ac)
    this.d.onChange?.()
    let gate: CreativeGate | null = null
    let outcome: 'ok' | 'failed' | 'cancelled' = 'failed'
    try {
      if (a.info.resources.gpu && !a.info.selfGated && this.d.gate) {
        gate = await this.d.gate({ label: `${cap.name}`, gpu: true, needMB: a.info.resources.vramMB }, ac.signal)
        rec.resource = `GPU ≈${a.info.resources.vramMB} MB (${a.info.resources.basis})`
      } else if (a.info.resources.gpu) rec.resource = `GPU ≈${a.info.resources.vramMB} MB (${a.info.resources.basis})`
      const r = await a.run(p.data, { ...ctx, signal: ac.signal }, this.discovery(id))
      outcome = 'ok'
      rec.status = 'ok'
      rec.outputs = r.outputs
      rec.costUsd = r.costUsd
      st.lastError = null
      return r
    } catch (err) {
      const cancelled = ac.signal.aborted || (err instanceof CreativeError && err.code === 'cancelled')
      outcome = cancelled ? 'cancelled' : 'failed'
      rec.status = cancelled ? 'cancelled' : 'error'
      const msg = err instanceof Error ? err.message : String(err)
      rec.error = msg
      // Geçersiz girdi (ör. çıktı zaten var) yeteneğin sağlık sorunu değildir: hata sayılmaz, yönlendirmeyi etkilemez
      if (!cancelled && !(err instanceof CreativeError && err.code === 'invalid_input')) {
        st.failures++
        st.lastError = msg.slice(0, 500)
        st.lastErrorAt = this.now()
      }
      if (err instanceof CreativeError) throw err
      throw new CreativeError(`${cap.name} başarısız: ${msg}`, cancelled ? 'cancelled' : 'failed')
    } finally {
      gate?.release(outcome)
      ctx.signal.removeEventListener('abort', onAbort)
      this.running.delete(rec.id)
      rec.finishedAt = this.now()
      st.activeJobs = Math.max(0, st.activeJobs - 1)
      st.runs++
      st.lastRunAt = rec.finishedAt
      st.lastDurationMs = rec.finishedAt - rec.startedAt
      this.persist()
      this.d.onChange?.()
    }
  }

  /**
   * Uygulama kapanırken: çalışan tüm işleri ve derin sağlık kontrollerini iptal eder (oluşturucu süreç ağacı
   * `taskkill /T /F` ile sonlanır; headless Chrome/Node artığı kalmaz). İptal edilen iş sayısını döndürür.
   */
  cancelAll(): number {
    const all = [...this.running.values(), ...this.checks]
    for (const ac of all) ac.abort()
    return all.length
  }

  /** Çalışan bir yaratıcı işi iptal eder */
  cancel(runId: string): boolean {
    const ac = this.running.get(runId)
    if (!ac) return false
    ac.abort()
    return true
  }

  /** Eksik bağımlılıkları kurar (npm install, Playwright headless Chrome); bitince yeniden keşif yapar */
  async install(id: string): Promise<{ ok: boolean; detail: string }> {
    if (!this.adapters.has(id)) throw new CreativeError(`Bilinmeyen ya da entegre edilmemiş yaratıcı yetenek: ${id}`, 'not_found')
    const d = this.discovery(id, true)
    if (!d.location) throw new CreativeError('Kütüphane klasörü bulunamadı; önce kütüphaneyi indirin (kurulum yapılacak klasör yok)', 'unavailable')
    if (this.installing.has(id)) throw new CreativeError('Kurulum zaten sürüyor', 'blocked')
    const ac = new AbortController()
    this.installing.add(id)
    this.checks.add(ac)
    this.d.onChange?.()
    try {
      const detail = await runInstall(id, d.location, ac.signal)
      return { ok: true, detail }
    } catch (err) {
      return { ok: false, detail: err instanceof Error ? err.message : String(err) }
    } finally {
      this.checks.delete(ac)
      this.installing.delete(id)
      this.discovery(id, true)
      this.d.onChange?.()
    }
  }

  /** Sağlık kontrolü: 'deps' = yeniden keşif; 'deep' = adaptörün gerçek küçük çalıştırması (varsa) */
  async check(id: string, deep: boolean, signal?: AbortSignal): Promise<CreativeHealth> {
    const a = this.adapters.get(id)
    if (!a) throw new CreativeError(`Bilinmeyen ya da entegre edilmemiş yaratıcı yetenek: ${id}`, 'not_found')
    const t0 = this.now()
    const d = this.discovery(id, true)
    const missing = d.dependencies.filter((x) => x.required && !x.ok)
    let h: CreativeHealth
    if (missing.length) h = { ok: false, level: 'deps', at: this.now(), detail: `Eksik: ${missing.map((m) => m.label).join(', ')}`, durationMs: this.now() - t0 }
    else if (deep && a.deepCheck) {
      const ac = new AbortController()
      signal?.addEventListener('abort', () => ac.abort(), { once: true })
      this.checks.add(ac)
      let gate: CreativeGate | null = null
      try {
        if (a.info.resources.gpu && !a.info.selfGated && this.d.gate) gate = await this.d.gate({ label: `${a.info.name} sağlık kontrolü`, gpu: true, needMB: a.info.resources.vramMB }, ac.signal)
        const detail = await a.deepCheck(d, ac.signal)
        h = { ok: true, level: 'deep', at: this.now(), detail, durationMs: this.now() - t0 }
      } catch (err) {
        h = { ok: false, level: 'deep', at: this.now(), detail: (err instanceof Error ? err.message : String(err)).slice(0, 500), durationMs: this.now() - t0 }
      } finally {
        gate?.release(h! ? (h.ok ? 'ok' : 'failed') : 'failed')
        this.checks.delete(ac)
      }
    } else h = { ok: true, level: 'deps', at: this.now(), detail: 'Tüm zorunlu bağımlılıklar bulundu', durationMs: this.now() - t0 }
    this.health.set(id, h)
    this.persist()
    this.d.onChange?.()
    return h
  }
}
