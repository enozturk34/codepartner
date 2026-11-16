// Aşama 10.5 — Akıllı Model Yönlendirici, GERÇEK sağlayıcılarla (mock sonuçlarından ayrı raporlanır).
//   Yerel (anahtar gerekmez):  npx vitest run -c vitest.live.config.mts tests/live/phase97/router.live.test.ts
//   Bulut (OpenRouter, bütçe sınırlı; anahtar gizli sorulur):  npm run test:real -- router --max-usd 0.02
// Kurallar: anahtarlar yalnızca ortam değişkeninden okunur, hiçbir yere yazılmaz; her ücretli çağrıdan önce en kötü durum
// maliyeti bütçeyle karşılaştırılır. Çalıştırılamayan maddeler NOT TESTED + gerekçe olarak raporlanır (sonuç uydurulmaz).
// Sonuç: tests/live/phase97/results/router.json
import { ACCOUNT_POLICY_RE } from '../../../src/main/agent/routing/service'
import { describe, it, afterAll, expect } from 'vitest'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync, realpathSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { openDatabase } from '../../../src/main/persistence/db'
import { createRepos } from '../../../src/main/persistence/repositories'
import { SettingsService } from '../../../src/main/settings'
import { AgentRuntime, type StreamFn } from '../../../src/main/agent/runtime'
import { createDefaultRegistry } from '../../../src/main/tools/registry'
import { PermissionEngine } from '../../../src/main/permissions/permission-engine'
import { PtyManager } from '../../../src/main/terminal/pty-manager'
import { BackupStore } from '../../../src/main/changes/revert'
import { ProviderRegistry, secretNameFor } from '../../../src/main/providers/registry'
import { ModelCatalog } from '../../../src/main/providers/catalog'
import { SecretStore, type Cipher } from '../../../src/main/security/secrets'
import { streamChat } from '../../../src/main/providers/openai-compatible'
import { buildRegistry } from '../../../src/main/agent/routing/registry'
import { analyzeTask } from '../../../src/main/agent/routing/analyze'
import { selectModel } from '../../../src/main/agent/routing/select'
import { profileFor } from '../../../src/main/agent/routing/profiles'
import { DEFAULT_ROUTING_WEIGHTS, QUALITY_TIERS, type RegistryEntry } from '../../../src/shared/routing-types'
import type { OrchestrationView, ProviderStatus } from '../../../src/shared/types'
import { LiveReport, SpendGuard, env, num } from './common'

// Yalnızca gerçek anahtar biçimi kabul edilir (ortamdaki yer tutucu değerler kullanılmaz)
const RAW_OR_KEY = env('OPENROUTER_API_KEY') ?? ''
const OR_KEY = /^sk-or-/.test(RAW_OR_KEY) ? RAW_OR_KEY : ''
const MAX_USD = num('CP_MAX_USD', 0.02)
const report = new LiveReport('router', [OR_KEY, RAW_OR_KEY])
const cipher: Cipher = { isEncryptionAvailable: () => true, encryptString: (s) => Buffer.from(s).reverse(), decryptString: (b) => Buffer.from(b).reverse().toString() }
const base = realpathSync.native(mkdtempSync(path.join(os.tmpdir(), 'cp-live-route-')))
const { db } = openDatabase(':memory:')
const repos = createRepos(db)
const settings = new SettingsService(repos.kv)
const secrets = new SecretStore(db, cipher)
if (OR_KEY) secrets.set(secretNameFor('openrouter'), OR_KEY)
const providers = new ProviderRegistry(settings, secrets, repos.customProviders)
const catalog = new ModelCatalog(settings, providers, repos.customProviders, repos.kv)
settings.update({
  permissions: { defaultMode: 'auto' },
  // Aşama 10.6: Orchestrator + görev başına yönlendirme Intelligent modun özelliği (varsayılan Manual'da kapalı)
  modes: { default: 'intelligent' },
  orchestrator: { enabled: true, centralModel: null, planApproval: 'auto', maxTasks: 4, maxAgents: 4, maxConcurrent: 2 },
  routing: { enabled: true },
  agent: { subagentMaxSteps: 8, maxSteps: 10 }
})
const ptys = new PtyManager({ onData: () => {}, onExit: () => {} })
const requests: Array<{ model: string; system: string }> = []
const stream: StreamFn = (o) => {
  requests.push({ model: o.model, system: (typeof o.messages[0]?.content === 'string' ? (o.messages[0].content as string) : '').slice(0, 80) })
  return streamChat(o)
}
const agent = new AgentRuntime({ repos, settings, catalog, registry: createDefaultRegistry(), permissions: new PermissionEngine(), ptys, backups: new BackupStore(path.join(base, 'backups')), providers, stream, emit: () => {} })

const statuses: ProviderStatus[] = await catalog.status(true)
const localStatus = statuses.filter((p) => p.locality === 'local' && p.connected && p.models.length)
const localModel = localStatus.flatMap((p) => p.models).find((m) => /gemma/i.test(m.id)) ?? localStatus.flatMap((p) => p.models)[0]
report.meta.local = localModel ? `${localModel.providerId}/${localModel.id}` : null
report.meta.maxUsd = MAX_USD

function project(name: string): string {
  const root = path.join(base, name)
  mkdirSync(path.join(root, 'src'), { recursive: true })
  writeFileSync(path.join(root, 'README.md'), '# Hesap Makinesi\nKüçük bir TypeScript hesap makinesi kütüphanesi.\n')
  writeFileSync(path.join(root, 'src', 'math.ts'), 'export const add = (a: number, b: number) => a + b\nexport const div = (a: number, b: number) => a / b // sıfıra bölme kontrolü yok\n')
  return repos.projects.upsert(name, root).id
}
const latest = (sid: string): OrchestrationView => agent.orchestrations(sid)[0]!
const rank = (t: string | null): number => QUALITY_TIERS.indexOf((t ?? 'standard') as never)

afterAll(() => {
  ptys.disposeAll()
  if (report.checks.length) console.log(`Sonuç: ${report.write()}`)
  rmSync(base, { recursive: true, force: true })
})

describe('Akıllı model yönlendirici — gerçek sağlayıcılar', () => {
  const T = { timeout: 1_800_000 }
  let reg: RegistryEntry[] = []

  it('R1) Model Yetenek Kaydı gerçek yerel sağlayıcıdan (Ollama /api/show)', T, async () => {
    reg = await agent.routingRegistry(true)
    const locals = reg.filter((e) => e.kind === 'llm' && e.locality === 'local' && e.available)
    if (!locals.length) {
      report.add({ id: 'R1', title: 'Kayıt: gerçek yerel modeller', verdict: 'NOT TESTED', detail: 'Bağlı yerel sağlayıcı/model yok (Ollama/LM Studio kapalı)' })
      return
    }
    const ok = locals.every((e) => e.capabilities.tool_calling.source !== 'unknown' && e.pricePerMTok?.output === 0 && e.priceSource === 'provider_verified')
    report.add({
      id: 'R1',
      title: 'Kayıt: gerçek yerel modeller kaynak etiketli (tool calling, vision, reasoning, bağlam, $0)',
      verdict: ok ? 'PASS' : 'FAIL',
      detail: locals
        .map((e) => `${e.ref.providerId}/${e.ref.modelId}: tools=${e.capabilities.tool_calling.value}(${e.capabilities.tool_calling.source}), vision=${e.capabilities.vision.value}, reasoning=${e.capabilities.reasoning.value}, ses girişi=${e.capabilities.audio_input.value}(${e.capabilities.audio_input.source}), bağlam=${e.contextLength ?? '?'}, kademe=${e.tier ?? '?'} (${e.tierNote ?? '—'})`)
        .join(' | '),
      data: { media: reg.filter((e) => e.kind === 'media').map((e) => ({ id: e.ref.modelId, available: e.available, reason: e.availabilityReason, license: e.license })) }
    })
    expect(locals.length).toBeGreaterThan(0)
  })

  it('R2) gerçek OpenRouter kataloğu üzerinde seçim (dinamik fiyat; model çağrısı yok, $0)', T, async () => {
    let list = await catalog.openRouterCatalog(true).catch((e: Error) => {
      report.add({ id: 'R2', title: 'Gerçek OpenRouter kataloğu üzerinde seçim', verdict: 'NOT TESTED', detail: `Katalog alınamadı: ${e.message}` })
      return null
    })
    if (!list) return
    list = list.filter((m) => !m.pricingVariable)
    // Kuru çalıştırma: anahtar olmasa da katalog meta verisiyle karar verilir (bulut modelleri kullanılabilir varsayılır)
    const dry = buildRegistry({
      statuses: [{ providerId: 'openrouter', kind: 'openrouter', name: 'OpenRouter', locality: 'cloud', enabled: true, baseUrl: '', connected: true, hasKey: true, needsKey: false, models: [], checkedAt: Date.now() }],
      openRouterCatalog: list,
      claude: null,
      media: { tts: { installed: false, enabled: false, engine: 'ema' }, image: { installed: false, enabled: false }, video: { available: false, enabled: false } },
      perf: null,
      benchmark: [],
      overrides: []
    })
    const decide = (text: string) => {
      const a = analyzeTask({ text, historyTokens: 0, preferLocal: false, quality: 'balanced', latency: 'balanced', budgetUsd: null, toolsEnabled: true })
      return selectModel({ analysis: a, profile: profileFor(a), registry: dry, perf: null, benchmark: [], weights: DEFAULT_ROUTING_WEIGHTS, autoCloudProviders: ['openrouter'], pin: null, manual: null, preferred: [], current: null, budget: { limitUsd: null, label: null } })
    }
    const simple = decide('utils.ts dosyasına iki sayıyı toplayan bir fonksiyon ekle')
    const complex = decide('Uçtan uca bir e-ticaret uygulaması geliştir:\n- ürün kataloğu\n- sepet ve ödeme modülleri\n- kullanıcı girişi ve yönetim paneli\nAyrıca testleri yaz.')
    const image = decide('Ürün için bir logo görsel üret')
    const tierOf = (m: { modelId: string } | null) => dry.find((e) => e.ref.modelId === m?.modelId)?.tier ?? null
    const hasStrong = dry.some((e) => e.available && e.capabilities.tool_calling.value === 'yes' && rank(e.tier) >= rank('strong'))
    const families = { 'Fable 5.2': /fable[\s._-]*5[\s._-]*2(?![0-9])/i, 'Opus 5.5': /opus[\s._-]*5[\s._-]*5(?![0-9])/i, 'Sonnet 5.5': /sonnet[\s._-]*5[\s._-]*5(?![0-9])/i }
    const famHits = Object.fromEntries(Object.entries(families).map(([k, re]) => [k, list!.filter((m) => re.test(`${m.id} ${m.displayName}`)).map((m) => m.id).slice(0, 3)]))
    const imageModels = image.engineCandidates.filter((c) => c.excluded && /öneri/.test(c.excluded))
    const ok =
      !!simple.chosen &&
      !!complex.chosen &&
      (simple.estimatedCostUsd ?? 0) <= (complex.estimatedCostUsd ?? Infinity) &&
      (!hasStrong || rank(tierOf(complex.chosen)) >= rank('strong')) &&
      image.chosen === null &&
      image.engine === null
    report.add({
      id: 'R2',
      title: 'Gerçek OpenRouter kataloğunda: basit → ekonomik, karmaşık → güçlü, görsel → LLM seçilmez (yalnızca öneri)',
      verdict: ok ? 'PASS' : 'FAIL',
      detail: `${list.length} model (fiyatlar sağlayıcıdan). basit: ${simple.chosen?.modelId} ($${simple.estimatedCostUsd?.toFixed(5)}, ${tierOf(simple.chosen)}); karmaşık: ${complex.chosen?.modelId} ($${complex.estimatedCostUsd?.toFixed(5)}, ${tierOf(complex.chosen)}); görsel: seçim=${image.chosen ? image.chosen.modelId : 'yok'}, görsel çıktılı bulut modeli (öneri) ${imageModels.length}; rol profili aileleri katalogda: ${JSON.stringify(famHits)}`,
      data: { simpleRationale: simple.rationale, complexRationale: complex.rationale, imageOptions: image.options.slice(0, 5) }
    })
    expect(simple.chosen).not.toBeNull()
  })

  it('R3) gerçek Ollama ile orchestrator: görev başına karar kaydı, ajan bağlantısı ve doğru muhasebe', T, async () => {
    if (!localModel) {
      report.add({ id: 'R3', title: 'Gerçek yerel modelle karar kaydı ve muhasebe', verdict: 'NOT TESTED', detail: 'Yerel model yok' })
      return
    }
    const pid = project('r3')
    const s = repos.sessions.create(pid, 'canlı-r3', localModel.providerId, localModel.id)
    requests.length = 0
    await agent.send(
      s.id,
      'Bu proje için iki ayrı uzmanlık gerektiren bir iş var ve ikisini AYRI alt ajanlara dağıtmanı istiyorum: (1) araştırma ajanı src/math.ts dosyasını okuyup fonksiyonlarını özetlesin; (2) ardından inceleme ajanı bu özete dayanarak src/math.ts için olası hataları listelesin. İkinci görev birinciye bağlı olsun. Sonunda kısa bir rapor hazırla.'
    ).done
    const o = latest(s.id)
    const recs = agent.routingDecisions({ orchestrationId: o.id })
    const main = recs.find((r) => !r.taskId)
    const tasks = recs.filter((r) => r.taskId)
    const totals = repos.usage.totalsByAgent(recs.map((r) => r.agentId).filter((x): x is string => !!x))
    const mismatch = recs.filter((r) => r.agentId && (r.actual?.calls ?? 0) !== (totals.get(r.agentId)?.calls ?? 0))
    const linked = tasks.filter((r) => r.agentId)
    const usedModels = [...new Set(requests.filter((q) => /ajanısın/.test(q.system)).map((q) => q.model))]
    // Sahte başarı yok: görev gerçekten tamamlanmalı ve sağlayıcı token bildirmiş olmalı
    // Kaydın doğruluğu: ajan bağlantısı, orchestration sonucuyla aynı durum, sağlayıcının bildirdiği gerçek token (uydurma yok)
    const expected = o.status === 'completed' ? 'completed' : o.status === 'failed' ? 'failed' : o.status === 'rejected' ? 'skipped' : 'cancelled'
    const mainOk = !!main && main.agentId === o.mainAgentId && main.profile === 'orchestrator' && main.status === expected && (main.actual?.calls ?? 0) > 0 && (main.actual?.input ?? 0) > 0
    const detail = `mod=${o.mode}, durum=${o.status}, hata=${(o.error ?? '—').slice(0, 300)}; merkezi karar: kaynak=${main?.source}, durum=${main?.status}, çağrı=${main?.actual?.calls}, token=${main?.actual?.input}/${main?.actual?.output}; görev kararları=${tasks.length} (ajan bağlı ${linked.length}): ${tasks.map((r) => `${r.taskId}:${r.category}→${r.chosen?.modelId}[${r.source}] ${r.status} çağrı=${r.actual?.calls ?? 0} tahmin=${r.estimatedInputTokens}+${r.estimatedOutputTokens} gerçek=${r.actual?.input ?? 0}+${r.actual?.output ?? 0}`).join('; ')}; aday notu: ${tasks[0]?.decision.candidateNote ?? '—'}; alt ajan modelleri: ${usedModels.join(',') || '—'}; kullanım uyuşmazlığı=${mismatch.length}; görev hataları: ${o.tasks.filter((t) => t.error).map((t) => `${t.id}: ${(t.error ?? '').slice(0, 200)}`).join(' | ') || '—'}`
    if (o.mode !== 'delegate') {
      report.add({ id: 'R3a', title: 'Merkezi model kararı doğru kaydedildi (ajan, sonuç durumu, gerçek token)', verdict: mainOk && mismatch.length === 0 ? 'PASS' : 'FAIL', detail })
      report.add({ id: 'R3b', title: 'Görev başına karar + ajan bağlantısı (gerçek model)', verdict: 'NOT TESTED', detail: `Gerçek model görevi alt ajanlara bölmedi (mod=${o.mode}); görev kararları oluşmadı. ${detail}` })
      return
    }
    report.add({ id: 'R3a', title: 'Merkezi model kararı doğru kaydedildi (ajan, sonuç durumu, gerçek token)', verdict: mainOk && mismatch.length === 0 ? 'PASS' : 'FAIL', detail })
    const statusOf = (id: string | null) => o.tasks.find((t) => t.id === id)?.status
    const tasksOk = tasks.length > 0 && tasks.every((r) => r.decision?.rationale?.length && r.decision.candidates.length >= 1 && (statusOf(r.taskId) === 'completed' ? r.status === 'completed' : r.status !== 'completed')) && linked.every((r) => (r.actual?.calls ?? 0) > 0 && r.chosen && usedModels.includes(r.chosen.modelId)) && linked.some((r) => r.status === 'completed' && (r.actual?.input ?? 0) > 0) && mismatch.length === 0
    report.add({ id: 'R3b', title: 'Görev başına karar + ajan bağlantısı + gerçek kullanım (usage_records) eşleşmesi', verdict: tasksOk ? 'PASS' : 'FAIL', detail })
    expect(o.status).not.toBe('analyzing')
  })

  it('R4) sabit model gerçek kayıtta yok → otomatik değiştirilmez, onay beklenir, istek gönderilmez', T, async () => {
    if (!localModel) {
      report.add({ id: 'R4', title: 'Sabitleme korunur (gerçek kayıt)', verdict: 'NOT TESTED', detail: 'Yerel model yok' })
      return
    }
    settings.setRoutingPin('researcher', { providerId: 'ollama', modelId: 'cp-yok-model:1b' })
    settings.setRoutingPin('senior_coder', { providerId: 'ollama', modelId: 'cp-yok-model:1b' })
    settings.setRoutingPin('routine_coder', { providerId: 'ollama', modelId: 'cp-yok-model:1b' })
    agent.router.invalidate()
    const pid = project('r4')
    const s = repos.sessions.create(pid, 'canlı-r4', localModel.providerId, localModel.id)
    requests.length = 0
    let seen: OrchestrationView | null = null
    const timer = setInterval(() => {
      const o = agent.orchestrations(s.id)[0]
      if (o?.status === 'awaiting_approval' && !seen) {
        seen = o
        agent.decidePlan(o.id, 'reject')
      }
    }, 300)
    await agent
      .send(s.id, 'İki AYRI alt ajan kullan: (1) araştırma ajanı src/math.ts dosyasını okuyup özetlesin; (2) ardından inceleme ajanı olası hataları listelesin. İkinci görev birinciye bağlı olsun.')
      .done.finally(() => clearInterval(timer))
    settings.setRoutingPin('researcher', null)
    settings.setRoutingPin('senior_coder', null)
    settings.setRoutingPin('routine_coder', null)
    const o = latest(s.id)
    const pinned = o.tasks.filter((t) => t.routing?.source === 'pinned')
    const sentToMissing = requests.some((q) => q.model === 'cp-yok-model:1b')
    if (o.mode !== 'delegate' || !pinned.length) {
      report.add({ id: 'R4', title: 'Sabit model erişilemez → otomatik değiştirilmez (gerçek kayıt)', verdict: 'NOT TESTED', detail: `Gerçek model planı sabitlenen role düşen bir görevle üretmedi (mod=${o.mode}, roller=${o.tasks.map((t) => t.role).join(',')}); istek gönderildi mi: ${sentToMissing}` })
      return
    }
    const ok = !!seen && pinned.every((t) => t.status !== 'completed' && t.routing!.blocked && /otomatik olarak değiştirilmedi/.test(t.error ?? '')) && !sentToMissing && o.status === 'rejected'
    report.add({
      id: 'R4',
      title: 'Sabit model erişilemez → otomatik değiştirilmez, "otomatik uygula" modunda bile onay beklenir',
      verdict: ok ? 'PASS' : 'FAIL',
      detail: `onay bekledi=${!!seen}, durum=${o.status}, sabit görevler: ${pinned.map((t) => `${t.id}(${t.role}) ${t.status}: ${(t.error ?? '').slice(0, 100)}`).join('; ')}; eksik modele istek=${sentToMissing}`
    })
  })

  it('R5) gerçek OpenRouter çağrısı: yönlendiricinin seçtiği bulut modeli, karar kaydı ve maliyet muhasebesi (bütçe sınırlı)', T, async () => {
    if (!OR_KEY) {
      report.add({ id: 'R5', title: 'Gerçek OpenRouter çağrısı ile karar kaydı ve maliyet', verdict: 'NOT TESTED', detail: `${RAW_OR_KEY ? `Ortamdaki OPENROUTER_API_KEY geçerli anahtar biçiminde değil (${RAW_OR_KEY.length} karakter, "sk-or-" ile başlamıyor); kullanılmadı.` : 'OPENROUTER_API_KEY yok.'} Çalıştırmak için kendi terminalinizde: npm run test:real -- router --max-usd 0.02` })
      return
    }
    const guard = new SpendGuard(MAX_USD)
    const TASK = 'README.md dosyasını oku ve projeyi tek cümleyle özetle.'
    // Bir deneme: yönlendiricinin seçtiği modeli merkezi model olarak sabitleyip gerçek görev çalıştırır
    const attempt = async (tag: string) => {
      agent.router.invalidate()
      const full = await agent.routingRegistry(true)
      const cloud = full.filter((e) => e.ref.providerId === 'openrouter')
      const d = await agent.router.decide({ text: TASK, historyTokens: 0, autoCloudProviders: ['openrouter'], budget: { limitUsd: MAX_USD / 4, label: 'canlı test bütçesi' } }, cloud)
      if (!d.chosen) return { d, cloud, skipped: `Bütçe içinde model seçilemedi: ${d.rationale.join(' | ')}` } as const
      const e = cloud.find((x) => x.ref.modelId === d.chosen!.modelId)!
      // En kötü durum: 3 merkezi çağrı × (12k giriş + 2k çıkış)
      const worst = e.pricePerMTok ? (3 * (12_000 * e.pricePerMTok.input + 2_000 * e.pricePerMTok.output)) / 1e6 : null
      guard.reserve(worst, `R5${tag}`)
      settings.update({ orchestrator: { centralModel: d.chosen, cloudAck: true, taskBudgetUsd: MAX_USD / 2 }, router: { preferLocal: false } })
      const pid = project(`r5${tag}`)
      const s = repos.sessions.create(pid, `canlı-r5${tag}`, 'openrouter', d.chosen.modelId)
      await agent.send(s.id, TASK).done
      settings.update({ orchestrator: { centralModel: null, cloudAck: false, taskBudgetUsd: null } })
      const o = latest(s.id)
      const main = agent.routingDecisions({ orchestrationId: o.id }).find((r) => !r.taskId)
      const t = repos.usage.totalsByAgent([o.mainAgentId]).get(o.mainAgentId)
      guard.add(t?.costUsd, worst ?? 0)
      return { d, e, o, main, t, cloud, sid: s.id } as const
    }
    let a1: Awaited<ReturnType<typeof attempt>>
    try {
      a1 = await attempt('')
    } catch (err) {
      report.add({ id: 'R5', title: 'Gerçek OpenRouter çağrısı ile karar kaydı ve maliyet', verdict: 'BLOCKED', detail: (err as Error).message })
      return
    }
    if ('skipped' in a1) {
      report.add({ id: 'R5', title: 'Gerçek OpenRouter çağrısı ile karar kaydı ve maliyet', verdict: 'FAIL', detail: a1.skipped ?? 'Bütçe içinde model seçilemedi' })
      return
    }
    let final = a1
    // Aşama 10.7: hesap politikası engeli → yönlendirici engeli kaydeder, yeniden karar engelli modeli (ve $0 modelleri) seçmez
    const timedOut = /bağlantı zaman aşımı|akış zaman aşımı/i.test(a1.o.error ?? '')
    if (ACCOUNT_POLICY_RE.test(a1.o.error ?? '') || timedOut) {
      const firstFree = !!a1.e.free
      // 1.0.0: yanıt vermeyen bulut model (zaman aşımı) de hesap engeli gibi yeniden kararda seçilmemeli
      const reason = timedOut ? agent.router.unresponsiveReason(a1.d.chosen!) : agent.router.accountBlockReason(a1.d.chosen!, firstFree)
      let retry: Awaited<ReturnType<typeof attempt>> | null = null
      let retryErr: string | null = null
      try {
        retry = await attempt('b')
      } catch (err) {
        retryErr = (err as Error).message
      }
      const d2 = retry?.d
      const avoided = !!d2?.chosen && d2.chosen.modelId !== a1.d.chosen!.modelId && (timedOut || !(retry && 'cloud' in retry && retry.cloud.find((x) => x.ref.modelId === d2.chosen!.modelId)?.free && firstFree))
      const blockedExcluded = d2?.candidates.find((c) => c.ref.modelId === a1.d.chosen!.modelId)?.excluded ?? null
      report.add({
        id: timedOut ? 'R5b' : 'R5a',
        title: timedOut ? 'Yanıt vermeyen bulut model (zaman aşımı) tanınır; yeniden kararda seçilmez' : 'Hesap politikası engeli tanınır; yeniden kararda engellenen model (ücretsiz-model engelinde $0 modeller) seçilmez',
        verdict: reason && avoided && blockedExcluded ? 'PASS' : 'FAIL',
        detail: `ilk seçim ${a1.d.chosen!.modelId} (ücretsiz=${firstFree}) → hata: ${(a1.o.error ?? '').slice(0, 160)}; kayıtlı engel: ${reason ?? 'YOK'}; yeniden seçim: ${d2?.chosen?.modelId ?? retryErr ?? ('skipped' in (retry ?? {}) ? (retry as { skipped: string }).skipped : '—')}; ilk modelin yeni karardaki durumu: ${blockedExcluded ?? 'elenmedi'}`
      })
      if (!retry || 'skipped' in retry) {
        report.add({ id: 'R5', title: 'Gerçek OpenRouter çağrısı ile karar kaydı ve maliyet', verdict: retryErr ? 'BLOCKED' : 'FAIL', detail: retryErr ?? (retry as { skipped: string } | null)?.skipped ?? 'yeniden deneme yapılamadı' })
        return
      }
      final = retry
    }
    // 1.0.0: yeniden denemede seçilen model de yanıt vermezse (zaman aşımı) yönlendirici onu da dışlar; bir kez daha denenir
    if (final !== a1 && !('skipped' in final) && /bağlantı zaman aşımı|akış zaman aşımı/i.test(final.o.error ?? '')) {
      const prev = final
      const reason = agent.router.unresponsiveReason(prev.d.chosen!)
      let retry: Awaited<ReturnType<typeof attempt>> | null = null
      let retryErr: string | null = null
      try {
        retry = await attempt('c')
      } catch (err) {
        retryErr = (err as Error).message
      }
      const d3 = retry?.d
      // Karar kaydı elenen adaylardan en fazla 12'sini gösterir; dışlama kayıt girdisinden (kullanılabilirlik + gerekçe) okunur
      const regEntry = retry && 'cloud' in retry ? retry.cloud.find((x) => x.ref.modelId === prev.d.chosen!.modelId) : undefined
      const excluded = d3?.candidates.find((c) => c.ref.modelId === prev.d.chosen!.modelId)?.excluded ?? (regEntry && !regEntry.available ? `Kullanılamıyor: ${regEntry.availabilityReason}` : null)
      report.add({
        id: 'R5b',
        title: 'Yanıt vermeyen bulut model (zaman aşımı) tanınır; yeniden kararda seçilmez',
        verdict: reason && d3?.chosen && d3.chosen.modelId !== prev.d.chosen!.modelId && excluded ? 'PASS' : 'FAIL',
        detail: `yanıt vermeyen ${prev.d.chosen!.modelId} → hata: ${(prev.o.error ?? '').slice(0, 140)}; kayıtlı engel: ${reason ?? 'YOK'}; yeniden seçim: ${d3?.chosen?.modelId ?? retryErr ?? '—'}; eski modelin yeni karardaki durumu: ${excluded ?? 'elenmedi'}`
      })
      if (!retry || 'skipped' in retry) {
        report.add({ id: 'R5', title: 'Gerçek OpenRouter çağrısı ile karar kaydı ve maliyet', verdict: retryErr ? 'BLOCKED' : 'FAIL', detail: retryErr ?? (retry as { skipped: string } | null)?.skipped ?? 'yeniden deneme yapılamadı' })
        return
      }
      final = retry
    }
    const { d, o, main, t } = final
    // Teşhis (başarısızlıkta): oturumdaki mesajların rolü, uzunluğu ve bitiş nedeni
    const diag = o.status === 'completed' ? '' : '; mesajlar: ' + repos.messages.list(final.sid).map((m) => `${m.role}:${m.content.length}${m.meta?.finishReason ? '/' + m.meta.finishReason : ''}`).join(', ')
    const ok = !!main && o.status === 'completed' && main.status === 'completed' && main.source === 'pinned' && main.chosen?.modelId === d.chosen!.modelId && (main.actual?.calls ?? 0) > 0 && (main.actual?.input ?? 0) > 0 && Math.abs((main.actual?.costUsd ?? -1) - (t?.costUsd ?? -2)) < 1e-9 && guard.spent <= MAX_USD
    report.add({
      id: 'R5',
      title: 'Gerçek OpenRouter: yönlendirici seçimi bütçe içinde, karar kaydı ve maliyet usage_records ile eşleşir',
      verdict: ok ? 'PASS' : 'FAIL',
      detail: `${final === a1 ? '' : 'yeniden deneme: '}hata=${(o.error ?? '—').slice(0, 300)}; seçilen ${d.chosen!.modelId} (tahmini $${d.estimatedCostUsd?.toFixed(6)}; gerekçe: ${d.rationale.slice(0, 2).join(' / ')}); mod=${o.mode}, durum=${o.status}; karar kaynağı=${main?.source}, çağrı=${main?.actual?.calls}, gerçek maliyet $${(t?.costUsd ?? 0).toFixed(6)} (bilinmeyen maliyetli çağrı ${t?.unknownCostCalls ?? 0}); toplam harcama $${guard.spent.toFixed(6)} / bütçe $${MAX_USD}${diag}`
    })
  })
})
