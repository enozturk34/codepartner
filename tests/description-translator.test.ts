// OpenRouter katalog açıklamalarının yerel modelle Türkçe çevirisi: önbellek, yalnızca yerel model, toplu çağrı, GPU kiralaması.
import { describe, it, expect } from 'vitest'
import { DescriptionTranslator, parseTranslations, hashText, type TranslatorDeps } from '../src/main/providers/description-translator'

function kv() {
  const m = new Map<string, unknown>()
  return { get: <T,>(k: string) => m.get(k) as T | undefined, set: (k: string, v: unknown) => void m.set(k, JSON.parse(JSON.stringify(v))) }
}

function deps(over: Partial<TranslatorDeps> = {}, reply?: (ids: string[]) => string) {
  const calls: Array<{ model: string; ids: string[] }> = []
  const leases: string[] = []
  const d: TranslatorDeps = {
    kv: kv(),
    resolve: (id) => ({ locality: id === 'openrouter' ? 'cloud' : 'local', chatBaseUrl: 'http://x', apiKey: () => undefined, authHeaders: () => ({}) }),
    acquire: async (ref, label) => {
      leases.push(`${ref.modelId}|${label}`)
      return { release: (o) => void leases.push(`release:${o}`) }
    },
    chat: async function* (opts) {
      const input = JSON.parse(String(opts.messages[1]!.content)) as Record<string, string>
      const ids = Object.keys(input)
      calls.push({ model: opts.model, ids })
      yield { type: 'text', delta: reply ? reply(ids) : '```json\n' + JSON.stringify(Object.fromEntries(ids.map((id) => [id, `TR: ${input[id]}`]))) + '\n```' }
    },
    ...over
  }
  return { d, calls, leases }
}

const local = { providerId: 'ollama', modelId: 'gemma4:12b' }

describe('katalog açıklaması çevirisi', () => {
  it('yerel modelle çevirir, önbelleğe alır; ikinci istekte model çağrılmaz', async () => {
    const { d, calls, leases } = deps()
    const t = new DescriptionTranslator(d)
    const items = [
      { id: 'a/x', text: 'A fast model.' },
      { id: 'b/y', text: 'A large model.' }
    ]
    const r1 = await t.translate(local, items)
    expect(r1.error).toBeNull()
    expect(r1.translations).toEqual({ 'a/x': 'TR: A fast model.', 'b/y': 'TR: A large model.' })
    expect(calls).toHaveLength(1)
    // GPU zamanlayıcısından kiralanır ve bırakılır
    expect(leases[0]).toMatch(/^gemma4:12b\|Katalog açıklaması çevirisi/)
    expect(leases[1]).toBe('release:ok')
    const r2 = await t.translate(local, items)
    expect(r2.translations).toEqual(r1.translations)
    expect(calls).toHaveLength(1)
    // Model verilmezse yalnızca önbellek
    expect(new DescriptionTranslator(d).cached(items)).toEqual(r1.translations)
  })

  it('açıklama değişince önbellek geçersiz olur ve yeniden çevrilir', async () => {
    const { d, calls } = deps()
    const t = new DescriptionTranslator(d)
    await t.translate(local, [{ id: 'a/x', text: 'Old text.' }])
    const r = await t.translate(local, [{ id: 'a/x', text: 'New text.' }])
    expect(r.translations['a/x']).toBe('TR: New text.')
    expect(calls).toHaveLength(2)
  })

  it('yerel model yoksa OpenRouter ücretsiz (:free) modeliyle çevrilir; GPU sırası kullanılmaz', async () => {
    const { d, calls, leases } = deps()
    const r = await new DescriptionTranslator(d).translate({ providerId: 'openrouter', modelId: 'google/gemma-3-27b-it:free' }, [{ id: 'a', text: 'Hello.' }])
    expect(r).toEqual({ translations: { a: 'TR: Hello.' }, error: null })
    expect(calls).toHaveLength(1)
    expect(leases).toHaveLength(0)
  })

  it('toplu yanıtta eksik/bozuk kalan açıklamalar tek tek yeniden denenir', async () => {
    let n = 0
    const { d, calls } = deps({}, (ids) => {
      n++
      // İlk (toplu) çağrıda yalnızca ilk anahtar döner; sonraki tekli çağrılar düzgün
      const keep = n === 1 ? ids.slice(0, 1) : ids
      return JSON.stringify(Object.fromEntries(keep.map((id) => [id, `TR-${id}`])))
    })
    const r = await new DescriptionTranslator(d).translate(local, [
      { id: 'a', text: 'A.' },
      { id: 'b', text: 'B.' },
      { id: 'c', text: 'C.' }
    ])
    expect(r.translations).toEqual({ a: 'TR-a', b: 'TR-b', c: 'TR-c' })
    expect(r.error).toBeNull()
    expect(calls.map((c) => c.ids)).toEqual([['a', 'b', 'c'], ['b'], ['c']])
  })

  it('ücretli bulut modeliyle çeviri yapılmaz', async () => {
    const { d, calls } = deps()
    const r = await new DescriptionTranslator(d).translate({ providerId: 'openrouter', modelId: 'x' }, [{ id: 'a', text: 'Hello.' }])
    expect(r.translations).toEqual({})
    expect(r.error).toMatch(/ücretsiz/)
    expect(calls).toHaveLength(0)
  })

  it('model null → çağrı yok, yalnızca önbellek', async () => {
    const { d, calls } = deps()
    const r = await new DescriptionTranslator(d).translate(null, [{ id: 'a', text: 'Hello.' }])
    expect(r).toEqual({ translations: {}, error: null })
    expect(calls).toHaveLength(0)
  })

  it('uzun açıklamalar birden çok çağrıya bölünür', async () => {
    const { d, calls } = deps()
    const long = 'x'.repeat(3000)
    const r = await new DescriptionTranslator(d).translate(local, [
      { id: 'a', text: long },
      { id: 'b', text: long },
      { id: 'c', text: 'short' }
    ])
    expect(Object.keys(r.translations).sort()).toEqual(['a', 'b', 'c'])
    expect(calls.length).toBe(2)
  })

  it('geçersiz yanıt: hata bildirilir, önbelleğe yazılmaz, kiralama "failed" ile bırakılır', async () => {
    const { d, leases } = deps({}, () => 'Üzgünüm, çeviremiyorum.')
    const t = new DescriptionTranslator(d)
    const r = await t.translate(local, [{ id: 'a', text: 'Hello.' }])
    expect(r.translations).toEqual({})
    expect(r.error).toMatch(/geçerli bir çeviri/)
    expect(leases).toContain('release:failed')
    expect(t.cached([{ id: 'a', text: 'Hello.' }])).toEqual({})
  })

  it('aynı açıklama için eşzamanlı istekler tek model çağrısında birleşir', async () => {
    const { d, calls } = deps()
    const t = new DescriptionTranslator(d)
    const it1 = [{ id: 'a', text: 'Hello.' }]
    const [r1, r2] = await Promise.all([t.translate(local, it1), t.translate(local, it1)])
    expect(r1.translations).toEqual({ a: 'TR: Hello.' })
    expect(r2.translations).toEqual({ a: 'TR: Hello.' })
    expect(calls).toHaveLength(1)
  })

  it('parseTranslations: çevreleyen metni tolere eder, eksik/boş anahtarları atlar', () => {
    expect(parseTranslations('Tabii: {"a": "Merhaba", "b": "  "} bitti', ['a', 'b', 'c'])).toEqual({ a: 'Merhaba' })
    expect(parseTranslations('json yok', ['a'])).toEqual({})
    expect(hashText('x')).toHaveLength(12)
  })
})
