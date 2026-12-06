// Aşama 9.3: sağlayıcı prompt önbelleği — plan, istek gövdesi, yapışkan oturum, istem sırası, analitik, TTL maliyeti.
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, realpathSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { openDatabase } from '../src/main/persistence/db'
import { createRepos, type Repos } from '../src/main/persistence/repositories'
import { SettingsService } from '../src/main/settings'
import { SecretStore, type Cipher } from '../src/main/security/secrets'
import { ProviderRegistry, secretNameFor } from '../src/main/providers/registry'
import { AgentRuntime, type StreamFn } from '../src/main/agent/runtime'
import { createDefaultRegistry } from '../src/main/tools/registry'
import { PermissionEngine } from '../src/main/permissions/permission-engine'
import { PtyManager } from '../src/main/terminal/pty-manager'
import { BackupStore } from '../src/main/changes/revert'
import { planCache, ttlComparison, cacheFamily, minCacheTokens } from '../src/main/providers/prompt-cache'
import { streamChat, type ChatMessageIn, type ProviderChatEvent, type StreamChatOptions } from '../src/main/providers/openai-compatible'
import { mapOpenRouterModel } from '../src/main/providers/openrouter'
import { cacheAnalytics } from '../src/main/usage/cache-analytics'
import { startMockServer } from './mock-llm-server.mts'
import type { ModelCatalog } from '../src/main/providers/catalog'
import type { ModelInfo } from '../src/shared/types'

const cipher: Cipher = { isEncryptionAvailable: () => true, encryptString: (s) => Buffer.from(s).reverse(), decryptString: (b) => Buffer.from(b).reverse().toString() }
const base = { estimatedPrefixTokens: 5000, multiStep: true, priorTurns: 0, stableSessionId: 'cp-s1' }

describe('Önbellek planı (yalnızca belgelenmiş yöntemler)', () => {
  it('Anthropic: otomatik 5 dk, agresif 1 sa; tek seferlik kısa istekte kapalı; Disabled hiçbir şey göndermez', () => {
    expect(planCache({ ...base, providerId: 'openrouter', modelId: 'anthropic/claude-sonnet-x', mode: 'automatic' })).toMatchObject({ kind: 'anthropic', ttl: '5m', topLevel: { type: 'ephemeral' }, sessionId: 'cp-s1' })
    const agg = planCache({ ...base, providerId: 'openrouter', modelId: 'anthropic/claude-sonnet-x', mode: 'aggressive' })
    expect(agg).toMatchObject({ kind: 'anthropic', ttl: '1h', topLevel: { type: 'ephemeral', ttl: '1h' } })
    const once = planCache({ ...base, multiStep: false, priorTurns: 0, providerId: 'openrouter', modelId: 'anthropic/claude-sonnet-x', mode: 'automatic' })
    expect(once.kind).toBe('none')
    expect(once.topLevel).toBeUndefined()
    // Agresif modda tek seferlik istekte de yazılır
    expect(planCache({ ...base, multiStep: false, providerId: 'openrouter', modelId: 'anthropic/claude-sonnet-x', mode: 'aggressive' }).kind).toBe('anthropic')
    const off = planCache({ ...base, providerId: 'openrouter', modelId: 'anthropic/claude-sonnet-x', mode: 'disabled' })
    expect(off).toEqual({ kind: 'none', ttl: null, reason: expect.any(String) })
  })

  it('desteklemeyen/otomatik önbellekli modellere parametre gönderilmez; yerelde session_id de yok', () => {
    const openai = planCache({ ...base, providerId: 'openrouter', modelId: 'openai/gpt-5', mode: 'aggressive' })
    expect(openai.kind).toBe('implicit')
    expect(openai.topLevel).toBeUndefined()
    expect(openai.systemBreakpoint).toBeUndefined()
    expect(openai.sessionId).toBe('cp-s1')
    const llama = planCache({ ...base, providerId: 'openrouter', modelId: 'meta-llama/llama-4', mode: 'aggressive' })
    expect(llama).toMatchObject({ kind: 'none' })
    expect(llama.topLevel ?? llama.systemBreakpoint).toBeUndefined()
    for (const p of ['ollama', 'lmstudio', 'custom:00000000-0000-0000-0000-000000000000']) {
      const r = planCache({ ...base, providerId: p, modelId: 'anthropic/claude', mode: 'aggressive' })
      expect(r.kind).toBe('none')
      expect(r.sessionId).toBeUndefined()
      expect(cacheFamily(p, 'anthropic/claude')).toBe('none')
    }
    expect(planCache({ ...base, providerId: 'openrouter', modelId: 'google/gemini-2.5-flash', mode: 'automatic' })).toMatchObject({ kind: 'explicit-block', systemBreakpoint: { type: 'ephemeral' } })
    // Belgelenen en küçük önek altında yazılmaz (Haiku 4096)
    expect(planCache({ ...base, estimatedPrefixTokens: 2000, providerId: 'openrouter', modelId: 'anthropic/claude-haiku-4.5', mode: 'aggressive' }).kind).toBe('none')
  })

  it('istek gövdesine yalnızca planın izin verdiği alanlar yazılır (gerçek HTTP gövdesi)', async () => {
    const mock = await startMockServer({ openRouterKey: 'k-123456789' })
    try {
      const run = async (cache: StreamChatOptions['cache'], model: string): Promise<Record<string, unknown>> => {
        for await (const _ of streamChat({ baseUrl: `${mock.url}/api/v1`, model, apiKey: 'k-123456789', messages: [{ role: 'system', content: 'S' }, { role: 'user', content: 'U' }], signal: new AbortController().signal, cache })) {
          /* tüket */
        }
        return mock.requests.at(-1)!.body as Record<string, unknown>
      }
      const a = await run({ topLevel: { type: 'ephemeral', ttl: '1h' }, sessionId: 'cp-x' }, 'anthropic/claude-sonnet-x')
      expect(a.cache_control).toEqual({ type: 'ephemeral', ttl: '1h' })
      expect(a.session_id).toBe('cp-x')
      const g = await run({ systemBreakpoint: { type: 'ephemeral' } }, 'google/gemini-2.5-flash')
      expect((g.messages as Array<{ content: unknown }>)[0]!.content).toEqual([{ type: 'text', text: 'S', cache_control: { type: 'ephemeral' } }])
      expect(g.cache_control).toBeUndefined()
      const o = await run(undefined, 'openai/gpt-5')
      expect('cache_control' in o).toBe(false)
      expect('session_id' in o).toBe(false)
      expect((o.messages as Array<{ content: unknown }>)[0]!.content).toBe('S')
    } finally {
      await mock.close()
    }
  })

  it('en küçük önbelleklenebilir önek model başına (prompt caching dokümanı; nesiller arasında tekdüze değil)', () => {
    const cases: Array<[string, number]> = [
      ['anthropic/claude-haiku-5.5', 512],
      ['anthropic/claude-opus-5.5', 512],
      ['anthropic/claude-opus-5', 512],
      ['anthropic/claude-sonnet-5.5', 512],
      ['anthropic/claude-fable-5.2', 512],
      ['anthropic/claude-sonnet-5', 1024],
      ['anthropic/claude-opus-4.8', 1024],
      ['anthropic/claude-sonnet-4.6', 1024],
      ['anthropic/claude-opus-4.7', 2048],
      ['anthropic/claude-opus-4.6', 4096],
      ['anthropic/claude-haiku-4.5', 4096],
      ['anthropic/claude-bilinmeyen-9', 4096],
      ['google/gemini-2.5-flash', 1024],
      ['google/gemini-2.5-pro', 4096]
    ]
    for (const [m, n] of cases) expect(minCacheTokens(m), m).toBe(n)
    // Haiku 5.5'te 2000 tokenlık önek artık önbelleğe alınır (eski kod 4096 sanıyordu)
    expect(planCache({ ...base, estimatedPrefixTokens: 2000, providerId: 'openrouter', modelId: 'anthropic/claude-haiku-5.5', mode: 'aggressive' }).kind).toBe('anthropic')
  })

  it('TTL maliyet karşılaştırması (Anthropic çarpanları)', () => {
    // $3/M, 20k önek, 10 istek, aralar kısa → 5 dk: 1 yazma + 9 okuma
    const r = ttlComparison({ inputPricePerToken: 3e-6, prefixTokens: 20_000, requests: 10, gapsOver5m: 0, gapsOver1h: 0 })
    expect(r.none).toBeCloseTo(0.6)
    expect(r.ttl5m).toBeCloseTo(0.06 * 1.25 + 9 * 0.006)
    expect(r.ttl1h).toBeCloseTo(0.06 * 2 + 9 * 0.006)
    expect(r.best).toBe('5m')
    // 5 dakikadan uzun aralar çoksa 1 saat daha ucuz
    expect(ttlComparison({ inputPricePerToken: 3e-6, prefixTokens: 20_000, requests: 10, gapsOver5m: 9, gapsOver1h: 0 }).best).toBe('1h')
    // Tek istek: önbellek yazması zarar
    expect(ttlComparison({ inputPricePerToken: 3e-6, prefixTokens: 20_000, requests: 1, gapsOver5m: 0, gapsOver1h: 0 }).best).toBe('none')
  })
})

describe('Ajan entegrasyonu: yapışkan oturum, istem sırası, kayıt', () => {
  let dir: string
  let ptys: PtyManager
  beforeEach(() => {
    dir = realpathSync.native(mkdtempSync(path.join(os.tmpdir(), 'cp-cache-')))
    ptys = new PtyManager({ onData: () => {}, onExit: () => {} })
  })
  afterEach(() => {
    ptys.disposeAll()
    rmSync(dir, { recursive: true, force: true })
  })

  function setup(provider: 'openrouter' | 'ollama', modelId: string) {
    const root = path.join(dir, 'proj')
    mkdirSync(path.join(root, 'src'), { recursive: true })
    writeFileSync(path.join(root, 'src', 'payment.ts'), 'export function charge() {}\n')
    writeFileSync(path.join(root, 'src', 'login.ts'), 'export function login() {}\n')
    const { db } = openDatabase(':memory:')
    const repos: Repos = createRepos(db)
    const settings = new SettingsService(repos.kv)
    settings.update({ permissions: { defaultMode: 'auto' } })
    const secrets = new SecretStore(db, cipher)
    secrets.set(secretNameFor('openrouter'), 'sk-or-v1-123456789')
    const seen: Array<{ who: string; messages: ChatMessageIn[]; cache: StreamChatOptions['cache']; tools?: unknown }> = []
    let step = 0
    const stream: StreamFn = async function* (o) {
      const sys = String(o.messages[0]!.content)
      const who = sys.startsWith("Sen CodePartner'ın araştırma") ? 'research' : 'main'
      seen.push({ who, messages: structuredClone(o.messages), cache: o.cache, tools: structuredClone(o.tools) })
      let evs: ProviderChatEvent[]
      if (who === 'research') evs = [{ type: 'text', delta: 'rapor' }, { type: 'usage', promptTokens: 3000, completionTokens: 10, cachedTokens: 0, cacheWriteTokens: 2500, upstreamProvider: 'Google' }, { type: 'done', finishReason: 'stop' }]
      else if (step++ === 0) evs = [{ type: 'tool_call', id: 'a1', name: 'spawn_subagent', args: JSON.stringify({ role: 'research', task: 'charge fonksiyonunu incele' }) }, { type: 'usage', promptTokens: 4000, completionTokens: 20, cacheWriteTokens: 3500, upstreamProvider: 'Anthropic' }, { type: 'done', finishReason: 'tool_calls' }]
      else evs = [{ type: 'text', delta: 'bitti' }, { type: 'usage', promptTokens: 4200, completionTokens: 5, cachedTokens: 3500 }, { type: 'done', finishReason: 'stop' }]
      for (const e of evs) yield e
    }
    const model: ModelInfo =
      provider === 'openrouter'
        ? mapOpenRouterModel({ id: modelId, pricing: { prompt: '0.000003', completion: '0.000015', input_cache_read: '0.0000003', input_cache_write: '0.00000375' }, supported_parameters: ['tools'] })
        : { providerId: 'ollama', id: modelId, displayName: modelId, capabilities: { text: true, tools: 'yes', streaming: 'yes', vision: 'no', reasoning: 'no', contextLength: 32000 } }
    const agent = new AgentRuntime({
      repos,
      settings,
      catalog: { find: async () => model, status: async () => [] } as unknown as ModelCatalog,
      registry: createDefaultRegistry(),
      permissions: new PermissionEngine(),
      ptys,
      backups: new BackupStore(path.join(dir, 'b')),
      providers: new ProviderRegistry(settings, secrets, repos.customProviders),
      stream,
      emit: () => {}
    })
    const p = repos.projects.upsert('proj', root)
    // Önek belgelenen en küçük önbellek boyutunu aşsın diye proje hafızası
    repos.memory.add({ projectId: p.id, kind: 'fact', content: 'Mimari notu: '.padEnd(5000, 'x'), source: 'user' })
    const s = repos.sessions.create(p.id, 's', provider, modelId)
    return { repos, agent, sessionId: s.id, seen, settings }
  }

  it('OpenRouter Anthropic: adımlar arasında sabit session_id; alt ajan ayrı; kullanım kaydında strateji/TTL', async () => {
    const e = setup('openrouter', 'anthropic/claude-sonnet-4.6')
    await e.agent.send(e.sessionId, 'payment içindeki charge hatasını düzelt').done
    const main = e.seen.filter((x) => x.who === 'main')
    const sub = e.seen.find((x) => x.who === 'research')!
    expect(main).toHaveLength(2)
    expect(main[0]!.cache).toMatchObject({ topLevel: { type: 'ephemeral' }, sessionId: `cp-${e.sessionId}` })
    expect(main[1]!.cache!.sessionId).toBe(main[0]!.cache!.sessionId)
    expect(sub.cache!.sessionId).toMatch(/^cp-/)
    expect(sub.cache!.sessionId).not.toBe(main[0]!.cache!.sessionId)
    // Sistem öneki iki adımda birebir aynı (değişken içerik yok)
    expect(main[0]!.messages[0]!.content).toBe(main[1]!.messages[0]!.content)
    const recs = e.repos.usage.list({ sessionId: e.sessionId })
    expect(recs.every((r) => r.cacheStrategy === 'anthropic' && r.cacheTtl === '5m')).toBe(true)
    // Önbellek isabet/yazma raporlaması
    const a = cacheAnalytics(e.repos, { sessionId: e.sessionId })
    expect(a).toMatchObject({ promptTokens: 11_200, cachedRead: 3500, cacheWrite: 6000, uncached: 1700, callsWithCacheInfo: 3, savingsEstimated: false })
    expect(a.hitRate).toBeCloseTo(3500 / 11_200)
    // Tasarruf = 11200×3e-6 − (1700×3e-6 + 3500×3e-7 + 6000×3.75e-6)
    expect(a.savingsUsd).toBeCloseTo(11_200 * 3e-6 - (1700 * 3e-6 + 3500 * 3e-7 + 6000 * 3.75e-6), 10)
    expect(a.writeCost).toBeCloseTo(6000 * 3.75e-6, 10)
    expect(a.readCost).toBeCloseTo(3500 * 3e-7, 10)
    // 2.1: oturum toplamında gerçek sağlayıcılar, isabet oranı ve fiyat anlık görüntüsünden net cache tasarrufu
    expect(recs.map((r) => r.upstreamProvider).sort()).toEqual(['Anthropic', 'Google', null].sort())
    const tot = e.repos.usage.totalsForSession(e.sessionId)
    expect(tot.providers!.slice().sort()).toEqual(['Anthropic', 'Google'])
    expect(tot.cacheSavingsUnknownCalls).toBe(0)
    // okunan × (giriş − okuma) + yazılan × (giriş − yazma): yazma pahalı olduğu için negatif katkı
    expect(tot.cacheSavingsUsd).toBeCloseTo(3500 * (3e-6 - 3e-7) + 6000 * (3e-6 - 3.75e-6), 10)
  })

  it('aynı projede farklı görevlerde sistem öneki sabit; isteğe özgü dosyalar yalnızca güncel istekte', async () => {
    const e = setup('ollama', 'gemma')
    await e.agent.send(e.sessionId, 'payment charge fonksiyonunu incele').done
    const s2 = e.repos.sessions.create(e.repos.sessions.get(e.sessionId).projectId!, 's2', 'ollama', 'gemma')
    await e.agent.send(s2.id, 'login fonksiyonunu açıkla').done
    const [first, second] = [e.seen[0]!, e.seen.find((x, i) => i > 0 && x.who === 'main' && String(x.messages.at(-1)?.content).includes('login'))!]
    expect(first.messages[0]!.content).toBe(second.messages[0]!.content)
    expect(String(first.messages.at(-1)!.content)).toContain('src/payment.ts')
    expect(String(second.messages.at(-1)!.content)).toContain('src/login.ts')
    // Yerel sağlayıcı: önbellek parametresi ve session_id gönderilmez
    expect(e.seen.every((x) => x.cache === undefined)).toBe(true)
    expect(e.repos.usage.list({}).every((r) => r.cacheStrategy === 'none')).toBe(true)
  })

  it('aynı oturumda yeni tur, önceki turun son isteğini önek olarak korur (turlar arası cache isabeti)', async () => {
    const e = setup('openrouter', 'anthropic/claude-sonnet-4.6')
    await e.agent.send(e.sessionId, 'payment içindeki charge hatasını düzelt').done
    const before = e.seen.filter((x) => x.who === 'main')
    await e.agent.send(e.sessionId, 'charge fonksiyonu 0 tutarla çağrılırsa ne olur? Tek cümle.').done
    const prev = before.at(-1)!.messages
    const next = e.seen.filter((x) => x.who === 'main')[before.length]!.messages
    expect(next[0]!.content).toBe(prev[0]!.content)
    expect(JSON.stringify(e.seen.filter((x) => x.who === 'main')[before.length]!.tools)).toBe(JSON.stringify(before.at(-1)!.tools))
    // Önceki turun yanıtı dahil tüm mesajlar aynı sırayla yeniden gönderilir
    const full = [...prev]
    for (let i = 0; i < full.length; i++) expect({ i, m: next[i] }).toEqual({ i, m: full[i] })
  })

  it('Disabled modda OpenRouter isteğine hiçbir önbellek alanı eklenmez', async () => {
    const e = setup('openrouter', 'anthropic/claude-sonnet-4.6')
    e.settings.update({ caching: { mode: 'disabled' } })
    await e.agent.send(e.sessionId, 'payment içindeki charge hatasını düzelt').done
    expect(e.seen.every((x) => x.cache === undefined)).toBe(true)
  })
})

describe('Önbellek analitiği: tahmini / bilinmeyen tasarruf', () => {
  it('önbellek fiyatı yoksa Anthropic çarpanıyla tahmini; fiyat yoksa bilinmiyor', () => {
    const { db } = openDatabase(':memory:')
    const repos = createRepos(db)
    const snap = repos.pricing.snapshot({ providerId: 'openrouter', modelId: 'anthropic/x', pricing: { prompt: 0.000003, completion: 0.000015 }, variable: false, free: false, source: 't' })
    const add = (modelId: string, pricingId: string | null, ttl: string | null): void =>
      void repos.usage.add({
        agentId: null, parentAgentId: null, sessionId: null, agentSessionId: null, projectId: null, providerId: 'openrouter', modelId, locality: 'cloud', backend: 'native',
        providerRequestId: null, runId: null, purpose: 'agent', inputTokens: 1000, outputTokens: 10, cachedTokens: 800, cacheWriteTokens: 0, reasoningTokens: null, totalTokens: 1010,
        usageSource: 'provider', costUsd: 0.001, costSource: 'provider', pricingId, requestedAt: Date.now(), respondedAt: Date.now(), status: 'ok', finishReason: 'stop', cacheStrategy: 'anthropic', cacheTtl: ttl
      })
    add('anthropic/x', snap.id, '5m')
    let a = cacheAnalytics(repos, {})
    expect(a.savingsEstimated).toBe(true)
    expect(a.savingsUsd).toBeCloseTo(800 * 0.000003 * 0.9, 12)
    add('anthropic/x', null, '5m')
    a = cacheAnalytics(repos, {})
    expect(a.savingsUnknownCalls).toBe(1)
    expect(a.byStrategy[0]).toMatchObject({ strategy: 'anthropic', ttl: '5m', calls: 2 })
  })
})
