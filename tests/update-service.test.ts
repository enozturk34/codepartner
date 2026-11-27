// 1.0.8: uygulama içi güncelleme servisi — sahte electron-updater ile durum akışı, otomatik indirme kapalı, hata metinleri
import { describe, it, expect, vi } from 'vitest'
import { EventEmitter } from 'node:events'
import { notesToText, updateErrorText, UpdateService, type UpdaterLike } from '../src/main/update/update-service'
import type { UpdateState } from '../src/shared/types'

class FakeUpdater extends EventEmitter implements UpdaterLike {
  autoDownload = true
  autoInstallOnAppQuit = false
  allowDowngrade = true
  forceDevUpdateConfig = false
  logger: unknown = null
  feed: unknown = null
  checks = 0
  downloads = 0
  installs: Array<[boolean | undefined, boolean | undefined]> = []
  next: 'available' | 'none' | 'error' = 'available'
  setFeedURL(o: unknown): void {
    this.feed = o
  }
  async checkForUpdates(): Promise<unknown> {
    this.checks++
    this.emit('checking-for-update')
    if (this.next === 'error') throw new Error('getaddrinfo ENOTFOUND github.com')
    if (this.next === 'available') this.emit('update-available', { version: '1.0.9', releaseNotes: '<h3>Yenilikler</h3><ul><li>Güncelleme &amp; düzeltme</li></ul>', releaseDate: '2026-11-18' })
    else this.emit('update-not-available', { version: '1.0.8' })
    return null
  }
  async downloadUpdate(): Promise<unknown> {
    this.downloads++
    this.emit('download-progress', { percent: 42.4, transferred: 42, total: 100, bytesPerSecond: 10 })
    this.emit('update-downloaded', { version: '1.0.9' })
    return []
  }
  quitAndInstall(a?: boolean, b?: boolean): void {
    this.installs.push([a, b])
  }
}

const make = (o: Partial<{ packaged: boolean; feedUrl: string | null; autoCheck: boolean }> = {}) => {
  const u = new FakeUpdater()
  const events: UpdateState[] = []
  const svc = new UpdateService({ updater: u, currentVersion: '1.0.8', packaged: o.packaged ?? true, feedUrl: o.feedUrl ?? null, emit: (s) => events.push(s), autoCheck: () => o.autoCheck ?? true })
  return { u, svc, events }
}

describe('Uygulama içi güncelleme', () => {
  it('paketlenmemiş uygulamada (besleme yoksa) kapalı; denetim updater çağırmaz', async () => {
    const { u, svc } = make({ packaged: false })
    expect(svc.status().phase).toBe('disabled')
    await svc.check()
    expect(u.checks).toBe(0)
  })

  it('otomatik indirme kapalı; denetim → yeni sürüm (notlar düz metin) → indir (ilerleme) → yeniden başlat ve kur', async () => {
    const { u, svc, events } = make()
    expect(u.autoDownload).toBe(false)
    expect(u.autoInstallOnAppQuit).toBe(true)
    expect(u.allowDowngrade).toBe(false)
    expect(svc.install()).toBe(false) // indirilmeden kurulamaz
    const s = await svc.check()
    expect(s).toMatchObject({ phase: 'available', latest: '1.0.9', current: '1.0.8' })
    expect(s.notes).toBe('Yenilikler\n• Güncelleme & düzeltme')
    expect(u.downloads).toBe(0) // kullanıcı istemeden indirilmez
    await svc.download()
    expect(events.some((e) => e.phase === 'downloading' && e.progress?.percent === 42)).toBe(true)
    expect(svc.status().phase).toBe('downloaded')
    vi.useFakeTimers({ toFake: ['setImmediate'] })
    try {
      expect(svc.install()).toBe(true)
      vi.runAllTicks()
      vi.runOnlyPendingTimers()
    } finally {
      vi.useRealTimers()
    }
    expect(u.installs).toEqual([[false, true]])
  })

  it('güncel sürüm ve ağ hatası anlaşılır Türkçe durum verir', async () => {
    const { u, svc } = make()
    u.next = 'none'
    expect((await svc.check()).phase).toBe('not-available')
    u.next = 'error'
    const s = await svc.check()
    expect(s.phase).toBe('error')
    expect(s.error).toMatch(/İnternet bağlantınızı/)
  })

  it('yerel besleme (geliştirme/E2E) generic sağlayıcıyla kurulur', () => {
    const { u, svc } = make({ packaged: false, feedUrl: 'http://127.0.0.1:5555/update' })
    expect(svc.status().phase).toBe('idle')
    expect(u.feed).toEqual({ provider: 'generic', url: 'http://127.0.0.1:5555/update' })
    expect(u.forceDevUpdateConfig).toBe(true)
  })

  it('yerel beslemede updater sürümü uygulama sürümüyle değiştirilir (geliştirmede Electron sürümü okunur)', () => {
    class Ver {
      constructor(public version: string) {}
    }
    const u = new FakeUpdater() as FakeUpdater & { currentVersion: Ver }
    u.currentVersion = new Ver('45.3.2')
    new UpdateService({ updater: u, currentVersion: '1.0.8', packaged: false, feedUrl: 'http://127.0.0.1:1/update', emit: () => {}, autoCheck: () => false })
    expect(u.currentVersion).toBeInstanceOf(Ver)
    expect(u.currentVersion.version).toBe('1.0.8')
    // Paketlenmiş uygulamada (besleme yok) dokunulmaz
    const p2 = new FakeUpdater() as FakeUpdater & { currentVersion: Ver }
    p2.currentVersion = new Ver('1.0.8')
    new UpdateService({ updater: p2, currentVersion: '1.0.8', packaged: true, emit: () => {}, autoCheck: () => false })
    expect(p2.currentVersion.version).toBe('1.0.8')
  })

  it('yardımcılar: HTML notları ve hata metinleri', () => {
    expect(notesToText([{ note: '<p>Bir</p>' }, { note: 'İki' }])).toBe('Bir\n\n\nİki'.replace(/\n{3,}/g, '\n\n'))
    expect(notesToText(null)).toBeNull()
    expect(updateErrorText(new Error('HttpError: 404 Not Found'))).toMatch(/bulunamadı/)
    expect(updateErrorText(new Error('sha512 checksum mismatch'))).toMatch(/doğrulanamadı/)
  })
})
