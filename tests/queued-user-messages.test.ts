import { describe, expect, it } from 'vitest'
import type { Message } from '../src/shared/types'
import { buildHistory, frameQueuedUserMessages } from '../src/main/agent/history'

let n = 0
const msg = (role: Message['role'], content: string, meta: Message['meta'] = null): Message =>
  ({ id: `m${++n}`, sessionId: 's', role, content, meta, createdAt: n }) as Message

describe('birikmiş kullanıcı mesajları', () => {
  it('araya giren + yeni mesaj numaralanır ve son mesaja not eklenir', () => {
    const out = frameQueuedUserMessages([msg('user', 'a'), msg('assistant', 'x'), msg('user', 'b', { interjection: true }), msg('user', 'c')])
    expect(out[2]!.content).toContain('1/2')
    expect(out[3]!.content).toContain('2/2 — en son ve öncelikli')
    expect(out[3]!.content).toContain('en son mesaja öncelik ver')
    expect(out[0]!.content).toBe('a')
  })

  it('tek mesaj veya araya girme yoksa değişmez', () => {
    const a = [msg('user', 'a'), msg('assistant', 'x'), msg('user', 'b')]
    expect(frameQueuedUserMessages(a)).toBe(a)
    const b = [msg('user', 'a'), msg('user', 'b')]
    expect(frameQueuedUserMessages(b)).toBe(b)
  })

  it('buildHistory yarım kalan araç çağrısına sentetik sonuç ekler ve mesajları birleştirir', () => {
    const h = buildHistory(
      [msg('user', 'a'), msg('assistant', '', { toolCalls: [{ id: 't1', name: 'read_file', args: '{}' }] }), msg('user', 'b', { interjection: true }), msg('user', 'c')],
      'native',
      'sys',
      100000
    ).messages
    expect(h.map((m) => m.role)).toEqual(['system', 'user', 'assistant', 'tool', 'user', 'user'])
    expect(String(h[h.length - 1]!.content)).toContain('2/2')
  })
})
