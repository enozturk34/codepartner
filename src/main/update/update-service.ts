// 1.0.8: uygulama içi güncelleme. electron-updater yeni sürümü herkese açık yayın deposundan (enozturk34/codepartner-releases,
// electron-builder.yml → publish) denetler; kullanıcı onaylayınca indirir (fark indirmesi, .blockmap) ve "Yeniden başlat ve kur"
// ile kurar. Otomatik indirme kapalı: denetim yalnızca bilgi verir, indirme ve kurulum kullanıcının düğmesiyle olur.
// Geliştirme/E2E: CODEPARTNER_UPDATE_FEED verilirse 'generic' besleme (yerel sunucu) kullanılır.
import type { UpdateState } from '@shared/types'
import { createLogger } from '../logger'

const log = createLogger('update')

/** electron-updater AppUpdater'ın kullandığımız kısmı (testte sahtesi verilir) */
export interface UpdaterLike {
  autoDownload: boolean
  autoInstallOnAppQuit: boolean
  allowDowngrade: boolean
  forceDevUpdateConfig?: boolean
  logger: unknown
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- electron-updater olay imzaları olaya göre değişir
  on(event: string, cb: (...args: any[]) => void): unknown
  checkForUpdates(): Promise<unknown>
  downloadUpdate(): Promise<unknown>
  quitAndInstall(isSilent?: boolean, isForceRunAfter?: boolean): void
  setFeedURL(options: unknown): void
}

interface UpdateInfoLike {
  version?: string
  releaseNotes?: string | Array<{ version?: string; note?: string | null }> | null
  releaseDate?: string
}

export interface UpdateServiceDeps {
  updater: UpdaterLike | null
  currentVersion: string
  /** Paketlenmiş uygulama mı (geliştirmede besleme verilmedikçe kapalı) */
  packaged: boolean
  /** Yerel/özel besleme (generic) — geliştirme ve E2E */
  feedUrl?: string | null
  emit: (s: UpdateState) => void
  autoCheck: () => boolean
  now?: () => number
}

/** GitHub sürüm notu HTML olarak gelir: düz metne çevrilir (renderer'da HTML işlenmez) */
export function notesToText(n: UpdateInfoLike['releaseNotes']): string | null {
  if (!n) return null
  const raw = typeof n === 'string' ? n : n.map((x) => x.note ?? '').join('\n\n')
  const text = raw
    .replace(/<\s*br\s*\/?>/gi, '\n')
    .replace(/<\s*\/(p|li|h[1-6]|ul|ol|div)\s*>/gi, '\n')
    .replace(/<\s*li[^>]*>/gi, '• ')
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\n{3,}/g, '\n\n')
    .trim()
  return text ? text.slice(0, 8000) : null
}

/** Sık hatalar Türkçe ve anlaşılır (ağ yok, henüz yayın yok…) */
export function updateErrorText(err: unknown): string {
  const m = err instanceof Error ? err.message : String(err)
  if (/ENOTFOUND|ECONNREFUSED|ETIMEDOUT|ECONNRESET|EAI_AGAIN|net::ERR_/i.test(m)) return 'Güncelleme sunucusuna ulaşılamadı. İnternet bağlantınızı denetleyin.'
  if (/404|No published versions|Cannot find latest|latest\.yml/i.test(m)) return 'Yayımlanmış bir güncelleme bulunamadı.'
  if (/sha512 checksum mismatch|checksum/i.test(m)) return 'İndirilen dosya doğrulanamadı (bozuk ya da değiştirilmiş). Tekrar deneyin.'
  return `Güncelleme denetlenemedi: ${m.split('\n')[0]!.slice(0, 300)}`
}

const CHECK_EVERY_MS = 6 * 60 * 60 * 1000

export class UpdateService {
  private state: UpdateState
  private timer: ReturnType<typeof setInterval> | null = null
  private readonly enabled: boolean

  constructor(private readonly d: UpdateServiceDeps) {
    this.enabled = !!d.updater && (d.packaged || !!d.feedUrl)
    this.state = {
      phase: this.enabled ? 'idle' : 'disabled',
      current: d.currentVersion,
      latest: null,
      notes: null,
      releaseDate: null,
      progress: null,
      error: null,
      checkedAt: null,
      ...(this.enabled ? {} : { disabledReason: 'Güncelleme denetimi yalnızca kurulu (paketlenmiş) uygulamada çalışır.' })
    }
    const u = d.updater
    if (!u || !this.enabled) return
    u.autoDownload = false
    // İndirilmiş güncelleme, kullanıcı uygulamayı kapatınca da kurulur
    u.autoInstallOnAppQuit = true
    u.allowDowngrade = false
    u.logger = { info: (m: unknown) => log.info(`güncelleme: ${String(m)}`), warn: (m: unknown) => log.warn(`güncelleme: ${String(m)}`), error: (m: unknown) => log.warn(`güncelleme hatası: ${String(m)}`), debug: () => {} }
    if (d.feedUrl) {
      u.forceDevUpdateConfig = true
      u.setFeedURL({ provider: 'generic', url: d.feedUrl })
      // Paketlenmemiş uygulamada updater sürümü Electron'unkinden okur; karşılaştırma gerçek uygulama sürümüyle yapılsın
      // (aynı SemVer sınıfıyla — electron-updater'ın kendi bağımlılığı, ayrıca içe aktarılmaz)
      const cur = (u as unknown as { currentVersion?: { version?: string; constructor: new (v: string) => unknown } }).currentVersion
      if (cur && cur.version !== d.currentVersion) {
        try {
          ;(u as unknown as { currentVersion: unknown }).currentVersion = new cur.constructor(d.currentVersion)
        } catch {
          /* geçersiz sürüm: updater kendi sürümüyle devam eder */
        }
      }
    }
    u.on('checking-for-update', () => this.set({ phase: 'checking', error: null }))
    u.on('update-available', (info: UpdateInfoLike) =>
      this.set({ phase: 'available', latest: info.version ?? null, notes: notesToText(info.releaseNotes), releaseDate: info.releaseDate ?? null, checkedAt: this.now() })
    )
    u.on('update-not-available', (info: UpdateInfoLike) => this.set({ phase: 'not-available', latest: info.version ?? null, checkedAt: this.now() }))
    u.on('download-progress', (p: { percent?: number; transferred?: number; total?: number; bytesPerSecond?: number }) =>
      this.set({ phase: 'downloading', progress: { percent: Math.round(p.percent ?? 0), transferred: p.transferred ?? 0, total: p.total ?? 0, bytesPerSecond: p.bytesPerSecond ?? 0 } })
    )
    u.on('update-downloaded', (info: UpdateInfoLike) => this.set({ phase: 'downloaded', latest: info.version ?? this.state.latest, progress: null }))
    u.on('error', (err: unknown) => this.set({ phase: 'error', error: updateErrorText(err), progress: null }))
  }

  private now(): number {
    return (this.d.now ?? Date.now)()
  }

  private set(p: Partial<UpdateState>): void {
    this.state = { ...this.state, ...p }
    try {
      this.d.emit(this.state)
    } catch {
      /* arayüz yoksa yoksay */
    }
  }

  status(): UpdateState {
    return this.state
  }

  /** Açılıştan kısa süre sonra ve 6 saatte bir sessiz denetim (ayar kapalıysa yapılmaz; indirme yapılmaz) */
  start(delayMs = 15_000): void {
    if (!this.enabled || this.timer) return
    const tick = (): void => {
      if (this.d.autoCheck() && (this.state.phase === 'idle' || this.state.phase === 'not-available' || this.state.phase === 'error')) void this.check()
    }
    setTimeout(tick, delayMs).unref?.()
    this.timer = setInterval(tick, CHECK_EVERY_MS)
    this.timer.unref?.()
  }

  async check(): Promise<UpdateState> {
    if (!this.enabled || !this.d.updater) return this.state
    if (this.state.phase === 'checking' || this.state.phase === 'downloading' || this.state.phase === 'downloaded') return this.state
    this.set({ phase: 'checking', error: null })
    try {
      await this.d.updater.checkForUpdates()
    } catch (err) {
      this.set({ phase: 'error', error: updateErrorText(err) })
    }
    return this.state
  }

  async download(): Promise<UpdateState> {
    if (!this.enabled || !this.d.updater) return this.state
    if (this.state.phase !== 'available' && this.state.phase !== 'error') return this.state
    if (!this.state.latest) return this.state
    this.set({ phase: 'downloading', error: null, progress: { percent: 0, transferred: 0, total: 0, bytesPerSecond: 0 } })
    try {
      await this.d.updater.downloadUpdate()
    } catch (err) {
      this.set({ phase: 'error', error: updateErrorText(err).replace('denetlenemedi', 'indirilemedi'), progress: null })
    }
    return this.state
  }

  /** Uygulamayı kapatıp kurulumu başlatır; kurulumdan sonra uygulama yeniden açılır */
  install(): boolean {
    if (!this.d.updater || this.state.phase !== 'downloaded') return false
    // isSilent=false: kurulum penceresi görünür; isForceRunAfter=true: bitince CodePartner açılır
    setImmediate(() => this.d.updater!.quitAndInstall(false, true))
    return true
  }

  dispose(): void {
    if (this.timer) clearInterval(this.timer)
    this.timer = null
  }
}
