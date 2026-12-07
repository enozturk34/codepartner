// 2.1: Ollama'nın kendi /api/chat uç noktası. OpenAI uyumlu /v1 yolu `num_ctx` ayarını yok sayar ve modeli Ollama'nın
// varsayılan (çoğu ekran kartında 4096 token) penceresiyle çalıştırır; uzun sohbet o zaman SESSİZCE baştan kesilir ve model
// görevi, talimatları ve önceki konuşmayı göremez. Burada pencere (`options.num_ctx`) açıkça istenir.
// Olay biçimi streamChat ile aynıdır (ProviderChatEvent), ajan döngüsü farkı görmez.
import { ReasoningLoopGuard } from './reasoning-loop'
import { noTimeoutFetch } from './local-fetch'
import { mt } from '../agent/orchestrator/i18n'
import type { ChatMessageIn, ProviderChatEvent, StreamChatOptions } from './openai-compatible'

// Uygulama açılışındaki yerleşik fetch; sonradan değiştirildiyse (test taklidi) değiştirilmiş olana uyulur
const builtinFetch = globalThis.fetch
import { ProviderHttpError, StreamTimeoutError } from './openai-compatible'

/**
 * Otomatik bağlam penceresi (num_ctx). 16K'da sistem talimatı + araç tanımları (~10K token) sohbete çok az yer bırakır;
 * ≥ 11 GB ekran kartında 32K kullanılır (RTX 4070 Ti 12 GB + gemma4:12b ölçümü: 16K ve 32K'da ~10,2 GB, tamamı GPU'da).
 * Daha küçük kartta 16K. Ayarlar'dan elle değiştirilebilir (agent.localContext).
 */
export const LOCAL_AUTO_CONTEXT = 16_384
export const LOCAL_AUTO_CONTEXT_LARGE = 32_768
let detectedVramMB = 0
/** Uygulama açılışında okunan en büyük ekran kartı belleği (nvidia-smi) */
export function setDetectedVram(mb: number): void {
  detectedVramMB = Number.isFinite(mb) && mb > 0 ? mb : 0
}
/**
 * Ayardaki değer (0 = otomatik) → istenecek num_ctx. Otomatikte model ağırlıklarının ekran kartı belleğine oranına bakılır:
 * pencere büyüdükçe KV önbelleği büyür; ağırlıklar kartın çoğunu dolduruyorsa büyük pencere modeli işlemciye taşırır
 * (ör. qwen2.5-coder:14b ~9 GB, 12 GB kartta 32K'da taşar, çok yavaşlar). Boyut bilinmiyorsa yalnızca karta bakılır.
 *   ağırlık ≤ %55 kart → 32K, daha büyük → 16K (8K'da sistem talimatı + araçlar sığmaz) · kart < 11 GB ise en fazla 16K
 * MoE modeller (adında "-a3b" gibi etkin parametre eki) zaten çoğunlukla işlemcide çalışır; pencere büyüdükçe yavaşlamaz:
 * qwen4:35b-a3b ölçümü (12 GB kart): 16K ve 32K'da 43 tok/s, RAM farkı 0,2 GB → kart ≥ 11 GB ise 32K.
 */
export function isMoeModelName(id?: string | null): boolean {
  return !!id && /[-_:]a\d+(?:\.\d+)?b(?:$|[-_:])/i.test(id)
}
export function localContextSetting(v: number, sizeBytes?: number | null, modelId?: string | null): number {
  if (v > 0) return v
  const max = detectedVramMB >= 11_000 ? LOCAL_AUTO_CONTEXT_LARGE : LOCAL_AUTO_CONTEXT
  if (!sizeBytes || !detectedVramMB || isMoeModelName(modelId)) return max
  const ratio = sizeBytes / 1_048_576 / detectedVramMB
  const byModel = ratio <= 0.55 ? LOCAL_AUTO_CONTEXT_LARGE : LOCAL_AUTO_CONTEXT
  return Math.min(max, byModel)
}

interface NativeMessage {
  role: string
  content: string
  images?: string[]
  tool_calls?: Array<{ function: { name: string; arguments: Record<string, unknown> } }>
  tool_name?: string
}

interface NativeChunk {
  message?: { content?: string; thinking?: string; tool_calls?: Array<{ function?: { name?: string; arguments?: unknown } }> }
  done?: boolean
  done_reason?: string
  prompt_eval_count?: number
  eval_count?: number
  error?: string
}

const parseArgs = (s: string): Record<string, unknown> => {
  try {
    const v = JSON.parse(s || '{}') as unknown
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {}
  } catch {
    return {}
  }
}

/** OpenAI biçimli mesajlar → Ollama yerel biçimi (resimler base64 dizisi, araç argümanları nesne) */
export function toNativeMessages(messages: ChatMessageIn[]): NativeMessage[] {
  const names = new Map<string, string>()
  return messages.map((m): NativeMessage => {
    if (m.role === 'system') return { role: 'system', content: typeof m.content === 'string' ? m.content : m.content.map((p) => p.text).join('') }
    if (m.role === 'user') {
      if (typeof m.content === 'string') return { role: 'user', content: m.content }
      const images = m.content.flatMap((p) => (p.type === 'image_url' ? [p.image_url.url.replace(/^data:[^,]*,/, '')] : []))
      return { role: 'user', content: m.content.flatMap((p) => (p.type === 'text' ? [p.text] : [])).join('\n'), ...(images.length ? { images } : {}) }
    }
    if (m.role === 'assistant') {
      for (const c of m.tool_calls ?? []) names.set(c.id, c.function.name)
      return {
        role: 'assistant',
        content: m.content ?? '',
        ...(m.tool_calls?.length ? { tool_calls: m.tool_calls.map((c) => ({ function: { name: c.function.name, arguments: parseArgs(c.function.arguments) } })) } : {})
      }
    }
    const name = names.get(m.tool_call_id)
    return { role: 'tool', content: m.content, ...(name ? { tool_name: name } : {}) }
  })
}

/** Akıl yürütme eforu (OpenAI `reasoning_effort`) → Ollama `think` */
function thinkOf(extra: Record<string, unknown> | undefined): string | undefined {
  const e = extra?.reasoning_effort
  return e === 'low' || e === 'medium' || e === 'high' ? e : undefined
}

export async function* streamOllamaNative(opts: StreamChatOptions & { numCtx: number }): AsyncGenerator<ProviderChatEvent> {
  const root = opts.baseUrl.replace(/\/v1\/?$/, '')
  // Yerel sunucu: yanıt başlıkları istem işlendikten sonra gelir. GPU başka bir uygulamayla (oyun, video düzenleme)
  // paylaşılınca istem işleme 800 → 80 token/sn'ye düşebiliyor (32K istem ~6 dk). Ücret yok; kullanıcı her an durdurabilir.
  const connectMs = opts.connectTimeoutMs ?? 600_000
  const idleMs = opts.idleTimeoutMs ?? 300_000
  const timer = new AbortController()
  let handle: ReturnType<typeof setTimeout> | null = null
  let timeoutMsg: string | null = null
  const arm = (ms: number, msg: string): void => {
    if (handle) clearTimeout(handle)
    handle = setTimeout(() => {
      timeoutMsg = msg
      timer.abort(new StreamTimeoutError(msg))
    }, ms)
  }
  const signal = AbortSignal.any([opts.signal, timer.signal])
  const asTimeout = (err: unknown): unknown => (timeoutMsg && !opts.signal.aborted ? new StreamTimeoutError(timeoutMsg) : err)
  const think = thinkOf(opts.extraBody)
  arm(connectMs, `Ollama ${Math.round(connectMs / 1000)} sn içinde yanıt vermedi`)
  let reader: ReadableStreamDefaultReader<Uint8Array> | null = null
  try {
    let res: Response
    try {
      // Yerleşik fetch 300 sn başlık zaman aşımıyla gelir; yavaş istem işlemede kopmasın diye zaman aşımsız istemci
      const doFetch = globalThis.fetch === builtinFetch ? noTimeoutFetch : globalThis.fetch
      res = await doFetch(`${root}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(opts.headers ?? {}) },
        signal,
        body: JSON.stringify({
          model: opts.model,
          messages: toNativeMessages(opts.messages),
          stream: opts.stream !== false,
          ...(opts.tools?.length ? { tools: opts.tools } : {}),
          ...(think ? { think } : {}),
          options: {
            num_ctx: opts.numCtx,
            ...(opts.temperature !== undefined ? { temperature: opts.temperature } : {}),
            ...(opts.maxTokens ? { num_predict: opts.maxTokens } : {})
          }
        })
      })
    } catch (err) {
      throw asTimeout(err)
    }
    if (!res.ok || !res.body) {
      const text = await res.text().catch(() => '')
      throw new ProviderHttpError(res.status, `Ollama hatası (HTTP ${res.status}): ${text.slice(0, 500)}`)
    }
    // İlk veri gelene kadar Ollama modeli yüklüyor ve tüm istemi işliyor olabilir (büyük pencere, model takası):
    // bu süre boşta kalma sayılmaz; ilk parçaya kadar en az 10 dk beklenir, sonra normal boşta kalma süresi
    const firstMs = Math.max(idleMs, 600_000)
    arm(firstMs, `Ollama ${Math.round(firstMs / 60_000)} dk içinde yanıt üretmeye başlamadı (model yükleme / istem işleme)`)
    reader = res.body.getReader()
    const dec = new TextDecoder()
    let buf = ''
    let finish = 'stop'
    const thinkLimitMs = opts.thinkLimitMs ?? 600_000
    const startedAt = Date.now()
    let produced = false
    const loopGuard = new ReasoningLoopGuard()
    let n = 0
    const handle1 = function* (line: string): Generator<ProviderChatEvent> {
      if (!line.trim()) return
      let c: NativeChunk
      try {
        c = JSON.parse(line) as NativeChunk
      } catch {
        return
      }
      if (c.error) throw new Error(`Ollama: ${c.error}`)
      if (c.message?.thinking) {
        if (!produced && Date.now() - startedAt > thinkLimitMs) throw new StreamTimeoutError(mt('mm5.prov.thinkTimeout', { min: Math.round(thinkLimitMs / 60_000) }))
        if (!produced && loopGuard.push(c.message.thinking)) throw new StreamTimeoutError(mt('mm5.prov.thinkLoop'))
        yield { type: 'reasoning', delta: c.message.thinking }
      }
      if (c.message?.content) {
        produced = true
        yield { type: 'text', delta: c.message.content }
      }
      for (const tc of c.message?.tool_calls ?? []) {
        if (!tc.function?.name) continue
        const args = typeof tc.function.arguments === 'string' ? tc.function.arguments : JSON.stringify(tc.function.arguments ?? {})
        produced = true
        yield { type: 'tool_call', id: `call_${n++}_${Date.now().toString(36)}`, name: tc.function.name, args }
        finish = 'tool_calls'
      }
      if (c.done) {
        if (c.done_reason === 'length') finish = 'length'
        if (c.prompt_eval_count || c.eval_count) yield { type: 'usage', promptTokens: c.prompt_eval_count ?? 0, completionTokens: c.eval_count ?? 0 }
      }
    }
    for (;;) {
      let r: ReadableStreamReadResult<Uint8Array>
      try {
        r = await reader.read()
      } catch (err) {
        throw asTimeout(err)
      }
      if (r.done) break
      arm(idleMs, `Ollama akışı ${Math.round(idleMs / 1000)} sn boyunca veri göndermedi`)
      buf += dec.decode(r.value, { stream: true })
      let i: number
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i)
        buf = buf.slice(i + 1)
        yield* handle1(line)
      }
      if (opts.signal.aborted) break
    }
    if (buf.trim()) yield* handle1(buf)
    yield { type: 'done', finishReason: opts.signal.aborted ? 'cancelled' : finish }
  } finally {
    if (handle) clearTimeout(handle)
    if (reader) void reader.cancel().catch(() => {})
  }
}
