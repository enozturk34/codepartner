// Gerçek yerel model (Ollama) ile OpenRouter katalog açıklaması çevirisi. Çalıştırma:
//   npx vitest run -c vitest.live.config.mts tests/live/catalog-translate.live.test.ts
// Ollama ve CP_LIVE_TR_MODEL (varsayılan gemma4:12b) yoksa atlanır.
import { describe, it, expect } from 'vitest'
import { DescriptionTranslator } from '../../src/main/providers/description-translator'

const BASE = process.env.CP_OLLAMA_URL ?? 'http://localhost:11434'
const MODEL = process.env.CP_LIVE_TR_MODEL ?? 'gemma4:12b'

async function ollamaHas(model: string): Promise<boolean> {
  try {
    const r = await fetch(`${BASE}/api/tags`, { signal: AbortSignal.timeout(3000) })
    const j = (await r.json()) as { models?: Array<{ name: string }> }
    return !!j.models?.some((m) => m.name === model)
  } catch {
    return false
  }
}

const available = await ollamaHas(MODEL)

describe.skipIf(!available)(`gerçek çeviri (${MODEL})`, () => {
  it('iki gerçek OpenRouter açıklaması Türkçeye çevrilir; model/şirket adları korunur; ikinci istek önbellekten', async () => {
    const store = new Map<string, unknown>()
    const t = new DescriptionTranslator({
      kv: { get: <T,>(k: string) => store.get(k) as T | undefined, set: (k, v) => void store.set(k, v) },
      resolve: () => ({ locality: 'local', chatBaseUrl: `${BASE}/v1`, apiKey: () => undefined, authHeaders: () => ({}) })
    })
    const items = [
      {
        id: 'deepseek/deepseek-chat-v3-0324',
        text: 'DeepSeek V3, a 685B-parameter, mixture-of-experts model, is the latest iteration of the flagship chat model family from the DeepSeek team. It succeeds the [DeepSeek V3](/deepseek/deepseek-chat-v3) model and performs really well on a variety of tasks.'
      },
      { id: 'google/gemma-3-12b-it', text: 'Gemma 3 introduces multimodality, supporting vision-language input and text outputs. It handles context windows up to 128k tokens.' }
    ]
    const t0 = Date.now()
    const r = await t.translate({ providerId: 'ollama', modelId: MODEL }, items)
    const ms = Date.now() - t0
    console.log(`süre ${ms} ms\n${JSON.stringify(r, null, 2)}`)
    expect(r.error).toBeNull()
    const a = r.translations['deepseek/deepseek-chat-v3-0324']!
    const b = r.translations['google/gemma-3-12b-it']!
    expect(a).toBeTruthy()
    expect(b).toBeTruthy()
    // Türkçe çıktı (Türkçeye özgü harf/ek) ve adlar korunur; markdown bağlantısı kalmaz
    expect(/[çğıöşüÇĞİÖŞÜ]/.test(a + b)).toBe(true)
    expect(a).toMatch(/DeepSeek/)
    expect(a).not.toMatch(/\]\(/)
    expect(b).toMatch(/Gemma 3/)
    const t1 = Date.now()
    const again = await t.translate({ providerId: 'ollama', modelId: MODEL }, items)
    expect(again.translations).toEqual(r.translations)
    expect(Date.now() - t1).toBeLessThan(50)
  }, 300_000)
})
