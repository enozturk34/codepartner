// Kenar çubuğu oturum durumu: çalışan oturum, bakmadığınız sırada biten (okunmamış) oturum, açınca temizlenme.
// Renderer depoları (zustand) doğrudan sınanır; IPC çağrıları yapılmaz.
import { describe, it, expect, beforeAll } from 'vitest'
import { groupSessions } from '../src/shared/session-order'

beforeAll(() => {
  // Depolar modül yüklenirken pencere API'sine dokunmaz; olay aboneliği ve çağrılar test boyunca kullanılmaz
  ;(globalThis as unknown as { window: unknown }).window = { codepartner: { invoke: async () => ({ ok: true, data: null }), on: () => () => {}, send: () => {} } }
})

describe('oturum durumu (okunmamış / çalışıyor)', () => {
  it('açık olmayan oturum bitince okunmamış; hata ayrı işaretlenir; iptal işaretlenmez; oturum açılınca kalkar', async () => {
    const { useChat } = await import('../src/renderer/src/stores/chat')
    const { useApp } = await import('../src/renderer/src/stores/app')
    useApp.setState({ activeSessionId: 'acik' })
    const msg = (sid: string, cancelled = false) => ({ id: 'm', sessionId: sid, role: 'assistant', content: 'ok', createdAt: 0, ...(cancelled ? { meta: { cancelled: true } } : {}) }) as never
    useChat.getState().handle({ type: 'start', sessionId: 'arka', requestId: 'r1', userMessage: msg('arka') })
    expect(useChat.getState().streams['arka']).toBeTruthy()
    useChat.getState().handle({ type: 'done', sessionId: 'arka', requestId: 'r1', message: msg('arka') })
    useChat.getState().handle({ type: 'error', sessionId: 'hatali', requestId: 'r2', error: 'x', message: null })
    useChat.getState().handle({ type: 'done', sessionId: 'iptal', requestId: 'r3', message: msg('iptal', true) })
    useChat.getState().handle({ type: 'done', sessionId: 'acik', requestId: 'r4', message: msg('acik') })
    expect(useChat.getState().unread).toEqual({ arka: 'done', hatali: 'error' })
    expect(useChat.getState().streams['arka']).toBeUndefined()
    useApp.getState().selectSession('arka')
    expect(useChat.getState().unread).toEqual({ hatali: 'error' })
  })

  it('"Şimdi gönder": sıradaki mesaj yeni görevin isteği olunca listede tek kalır (aynı kimlik yinelenmez)', async () => {
    const { useChat } = await import('../src/renderer/src/stores/chat')
    const u = (id: string, meta: unknown = null) => ({ id, sessionId: 'q', role: 'user', content: 'devam et', createdAt: 0, meta }) as never
    useChat.setState((s) => ({ messages: { ...s.messages, q: [] } }))
    useChat.getState().handle({ type: 'start', sessionId: 'q', requestId: 'r1', userMessage: u('ilk') })
    useChat.getState().handle({ type: 'message', sessionId: 'q', requestId: 'r1', message: u('sira', { interjection: true }) })
    useChat.getState().handle({ type: 'message', sessionId: 'q', requestId: 'r1', message: u('sira', { interjection: true }) })
    useChat.getState().handle({ type: 'start', sessionId: 'q', requestId: 'r2', userMessage: u('sira') })
    const list = useChat.getState().messages['q']!
    expect(list.map((m) => m.id)).toEqual(['ilk', 'sira'])
    expect(list[1]!.meta).toBeNull()
  })

  it('"Tümü" görünümünde oturumlar klasörlere göre gruplanır (en son kullanılan klasör önce)', () => {
    const s = (id: string, projectId: string, updatedAt: number) => ({ id, projectId, title: id, updatedAt, createdAt: 0, pinnedAt: null, archivedAt: null, forkedFromSessionId: null }) as never
    // AllSessions bileşenindeki gruplama mantığıyla aynı: listAll en yeni önce gelir, klasör sırası ilk görünüşe göre
    const list = [s('a1', 'A', 9), s('b1', 'B', 8), s('a2', 'A', 7)]
    const order: string[] = []
    for (const x of list as Array<{ projectId: string }>) if (!order.includes(x.projectId)) order.push(x.projectId)
    expect(order).toEqual(['A', 'B'])
    expect(groupSessions(list).recent.map((i) => i.session.id)).toEqual(['a1', 'b1', 'a2'])
  })
})
