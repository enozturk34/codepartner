// Aşama 9.7 — Gerçek prompt önbelleği testi (OpenRouter). CodePartner'ın planCache + streamChat yolu kullanılır.
//   npm run test:real -- cache --model <model id> --max-usd 0.03
// Aynı model/sağlayıcıda sabit önek ve aynı session_id ile iki ardışık istek: 1. istekte cache write, 2. istekte
// cache read beklenir. Başarı ölçütü sağlayıcı yanıtındaki gerçek önbellek tokenlarıdır; CodePartner ayarının açık
// olması başarı sayılmaz. Gerçek önbellek kullanımı kanıtlanmadan tasarruf rakamı üretilmez.
import { describe, it, afterAll, expect } from 'vitest'
import { streamChat } from '../../../src/main/providers/openai-compatible'
import { OPENROUTER_HEADERS, fetchOpenRouterCatalog } from '../../../src/main/providers/openrouter'
import { planCache, minCacheTokens, cacheFamily } from '../../../src/main/providers/prompt-cache'
import type { ProviderUsage } from '../../../src/main/usage/usage-engine'
import { LiveReport, SpendGuard, env, num, stablePrefix, fetchGeneration } from './common'
import { estimateTextTokens } from '../../../src/shared/token-estimate'
import type { ModelInfo } from '../../../src/shared/types'

const KEY = env('OPENROUTER_API_KEY')
const MODEL = env('CP_OR_MODEL')
const BASE = env('CP_OR_BASE') ?? 'https://openrouter.ai/api/v1'
const guard = new SpendGuard(num('CP_MAX_USD', 0.03))
const report = new LiveReport('cache', [KEY ?? ''])
const ready = !!KEY && !!MODEL

interface Shot {
  usage: ProviderUsage | null
  meta: Record<string, unknown> | null
  startedAt: number
}

const metaErrors: string[] = []
async function generationMeta(id: string): Promise<Record<string, unknown> | null> {
  const g = await fetchGeneration(BASE, KEY!, id, OPENROUTER_HEADERS)
  if (!g.data) metaErrors.push(`${id}: ${g.attempts} deneme, son HTTP ${g.lastStatus ?? 'yanıt yok'} — ${g.lastBody}`)
  return g.data
}

describe.skipIf(!ready)('Gerçek prompt önbelleği (OpenRouter)', () => {
  it('iki ardışık istek: cache write → cache read; metrikler sağlayıcı yanıtından', async () => {
    const list = await fetchOpenRouterCatalog(BASE)
    const model: ModelInfo | undefined = list.find((m) => m.id === MODEL)
    if (!model) {
      report.add({ id: 'model', title: 'Model', verdict: 'FAIL', detail: `${MODEL} katalogda yok` })
      return
    }
    const minTokens = minCacheTokens(MODEL!)
    const prefix = stablePrefix(Math.max(1500, minTokens * 2))
    const sessionId = 'cp-live-cache-test'
    const plan = planCache({ providerId: 'openrouter', modelId: MODEL!, mode: 'automatic', estimatedPrefixTokens: estimateTextTokens(prefix), multiStep: true, priorTurns: 0, stableSessionId: sessionId })
    report.meta.plan = plan
    report.meta.family = cacheFamily('openrouter', MODEL!)
    report.meta.prefixApproxTokens = estimateTextTokens(prefix)
    report.meta.pricing = model.pricing ?? null
    const p = model.pricing
    const worst = p ? (prefix.length / 3) * Math.max(p.prompt, p.cacheWrite ?? p.prompt * 2) + 32 * p.completion : model.free ? 0 : null
    const shot = async (n: number): Promise<Shot> => {
      guard.reserve(worst, `önbellek isteği ${n}`)
      const startedAt = Date.now()
      let usage: ProviderUsage | null = null
      for await (const e of streamChat({
        baseUrl: BASE,
        model: MODEL!,
        apiKey: KEY!,
        headers: OPENROUTER_HEADERS,
        messages: [
          { role: 'system', content: prefix },
          { role: 'user', content: 'Bu belgede kaç madde olduğunu tek bir sayıyla yaz.' }
        ],
        signal: AbortSignal.timeout(90_000),
        extraBody: { max_tokens: 32, usage: { include: true } },
        cache: plan.kind === 'none' && !plan.sessionId ? undefined : { topLevel: plan.topLevel, systemBreakpoint: plan.systemBreakpoint, sessionId: plan.sessionId }
      })) {
        if (e.type === 'usage') {
          const { type: _t, ...u } = e
          usage = u
        }
      }
      guard.add(usage?.costUsd, worst ?? 0)
      const meta = usage?.generationId ? await generationMeta(usage.generationId) : null
      return { usage, meta, startedAt }
    }
    const a = await shot(1)
    const b = await shot(2)
    const fmt = (s: Shot) =>
      s.usage ? `giriş ${s.usage.promptTokens}, önbellek okuma ${s.usage.cachedTokens ?? 'bildirilmedi'}, yazma ${s.usage.cacheWriteTokens ?? 'bildirilmedi'}, çıkış ${s.usage.completionTokens}, maliyet ${s.usage.costUsd ?? '?'}, sağlayıcı ${s.meta?.provider_name ?? '?'}` : 'usage yok'
    report.add({ id: 'req1', title: '1. istek (yazma beklenir)', verdict: a.usage ? 'PASS' : 'FAIL', detail: fmt(a), data: { usage: a.usage, cache_discount: a.meta?.cache_discount ?? null, provider: a.meta?.provider_name ?? null } })
    report.add({ id: 'req2', title: '2. istek (okuma beklenir)', verdict: b.usage ? 'PASS' : 'FAIL', detail: fmt(b), data: { usage: b.usage, cache_discount: b.meta?.cache_discount ?? null, provider: b.meta?.provider_name ?? null } })
    const write1 = (a.usage?.cacheWriteTokens ?? 0) > 0
    const read2 = (b.usage?.cachedTokens ?? 0) > 0
    const family = cacheFamily('openrouter', MODEL!)
    report.add({
      id: 'write',
      title: '1. istekte cache write',
      verdict: write1 ? 'PASS' : family === 'implicit' ? 'NOT TESTED' : 'FAIL',
      detail: write1 ? `${a.usage!.cacheWriteTokens} token yazıldı` : family === 'implicit' ? 'Bu sağlayıcı ailesi yazmayı ayrıca bildirmiyor (otomatik önbellek; yazma ücretsiz/örtük)' : 'cache_write_tokens bildirilmedi veya 0'
    })
    report.add({ id: 'metadata', title: 'Sağlayıcı metadatası (/generation: sağlayıcı adı, cache_discount)', verdict: metaErrors.length ? 'FAIL' : 'PASS', detail: metaErrors.length ? metaErrors.join(' | ') : `sağlayıcı ${a.meta?.provider_name} → ${b.meta?.provider_name}, cache_discount ${b.meta?.cache_discount ?? 'yok'}` })
    // Hit olmadıysa neden
    let reason = ''
    if (!read2) {
      const reasons: string[] = []
      if (family === 'none') reasons.push('model desteği: bu model için belgelenmiş önbellek yöntemi yok')
      if (estimateTextTokens(prefix) < minTokens) reasons.push(`minimum token sınırı: önek ≈${estimateTextTokens(prefix)} < ${minTokens}`)
      if (a.meta?.provider_name && b.meta?.provider_name && a.meta.provider_name !== b.meta.provider_name) reasons.push(`sağlayıcı değişimi: ${a.meta.provider_name} → ${b.meta.provider_name}`)
      if (b.startedAt - a.startedAt > 5 * 60_000) reasons.push('cache TTL: istekler arası 5 dakikadan uzun')
      if (b.usage && b.usage.cachedTokens === undefined) reasons.push('sağlayıcı yanıtının eksikliği: cached_tokens alanı yok')
      if (!reasons.length) reasons.push('önek aynı gönderildi (sabit metin); sağlayıcı önbelleği oluşturmamış olabilir (yazma gecikmesi/ısınma) — tekrar denemek gerekir')
      reason = reasons.join('; ')
    }
    report.add({ id: 'read', title: '2. istekte gerçek cache read (cache hit)', verdict: read2 ? 'PASS' : 'FAIL', detail: read2 ? `${b.usage!.cachedTokens} token önbellekten okundu` : `Önbellek isabeti yok — neden: ${reason}` })
    // Maliyet bileşenleri ve gerçek tasarruf: yalnızca gerçek önbellek kullanımı varsa
    if (read2 && p) {
      const cached = b.usage!.cachedTokens!
      const uncached = b.usage!.promptTokens - cached - (b.usage!.cacheWriteTokens ?? 0)
      const readPrice = p.cacheRead
      const normalCost = uncached * p.prompt
      const readCost = readPrice !== undefined ? cached * readPrice : null
      const writeCost = a.usage?.cacheWriteTokens && p.cacheWrite !== undefined ? a.usage.cacheWriteTokens * p.cacheWrite : null
      const reported = typeof b.meta?.cache_discount === 'number' ? (b.meta.cache_discount as number) : null
      const computed = readPrice !== undefined ? cached * (p.prompt - readPrice) : null
      report.add({
        id: 'savings',
        title: 'Gerçek tasarruf',
        verdict: reported !== null || computed !== null ? 'PASS' : 'NOT TESTED',
        detail: `normal giriş maliyeti $${normalCost.toFixed(6)}, okuma maliyeti ${readCost === null ? 'fiyat yok' : `$${readCost.toFixed(6)}`}, yazma maliyeti ${writeCost === null ? 'bildirilmedi/fiyat yok' : `$${writeCost.toFixed(6)}`}, sağlayıcının bildirdiği indirim ${reported ?? 'yok'}, katalog fiyatıyla hesaplanan ${computed === null ? 'yok' : `$${computed.toFixed(6)}`}`
      })
    } else {
      report.add({ id: 'savings', title: 'Gerçek tasarruf', verdict: 'NOT TESTED', detail: 'Gerçek cache hit kanıtlanmadığı için tasarruf hesaplanmadı' })
    }
    expect(a.usage).toBeTruthy()
  }, 180_000)
})

afterAll(() => {
  if (!ready) report.add({ id: 'all', title: 'Gerçek prompt önbelleği testi', verdict: 'NOT TESTED', detail: !KEY ? 'OPENROUTER_API_KEY ortamda yok (kullanıcı anahtarı bekleniyor)' : 'CP_OR_MODEL seçilmedi' })
  report.meta.spentUsd = guard.spent
  console.log(`Sonuç: ${report.write()} · harcanan ≈ $${guard.spent.toFixed(5)}`)
})

it('düzenek yüklenir', () => expect(true).toBe(true))
