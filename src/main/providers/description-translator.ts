// OpenRouter model açıklamalarının Türkçe çevirisi. Yalnızca YEREL bir modelle yapılır (ücretsiz, veri bilgisayardan çıkmaz);
// sonuçlar açıklama metninin özetiyle önbelleğe alınır, açıklama değişince yeniden çevrilir.
import { createHash } from 'node:crypto'
import type { ModelRef } from '@shared/types'
import { streamChat, type StreamChatOptions } from './openai-compatible'

const CACHE_KEY = 'catalog.descriptionsTr'
const MAX_CACHE = 3000
/** Tek çağrıda gönderilen en fazla açıklama metni (karakter); uzun açıklamalar ayrı çağrılara bölünür */
const MAX_BATCH_CHARS = 5000

export interface TranslatorProvider {
  locality: 'local' | 'cloud'
  chatBaseUrl: string
  apiKey(): string | undefined
  authHeaders(): Record<string, string>
  extraBody?: Record<string, unknown>
}

export interface TranslatorDeps {
  kv: { get<T>(key: string): T | undefined; set(key: string, value: unknown): void }
  resolve(providerId: string): TranslatorProvider
  /** GPU zamanlayıcısı (Aşama 10.7): çeviri arka plan önceliğiyle sıraya girer */
  acquire?(ref: ModelRef, label: string, signal?: AbortSignal): Promise<{ release(outcome?: 'ok' | 'failed' | 'cancelled'): void }>
  chat?: (opts: StreamChatOptions) => AsyncGenerator<{ type: string; delta?: string }>
}

type Cache = Record<string, { h: string; t: string }>

const SYSTEM = [
  'Sen bir çevirmensin. Sana JSON nesnesi olarak yapay zekâ modeli açıklamaları verilecek (anahtar: model kimliği, değer: İngilizce açıklama).',
  'Her açıklamayı doğal ve akıcı Türkçeye çevir; Türkçesi olan her kelimeyi Türkçe yaz (ör. chat model → sohbet modeli, context window → bağlam penceresi, parameter → parametre, mixture-of-experts → uzman karışımı (MoE), multimodal → çok modlu, reasoning → akıl yürütme, iteration → sürüm, vision → görsel, input/output → girdi/çıktı).',
  'Yalnızca model, şirket ve ürün adlarını, sayıları, kısaltmaları (MoE, API, token) ve benchmark adlarını olduğu gibi bırak.',
  'Markdown bağlantılarını [metin](adres) biçiminden çıkarıp yalnızca metni yaz. Açıklama ekleme, kısaltma yapma.',
  'Yalnızca aynı anahtarlarla bir JSON nesnesi döndür: {"<kimlik>": "<Türkçe çeviri>"}. JSON dışında hiçbir şey yazma.'
].join(' ')

export const hashText = (s: string): string => createHash('sha1').update(s).digest('hex').slice(0, 12)

/** Model yanıtından JSON nesnesini çıkarır (kod bloğu veya önündeki/arkasındaki metin tolere edilir) */
export function parseTranslations(raw: string, ids: string[]): Record<string, string> {
  const start = raw.indexOf('{')
  const end = raw.lastIndexOf('}')
  if (start < 0 || end <= start) return {}
  try {
    const obj = JSON.parse(raw.slice(start, end + 1)) as Record<string, unknown>
    const out: Record<string, string> = {}
    for (const id of ids) {
      const v = obj[id]
      if (typeof v === 'string' && v.trim()) out[id] = v.trim()
    }
    return out
  } catch {
    return {}
  }
}

export class DescriptionTranslator {
  private inflight = new Map<string, Promise<void>>()
  constructor(private readonly d: TranslatorDeps) {}

  private cache(): Cache {
    return this.d.kv.get<Cache>(CACHE_KEY) ?? {}
  }

  /** Önbellekteki çeviriler (model çağrısı yapılmaz) */
  cached(items: Array<{ id: string; text: string }>): Record<string, string> {
    const c = this.cache()
    const out: Record<string, string> = {}
    for (const it of items) {
      const e = c[it.id]
      if (e && e.h === hashText(it.text)) out[it.id] = e.t
    }
    return out
  }

  /**
   * Önbellekte olmayanları verilen yerel modelle çevirir. Bulut modeli reddedilir (ücret/veri çıkışı olmaz).
   * Hata durumunda elde edilen çeviriler yine döner; hata mesajı ayrıca bildirilir.
   */
  async translate(model: ModelRef | null, items: Array<{ id: string; text: string }>, signal?: AbortSignal): Promise<{ translations: Record<string, string>; error: string | null }> {
    const have = this.cached(items)
    const todo = items.filter((it) => !have[it.id] && it.text.trim())
    if (!model || todo.length === 0) return { translations: have, error: null }
    const provider = this.d.resolve(model.providerId)
    if (provider.locality !== 'local') return { translations: have, error: 'Açıklamalar yalnızca yerel bir modelle çevrilir.' }
    let error: string | null = null
    // Aynı açıklama için eşzamanlı istekler tek çağrıda birleşir
    const waits: Promise<void>[] = []
    const fresh: Array<{ id: string; text: string }> = []
    for (const it of todo) {
      const key = `${it.id}:${hashText(it.text)}`
      const p = this.inflight.get(key)
      if (p) waits.push(p)
      else fresh.push(it)
    }
    const batches: Array<Array<{ id: string; text: string }>> = []
    let cur: Array<{ id: string; text: string }> = []
    let size = 0
    for (const it of fresh) {
      if (cur.length && size + it.text.length > MAX_BATCH_CHARS) {
        batches.push(cur)
        cur = []
        size = 0
      }
      cur.push(it)
      size += it.text.length
    }
    if (cur.length) batches.push(cur)
    for (const batch of batches) {
      const job = this.run(model, provider, batch, signal).catch((err: unknown) => {
        error = err instanceof Error ? err.message : String(err)
      })
      for (const it of batch) this.inflight.set(`${it.id}:${hashText(it.text)}`, job)
      waits.push(job.finally(() => batch.forEach((it) => this.inflight.delete(`${it.id}:${hashText(it.text)}`))))
    }
    await Promise.all(waits)
    return { translations: { ...have, ...this.cached(todo) }, error }
  }

  private async run(model: ModelRef, provider: TranslatorProvider, batch: Array<{ id: string; text: string }>, signal?: AbortSignal): Promise<void> {
    const lease = this.d.acquire ? await this.d.acquire(model, `Katalog açıklaması çevirisi · ${model.modelId}`, signal) : null
    let outcome: 'ok' | 'failed' | 'cancelled' = 'ok'
    try {
      const { Authorization: _a, ...headers } = provider.authHeaders()
      let text = ''
      const chat = this.d.chat ?? streamChat
      for await (const ev of chat({
        baseUrl: provider.chatBaseUrl,
        model: model.modelId,
        messages: [
          { role: 'system', content: SYSTEM },
          { role: 'user', content: JSON.stringify(Object.fromEntries(batch.map((it) => [it.id, it.text]))) }
        ],
        signal: signal ?? new AbortController().signal,
        temperature: 0,
        apiKey: provider.apiKey(),
        headers,
        extraBody: provider.extraBody
      })) {
        if (ev.type === 'text' && ev.delta) text += ev.delta
      }
      const got = parseTranslations(text, batch.map((it) => it.id))
      if (Object.keys(got).length === 0) throw new Error('Yerel model geçerli bir çeviri döndürmedi.')
      const c = this.cache()
      for (const it of batch) if (got[it.id]) c[it.id] = { h: hashText(it.text), t: got[it.id]! }
      // Önbellek sınırı: en eski eklenenler atılır
      const keys = Object.keys(c)
      for (const k of keys.slice(0, Math.max(0, keys.length - MAX_CACHE))) delete c[k]
      this.d.kv.set(CACHE_KEY, c)
    } catch (err) {
      outcome = signal?.aborted ? 'cancelled' : 'failed'
      throw err
    } finally {
      lease?.release(outcome)
    }
  }
}
