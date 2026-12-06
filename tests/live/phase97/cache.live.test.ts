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

// 2.1 — Uçtan uca: gerçek AgentRuntime (sistem istemi, araçlar, ReadDedupe, oturum kimliği, kullanım kaydı, toplamlar).
// Geçici bir proje ve bellek içi veritabanı kullanılır; kullanıcının verisine dokunulmaz.
describe.skipIf(!ready)('Gerçek ajan döngüsünde önbellek (OpenRouter)', () => {
  it('çok adımlı görev: sabit session_id, cache read, gerçek sağlayıcı ve net tasarruf kaydı', async () => {
    const fs = await import('node:fs')
    const os = await import('node:os')
    const path = await import('node:path')
    const { openDatabase } = await import('../../../src/main/persistence/db')
    const { createRepos } = await import('../../../src/main/persistence/repositories')
    const { SettingsService } = await import('../../../src/main/settings')
    const { SecretStore } = await import('../../../src/main/security/secrets')
    const { ProviderRegistry, secretNameFor } = await import('../../../src/main/providers/registry')
    const { AgentRuntime } = await import('../../../src/main/agent/runtime')
    const { createDefaultRegistry } = await import('../../../src/main/tools/registry')
    const { PermissionEngine } = await import('../../../src/main/permissions/permission-engine')
    const { PtyManager } = await import('../../../src/main/terminal/pty-manager')
    const { BackupStore } = await import('../../../src/main/changes/revert')
    const { fetchOpenRouterEndpoints } = await import('../../../src/main/providers/openrouter')
    const { summarizeCache, endpointCacheInfo } = await import('../../../src/shared/cache-info')

    const list = await fetchOpenRouterCatalog(BASE)
    const model = list.find((m) => m.id === MODEL)
    if (!model?.pricing) {
      report.add({ id: 'agent', title: 'Ajan döngüsü', verdict: 'FAIL', detail: `${MODEL} katalogda yok veya fiyatı yok` })
      return
    }
    // Sağlayıcı bazlı önbellek bilgisi (katalog ekranının kullandığı yol)
    const eps = await fetchOpenRouterEndpoints(BASE, MODEL!)
    const info = summarizeCache(MODEL!, eps.map((e) => endpointCacheInfo({ providerName: e.providerName, implicit: e.implicit ?? null, pricing: e.pricing })), ['anthropic', 'explicit-block'].includes(cacheFamily('openrouter', MODEL!)))
    report.add({ id: 'endpoints', title: 'Sağlayıcı bazlı önbellek bilgisi (endpoints API)', verdict: info.method === 'unknown' ? 'FAIL' : 'PASS', detail: `yöntem ${info.method}, en iyi okuma indirimi ${info.bestReadDiscount === null ? 'yok' : `%${Math.round(info.bestReadDiscount * 100)}`}, ${info.endpoints.map((e) => `${e.provider}: okuma ${e.cacheRead ?? '—'} yazma ${e.cacheWrite ?? '—'}${e.implicit ? ' (otomatik)' : ''}`).join('; ')}` })

    const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'cp-live-agent-')))
    const ptys = new PtyManager({ onData: () => {}, onExit: () => {} })
    try {
      const root = path.join(dir, 'proj')
      fs.mkdirSync(path.join(root, 'src'), { recursive: true })
      fs.writeFileSync(path.join(root, 'src', 'payment.ts'), 'export function charge(amount: number): number {\n  if (amount <= 0) throw new Error("geçersiz tutar")\n  return Math.round(amount * 100) / 100\n}\n')
      fs.writeFileSync(path.join(root, 'src', 'login.ts'), 'export function login(user: string, pass: string): boolean {\n  return user.length > 0 && pass.length >= 8\n}\n')
      fs.writeFileSync(path.join(root, 'package.json'), '{ "name": "demo", "version": "1.0.0" }\n')
      const { db } = openDatabase(':memory:')
      const repos = createRepos(db)
      const settings = new SettingsService(repos.kv)
      settings.update({ permissions: { defaultMode: 'auto' } })
      const cipher = { isEncryptionAvailable: () => true, encryptString: (x: string) => Buffer.from(x), decryptString: (b: Buffer) => b.toString() }
      const secrets = new SecretStore(db, cipher)
      secrets.set(secretNameFor('openrouter'), KEY!)
      const calls: Array<{ sessionId: string | undefined; usage: ProviderUsage | null }> = []
      const sent: Array<{ tools: string; messages: string[]; opts: string }> = []
      const p = model.pricing
      const stream: typeof streamChat = async function* (o) {
        const chars = JSON.stringify(o.messages).length + JSON.stringify(o.tools ?? []).length
        const worst = (chars / 3) * Math.max(p.prompt, p.cacheWrite ?? p.prompt * 2) + 4000 * p.completion
        guard.reserve(worst, `ajan isteği ${calls.length + 1}`)
        const rec = { sessionId: o.cache?.sessionId, usage: null as ProviderUsage | null }
        calls.push(rec)
        sent.push({ tools: JSON.stringify(o.tools ?? []), messages: o.messages.map((m) => JSON.stringify(m)), opts: JSON.stringify({ ...o, messages: undefined, tools: undefined, apiKey: undefined, signal: undefined, headers: undefined }) })
        try {
          for await (const e of streamChat(o)) {
            if (e.type === 'usage') {
              const { type: _t, ...u } = e
              rec.usage = u
            }
            yield e
          }
        } finally {
          guard.add(rec.usage?.costUsd, worst)
        }
      }
      const agent = new AgentRuntime({
        repos,
        settings,
        catalog: { find: async () => model, status: async () => [] } as never,
        registry: createDefaultRegistry(),
        permissions: new PermissionEngine(),
        ptys,
        backups: new BackupStore(path.join(dir, 'b')),
        providers: new ProviderRegistry(settings, secrets, repos.customProviders),
        stream,
        emit: () => {}
      })
      const proj = repos.projects.upsert('proj', root)
      const sess = repos.sessions.create(proj.id, 'canlı', 'openrouter', MODEL!)
      await agent.send(sess.id, 'src/payment.ts ve src/login.ts dosyalarını read_file ile tek tek oku, sonra her fonksiyonun ne yaptığını birer cümleyle yaz. Dosya değiştirme.').done
      await agent.send(sess.id, 'charge fonksiyonu 0 tutarla çağrılırsa ne olur? Tek cümle.').done

      const recs = repos.usage.list({ sessionId: sess.id })
      const tot = repos.usage.totalsForSession(sess.id)
      const sids = [...new Set(calls.map((c) => c.sessionId))]
      // Teşhis: her istek bir öncekinin önekini koruyor mu? (ilk farklı mesajın sırası ve kısa farkı)
      report.meta.prefixDiff = sent.slice(1).map((cur, i) => {
        const prev = sent[i]!
        const k = prev.messages.findIndex((m, j) => cur.messages[j] !== m)
        return { call: i + 2, toolsSame: cur.tools === prev.tools, optsPrev: prev.opts, optsCur: cur.opts, curLen: cur.messages.length, lastCur: cur.messages.slice(prev.messages.length).map((x) => x.slice(0, 300)), firstDiff: k, prevLen: prev.messages.length, prev: k >= 0 ? prev.messages[k]!.slice(0, 600) : null, cur: k >= 0 ? (cur.messages[k] ?? '').slice(0, 600) : null }
      })
      report.meta.agent = {
        calls: calls.length,
        sessionIds: sids,
        perCall: recs.map((r) => ({ input: r.inputTokens, cached: r.cachedTokens, write: r.cacheWriteTokens, output: r.outputTokens, cost: r.costUsd, costSource: r.costSource, provider: r.upstreamProvider })),
        totals: tot
      }
      report.add({ id: 'agent-session', title: 'Ajan adımlarında sabit session_id', verdict: calls.length > 1 && sids.length === 1 && sids[0] === `cp-${sess.id}` ? 'PASS' : 'FAIL', detail: `${calls.length} istek, kimlikler: ${sids.join(', ')}` })
      report.add({ id: 'agent-provider', title: 'Gerçek sağlayıcı kaydı (upstream_provider)', verdict: recs.length && recs.every((r) => r.upstreamProvider) ? 'PASS' : 'FAIL', detail: `sağlayıcılar: ${recs.map((r) => r.upstreamProvider ?? 'bildirilmedi').join(' → ')}` })
      const hit = tot.cached > 0
      report.add({ id: 'agent-hit', title: 'Ajan döngüsünde gerçek cache read', verdict: hit ? 'PASS' : 'FAIL', detail: `toplam giriş ${tot.input}, önbellekten ${tot.cached}, yazılan ${tot.cacheWrite}, isabet %${tot.input ? Math.round((tot.cached / tot.input) * 100) : 0}` })
      report.add({ id: 'agent-savings', title: 'Ölçülen net cache tasarrufu (kayıttaki fiyatla)', verdict: hit && (tot.cacheSavingsUnknownCalls ?? 0) === 0 ? 'PASS' : 'NOT TESTED', detail: `net tasarruf $${(tot.cacheSavingsUsd ?? 0).toFixed(6)}, fiyatı bilinmeyen çağrı ${tot.cacheSavingsUnknownCalls ?? 0}, gerçekleşen maliyet $${(tot.costUsd ?? 0).toFixed(6)}` })
      expect(calls.length).toBeGreaterThan(1)
    } finally {
      ptys.disposeAll()
      fs.rmSync(dir, { recursive: true, force: true })
    }
  }, 300_000)
})

afterAll(() => {
  if (!ready) report.add({ id: 'all', title: 'Gerçek prompt önbelleği testi', verdict: 'NOT TESTED', detail: !KEY ? 'OPENROUTER_API_KEY ortamda yok (kullanıcı anahtarı bekleniyor)' : 'CP_OR_MODEL seçilmedi' })
  report.meta.spentUsd = guard.spent
  console.log(`Sonuç: ${report.write()} · harcanan ≈ $${guard.spent.toFixed(5)}`)
})

it('düzenek yüklenir', () => expect(true).toBe(true))
