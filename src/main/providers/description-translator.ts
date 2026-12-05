// OpenRouter model açıklamalarının Türkçe çevirisi. Önce YEREL model (Ollama / LM Studio) kullanılır; yoksa OpenRouter'daki
// ÜCRETSİZ (":free") bir model. Gönderilen tek veri OpenRouter'ın herkese açık model açıklamalarıdır; ücretli model reddedilir.
// Sonuçlar açıklama metninin özetiyle önbelleğe alınır, açıklama değişince yeniden çevrilir.
import { createHash } from 'node:crypto'
import type { ModelRef } from '@shared/types'
import { streamChat, type StreamChatOptions } from './openai-compatible'
import { mt } from '../agent/orchestrator/i18n'

const CACHE_KEY = 'catalog.descriptionsTr'
const MAX_CACHE = 3000
/** Tek çağrıda gönderilen en fazla açıklama metni (karakter); uzun açıklamalar ayrı çağrılara bölünür */
const MAX_BATCH_CHARS = 5000
/** Bir toplu çevirinin (sıra bekleme + model yükleme + üretim) en uzun süresi */
const RUN_TIMEOUT_MS = 240_000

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
  /** Toplu çeviri üst süre sınırı (ms); testler için */
  timeoutMs?: number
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

/** Bulutta yalnızca OpenRouter'ın ücretsiz modelleri (kimliği ":free" ile biter) çeviri için kabul edilir */
export const isFreeCloudModel = (m: ModelRef): boolean => m.providerId === 'openrouter' && /:free$/.test(m.modelId)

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
    if (provider.locality !== 'local' && !isFreeCloudModel(model)) return { translations: have, error: mt('mm5.prov.tr.localOnly') }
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
    // Tüm iş (GPU sırası + model yükleme + üretim) için üst süre sınırı: hiçbir aşamada sonsuza dek beklenmez
    const ac = new AbortController()
    let timedOut = false
    const onAbort = (): void => ac.abort()
    if (signal?.aborted) ac.abort()
    else signal?.addEventListener('abort', onAbort, { once: true })
    const timer = setTimeout(() => {
      timedOut = true
      ac.abort()
    }, this.d.timeoutMs ?? RUN_TIMEOUT_MS)
    const aborted = new Promise<never>((_, reject) => {
      const fail = (): void =>
        reject(new Error(timedOut ? mt('mm5.prov.tr.timeout') : mt('mm5.prov.tr.cancelled')))
      if (ac.signal.aborted) fail()
      else ac.signal.addEventListener('abort', fail, { once: true })
    })
    aborted.catch(() => {})
    let lease: { release(outcome?: 'ok' | 'failed' | 'cancelled'): void } | null = null
    let outcome: 'ok' | 'failed' | 'cancelled' = 'ok'
    try {
      // GPU sırası yalnızca yerel model için; bulut modeli bilgisayarın kaynaklarını kullanmaz
      if (this.d.acquire && provider.locality === 'local') {
        const pending = this.d.acquire(model, `Katalog açıklaması çevirisi · ${model.modelId}`, ac.signal)
        // Zaman aşımı/iptal kazanırsa geç gelen kiralama hemen bırakılır
        pending.then(
          (l) => {
            if (ac.signal.aborted) l.release('cancelled')
          },
          () => {}
        )
        lease = await Promise.race([pending, aborted])
      }
      let missing = await Promise.race([this.generate(model, provider, batch, ac.signal), aborted])
      // Küçük modeller toplu JSON'u bozabilir ya da bazı anahtarları atlayabilir: eksikler tek tek yeniden denenir
      if (missing.length && batch.length > 1) {
        const left: Array<{ id: string; text: string }> = []
        for (const it of missing) {
          const r = await Promise.race([this.generate(model, provider, [it], ac.signal).catch(() => [it]), aborted])
          left.push(...r)
        }
        missing = left
      }
      if (missing.length === batch.length) throw new Error(mt('mm5.prov.tr.noValid'))
    } catch (err) {
      outcome = ac.signal.aborted && !timedOut ? 'cancelled' : 'failed'
      throw err
    } finally {
      clearTimeout(timer)
      signal?.removeEventListener('abort', onAbort)
      lease?.release(outcome)
    }
  }

  /** Çevirir ve önbelleğe yazar; çevrilemeyenleri döndürür */
  private async generate(model: ModelRef, provider: TranslatorProvider, batch: Array<{ id: string; text: string }>, signal: AbortSignal): Promise<Array<{ id: string; text: string }>> {
    {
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
        signal,
        temperature: 0,
        apiKey: provider.apiKey(),
        headers,
        extraBody: provider.extraBody
      })) {
        if (ev.type === 'text' && ev.delta) text += ev.delta
      }
      const got = parseTranslations(text, batch.map((it) => it.id))
      if (Object.keys(got).length === 0) return batch
      const c = this.cache()
      for (const it of batch) if (got[it.id]) c[it.id] = { h: hashText(it.text), t: got[it.id]! }
      // Önbellek sınırı: en eski eklenenler atılır
      const keys = Object.keys(c)
      for (const k of keys.slice(0, Math.max(0, keys.length - MAX_CACHE))) delete c[k]
      this.d.kv.set(CACHE_KEY, c)
      return batch.filter((it) => !got[it.id])
    }
  }
}
