// Oturum dallandırma, sabitleme ve arşiv (0.2.1): kopyalama kuralları, kesim noktası, özet eşlemesi, kenar çubuğu düzeni.
import { describe, it, expect } from 'vitest'
import { openDatabase } from '../src/main/persistence/db'
import { createRepos, type Repos } from '../src/main/persistence/repositories'
import { applySummary } from '../src/main/agent/history'
import { groupSessions } from '../src/shared/session-order'
import type { Session } from '../src/shared/types'

function setup(): { repos: Repos; sid: string; ids: Record<string, string> } {
  const { db } = openDatabase(':memory:')
  const repos = createRepos(db)
  const p = repos.projects.upsert('demo', process.cwd())
  const s = repos.sessions.create(p.id, 'Asıl sohbet', 'openrouter', 'meta-llama/llama-3.1-8b-instruct')
  repos.sessions.setMode(s.id, 'auto')
  const ids: Record<string, string> = {}
  ids.u1 = repos.messages.add(s.id, 'user', 'README oku').id
  ids.a1 = repos.messages.add(s.id, 'assistant', 'Okuyorum', { toolCalls: [{ id: 'c1', name: 'read_file', args: '{"path":"README.md"}' }] } as never).id
  ids.t1 = repos.messages.add(s.id, 'tool', '# Demo', { toolCallId: 'c1', toolName: 'read_file' }).id
  ids.a2 = repos.messages.add(s.id, 'assistant', 'README bir demo projesi.').id
  ids.u2 = repos.messages.add(s.id, 'user', 'Şimdi test yaz').id
  ids.a3 = repos.messages.add(s.id, 'assistant', 'Testi yazdım.').id
  return { repos, sid: s.id, ids }
}

describe('Oturum dallandırma', () => {
  it('tamamı: mesajlar sırayla yeni kimliklerle kopyalanır; model ve izin modu devralınır; kaynak değişmez', () => {
    const { repos, sid } = setup()
    const before = repos.messages.list(sid)
    const { session, copied } = repos.sessions.fork(sid, null)
    expect(copied).toBe(6)
    expect(session).toMatchObject({ title: 'Asıl sohbet (dal)', providerId: 'openrouter', modelId: 'meta-llama/llama-3.1-8b-instruct', permissionMode: 'auto', forkedFromSessionId: sid, forkedFromMessageId: null, parentId: null, pinnedAt: null, archivedAt: null })
    const copy = repos.messages.list(session.id)
    expect(copy.map((m) => [m.role, m.content])).toEqual(before.map((m) => [m.role, m.content]))
    expect(copy.map((m) => m.meta)).toEqual(before.map((m) => m.meta))
    expect(copy.some((m) => before.some((b) => b.id === m.id))).toBe(false)
    expect(repos.messages.list(sid)).toEqual(before)
    // Dala yazılan mesaj kaynağı etkilemez
    repos.messages.add(session.id, 'user', 'dalda yeni soru')
    expect(repos.messages.list(sid)).toHaveLength(6)
  })

  it('mesajdan: kesim noktası dahil; araç çağrısı yapan asistan mesajında araç sonuçları da alınır', () => {
    const { repos, sid, ids } = setup()
    const r1 = repos.sessions.fork(sid, ids.a2!)
    expect(repos.messages.list(r1.session.id).map((m) => m.content)).toEqual(['README oku', 'Okuyorum', '# Demo', 'README bir demo projesi.'])
    expect(r1.session.forkedFromMessageId).toBe(ids.a2)
    const r2 = repos.sessions.fork(sid, ids.a1!)
    const m2 = repos.messages.list(r2.session.id)
    expect(m2.map((m) => m.role)).toEqual(['user', 'assistant', 'tool'])
    expect(m2[2]!.meta?.toolCallId).toBe('c1')
  })

  it('kullanım kayıtları kopyalanmaz (çift sayım yok); "izinleri atla" devredilmez', () => {
    const { repos, sid } = setup()
    repos.sessions.setMode(sid, 'bypass')
    const { session } = repos.sessions.fork(sid, null)
    expect(session.permissionMode).toBeNull()
    expect(repos.usage.list({ sessionId: session.id }, 100)).toHaveLength(0)
  })

  it('sıkıştırma özeti yeni mesaj kimliğine eşlenir; dalın geçmişi kaynakla aynı kurulur', () => {
    const { repos, sid, ids } = setup()
    repos.messages.add(sid, 'system', 'Özet: README okundu.', { summary: { upTo: ids.a2!, messageCount: 4 } })
    repos.messages.add(sid, 'assistant', 'Devam')
    const { session } = repos.sessions.fork(sid, null)
    const copy = repos.messages.list(session.id)
    const sum = copy.find((m) => m.meta?.summary)!
    expect(copy.some((m) => m.id === sum.meta!.summary!.upTo)).toBe(true)
    const a = applySummary(repos.messages.list(sid))
    const b = applySummary(copy)
    expect(b.summary).toBe(a.summary)
    expect(b.messages.map((m) => m.content)).toEqual(a.messages.map((m) => m.content))
  })

  it('hatalar: başka oturumun mesajı, alt ajan oturumu', () => {
    const { repos, sid, ids } = setup()
    const other = repos.sessions.create(null, 'Başka', null, null)
    expect(() => repos.sessions.fork(other.id, ids.a2!)).toThrow(/bulunamadı/)
    const child = repos.sessions.createChild(sid, 'research', 'alt')
    expect(() => repos.sessions.fork(child.id, null)).toThrow(/Alt ajan/)
  })

  it('kaynak silinince dal kalır', () => {
    const { repos, sid } = setup()
    const { session } = repos.sessions.fork(sid, null)
    repos.sessions.remove(sid)
    expect(repos.messages.list(session.id)).toHaveLength(6)
    expect(repos.sessions.get(session.id).forkedFromSessionId).toBe(sid)
  })
})

describe('Sabitleme ve arşiv', () => {
  it('sabitle/kaldır; arşivlenen oturum sabit kalmaz; arşivden çıkar', () => {
    const { repos, sid } = setup()
    expect(repos.sessions.setPinned(sid, true).pinnedAt).toBeTypeOf('number')
    const a = repos.sessions.setArchived(sid, true)
    expect(a.archivedAt).toBeTypeOf('number')
    expect(a.pinnedAt).toBeNull()
    expect(repos.sessions.setArchived(sid, false).archivedAt).toBeNull()
    expect(repos.sessions.setPinned(sid, false).pinnedAt).toBeNull()
  })
})

describe('Kenar çubuğu düzeni', () => {
  const s = (id: string, o: Partial<Session> = {}): Session => ({ id, projectId: 'p', title: id, providerId: null, modelId: null, permissionMode: null, parentId: null, agentRole: null, forkedFromSessionId: null, forkedFromMessageId: null, pinnedAt: null, archivedAt: null, createdAt: 0, updatedAt: 0, ...o })

  it('sabitlenmiş, son (dallar kaynağın altında), arşiv; kaynak yoksa dal üst düzeyde', () => {
    const g = groupSessions([
      s('A', { updatedAt: 10 }),
      s('B', { updatedAt: 30 }),
      s('A-dal', { updatedAt: 50, forkedFromSessionId: 'A' }),
      s('A-dal-dal', { updatedAt: 60, forkedFromSessionId: 'A-dal' }),
      s('Yetim', { updatedAt: 20, forkedFromSessionId: 'silinen' }),
      s('P', { updatedAt: 1, pinnedAt: 5 }),
      s('P-dal', { updatedAt: 40, forkedFromSessionId: 'P' }),
      s('Ar', { updatedAt: 99, archivedAt: 7 })
    ])
    expect(g.pinned.map((i) => i.session.id)).toEqual(['P'])
    expect(g.archived.map((i) => i.session.id)).toEqual(['Ar'])
    expect(g.recent.map((i) => [i.session.id, i.depth])).toEqual([
      ['P-dal', 0],
      ['B', 0],
      ['Yetim', 0],
      ['A', 0],
      ['A-dal', 1],
      ['A-dal-dal', 1]
    ])
    expect(g.recent.find((i) => i.session.id === 'Yetim')!.sourceTitle).toBe('silinmiş oturum')
    expect(g.recent.find((i) => i.session.id === 'P-dal')!.sourceTitle).toBe('P')
  })

  it('döngüde hiçbir oturum kaybolmaz', () => {
    const g = groupSessions([s('X', { forkedFromSessionId: 'Y', updatedAt: 1 }), s('Y', { forkedFromSessionId: 'X', updatedAt: 2 })])
    expect(g.recent.map((i) => i.session.id).sort()).toEqual(['X', 'Y'])
  })
})
