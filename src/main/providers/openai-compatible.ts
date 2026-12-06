// OpenAI uyumlu /chat/completions SSE istemcisi. Tüm sağlayıcılar bunun üzerine kurulur.
import { withSystemBreakpoint } from './prompt-cache'
import { ReasoningLoopGuard } from './reasoning-loop'
import { mt } from '../agent/orchestrator/i18n'
import { streamOllamaNative } from './ollama-native'

export interface WireToolCall {
  id: string
  type: 'function'
  function: { name: string; arguments: string }
}

export type ContentPart = { type: 'text'; text: string } | { type: 'image_url'; image_url: { url: string } }

export type ChatMessageIn =
  | { role: 'system'; content: string | Array<{ type: 'text'; text: string; cache_control?: { type: 'ephemeral' } }> }
  | { role: 'user'; content: string | ContentPart[] }
  | { role: 'assistant'; content: string | null; tool_calls?: WireToolCall[] }
  | { role: 'tool'; tool_call_id: string; content: string }

export type ProviderChatEvent =
  | { type: 'text'; delta: string }
  | { type: 'reasoning'; delta: string }
  | { type: 'tool_call'; id: string; name: string; args: string }
  | {
      type: 'usage'
      promptTokens: number
      completionTokens: number
      /** Sağlayıcının bildirdiği gerçek maliyet (OpenRouter `usage.cost`) */
      costUsd?: number
      /** Önbellekten okunan giriş tokenı (`prompt_tokens_details.cached_tokens`) */
      cachedTokens?: number
      /** Önbelleğe yazılan giriş tokenı (`prompt_tokens_details.cache_write_tokens`) */
      cacheWriteTokens?: number
      /** Akıl yürütme tokenı (`completion_tokens_details.reasoning_tokens`) */
      reasoningTokens?: number
      totalTokens?: number
      /** Yanıt/generation kimliği (OpenRouter `/generation` ile sorgulanabilir) */
      generationId?: string
      /** 2.1: OpenRouter'ın isteği gerçekte yönlendirdiği sağlayıcı (yanıt parçasının `provider` alanı); bildirilmezse yok */
      upstreamProvider?: string
    }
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
  /** Yanıt başına en fazla çıktı token'ı (`max_tokens`); verilmezse gönderilmez */
  maxTokens?: number
  /** Yanıt başlıkları için en fazla bekleme süresi (model yükleme dahil). Akışın toplam süresini SINIRLAMAZ. */
  connectTimeoutMs?: number
  /** Akış başladıktan sonra iki veri parçası arasında en fazla bekleme (kopan/donan akış). Varsayılan 180 sn. */
  idleTimeoutMs?: number
  /** false → streaming desteklemeyen sağlayıcılar için tek parça yanıt (varsayılan true) */
  stream?: boolean
  /** Sağlayıcıya özgü ek gövde alanları (ör. OpenRouter `usage: {include: true}`) */
  extraBody?: Record<string, unknown>
  /** Prompt önbelleği (Aşama 9.3) — yalnızca prompt-cache.ts planının izin verdiği alanlar */
  cache?: { topLevel?: { type: 'ephemeral'; ttl?: '1h' }; systemBreakpoint?: { type: 'ephemeral' }; sessionId?: string }
  /** 2.1: Ollama — verilirse istek /api/chat yerel uç noktasına bu bağlam penceresiyle (num_ctx) gider (ollama-native.ts) */
  ollamaNumCtx?: number
  /** Yanıt/araç çağrısı gelmeden yalnızca düşünme akışı için üst süre (ms; varsayılan 10 dk) */
  thinkLimitMs?: number
}

/** Sağlayıcı hata gövdesinde olası anahtar sızıntısını önlemek için kısaltır ve maskeler */
function safeBody(text: string, apiKey?: string): string {
  let t = text.slice(0, 500)
  if (apiKey) t = t.split(apiKey).join('***')
  return t
}

/** Akış zaman aşımı (bağlantı kurulamadı veya akış koptu). Kullanıcı iptalinden ayırt edilir. */
export class StreamTimeoutError extends Error {
  readonly code = 'STREAM_TIMEOUT'
  constructor(message: string) {
    super(message)
  }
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
interface WireUsage {
  prompt_tokens?: number
  completion_tokens?: number
  total_tokens?: number
  cost?: number
  prompt_tokens_details?: { cached_tokens?: number; cache_write_tokens?: number } | null
  completion_tokens_details?: { reasoning_tokens?: number } | null
  /** Anthropic tarzı alanlar (bazı uyumlu sunucular) */
  cache_read_input_tokens?: number
  cache_creation_input_tokens?: number
}
interface Chunk {
  id?: string
  /** OpenRouter: yanıtı üreten sağlayıcı (ör. "Anthropic", "DeepInfra") */
  provider?: string
  choices?: ChunkChoice[]
  usage?: WireUsage | null
  error?: { message?: string } | string
}

interface FullResponse {
  id?: string
  provider?: string
  choices?: Array<{
    message?: {
      content?: string | null
      reasoning?: string | null
      reasoning_content?: string | null
      tool_calls?: Array<{ id?: string; function?: { name?: string; arguments?: string } }>
    }
    finish_reason?: string | null
  }>
  usage?: Chunk['usage']
  error?: Chunk['error']
}

const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : undefined)

/** Sağlayıcı kullanım nesnesini normalleştirir. Token bildirilmediyse null (tahmin üretilmez). */
export function usageEvent(u: Chunk['usage'], id?: string, upstream?: string): ProviderChatEvent | null {
  if (!u || !(u.prompt_tokens || u.completion_tokens)) return null
  const cached = num(u.prompt_tokens_details?.cached_tokens) ?? num(u.cache_read_input_tokens)
  const write = num(u.prompt_tokens_details?.cache_write_tokens) ?? num(u.cache_creation_input_tokens)
  const reasoning = num(u.completion_tokens_details?.reasoning_tokens)
  const total = num(u.total_tokens)
  const cost = num(u.cost)
  return {
    type: 'usage',
    promptTokens: u.prompt_tokens ?? 0,
    completionTokens: u.completion_tokens ?? 0,
    ...(cost !== undefined ? { costUsd: cost } : {}),
    ...(cached !== undefined ? { cachedTokens: cached } : {}),
    ...(write !== undefined ? { cacheWriteTokens: write } : {}),
    ...(reasoning !== undefined ? { reasoningTokens: reasoning } : {}),
    ...(total !== undefined ? { totalTokens: total } : {}),
    ...(id ? { generationId: id } : {}),
    ...(upstream ? { upstreamProvider: upstream.slice(0, 100) } : {})
  }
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
  if (opts.ollamaNumCtx) {
    yield* streamOllamaNative({ ...opts, numCtx: opts.ollamaNumCtx })
    return
  }
  const headers: Record<string, string> = { 'Content-Type': 'application/json', Accept: 'text/event-stream', ...opts.headers }
  if (opts.apiKey) headers.Authorization = `Bearer ${opts.apiKey}`

  const streaming = opts.stream !== false
  if (!streaming) headers.Accept = 'application/json'
  // Zaman aşımı kendi denetleyicimizle: fetch'e verilen sinyal yanıt GÖVDESİNİ de keser. Önceden 120 sn'lik "bağlantı"
  // zaman aşımı AbortSignal.timeout olarak verildiği için 120 sn'den uzun süren her akış yarıda kesiliyordu (1.0.0 düzeltmesi).
  // Şimdi: başlıklar gelene kadar bağlantı süresi; akış sırasında boşta kalma süresi (her veri parçasında sıfırlanır).
  const connectMs = opts.connectTimeoutMs ?? (streaming ? 120_000 : 600_000)
  const idleMs = opts.idleTimeoutMs ?? 180_000
  const thinkLimitMs = opts.thinkLimitMs ?? 600_000
  const startedAt = Date.now()
  let produced = false
  const loopGuard = new ReasoningLoopGuard()
  const timer = new AbortController()
  let timeoutMsg: string | null = null
  let handle: ReturnType<typeof setTimeout> | null = null
  const arm = (ms: number, msg: string): void => {
    if (handle) clearTimeout(handle)
    handle = setTimeout(() => {
      timeoutMsg = msg
      timer.abort(new StreamTimeoutError(msg))
    }, ms)
  }
  const disarm = (): void => {
    if (handle) clearTimeout(handle)
    handle = null
  }
  const signal = AbortSignal.any([opts.signal, timer.signal])
  const asTimeout = (err: unknown): unknown => (timeoutMsg && !opts.signal.aborted ? new StreamTimeoutError(timeoutMsg) : err)
  let sse: AsyncGenerator<string> | null = null
  arm(connectMs, mt('mm5.prov.connTimeout', { sec: Math.round(connectMs / 1000) }))
  try {
    let res: Response
    try {
      res = await fetch(`${opts.baseUrl}/chat/completions`, {
        method: 'POST',
        headers,
        // Akışsız istekte bağlantı süresi tüm yanıtı kapsar (gövde okunana kadar zamanlayıcı kurulu kalır)
        signal,
        body: JSON.stringify({
          ...opts.extraBody,
          model: opts.model,
          messages: opts.cache?.systemBreakpoint ? withSystemBreakpoint(opts.messages, opts.cache.systemBreakpoint) : opts.messages,
          ...(opts.cache?.topLevel ? { cache_control: opts.cache.topLevel } : {}),
          ...(opts.cache?.sessionId ? { session_id: opts.cache.sessionId } : {}),
          stream: streaming,
          ...(streaming ? { stream_options: { include_usage: true } } : {}),
          ...(opts.tools?.length ? { tools: opts.tools, tool_choice: 'auto' } : {}),
          ...(opts.temperature !== undefined ? { temperature: opts.temperature } : {}),
          ...(opts.maxTokens ? { max_tokens: opts.maxTokens } : {})
        })
      })
    } catch (err) {
      throw asTimeout(err)
    }
    if (streaming) arm(idleMs, mt('mm5.prov.streamTimeout', { sec: Math.round(idleMs / 1000) }))
    if (!res.ok || !res.body) {
      const text = await res.text().catch(() => '')
      // OpenRouter hesap gizlilik ayarı engeli: ham JSON yerine anlaşılır açıklama (yönlendiricinin tanıdığı ifadeler korunur)
      if (/guardrail restrictions and data policy/i.test(text)) {
        const free = /free.model.training/i.test(text)
        throw new ProviderHttpError(
          res.status,
          mt('mm5.prov.privacyBlock') + (free ? mt('mm5.prov.privacyFree') : '') + mt('mm5.prov.privacyFix')
        )
      }
      const hint = res.status === 401 ? mt('mm5.prov.hint401') : res.status === 402 ? mt('mm5.prov.hint402') : res.status === 429 ? (/free-models-per-day|openrouter_free_tier_daily/i.test(text) ? mt('mm5.prov.hint429Daily') : mt('mm5.prov.hint429')) : ''
      // Gövde kısaltılsa da sıfırlanma zamanı korunur (yedek mantığı X-RateLimit-Reset'i buradan okur)
      const reset = res.status === 429 ? (/X-RateLimit-Reset"?\s*[:=]\s*"?(\d{9,16})/i.exec(text)?.[1] ?? res.headers.get('x-ratelimit-reset')) : null
      throw new ProviderHttpError(res.status, `${mt('mm5.prov.httpError', { status: res.status })}${hint}: ${safeBody(text, opts.apiKey)}${reset ? ` [X-RateLimit-Reset=${reset}]` : ''}`)
    }

    if (!streaming) {
      let full: FullResponse
      try {
        full = (await res.json()) as FullResponse
      } catch (err) {
        throw asTimeout(err)
      }
      disarm()
      if (full.error) throw new Error(typeof full.error === 'string' ? full.error : (full.error.message ?? mt('mm5.prov.unknownError')))
      const choice = full.choices?.[0]
      const reasoning = choice?.message?.reasoning ?? choice?.message?.reasoning_content
      if (reasoning) yield { type: 'reasoning', delta: reasoning }
      if (choice?.message?.content) yield { type: 'text', delta: choice.message.content }
      for (const [i, tc] of (choice?.message?.tool_calls ?? []).entries()) {
        if (tc.function?.name) yield { type: 'tool_call', id: tc.id || `call_${i}_${Date.now().toString(36)}`, name: tc.function.name, args: tc.function.arguments || '{}' }
      }
      const u = usageEvent(full.usage, full.id, typeof full.provider === 'string' ? full.provider : undefined)
      if (u) yield u
      yield { type: 'done', finishReason: choice?.finish_reason ?? 'stop' }
      return
    }

    let finishReason = 'stop'
    // Parça parça gelen araç çağrıları index'e göre birleştirilir
    const calls = new Map<number, { id: string; name: string; args: string }>()
    let upstream: string | undefined
    sse = readSse(res.body)
    for (;;) {
      let next: IteratorResult<string>
      try {
        next = await sse.next()
      } catch (err) {
        // Kullanıcı iptali önceki davranışla aynı (hata yukarı iletilir); zaman aşımı: açık StreamTimeoutError
        throw asTimeout(err)
      }
      if (next.done) break
      const data = next.value
      arm(idleMs, mt('mm5.prov.streamTimeout', { sec: Math.round(idleMs / 1000) }))
      if (opts.signal.aborted) break
      if (data === '[DONE]') break
      let chunk: Chunk
      try {
        chunk = JSON.parse(data) as Chunk
      } catch {
        continue
      }
      if (chunk.error) {
        const msg = typeof chunk.error === 'string' ? chunk.error : (chunk.error.message ?? mt('mm5.prov.unknownError'))
        throw new Error(msg)
      }
      const choice = chunk.choices?.[0]
      const reasoning = choice?.delta?.reasoning ?? choice?.delta?.reasoning_content
      if (reasoning) {
        // Yalnızca düşünme metni akarken (yanıt/araç çağrısı yok) boşta kalma sayacı hiç dolmaz; düşünme döngüsüne
        // giren model görevi dakikalarca kilitliyordu. Üst sınır aşılınca akış zaman aşımı olarak kesilir.
        if (!produced && Date.now() - startedAt > thinkLimitMs) throw new StreamTimeoutError(mt('mm5.prov.thinkTimeout', { min: Math.round(thinkLimitMs / 60_000) }))
        if (!produced && loopGuard.push(reasoning)) throw new StreamTimeoutError(mt('mm5.prov.thinkLoop'))
        yield { type: 'reasoning', delta: reasoning }
      }
      if (choice?.delta?.content) {
        produced = true
        yield { type: 'text', delta: choice.delta.content }
      }
      for (const tc of choice?.delta?.tool_calls ?? []) {
        produced = true
        const idx = tc.index ?? calls.size
        const cur = calls.get(idx) ?? { id: '', name: '', args: '' }
        if (tc.id) cur.id = tc.id
        if (tc.function?.name) cur.name += tc.function.name
        if (tc.function?.arguments) cur.args += tc.function.arguments
        calls.set(idx, cur)
      }
      if (choice?.finish_reason) finishReason = choice.finish_reason
      if (typeof chunk.provider === 'string' && chunk.provider) upstream = chunk.provider
      const u = usageEvent(chunk.usage, chunk.id, upstream)
      if (u) yield u
    }
    if (!opts.signal.aborted) {
      for (const [idx, c] of [...calls.entries()].sort((a, b) => a[0] - b[0])) {
        if (!c.name) continue
        yield { type: 'tool_call', id: c.id || `call_${idx}_${Date.now().toString(36)}`, name: c.name, args: c.args || '{}' }
      }
    }
    yield { type: 'done', finishReason: opts.signal.aborted ? 'cancelled' : finishReason }
  } finally {
    disarm()
    // Erken çıkışta (DONE, iptal, hata) okuyucu kilidi bırakılır
    if (sse) void sse.return(undefined).catch(() => {})
  }
}
