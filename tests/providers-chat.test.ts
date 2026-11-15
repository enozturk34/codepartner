import { describe, it, expect, afterEach } from 'vitest'
import { streamChat, readSse } from '../src/main/providers/openai-compatible'
import { probeProvider } from '../src/main/providers/local-providers'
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
