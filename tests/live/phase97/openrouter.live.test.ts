// Aşama 9.7 — Gerçek OpenRouter API testi (CodePartner'ın gerçek streamChat / UsageEngine kod yolu).
// Çalıştırma: OPENROUTER_API_KEY ortamda olmalı (anahtar yazdırılmaz/kaydedilmez):
//   npm run test:real -- openrouter --model <düşük maliyetli model id> --max-usd 0.02
// Doğrulanan: gerçek HTTP, gerçek streaming, tool calling, input/output token, gerçek maliyet, sağlayıcı metadatası
// (/generation), hata durumları (geçersiz model, geçersiz anahtar), kullanım kaydı.
import { describe, it, expect, afterAll } from 'vitest'
import { streamChat, ProviderHttpError, type ProviderChatEvent } from '../../../src/main/providers/openai-compatible'
import { OPENROUTER_HEADERS, fetchOpenRouterCatalog } from '../../../src/main/providers/openrouter'
import { openDatabase } from '../../../src/main/persistence/db'
import { createRepos } from '../../../src/main/persistence/repositories'
import { UsageEngine, type ProviderUsage } from '../../../src/main/usage/usage-engine'
import { LiveReport, SpendGuard, env, num } from './common'
import type { ModelInfo } from '../../../src/shared/types'

const KEY = env('OPENROUTER_API_KEY')
const MODEL = env('CP_OR_MODEL')
const BASE = env('CP_OR_BASE') ?? 'https://openrouter.ai/api/v1'
const guard = new SpendGuard(num('CP_MAX_USD', 0.02))
const report = new LiveReport('openrouter', [KEY ?? ''])
report.meta.model = MODEL
report.meta.maxUsd = guard.maxUsd

let model: ModelInfo | null = null
let generationId: string | null = null
const ready = !!KEY && !!MODEL

async function collect(opts: Partial<Parameters<typeof streamChat>[0]>, maxTokens: number, what: string): Promise<{ events: ProviderChatEvent[]; deltas: number; text: string; usage: ProviderUsage | null }> {
  const p = model?.pricing
  const promptChars = JSON.stringify(opts.messages ?? []).length + JSON.stringify(opts.tools ?? []).length
  guard.reserve(p ? (promptChars / 3) * p.prompt + maxTokens * p.completion * 1.5 : model?.free ? 0 : null, what)
  const events: ProviderChatEvent[] = []
  let deltas = 0
  let text = ''
  let usage: ProviderUsage | null = null
  for await (const e of streamChat({
    baseUrl: BASE,
    model: MODEL!,
    apiKey: KEY!,
    headers: OPENROUTER_HEADERS,
    messages: [],
    signal: AbortSignal.timeout(90_000),
    extraBody: { max_tokens: maxTokens, usage: { include: true } },
    ...opts
  })) {
    events.push(e)
    if (e.type === 'text') {
      deltas++
      text += e.delta
    }
    if (e.type === 'usage') {
      const { type: _t, ...u } = e
      usage = u
    }
  }
  guard.add(usage?.costUsd, 0)
  return { events, deltas, text, usage }
}

describe.skipIf(!ready)('OpenRouter gerçek API', () => {
  it('model kataloğu ve fiyat (gerçek HTTP, ücretsiz uç nokta)', async () => {
    const list = await fetchOpenRouterCatalog(BASE)
    model = list.find((m) => m.id === MODEL) ?? null
    report.add({ id: 'catalog', title: 'Gerçek HTTP: /models kataloğu ve seçilen modelin fiyatı', verdict: model ? 'PASS' : 'FAIL', detail: model ? `${list.length} model; ${MODEL} fiyatı ${JSON.stringify(model.pricing ?? null)}` : `${MODEL} katalogda yok`, data: { pricing: model?.pricing ?? null, tools: model?.capabilities.tools } })
    expect(model).toBeTruthy()
  })

  it('gerçek streaming, token ve gerçek maliyet; kullanım kaydı', async () => {
    const r = await collect({ messages: [{ role: 'user', content: 'Türkçe olarak 1\'den 10\'a kadar sayıları virgülle ayırarak yaz.' }] }, 60, 'streaming')
    generationId = r.usage?.generationId ?? null
    report.add({ id: 'streaming', title: 'Gerçek streaming (birden çok metin parçası)', verdict: r.deltas > 1 ? 'PASS' : 'FAIL', detail: `${r.deltas} parça, metin: ${r.text.slice(0, 60)}` })
    report.add({
      id: 'tokens',
      title: 'Input/output token bilgisi (sağlayıcı yanıtından)',
      verdict: r.usage && r.usage.promptTokens > 0 && r.usage.completionTokens > 0 ? 'PASS' : 'FAIL',
      detail: r.usage ? `giriş ${r.usage.promptTokens}, çıkış ${r.usage.completionTokens}, toplam ${r.usage.totalTokens ?? '?'}` : 'usage yok'
    })
    report.add({ id: 'cost', title: 'Gerçek maliyet (usage.cost)', verdict: typeof r.usage?.costUsd === 'number' ? 'PASS' : 'FAIL', detail: `cost=${r.usage?.costUsd ?? 'yok'}, generation=${generationId ?? 'yok'}`, data: { costUsd: r.usage?.costUsd ?? null } })
    // CodePartner'ın kullanım kaydı yolu
    const { db } = openDatabase(':memory:')
    const repos = createRepos(db)
    const rec = new UsageEngine(repos).record({ agentId: null, parentAgentId: null, sessionId: null, agentSessionId: null, projectId: null, providerId: 'openrouter', modelId: MODEL!, locality: 'cloud', runId: null, purpose: 'agent', requestedAt: Date.now(), respondedAt: Date.now(), status: 'ok', usage: r.usage, model })
    report.add({ id: 'usage-record', title: 'Kullanım kaydı (usage_records)', verdict: rec.usageSource === 'provider' && rec.costSource === 'provider' && rec.costUsd === r.usage?.costUsd ? 'PASS' : 'FAIL', detail: `source=${rec.usageSource}/${rec.costSource}, cost=${rec.costUsd}, pricingId=${rec.pricingId ?? '-'}` })
    expect(r.deltas).toBeGreaterThan(1)
  })

  it('tool calling', async () => {
    if (model?.capabilities.tools === 'no') {
      report.add({ id: 'tools', title: 'Tool calling', verdict: 'NOT TESTED', detail: 'Seçilen model araç çağrısını desteklemiyor (katalog)' })
      return
    }
    const tools = [{ type: 'function', function: { name: 'get_weather', description: 'Bir şehrin hava durumunu döndürür', parameters: { type: 'object', properties: { city: { type: 'string' } }, required: ['city'] } } }]
    const r = await collect({ messages: [{ role: 'user', content: 'İstanbul için hava durumunu get_weather aracıyla öğren. Yalnızca aracı çağır.' }], tools }, 80, 'tool calling')
    const call = r.events.find((e) => e.type === 'tool_call') as Extract<ProviderChatEvent, { type: 'tool_call' }> | undefined
    let args: unknown = null
    try {
      args = call ? JSON.parse(call.args) : null
    } catch {
      args = null
    }
    report.add({ id: 'tools', title: 'Tool calling (native, argümanlar geçerli JSON)', verdict: call?.name === 'get_weather' && !!args ? 'PASS' : 'FAIL', detail: call ? `${call.name}(${call.args})` : `araç çağrısı yok; metin: ${r.text.slice(0, 80)}` })
  })

  it('sağlayıcı metadatası (/generation)', async () => {
    if (!generationId) {
      report.add({ id: 'metadata', title: 'Sağlayıcı metadatası (/generation)', verdict: 'FAIL', detail: 'generation id alınamadı' })
      return
    }
    let data: Record<string, unknown> | null = null
    for (let i = 0; i < 6 && !data; i++) {
      await new Promise((r) => setTimeout(r, 1500 * (i + 1)))
      const res = await fetch(`${BASE}/generation?id=${encodeURIComponent(generationId)}`, { headers: { ...OPENROUTER_HEADERS, Authorization: `Bearer ${KEY}` } })
      if (res.ok) data = ((await res.json()) as { data?: Record<string, unknown> }).data ?? null
    }
    report.add({
      id: 'metadata',
      title: 'Sağlayıcı metadatası (/generation: provider, model, native token, maliyet)',
      verdict: data && data.provider_name ? 'PASS' : 'FAIL',
      detail: data ? `provider=${data.provider_name}, model=${data.model}, native_prompt=${data.native_tokens_prompt}, native_completion=${data.native_tokens_completion}, total_cost=${data.total_cost}` : 'metadata alınamadı',
      data: data ? { provider_name: data.provider_name, model: data.model, total_cost: data.total_cost, native_tokens_prompt: data.native_tokens_prompt, native_tokens_completion: data.native_tokens_completion } : undefined
    })
  })

  it('hata durumları: geçersiz model ve geçersiz anahtar (ücretsiz), anahtar mesajda yok', async () => {
    let badModel = ''
    try {
      for await (const _ of streamChat({ baseUrl: BASE, model: 'codepartner/olmayan-model-xyz', apiKey: KEY!, headers: OPENROUTER_HEADERS, messages: [{ role: 'user', content: 'x' }], signal: AbortSignal.timeout(30_000), extraBody: { max_tokens: 1 } })) {
        /* */
      }
    } catch (err) {
      badModel = `${err instanceof ProviderHttpError ? err.status : '?'} ${(err as Error).message}`
    }
    let badKey = ''
    try {
      for await (const _ of streamChat({ baseUrl: BASE, model: MODEL!, apiKey: 'sk-or-v1-gecersiz-0000000000000000', headers: OPENROUTER_HEADERS, messages: [{ role: 'user', content: 'x' }], signal: AbortSignal.timeout(30_000), extraBody: { max_tokens: 1 } })) {
        /* */
      }
    } catch (err) {
      badKey = `${err instanceof ProviderHttpError ? err.status : '?'} ${(err as Error).message}`
    }
    const leaked = badModel.includes(KEY!) || badKey.includes(KEY!)
    // Geçersiz model testi geçerli anahtarla yapılır: 401 (kimlik hatası) model hatası sayılmaz
    report.add({ id: 'errors', title: 'Hata durumları (geçersiz model 400/404, geçersiz anahtar 401) ve anahtar sızmaması', verdict: /^(400|404)/.test(badModel) && /^401/.test(badKey) && !leaked ? 'PASS' : 'FAIL', detail: `model: ${badModel.slice(0, 120)} | anahtar: ${badKey.slice(0, 120)}` })
  })
})

afterAll(() => {
  if (!ready) report.add({ id: 'all', title: 'OpenRouter gerçek API testleri', verdict: 'NOT TESTED', detail: !KEY ? 'OPENROUTER_API_KEY ortamda yok (kullanıcı anahtarı bekleniyor)' : 'CP_OR_MODEL (düşük maliyetli model) seçilmedi' })
  report.meta.spentUsd = guard.spent
  console.log(`Sonuç: ${report.write()} · harcanan ≈ $${guard.spent.toFixed(5)}`)
})

it('düzenek yüklenir', () => expect(true).toBe(true))
