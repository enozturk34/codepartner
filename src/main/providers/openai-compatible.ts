// OpenAI uyumlu /chat/completions SSE istemcisi. Tüm sağlayıcılar bunun üzerine kurulur.

export interface WireToolCall {
  id: string
  type: 'function'
  function: { name: string; arguments: string }
}

export type ChatMessageIn =
  | { role: 'system' | 'user'; content: string }
  | { role: 'assistant'; content: string | null; tool_calls?: WireToolCall[] }
  | { role: 'tool'; tool_call_id: string; content: string }

export type ProviderChatEvent =
  | { type: 'text'; delta: string }
  | { type: 'reasoning'; delta: string }
  | { type: 'tool_call'; id: string; name: string; args: string }
  | { type: 'usage'; promptTokens: number; completionTokens: number }
  | { type: 'done'; finishReason: string }

export interface StreamChatOptions {
  baseUrl: string
  model: string
  messages: ChatMessageIn[]
  /** OpenAI biçimli araç tanımları (native tool calling) */
  tools?: unknown[]
  signal: AbortSignal
  apiKey?: string
  headers?: Record<string, string>
  temperature?: number
  /** İlk bayt için en fazla bekleme süresi (model yükleme dahil) */
  connectTimeoutMs?: number
}

export class ProviderHttpError extends Error {
  constructor(
    readonly status: number,
    message: string
  ) {
    super(message)
  }
}

export async function fetchJson<T>(url: string, init: RequestInit & { timeoutMs?: number } = {}): Promise<T> {
  const { timeoutMs = 5000, signal, ...rest } = init
  const signals = [AbortSignal.timeout(timeoutMs)]
  if (signal) signals.push(signal)
  const res = await fetch(url, { ...rest, signal: AbortSignal.any(signals) })
  if (!res.ok) {
    const body = await res.text().catch(() => '')
    throw new ProviderHttpError(res.status, `HTTP ${res.status}: ${body.slice(0, 300)}`)
  }
  return (await res.json()) as T
}

interface ChunkChoice {
  delta?: {
    content?: string | null
    reasoning?: string | null
    reasoning_content?: string | null
    tool_calls?: Array<{ index?: number; id?: string; function?: { name?: string; arguments?: string } }>
  }
  finish_reason?: string | null
}
interface Chunk {
  choices?: ChunkChoice[]
  usage?: { prompt_tokens?: number; completion_tokens?: number } | null
  error?: { message?: string } | string
}

/** SSE gövdesini satır satır ayrıştırıp `data:` yüklerini döndürür. */
export async function* readSse(body: ReadableStream<Uint8Array>): AsyncGenerator<string> {
  const reader = body.getReader()
  const decoder = new TextDecoder()
  let buf = ''
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      buf += decoder.decode(value, { stream: true })
      let idx: number
      while ((idx = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, idx).replace(/\r$/, '')
        buf = buf.slice(idx + 1)
        if (line.startsWith('data:')) yield line.slice(5).trimStart()
      }
    }
    const tail = buf.trim()
    if (tail.startsWith('data:')) yield tail.slice(5).trimStart()
  } finally {
    reader.releaseLock()
  }
}

export async function* streamChat(opts: StreamChatOptions): AsyncGenerator<ProviderChatEvent> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json', Accept: 'text/event-stream', ...opts.headers }
  if (opts.apiKey) headers.Authorization = `Bearer ${opts.apiKey}`

  const connectTimeout = AbortSignal.timeout(opts.connectTimeoutMs ?? 120_000)
  const connectSignal = AbortSignal.any([opts.signal, connectTimeout])
  const res = await fetch(`${opts.baseUrl}/chat/completions`, {
    method: 'POST',
    headers,
    signal: connectSignal,
    body: JSON.stringify({
      model: opts.model,
      messages: opts.messages,
      stream: true,
      stream_options: { include_usage: true },
      ...(opts.tools?.length ? { tools: opts.tools, tool_choice: 'auto' } : {}),
      ...(opts.temperature !== undefined ? { temperature: opts.temperature } : {})
    })
  })
  if (!res.ok || !res.body) {
    const text = await res.text().catch(() => '')
    throw new ProviderHttpError(res.status, `Sağlayıcı hatası (HTTP ${res.status}): ${text.slice(0, 500)}`)
  }

  let finishReason = 'stop'
  // Parça parça gelen araç çağrıları index'e göre birleştirilir
  const calls = new Map<number, { id: string; name: string; args: string }>()
  for await (const data of readSse(res.body)) {
    if (opts.signal.aborted) break
    if (data === '[DONE]') break
    let chunk: Chunk
    try {
      chunk = JSON.parse(data) as Chunk
    } catch {
      continue
    }
    if (chunk.error) {
      const msg = typeof chunk.error === 'string' ? chunk.error : (chunk.error.message ?? 'Bilinmeyen sağlayıcı hatası')
      throw new Error(msg)
    }
    const choice = chunk.choices?.[0]
    const reasoning = choice?.delta?.reasoning ?? choice?.delta?.reasoning_content
    if (reasoning) yield { type: 'reasoning', delta: reasoning }
    if (choice?.delta?.content) yield { type: 'text', delta: choice.delta.content }
    for (const tc of choice?.delta?.tool_calls ?? []) {
      const idx = tc.index ?? calls.size
      const cur = calls.get(idx) ?? { id: '', name: '', args: '' }
      if (tc.id) cur.id = tc.id
      if (tc.function?.name) cur.name += tc.function.name
      if (tc.function?.arguments) cur.args += tc.function.arguments
      calls.set(idx, cur)
    }
    if (choice?.finish_reason) finishReason = choice.finish_reason
    if (chunk.usage && (chunk.usage.prompt_tokens || chunk.usage.completion_tokens)) {
      yield {
        type: 'usage',
        promptTokens: chunk.usage.prompt_tokens ?? 0,
        completionTokens: chunk.usage.completion_tokens ?? 0
      }
    }
  }
  if (!opts.signal.aborted) {
    for (const [idx, c] of [...calls.entries()].sort((a, b) => a[0] - b[0])) {
      if (!c.name) continue
      yield { type: 'tool_call', id: c.id || `call_${idx}_${Date.now().toString(36)}`, name: c.name, args: c.args || '{}' }
    }
  }
  yield { type: 'done', finishReason: opts.signal.aborted ? 'cancelled' : finishReason }
}
