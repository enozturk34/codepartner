// Testler için OpenAI uyumlu + Ollama/LM Studio benzeri sahte yerel sunucu.
import http from 'node:http'
import type { AddressInfo } from 'node:net'

export interface MockServer {
  url: string
  requests: Array<{ method: string; url: string; body: unknown }>
  close(): Promise<void>
}

export interface ScriptedTurn {
  text?: string
  toolCalls?: Array<{ name: string; args: unknown }>
}

export interface MockOptions {
  /** chat/completions için akıtılacak parçalar */
  chunks?: string[]
  reasoning?: string[]
  delayMs?: number
  failChat?: boolean
  /** Her chat isteğinde sıradaki tur oynatılır (araç çağrılı senaryolar). Bitince son tur tekrarlanır. */
  script?: ScriptedTurn[]
}

export async function startMockServer(opts: MockOptions = {}): Promise<MockServer> {
  const requests: MockServer['requests'] = []
  let chatCount = 0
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
      requests.push({ method: req.method ?? '', url: req.url ?? '', body })
      const json = (code: number, obj: unknown): void => {
        res.writeHead(code, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify(obj))
      }
      switch (req.url) {
        case '/api/version':
          return json(200, { version: '0.99.0' })
        case '/api/tags':
          return json(200, {
            models: [
              { name: 'gemma4:12b', model: 'gemma4:12b', size: 8_100_000_000, details: { family: 'gemma4', parameter_size: '12B', quantization_level: 'Q4_K_M' } },
              { name: 'nomic-embed-text:latest', model: 'nomic-embed-text:latest', size: 274_000_000, details: { family: 'nomic-bert' } }
            ]
          })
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
        case '/v1/chat/completions': {
          if (opts.failChat) return json(500, { error: { message: 'model yüklenemedi' } })
          res.writeHead(200, { 'Content-Type': 'text/event-stream' })
          const send = (o: unknown): boolean => res.write(`data: ${JSON.stringify(o)}\n\n`)
          if (opts.script) {
            const idx = Math.min(chatCount++, opts.script.length - 1)
            const turn = opts.script[idx]!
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
          send({ choices: [], usage: { prompt_tokens: 12, completion_tokens: 5 } })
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
