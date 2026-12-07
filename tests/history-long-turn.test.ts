// Tek turda onlarca araç çağrısı (Konalga + qwen4: 67 dosya okuma + dosya yazma) bütçeye sığdırılmalı; aksi halde istem
// pencereyi aşıyor, Ollama istemi kendisi kesiyor (truncated=1) ve yanıta yer kalmıyordu (boş yanıt).
import { describe, it, expect } from 'vitest'
import { buildHistory, shrinkArgs } from '../src/main/agent/history'
import type { Message } from '../src/shared/types'

let n = 0
const msg = (role: Message['role'], content: string, meta: Message['meta'] = null): Message => ({ id: `m${++n}`, sessionId: 's', role, content, meta, createdAt: n })

function longTurn(calls: number): Message[] {
  const out: Message[] = [msg('user', 'Simülasyon paketini tamamla')]
  const body = 'export const x = 1 // satır\n'.repeat(400) // ~11K karakter
  for (let i = 0; i < calls; i++) {
    const write = i % 5 === 4
    const args = write ? JSON.stringify({ path: `src/f${i}.ts`, content: body }) : JSON.stringify({ path: `src/f${i}.ts` })
    out.push(msg('assistant', '', { toolCalls: [{ id: `c${i}`, name: write ? 'write_file' : 'read_file', args }] } as never))
    out.push(msg('tool', write ? 'yazıldı' : body, { toolCallId: `c${i}`, toolName: write ? 'write_file' : 'read_file' } as never))
  }
  return out
}

describe('uzun tek tur bütçeye sığar', () => {
  it('70 araç çağrılı tur 24K bütçeye iner; son mesaj ve görev korunur, argümanlar geçerli JSON', () => {
    const all = longTurn(70)
    const h = buildHistory(all, 'native', 'Sistem istemi', 24_000)
    expect(h.estimatedTokens).toBeLessThanOrEqual(24_000)
    expect(h.compacted).toBe(true)
    // Son mesaj (son araç çıktısı) korunur, son kullanıcı isteği düşmez
    expect(h.messages.at(-1)?.role).toBe('tool')
    expect(JSON.stringify(h.messages)).toContain('Simülasyon paketini tamamla')
    // Tüm araç argümanları ayrıştırılabilir JSON kalır (Ollama yerel yolu nesne bekler)
    for (const m of h.messages) for (const c of (m as { tool_calls?: Array<{ function: { arguments: string } }> }).tool_calls ?? []) expect(() => JSON.parse(c.function.arguments)).not.toThrow()
  })

  it('300 küçük araç adımlı tur: en eski adımlar özet satıra iner, bütçeye sığar, çağrı/çıktı eşleşmesi bozulmaz', () => {
    const all: Message[] = [msg('user', 'Simülasyon paketini tamamla')]
    const out = 'const a = 1;'.repeat(40) // ~500 karakter: kırpma eşiğinin altında
    for (let i = 0; i < 300; i++) {
      all.push(msg('assistant', '', { toolCalls: [{ id: `r${i}`, name: 'read_file', args: JSON.stringify({ path: `src/m${i}.ts` }) }] } as never))
      all.push(msg('tool', out, { toolCallId: `r${i}`, toolName: 'read_file' } as never))
    }
    const h = buildHistory(all, 'native', 'Sistem istemi', 24_000)
    expect(h.estimatedTokens).toBeLessThanOrEqual(24_000)
    const text = JSON.stringify(h.messages)
    expect(text).toContain('Simülasyon paketini tamamla')
    expect(text).toMatch(/araç adımı bağlam sınırı nedeniyle çıkarıldı/)
    expect(text).toMatch(/read_file\(src\/m\d+\.ts\)/) // çıkarılan adımlar özet satırında
    expect(text).toContain('read_file(src/m0.ts) → \\"const a = 1;') // sonucun başı da korunur (model değer uydurmasın)
    // Son adım korunur
    expect(text).toContain('src/m299.ts')
    // Her araç çıktısının çağrısı mesajlarda bulunur
    const ids = new Set(h.messages.flatMap((m) => ((m as { tool_calls?: Array<{ id: string }> }).tool_calls ?? []).map((c) => c.id)))
    for (const m of h.messages) if (m.role === 'tool') expect(ids.has((m as { tool_call_id: string }).tool_call_id)).toBe(true)
  })

  it('son mesajdaki dev dosya yazma argümanı da kısaltılır; argüman geçerli JSON kalır', () => {
    const big = 'x = 1;'.repeat(40_000) // ~240K karakter
    const all: Message[] = [
      msg('user', 'Büyük dosyayı yaz'),
      msg('assistant', '', { toolCalls: [{ id: 'w1', name: 'write_file', args: JSON.stringify({ path: 'src/big.ts', content: big }) }] } as never),
      msg('tool', 'yazıldı', { toolCallId: 'w1', toolName: 'write_file' } as never)
    ]
    const h = buildHistory(all, 'native', 'Sistem istemi', 8_000)
    expect(h.estimatedTokens).toBeLessThanOrEqual(8_000)
    const args = (h.messages.find((m) => (m as { tool_calls?: unknown[] }).tool_calls) as { tool_calls: Array<{ function: { arguments: string } }> }).tool_calls[0]!.function.arguments
    expect(JSON.parse(args).path).toBe('src/big.ts')
    expect(JSON.stringify(h.messages)).toContain('Büyük dosyayı yaz')
  })

  it('küçük tur dokunulmadan kalır', () => {
    const all = longTurn(3)
    const h = buildHistory(all, 'native', 'Sistem istemi', 100_000)
    expect(h.compacted).toBe(false)
  })

  it('shrinkArgs: kısa alanlar kalır, uzunlar not olur; bozuk JSON geçerli JSON döner', () => {
    const o = JSON.parse(shrinkArgs(JSON.stringify({ path: 'a.ts', content: 'x'.repeat(5000) })))
    expect(o.path).toBe('a.ts')
    expect(o.content).toMatch(/5000 karakter/)
    expect(() => JSON.parse(shrinkArgs('{bozuk' + 'x'.repeat(500)))).not.toThrow()
  })
})
