// Bağlam göstergesi gerçek istem token'ını ve gerçek pencereyi gösterir (oturum toplamı / katalog 1M değil);
// elle /compact tek uzun turu da sıkıştırabilir.
import { describe, it, expect } from 'vitest'
import { contextUse } from '../src/shared/context-use'
import { compactionCandidates } from '../src/main/agent/history'
import type { Message } from '../src/shared/types'

let n = 0
const msg = (role: Message['role'], content: string, meta: Message['meta'] = null): Message => ({ id: `m${++n}`, sessionId: 's', role, content, meta, createdAt: n })

function longTurn(steps: number): Message[] {
  const out: Message[] = [msg('user', 'runner.ts metodlarını yaz')]
  for (let i = 0; i < steps; i++) {
    out.push(msg('assistant', '', { toolCalls: [{ id: `c${i}`, name: 'read_file', args: `{"path":"f${i}.ts"}` }], usage: { promptTokens: 18_000, completionTokens: 50 }, contextWindow: 32_768, modelId: 'qwen4' } as never))
    out.push(msg('tool', 'x'.repeat(20_000), { toolCallId: `c${i}`, toolName: 'read_file' } as never))
  }
  return out
}

describe('bağlam göstergesi', () => {
  it('uzun turda son isteğin gerçek istem tokenı ve gerçek pencere gösterilir; toplam büyümez', () => {
    const list = longTurn(300) // toplam ~1,5M tahmini token
    const r = contextUse(list, '', 'qwen4')
    expect(r.window).toBe(32_768)
    expect(r.used).toBeGreaterThan(18_000)
    expect(r.used).toBeLessThan(25_000)
  })

  it('farklı modele geçilince eski pencere kullanılmaz', () => {
    expect(contextUse(longTurn(3), '', 'baska-model').window).toBeNull()
  })

  it('ölçüm yoksa (yeni sohbet) yalnızca özetten sonraki mesajlar tahmin edilir', () => {
    const a = msg('user', 'merhaba '.repeat(2000))
    const b = msg('assistant', 'cevap '.repeat(2000))
    const c = msg('user', 'yeni soru')
    const sum = msg('system', 'kısa özet', { summary: { upTo: b.id, messageCount: 2 } } as never)
    const after = contextUse([a, b, sum, c], '', null).used
    const before = contextUse([a, b, c], '', null).used
    expect(after).toBeLessThan(before / 5)
  })
})

describe('elle sıkıştırma tek uzun turda', () => {
  it('tek kullanıcı mesajlı uzun tur: varsayılan aday yok, inTurn ile son 12 mesaj hariç özetlenir; görev metni döner', () => {
    const list = longTurn(40)
    expect(compactionCandidates(list)).toBeNull()
    const c = compactionCandidates(list, 2, { inTurn: true })!
    expect(c).not.toBeNull()
    expect(c.task).toBe('runner.ts metodlarını yaz')
    const rest = list.slice(c.messages.length)
    expect(rest.length).toBeLessThanOrEqual(13)
    expect(rest[0]!.role).toBe('assistant') // araç çağrısı/sonucu çifti bölünmedi
    expect(c.upTo.role).toBe('tool')
  })

  it('kısa tur sıkıştırılmaz', () => {
    expect(compactionCandidates(longTurn(4), 2, { inTurn: true })).toBeNull()
  })
})
