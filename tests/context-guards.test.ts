// Bağlam kırpmasının modeli yanıltmaması için alınan önlemler (denetim bulguları):
// - en yeni araç çıktısı eski adımlardan önce kırpılmaz (az önce okunan dosya görünür kalır),
// - kırpılan her içerik ortak etiketle işaretlenir; etiketli/araç notlu/satır numaralı içerik dosyaya yazılmaz,
// - var olan büyük dosya çok kısa içerikle üzerine yazılamaz (yarım görülen dosya silinmesin),
// - modele giden uzun çıktı satır sınırında kesilir ve devam yolunu (offset) söyler,
// - görev sırasında kullanıcının yazdığı mesaj aşama 5'te kaybolmaz, otomatik notlar kullanıcı mesajı gibi çerçevelenmez.
import { describe, it, expect } from 'vitest'
import { buildHistory, frameQueuedUserMessages, TRIM_TAG } from '../src/main/agent/history'
import { assertNoContextMarker } from '../src/main/tools/file-tools'
import { clipForModel } from '../src/main/agent/runtime'
import type { Message } from '../src/shared/types'

let n = 0
const msg = (role: Message['role'], content: string, meta: Message['meta'] = null): Message => ({ id: `g${++n}`, sessionId: 's', role, content, meta, createdAt: n })
const read = (i: number, body: string): Message[] => [
  msg('assistant', '', { toolCalls: [{ id: `c${i}`, name: 'read_file', args: JSON.stringify({ path: `src/f${i}.ts` }) }] } as never),
  msg('tool', body, { toolCallId: `c${i}`, toolName: 'read_file' } as never)
]

describe('kırpma sırası', () => {
  it('uzun turda en yeni okuma çıktısı tam kalır; önce eski adımlar sadeleşir/çıkarılır', () => {
    const body = (i: number) => `src/f${i}.ts (300 satır)\n` + Array.from({ length: 300 }, (_, k) => `${k + 1}\texport const v${i}_${k} = ${k}`).join('\n')
    const all: Message[] = [msg('user', 'Görevi yap')]
    for (let i = 0; i < 40; i++) all.push(...read(i, body(i)))
    const last = body(39)
    const h = buildHistory(all, 'native', 'Sistem', 24_000)
    expect(h.estimatedTokens).toBeLessThanOrEqual(24_000)
    const tools = h.messages.filter((m) => m.role === 'tool')
    expect(tools.at(-1)!.content).toBe(last) // az önce okunan dosya kırpılmadı
    expect(JSON.stringify(h.messages)).toContain(TRIM_TAG) // eski adımlar etiketle işaretli
  })

  it('görev sırasında yazılan kullanıcı mesajı aşama 5 ile kaybolmaz', () => {
    const body = 'x'.repeat(3000)
    const all: Message[] = [msg('user', 'Görevi yap')]
    for (let i = 0; i < 10; i++) all.push(...read(i, body))
    all.push(msg('user', 'Y yerine X kullan', { interjection: true } as never))
    all.push(msg('user', 'İlerleme notu: …', { interjection: true, autoNote: true } as never))
    for (let i = 10; i < 400; i++) all.push(...read(i, 'kısa'))
    const text = JSON.stringify(buildHistory(all, 'native', 'Sistem', 12_000).messages)
    expect(text).toContain('Y yerine X kullan')
  })

  it('otomatik notlar kullanıcının sıraya eklediği mesajlar gibi çerçevelenmez', () => {
    const list = [msg('assistant', 'tamam'), msg('user', 'gerçek mesaj', { interjection: true } as never), msg('user', 'İlerleme notu', { interjection: true, autoNote: true } as never)]
    expect(frameQueuedUserMessages(list).map((m) => m.content)).toEqual(['tamam', 'gerçek mesaj', 'İlerleme notu'])
  })
})

describe('dosya yazma korumaları', () => {
  it('yeni etiket, eski notlar, read_file kesit notu ve komut çıktısı notları yazılmaz', () => {
    for (const bad of [
      `a\n… ${TRIM_TAG}: eski araç çıktısı⟧`,
      'a\n… (eski araç çıktısı bağlam sınırı nedeniyle çıkarıldı; gerekirse yeniden oku)',
      'a\n… (300 satırın 1-200 arası gösterildi)',
      'a\n… (1234 karakter atlandı) …\nb',
      'a\n… (bu satır 12 kez daha tekrarlandı)'
    ]) expect(() => assertNoContextMarker(bad, 'eski', 'x.ts'), bad).toThrow(/Yazılmadı/)
  })

  it('read_file satır numaralı içerik yazılmaz; normal kod yazılır; dosyada zaten olan not engel değil', () => {
    expect(() => assertNoContextMarker(' 1\tconst a = 1\n 2\tconst b = 2\n 3\tconst c = 3\n 4\tconst d = 4\n', null, 'x.ts')).toThrow(/satır numaralarıyla/)
    expect(() => assertNoContextMarker('const a = 1\nconst b = 2\n', null, 'x.ts')).not.toThrow()
    const note = '… (bu satır 3 kez daha tekrarlandı)'
    expect(() => assertNoContextMarker(`doc\n${note}\n`, `doc\n${note}\n`, 'notes.md')).not.toThrow()
  })
})

describe('modele giden çıktı kırpması', () => {
  it('satır sınırında keser, read_file ise devam satırını (offset) söyler', () => {
    const out = 'src/a.ts (5000 satır)\n' + Array.from({ length: 5000 }, (_, k) => `${String(k + 1).padStart(4)}\tconst x${k} = ${k}`).join('\n')
    const c = clipForModel(out, 10_000)
    expect(c.length).toBeLessThan(10_400)
    expect(c).toContain(TRIM_TAG)
    const shownLast = Number(c.match(/ilk (\d+)\. satıra kadar/)![1])
    expect(c).toContain(`offset=${shownLast + 1}`)
    expect(c).toContain(`${String(shownLast).padStart(4)}\tconst x${shownLast - 1} = ${shownLast - 1}\n…`) // son satır yarım kalmadı
  })
})
