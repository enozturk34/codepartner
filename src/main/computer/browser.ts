/// <reference lib="dom" />
// (DOM tipleri yalnızca page.evaluate içinde, tarayıcıda çalışan kod içindir.)
// Playwright ile kontrollü tarayıcı oturumu. Sistemde kurulu Edge/Chrome kullanılır (tarayıcı indirilmez)
// ve CodePartner'a ait AYRI bir profil klasörü kullanılır: kullanıcının kişisel oturumlarına erişilmez.
import type { BrowserContext, Page } from 'playwright-core'
import { createLogger } from '../logger'

const log = createLogger('browser')

export interface BrowserOptions {
  profileDir: string
  channel: 'msedge' | 'chrome'
}

export interface PageElement {
  ref: string
  tag: string
  role: string
  label: string
  type?: string
  password: boolean
}

export class BrowserManager {
  private ctx: BrowserContext | null = null
  private launching: Promise<BrowserContext> | null = null
  private current: Page | null = null

  constructor(private readonly opts: () => BrowserOptions) {}

  get isOpen(): boolean {
    return !!this.ctx
  }

  private async context(): Promise<BrowserContext> {
    if (this.ctx) return this.ctx
    this.launching ??= (async () => {
      const { chromium } = await import('playwright-core')
      const o = this.opts()
      try {
        const ctx = await chromium.launchPersistentContext(o.profileDir, {
          channel: o.channel,
          headless: false,
          acceptDownloads: false,
          viewport: null,
          args: ['--no-first-run', '--no-default-browser-check', '--disable-sync']
        })
        ctx.on('close', () => {
          this.ctx = null
          this.current = null
        })
        this.ctx = ctx
        log.info(`tarayıcı açıldı (${o.channel}, profil: ${o.profileDir})`)
        return ctx
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err)
        throw new Error(`Tarayıcı başlatılamadı (${o.channel}). Microsoft Edge veya Google Chrome kurulu olmalı. Ayrıntı: ${msg.split('\n')[0]}`)
      } finally {
        this.launching = null
      }
    })()
    return this.launching
  }

  async page(): Promise<Page> {
    const ctx = await this.context()
    if (this.current && !this.current.isClosed()) return this.current
    this.current = ctx.pages().find((p) => !p.isClosed()) ?? (await ctx.newPage())
    return this.current
  }

  /** Açık sayfa varsa döndürür; tarayıcıyı başlatmaz (izin ön kontrolü için) */
  peek(): Page | null {
    return this.current && !this.current.isClosed() ? this.current : null
  }

  async close(): Promise<void> {
    const ctx = this.ctx
    this.ctx = null
    this.current = null
    if (ctx) await ctx.close().catch(() => {})
  }

  /** Sayfadaki etkileşimli öğeleri `data-cp-ref` ile işaretler ve listeler */
  static async snapshot(page: Page, max = 150): Promise<PageElement[]> {
    return page.evaluate((limit: number) => {
      const sel = 'a[href], button, input, select, textarea, [role="button"], [role="link"], [role="checkbox"], [role="tab"], [role="menuitem"], [contenteditable="true"]'
      const out: Array<{ ref: string; tag: string; role: string; label: string; type?: string; password: boolean }> = []
      let n = 0
      for (const el of Array.from(document.querySelectorAll<HTMLElement>(sel))) {
        const r = el.getBoundingClientRect()
        const style = window.getComputedStyle(el)
        if (r.width === 0 || r.height === 0 || style.visibility === 'hidden' || style.display === 'none') continue
        const ref = `b${++n}`
        el.setAttribute('data-cp-ref', ref)
        const input = el as HTMLInputElement
        const type = el.tagName === 'INPUT' ? input.type : undefined
        const password = type === 'password' || /current-password|new-password/.test(el.getAttribute('autocomplete') ?? '')
        const label = (
          el.getAttribute('aria-label') ||
          (el.id && document.querySelector(`label[for="${CSS.escape(el.id)}"]`)?.textContent) ||
          el.getAttribute('placeholder') ||
          el.getAttribute('name') ||
          el.innerText ||
          el.getAttribute('title') ||
          ''
        )
          .replace(/\s+/g, ' ')
          .trim()
          .slice(0, 100)
        out.push({ ref, tag: el.tagName.toLowerCase(), role: el.getAttribute('role') ?? '', label, type, password })
        if (out.length >= limit) break
      }
      return out
    }, max)
  }
}
