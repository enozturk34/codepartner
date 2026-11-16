import { describe, it, expect, afterEach } from 'vitest'
import http from 'node:http'
import { streamChat, readSse } from '../src/main/providers/openai-compatible'
import { probeProvider } from '../src/main/providers/local-providers'
import { isProviderFailure } from '../src/main/agent/routing/fallback'
import { startMockServer, type MockServer } from './mock-llm-server.mts'

let server: MockServer | null = null
afterEach(async () => {
  await server?.close()
  server = null
})

describe('SSE ayrıştırıcı', () => {
  it('parçalı gelen satırları birleştirir', async () => {
    const enc = new TextEncoder()
    const body = new ReadableStream<Uint8Array>({
      start(c) {
        c.enqueue(enc.encode('data: {"a":'))
        c.enqueue(enc.encode('1}\r\n\r\ndata: [DONE]'))
        c.close()
      }
    })
    const out: string[] = []
    for await (const d of readSse(body)) out.push(d)
    expect(out).toEqual(['{"a":1}', '[DONE]'])
  })
})

describe('yerel sağlayıcı keşfi', () => {
  it('Ollama: sürüm, modeller ve API\'den okunan yetenekler; embedding modeli hariç', async () => {
    server = await startMockServer()
    const st = await probeProvider('ollama', server.url, true)
    expect(st.connected).toBe(true)
    expect(st.version).toBe('0.99.0')
    expect(st.models.map((m) => m.id)).toEqual(['gemma4:12b'])
    const g = st.models[0]!
    expect(g.capabilities).toMatchObject({ tools: 'yes', vision: 'yes', reasoning: 'no', contextLength: 131072 })
    expect(g.quantization).toBe('Q4_K_M')
  })

  it('LM Studio: /v1/models + /api/v0 zengin bilgi', async () => {
    server = await startMockServer()
    const st = await probeProvider('lmstudio', `${server.url}/v1`, true)
    expect(st.connected).toBe(true)
    expect(st.models).toHaveLength(1)
    expect(st.models[0]).toMatchObject({ id: 'qwen3-coder-30b', capabilities: { tools: 'yes', vision: 'no', contextLength: 262144 } })
  })

  it('servis yoksa anlaşılır hata döner, model uydurmaz', async () => {
    const st = await probeProvider('ollama', 'http://127.0.0.1:1', true)
    expect(st.connected).toBe(false)
    expect(st.models).toEqual([])
    expect(st.error).toMatch(/ulaşılamadı/)
  })

  it('devre dışı sağlayıcıya istek atmaz', async () => {
    server = await startMockServer()
    const st = await probeProvider('ollama', server.url, false)
    expect(st.connected).toBe(false)
    expect(server.requests).toHaveLength(0)
  })
})

describe('streaming sohbet', () => {
  it('metin, düşünce ve kullanım olaylarını akıtır', async () => {
    server = await startMockServer({ reasoning: ['hmm'], chunks: ['A', 'B', 'C'] })
    const events = []
    for await (const ev of streamChat({ baseUrl: `${server.url}/v1`, model: 'm', messages: [{ role: 'user', content: 'x' }], signal: new AbortController().signal })) {
      events.push(ev)
    }
    expect(events).toEqual([
      { type: 'reasoning', delta: 'hmm' },
      { type: 'text', delta: 'A' },
      { type: 'text', delta: 'B' },
      { type: 'text', delta: 'C' },
      { type: 'usage', promptTokens: 12, completionTokens: 5 },
      { type: 'done', finishReason: 'stop' }
    ])
    const req = server.requests.find((r) => r.url === '/v1/chat/completions')
    expect(req?.body).toMatchObject({ model: 'm', stream: true })
  })

  it('parça parça gelen tool_calls deltalarını birleştirir ve araç tanımlarını gönderir', async () => {
    server = await startMockServer({
      script: [{ text: 'Bakıyorum.', toolCalls: [{ name: 'read_file', args: { path: 'src/index.ts' } }, { name: 'git_status', args: {} }] }]
    })
    const tools = [{ type: 'function', function: { name: 'read_file', description: 'x', parameters: { type: 'object' } } }]
    const events = []
    for await (const ev of streamChat({ baseUrl: `${server.url}/v1`, model: 'm', messages: [{ role: 'user', content: 'x' }], tools, signal: new AbortController().signal })) {
      events.push(ev)
    }
    expect(events.filter((e) => e.type === 'tool_call')).toEqual([
      { type: 'tool_call', id: 'call_0_0', name: 'read_file', args: '{"path":"src/index.ts"}' },
      { type: 'tool_call', id: 'call_0_1', name: 'git_status', args: '{}' }
    ])
    expect(events.at(-1)).toEqual({ type: 'done', finishReason: 'tool_calls' })
    expect(server.requests[0]!.body).toMatchObject({ tools, tool_choice: 'auto' })
  })
})

// 1.0.0: bağlantı zaman aşımı akışın toplam süresini sınırlamamalı; kopan akış boşta kalma süresiyle algılanmalı.
// Önceden fetch'e AbortSignal.timeout(120 sn) verildiği için 120 sn'den uzun her akış yarıda kesiliyordu.
describe('akış zaman aşımları (gerçek HTTP sunucusu)', () => {
  const servers: import('node:http').Server[] = []
  afterEach(() => {
    for (const s of servers.splice(0)) s.close()
  })
  async function serve(handler: (res: import('node:http').ServerResponse) => void): Promise<string> {
    const srv = http.createServer((_q, r) => handler(r))
    servers.push(srv)
    await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r))
    return `http://127.0.0.1:${(srv.address() as { port: number }).port}`
  }
  const chunk = (t: string): string => `data: ${JSON.stringify({ choices: [{ delta: { content: t } }] })}\n\n`
  const run = async (baseUrl: string, o: { connectTimeoutMs?: number; idleTimeoutMs?: number; signal?: AbortSignal }) => {
    let text = ''
    let err: unknown = null
    let finish: string | null = null
    try {
      for await (const e of streamChat({ baseUrl, model: 'm', messages: [{ role: 'user', content: 'x' }], signal: o.signal ?? new AbortController().signal, connectTimeoutMs: o.connectTimeoutMs, idleTimeoutMs: o.idleTimeoutMs })) {
        if (e.type === 'text') text += e.delta
        if (e.type === 'done') finish = e.finishReason
      }
    } catch (e) {
      err = e
    }
    return { text, err, finish }
  }

  it('bağlantı süresinden uzun süren ama veri akan yanıt sonuna kadar okunur', async () => {
    const url = await serve((r) => {
      r.writeHead(200, { 'Content-Type': 'text/event-stream' })
      let i = 0
      const t = setInterval(() => {
        r.write(chunk('x'))
        if (++i === 10) {
          clearInterval(t)
          r.end('data: [DONE]\n\n')
        }
      }, 120)
    })
    const o = await run(url, { connectTimeoutMs: 400, idleTimeoutMs: 1000 })
    expect(o.err).toBeNull()
    expect(o.text).toBe('xxxxxxxxxx')
    expect(o.finish).toBe('stop')
  })

  it('kopan (veri gelmeyen) akış boşta kalma süresinde açık hatayla biter', async () => {
    const url = await serve((r) => {
      r.writeHead(200, { 'Content-Type': 'text/event-stream' })
      r.write(chunk('a'))
    })
    const t0 = Date.now()
    const o = await run(url, { connectTimeoutMs: 5000, idleTimeoutMs: 300 })
    expect(o.text).toBe('a')
    expect((o.err as { code?: string })?.code).toBe('STREAM_TIMEOUT')
    expect(String((o.err as Error).message)).toMatch(/Akış koptu/)
    // Yönlendirici bunu sağlayıcı hatası sayar (kurallı yedeğe geçiş mümkün)
    expect(isProviderFailure((o.err as Error).message)).toBe(true)
    expect(Date.now() - t0).toBeLessThan(3000)
  })

  it('başlık hiç gelmezse bağlantı zaman aşımı', async () => {
    const url = await serve(() => {})
    const o = await run(url, { connectTimeoutMs: 300 })
    expect((o.err as { code?: string })?.code).toBe('STREAM_TIMEOUT')
    expect(String((o.err as Error).message)).toMatch(/bağlantı zaman aşımı/)
    expect(isProviderFailure((o.err as Error).message)).toBe(true)
  })

  it('kullanıcı iptali zaman aşımı sayılmaz', async () => {
    const url = await serve((r) => {
      r.writeHead(200, { 'Content-Type': 'text/event-stream' })
      r.write(chunk('a'))
    })
    const ac = new AbortController()
    setTimeout(() => ac.abort(), 150)
    const o = await run(url, { idleTimeoutMs: 5000, signal: ac.signal })
    expect((o.err as { code?: string } | null)?.code).not.toBe('STREAM_TIMEOUT')
    expect(ac.signal.aborted).toBe(true)
  })
})
