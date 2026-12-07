import { describe, it, expect, vi, afterEach } from 'vitest'
import { toNativeMessages, localContextSetting, setDetectedVram, LOCAL_AUTO_CONTEXT, LOCAL_AUTO_CONTEXT_LARGE } from '../src/main/providers/ollama-native'
import { streamChat, type ProviderChatEvent } from '../src/main/providers/openai-compatible'
import { localToolCategories } from '../src/main/agent/local-tools'

afterEach(() => vi.unstubAllGlobals())

describe('Ollama yerel /api/chat', () => {
  it('mesajlar yerel biçime çevrilir: resim base64, araç argümanı nesne, araç sonucu araç adıyla', () => {
    const out = toNativeMessages([
      { role: 'system', content: [{ type: 'text', text: 'sis' }] },
      { role: 'user', content: [{ type: 'text', text: 'bak' }, { type: 'image_url', image_url: { url: 'data:image/png;base64,QUJD' } }] },
      { role: 'assistant', content: null, tool_calls: [{ id: 'c1', type: 'function', function: { name: 'read_file', arguments: '{"path":"a.txt"}' } }] },
      { role: 'tool', tool_call_id: 'c1', content: 'icerik' }
    ])
    expect(out).toEqual([
      { role: 'system', content: 'sis' },
      { role: 'user', content: 'bak', images: ['QUJD'] },
      { role: 'assistant', content: '', tool_calls: [{ function: { name: 'read_file', arguments: { path: 'a.txt' } } }] },
      { role: 'tool', content: 'icerik', tool_name: 'read_file' }
    ])
  })

  it('yalnızca düşünme akan (yanıt üretmeyen) model süre sınırında kesilir — OpenAI uyumlu ve Ollama yolu', async () => {
    const slowStream = (chunk: (i: number) => string): Response => {
      let i = 0
      const body = new ReadableStream<Uint8Array>({
        async pull(c) {
          await new Promise((r) => setTimeout(r, 10))
          c.enqueue(new TextEncoder().encode(chunk(i++)))
        }
      })
      return new Response(body, { status: 200 })
    }
    const run = async (opts: Parameters<typeof streamChat>[0]): Promise<string> => {
      try {
        for await (const _ of streamChat(opts)) void _
        return 'bitti'
      } catch (err) {
        return (err as Error).name + ': ' + (err as Error).message
      }
    }
    vi.stubGlobal('fetch', vi.fn(async () => slowStream(() => `data: ${JSON.stringify({ choices: [{ delta: { reasoning: 'hmm ' } }] })}\n\n`)))
    const a = await run({ baseUrl: 'https://x/v1', model: 'm', messages: [{ role: 'user', content: 's' }], signal: new AbortController().signal, thinkLimitMs: 80 })
    expect(a).toMatch(/yalnızca düşündü|only reasoned/)
    vi.stubGlobal('fetch', vi.fn(async () => slowStream(() => JSON.stringify({ message: { thinking: 'hmm ' } }) + '\n')))
    const b = await run({ baseUrl: 'http://localhost:11434/v1', model: 'm', messages: [{ role: 'user', content: 's' }], signal: new AbortController().signal, ollamaNumCtx: 8192, thinkLimitMs: 80 })
    expect(b).toMatch(/yalnızca düşündü|only reasoned/)
    // Aynı düşünceyi tekrar eden model süre sınırını beklemeden kesilir
    const para = 'Backend endpointlerini kontrol etmeliyim; önce main.ts dosyasını okuyup rotalara bakacağım. '
    vi.stubGlobal('fetch', vi.fn(async () => slowStream(() => JSON.stringify({ message: { thinking: para } }) + '\n')))
    const c = await run({ baseUrl: 'http://localhost:11434/v1', model: 'm', messages: [{ role: 'user', content: 's' }], signal: new AbortController().signal, ollamaNumCtx: 8192 })
    expect(c).toMatch(/düşünme döngüsü|reasoning loop/)
  })

  it('ollamaNumCtx verilince istek /api/chat uç noktasına num_ctx ile gider; akış olaylara çevrilir', async () => {
    const lines = [
      { message: { thinking: 'düşün' } },
      { message: { content: 'Mer' } },
      { message: { content: 'haba', tool_calls: [{ function: { name: 'list_files', arguments: { path: '.' } } }] } },
      { done: true, done_reason: 'stop', prompt_eval_count: 120, eval_count: 7 }
    ]
    const fetchMock = vi.fn(async () => new Response(lines.map((l) => JSON.stringify(l)).join('\n') + '\n', { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)
    const evs: ProviderChatEvent[] = []
    for await (const e of streamChat({ baseUrl: 'http://localhost:11434/v1', model: 'gemma4:12b', messages: [{ role: 'user', content: 'selam' }], signal: new AbortController().signal, ollamaNumCtx: 16384, maxTokens: 500, extraBody: { reasoning_effort: 'low' } }))
      evs.push(e)
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('http://localhost:11434/api/chat')
    const body = JSON.parse(String(init.body))
    expect(body.options).toEqual({ num_ctx: 16384, num_predict: 500 })
    expect(body.think).toBe('low')
    expect(evs.map((e) => e.type)).toEqual(['reasoning', 'text', 'text', 'tool_call', 'usage', 'done'])
    expect(evs.find((e) => e.type === 'tool_call')).toMatchObject({ name: 'list_files', args: '{"path":"."}' })
    expect(evs.at(-1)).toEqual({ type: 'done', finishReason: 'tool_calls' })
    expect(evs.find((e) => e.type === 'usage')).toMatchObject({ promptTokens: 120, completionTokens: 7 })
  })

  it('çıktı sınırında kesilen yanıt length olarak bildirilir', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ message: { content: 'x' }, done: true, done_reason: 'length' }) + '\n')))
    const evs: ProviderChatEvent[] = []
    for await (const e of streamChat({ baseUrl: 'http://h/v1', model: 'm', messages: [], signal: new AbortController().signal, ollamaNumCtx: 8192 })) evs.push(e)
    expect(evs.at(-1)).toEqual({ type: 'done', finishReason: 'length' })
  })

  it('pencere ayarı: 0 = otomatik (ekran kartı belleğine göre 16K / 32K), elle verilen değer aynen', () => {
    setDetectedVram(0)
    expect(localContextSetting(0)).toBe(LOCAL_AUTO_CONTEXT)
    setDetectedVram(8192)
    expect(localContextSetting(0)).toBe(LOCAL_AUTO_CONTEXT)
    setDetectedVram(12282)
    expect(localContextSetting(0)).toBe(LOCAL_AUTO_CONTEXT_LARGE)
    expect(localContextSetting(8192)).toBe(8192)
    setDetectedVram(0)
  })
})

describe('yerel model araç listesi', () => {
  it('temel araçlar her zaman; tarayıcı/masaüstü/yaratıcı yalnızca istek ya da geçmiş gerektirirse', () => {
    const base = localToolCategories('kalan işleri sırayla yap', [])
    expect([...base].sort()).toEqual(['agent', 'file', 'git', 'mcp', 'terminal'])
    expect(localToolCategories('bu siteyi tarayıcıda aç', []).has('browser')).toBe(true)
    expect(localToolCategories('logo için görsel üret', []).has('image_generation')).toBe(true)
    // Önceki adımda masaüstü aracı kullanıldıysa "devam et" o araçları kaybetmez
    expect(localToolCategories('kaldığın yerden devam et', ['desktop']).has('desktop')).toBe(true)
  })
})

describe('otomatik pencere: model boyutuna göre', () => {
  it('ağırlıklar kartın çoğunu dolduruyorsa küçük pencere (KV önbelleği taşmasın)', async () => {
    const { localContextSetting: f, setDetectedVram: setV } = await import('../src/main/providers/ollama-native')
    setV(12282)
    expect(f(0, 5.23e9)).toBe(32768) // qwen3:8b
    expect(f(0, 8.02e9)).toBe(16384) // gemma4:12b
    expect(f(0, 8.99e9)).toBe(16384) // qwen2.5-coder:14b (8K'ya inmez: araçlar sığmaz)
    expect(f(0, null)).toBe(32768)
    expect(f(16384, 8.99e9)).toBe(16384) // elle seçilen aynen
    expect(f(0, 36.08e9, 'qwen4:35b-a3b-q4_K_M')).toBe(32768) // MoE: çoğu işlemcide, 32K'da yavaşlamıyor
    expect(f(0, 36.08e9, 'qwen4:35b-a3b')).toBe(32768)
    expect(f(0, 8.99e9, 'qwen2.5-coder:14b')).toBe(16384) // yoğun model: kural aynı
    expect(f(16384, 36.08e9, 'qwen4:35b-a3b')).toBe(16384) // elle seçilen aynen
    setV(8192)
    expect(f(0, 2.5e9)).toBe(16384) // küçük kartta en fazla 16K
    expect(f(0, 36.08e9, 'qwen4:35b-a3b')).toBe(16384) // MoE de küçük kartta en fazla 16K
    setV(0)
  })
})
