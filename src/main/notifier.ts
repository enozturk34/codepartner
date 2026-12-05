// Masaüstü bildirimleri: görev bitti / hata, onay bekleniyor, ajan soru soruyor.
// Varsayılan olarak yalnızca pencere odakta değilken gösterilir (kullanıcı zaten bakıyorsa rahatsız etmez).
// Bildirime tıklanınca pencere öne gelir ve ilgili sohbet açılır.
import type { ChatStreamEvent, NotificationSettings } from '@shared/types'
import { DEFAULT_LANG, translate, type Lang, type MessageKey, type Params } from '@shared/i18n'

export interface NotifyOptions {
  title: string
  body: string
  onClick(): void
}

export interface NotifierDeps {
  settings: () => NotificationSettings
  /** Pencere odakta mı (yoksa/küçültülmüşse false) */
  focused: () => boolean
  show: (o: NotifyOptions) => void
  /** Oturum başlığı (bildirim metni için); bulunamazsa null */
  sessionTitle: (sessionId: string) => string | null
  /** Ana ajan görevi mi (alt ajan/benchmark oturumları bildirim üretmez) */
  isUserSession: (sessionId: string) => boolean
  openSession: (sessionId: string) => void
  /** Arayüz dili (bildirim metinleri için); verilmezse Türkçe */
  lang?: () => Lang
}

const clip = (s: string, n: number): string => {
  const t = s.replace(/\s+/g, ' ').trim()
  return t.length > n ? `${t.slice(0, n - 1)}…` : t
}

export class Notifier {
  /** Aynı onay/soru için tek bildirim */
  private readonly seen = new Set<string>()

  constructor(private readonly d: NotifierDeps) {}

  handle(ev: ChatStreamEvent): void {
    const s = this.d.settings()
    if (!s.enabled) return
    if (s.onlyWhenUnfocused && this.d.focused()) return
    if (!this.d.isUserSession(ev.sessionId)) return
    const title = this.d.sessionTitle(ev.sessionId) ?? 'CodePartner'
    const open = (): void => this.d.openSession(ev.sessionId)
    const lang = this.d.lang?.() ?? DEFAULT_LANG
    const t = (key: MessageKey, params?: Params): string => translate(lang, key, params)
    if (ev.type === 'done' && s.completed) {
      // İptal edilen görev bildirilmez (kullanıcı kendisi durdurdu)
      if (ev.message?.meta?.cancelled) return
      this.d.show({ title: t('notify.completed', { title }), body: clip(ev.message?.content || t('notify.taskDone'), 180), onClick: open })
    } else if (ev.type === 'error' && s.completed) {
      this.d.show({ title: t('notify.error', { title }), body: clip(ev.error, 180), onClick: open })
    } else if (ev.type === 'tool' && !ev.toolCall.parentToolCallId) {
      const tc = ev.toolCall
      if (tc.status === 'pending_approval' && s.approval) {
        if (this.seen.has(`a:${tc.id}`)) return
        this.seen.add(`a:${tc.id}`)
        this.d.show({ title: t('notify.approval', { title }), body: clip(tc.summary, 180), onClick: open })
      } else if (tc.name === 'ask_user' && tc.status === 'running' && s.question) {
        if (this.seen.has(`q:${tc.id}`)) return
        this.seen.add(`q:${tc.id}`)
        let args: unknown = tc.args
        if (typeof args === 'string') {
          try {
            args = JSON.parse(args)
          } catch {
            args = null
          }
        }
        const q = (args && typeof args === 'object' ? (args as { question?: unknown }).question : null) ?? tc.summary
        this.d.show({ title: t('notify.question', { title }), body: clip(String(q), 180), onClick: open })
      }
    }
    if (this.seen.size > 500) this.seen.clear()
  }
}
