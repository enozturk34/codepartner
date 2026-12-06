// Testler için OpenAI uyumlu + Ollama/LM Studio benzeri sahte yerel sunucu.
import http from 'node:http'
import type { AddressInfo } from 'node:net'

export interface MockServer {
  url: string
  requests: Array<{ method: string; url: string; body: unknown; auth?: string }>
  close(): Promise<void>
}

export interface ScriptedTurn {
  text?: string
  toolCalls?: Array<{ name: string; args: unknown }>
  /** Akış yerine HTTP hatası döndür (ör. 429 kota senaryosu) */
  httpError?: { status: number; body: unknown }
}

export interface MockOptions {
  /** chat/completions için akıtılacak parçalar */
  chunks?: string[]
  reasoning?: string[]
  delayMs?: number
  failChat?: boolean
  /** Her chat isteğinde sıradaki tur oynatılır (araç çağrılı senaryolar). Bitince son tur tekrarlanır. */
  script?: Array<ScriptedTurn | ((body: { messages?: Array<{ role: string; content: unknown }> }) => ScriptedTurn)>
  /** OpenRouter benzeri uç noktalar için geçerli API anahtarı (/api/v1/key, /api/v1/chat/completions) */
  openRouterKey?: string
  /** İsteğe göre yanıt (ör. orchestrator planlayıcı/alt ajan istemleri); null → betikteki sıradaki tur. Betik sırasını tüketmez. */
  route?: (body: { messages?: Array<{ role: string; content: unknown }> }) => ScriptedTurn | null
  /** Aşama 10.6: /api/v1/models/{id}/endpoints yanıtı (model kimliği → uç nokta fiyatları). Verilmezse katalog fiyatı tek uç nokta olarak döner. */
  orEndpoints?: Record<string, Array<Record<string, string>>>
  /** Aşama 10.6: /api/v1/models yanıtına eklenecek modeller (Free Mode senaryoları) */
  extraOrModels?: Array<Record<string, unknown>>
}

/** OpenRouter /models yanıtının küçük ama gerçekçi bir kopyası */
export const OR_MODELS = [
  {
    id: 'google/gemma-4-31b-it',
    name: 'Google: Gemma 4 31B',
    context_length: 262144,
    pricing: { prompt: '0.0000002', completion: '0.0000004', input_cache_read: '0.00000002' },
    architecture: { input_modalities: ['text', 'image'] },
    supported_parameters: ['tools', 'tool_choice', 'temperature'],
    top_provider: { max_completion_tokens: 8192 }
  },
  {
    id: 'google/gemma-4-31b-it:free',
    name: 'Google: Gemma 4 31B (free)',
    context_length: 262144,
    pricing: { prompt: '0', completion: '0' },
    architecture: { input_modalities: ['text'] },
    supported_parameters: ['temperature']
  },
  { id: 'openrouter/free', name: 'Free Models Router', context_length: 200000, pricing: { prompt: '0', completion: '0' }, architecture: { input_modalities: ['text', 'image'] }, supported_parameters: ['tools', 'reasoning'] },
  { id: 'openrouter/auto', name: 'Auto Router', context_length: 2000000, pricing: { prompt: '-1', completion: '-1' }, supported_parameters: ['tools'] }
]

export async function startMockServer(opts: MockOptions = {}): Promise<MockServer> {
  const requests: MockServer['requests'] = []
  let chatCount = 0
  let routedCount = 0
  // Aşama 10.1 model yöneticisi: indirilen ve bellekte yüklü sahte Ollama modelleri
  const pulled = new Set<string>()
  const loaded = new Set<string>()
  const server = http.createServer((req, res) => {
    let raw = ''
    req.on('data', (c) => (raw += c))
    req.on('end', async () => {
      let body: unknown = null
      try {
        body = raw ? JSON.parse(raw) : null
      } catch {
        body = raw
      }
      const auth = typeof req.headers.authorization === 'string' ? req.headers.authorization : undefined
      requests.push({ method: req.method ?? '', url: req.url ?? '', body, auth })
      if (process.env.CP_MOCK_DEBUG && /chat/.test(req.url ?? '')) {
        const bb = (body ?? {}) as { stream?: boolean; messages?: Array<{ role: string; content: unknown }>; tools?: Array<{ function: { name: string } }> }
        const lu = [...(bb.messages ?? [])].reverse().find((m) => m.role === 'user')
        console.error(`[mock] ${req.url} stream=${bb.stream} chat#=${chatCount} tools=${bb.tools?.length ?? 0} user=${JSON.stringify(lu?.content ?? '').slice(0, 80)}`)
      }
      const json = (code: number, obj: unknown): void => {
        res.writeHead(code, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify(obj))
      }
      // OpenRouter benzeri uç noktalar
      if (req.url === '/api/v1/models') return json(200, { data: [...OR_MODELS, ...(opts.extraOrModels ?? [])] })
      const ep = /^\/api\/v1\/models\/(.+)\/endpoints$/.exec(req.url ?? '')
      if (ep) {
        const id = decodeURIComponent(ep[1]!)
        const m = [...OR_MODELS, ...(opts.extraOrModels ?? [])].find((x) => (x as { id: string }).id === id) as { id: string; pricing?: Record<string, string> } | undefined
        if (!m) return json(404, { error: { message: 'Model not found' } })
        const list = opts.orEndpoints?.[id] ?? [m.pricing ?? {}]
        return json(200, { data: { id, endpoints: list.map((pricing, i) => ({ name: `ep-${i}`, provider_name: `Sağlayıcı ${i}`, pricing, status: 0 })) } })
      }
      if (req.url === '/api/v1/key') {
        if (auth !== `Bearer ${opts.openRouterKey}`) return json(401, { error: { message: 'No auth credentials found' } })
        return json(200, { data: { label: 'sk-or-v1-abc...xyz', usage: 0.0123, usage_daily: 0.0021, usage_weekly: 0.0045, usage_monthly: 0.0123, limit: 10, limit_remaining: 9.9877, limit_reset: 'monthly', is_free_tier: false } })
      }
      if (req.url === '/api/v1/credits') {
        if (auth !== `Bearer ${opts.openRouterKey}`) return json(401, { error: { message: 'No auth credentials found' } })
        return json(200, { data: { total_credits: 25, total_usage: 4.75 } })
      }
      const isOr = req.url === '/api/v1/chat/completions'
      if (isOr && auth !== `Bearer ${opts.openRouterKey}`) return json(401, { error: { message: 'User not found.' } })
      const b = (body ?? {}) as { stream?: boolean; usage?: { include?: boolean } }
      if ((isOr || req.url === '/v1/chat/completions') && b.stream === false) {
        return json(200, {
          choices: [{ message: { content: (opts.chunks ?? ['Akışsız yanıt']).join('') }, finish_reason: 'stop' }],
          usage: { prompt_tokens: 7, completion_tokens: 3 }
        })
      }
      switch (isOr ? '/v1/chat/completions' : req.url) {
        case '/api/version':
          return json(200, { version: '0.99.0' })
        case '/api/tags':
          return json(200, {
            models: [
              { name: 'gemma4:12b', model: 'gemma4:12b', size: 8_100_000_000, details: { family: 'gemma4', parameter_size: '12B', quantization_level: 'Q4_K_M' } },
              { name: 'nomic-embed-text:latest', model: 'nomic-embed-text:latest', size: 274_000_000, details: { family: 'nomic-bert' } },
              ...[...pulled].map((n) => ({ name: n, model: n, size: 3_000_000_000, details: { family: 'gemma4', parameter_size: '4B', quantization_level: 'Q4_K_M' } }))
            ]
          })
        case '/api/ps':
          return json(200, { models: [...loaded].map((n) => ({ name: n, model: n, size: 8_100_000_000, size_vram: 8_100_000_000, context_length: 32768 })) })
        case '/api/generate': {
          const g = (body ?? {}) as { model?: string; keep_alive?: string | number }
          if (!g.model) return json(400, { error: 'model gerekli' })
          if (g.keep_alive === 0) loaded.delete(g.model)
          else loaded.add(g.model)
          return json(200, { model: g.model, done: true, done_reason: g.keep_alive === 0 ? 'unload' : 'load' })
        }
        case '/api/delete': {
          const d = (body ?? {}) as { model?: string }
          if (!d.model || !pulled.delete(d.model)) return json(404, { error: `model '${d.model}' not found` })
          return json(200, {})
        }
        case '/api/pull': {
          const name = (body as { model?: string })?.model ?? ''
          res.writeHead(200, { 'Content-Type': 'application/x-ndjson' })
          for (const [i, done] of [[0, 0], [1, 1_500_000_000], [2, 3_000_000_000]] as const) {
            res.write(JSON.stringify(i === 0 ? { status: 'pulling manifest' } : { status: 'pulling 9f1a', digest: 'sha256:9f1a', total: 3_000_000_000, completed: done }) + '\n')
            await new Promise((r) => setTimeout(r, 150))
          }
          pulled.add(name)
          res.end(JSON.stringify({ status: 'success' }) + '\n')
          return
        }
        case '/api/show': {
          const name = (body as { model?: string })?.model
          if (name?.startsWith('gemma4')) {
            return json(200, { capabilities: ['completion', 'tools', 'vision'], model_info: { 'gemma4.context_length': 131072 } })
          }
          return json(200, { capabilities: ['embedding'], model_info: {} })
        }
        case '/v1/models':
          return json(200, { data: [{ id: 'qwen3-coder-30b' }, { id: 'text-embedding-nomic' }] })
        case '/api/v0/models':
          return json(200, {
            data: [
              { id: 'qwen3-coder-30b', type: 'llm', arch: 'qwen3moe', quantization: 'Q4_K_M', max_context_length: 262144, capabilities: ['tool_use'] },
              { id: 'text-embedding-nomic', type: 'embeddings' }
            ]
          })
        // 2.1: Ollama yerel sohbet uç noktası (num_ctx ile; ollama-native.ts) — aynı senaryo NDJSON olarak akıtılır
        case '/api/chat': {
          if (opts.failChat) return json(500, { error: 'model yüklenemedi' })
          const routed = opts.route?.(b as { messages?: Array<{ role: string; content: unknown }> }) ?? null
          if (routed?.httpError) return json(routed.httpError.status, routed.httpError.body)
          // Akışsız istek (başlık üretimi vb.) senaryoyu tüketmez — /v1 davranışıyla aynı
          if (b.stream === false) return json(200, { message: { role: 'assistant', content: (opts.chunks ?? ['Akışsız yanıt']).join('') }, done: true, done_reason: 'stop', prompt_eval_count: 7, eval_count: 3 })
          res.writeHead(200, { 'Content-Type': 'application/x-ndjson' })
          const line = (o: unknown): boolean => res.write(JSON.stringify(o) + '\n')
          if (routed || opts.script) {
            const idx = routed ? 10_000 + routedCount++ : Math.min(chatCount++, opts.script!.length - 1)
            const entry = routed ?? opts.script![idx]!
            const turn = typeof entry === 'function' ? entry(b as { messages?: Array<{ role: string; content: unknown }> }) : entry
            if (turn.text) {
              const mid = Math.ceil(turn.text.length / 2)
              for (const part of [turn.text.slice(0, mid), turn.text.slice(mid)]) {
                line({ message: { role: 'assistant', content: part }, done: false })
                if (opts.delayMs) await new Promise((r) => setTimeout(r, opts.delayMs))
              }
            }
            if (turn.toolCalls?.length) line({ message: { role: 'assistant', content: '', tool_calls: turn.toolCalls.map((tc) => ({ function: { name: tc.name, arguments: tc.args } })) }, done: false })
            line({ message: { role: 'assistant', content: '' }, done: true, done_reason: 'stop', prompt_eval_count: 100, eval_count: 20 })
            return res.end()
          }
          for (const r of opts.reasoning ?? []) line({ message: { role: 'assistant', content: '', thinking: r }, done: false })
          for (const c of opts.chunks ?? ['Merhaba', ', dünya!']) {
            if (res.destroyed) return
            line({ message: { role: 'assistant', content: c }, done: false })
            if (opts.delayMs) await new Promise((r) => setTimeout(r, opts.delayMs))
          }
          line({ message: { role: 'assistant', content: '' }, done: true, done_reason: 'stop', prompt_eval_count: 12, eval_count: 5 })
          return res.end()
        }
        case '/v1/chat/completions': {
          if (opts.failChat) return json(500, { error: { message: 'model yüklenemedi' } })
          const routed = opts.route?.(b as { messages?: Array<{ role: string; content: unknown }> }) ?? null
          if (routed?.httpError) return json(routed.httpError.status, routed.httpError.body)
          res.writeHead(200, { 'Content-Type': 'text/event-stream' })
          const send = (o: unknown): boolean => res.write(`data: ${JSON.stringify(o)}\n\n`)
          if (routed || opts.script) {
            const idx = routed ? 10_000 + routedCount++ : Math.min(chatCount++, opts.script!.length - 1)
            const entry = routed ?? opts.script![idx]!
            const turn = typeof entry === 'function' ? entry(b as { messages?: Array<{ role: string; content: unknown }> }) : entry
            if (turn.text) {
              // Metni iki parçada akıt (streaming'i sınamak için)
              const mid = Math.ceil(turn.text.length / 2)
              for (const part of [turn.text.slice(0, mid), turn.text.slice(mid)]) {
                send({ choices: [{ delta: { content: part } }] })
                if (opts.delayMs) await new Promise((r) => setTimeout(r, opts.delayMs))
              }
            }
            ;(turn.toolCalls ?? []).forEach((tc, i) => {
              const args = JSON.stringify(tc.args)
              // Argümanları parçalı gönder: istemcinin birleştirmesini sınar
              send({ choices: [{ delta: { tool_calls: [{ index: i, id: `call_${idx}_${i}`, type: 'function', function: { name: tc.name, arguments: args.slice(0, 5) } }] } }] })
              send({ choices: [{ delta: { tool_calls: [{ index: i, function: { arguments: args.slice(5) } }] } }] })
            })
            send({ choices: [{ delta: {}, finish_reason: turn.toolCalls?.length ? 'tool_calls' : 'stop' }] })
            if (b.usage?.include) send({ choices: [], usage: { prompt_tokens: 100, completion_tokens: 20, cost: 0.0031 } })
            res.write('data: [DONE]\n\n')
            return res.end()
          }
          for (const r of opts.reasoning ?? []) send({ choices: [{ delta: { reasoning: r } }] })
          for (const c of opts.chunks ?? ['Merhaba', ', dünya!']) {
            if (res.destroyed) return
            send({ choices: [{ delta: { content: c } }] })
            if (opts.delayMs) await new Promise((r) => setTimeout(r, opts.delayMs))
          }
          send({ choices: [{ delta: {}, finish_reason: 'stop' }] })
          send({ choices: [], usage: { prompt_tokens: 12, completion_tokens: 5, ...(b.usage?.include ? { cost: 0.00042 } : {}) } })
          res.write('data: [DONE]\n\n')
          return res.end()
        }
        default:
          return json(404, { error: 'not found' })
      }
    })
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  const { port } = server.address() as AddressInfo
  return {
    url: `http://127.0.0.1:${port}`,
    requests,
    close: () =>
      new Promise((r) => {
        server.closeAllConnections()
        server.close(() => r())
      })
  }
}
