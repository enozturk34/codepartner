// Aşama 10.6: birleşik çalışma modları (Manual / Intelligent / Free) ve Free Mode güvenlik katmanı.
// Gerçek AgentRuntime + Orchestrator + yönlendirici + SQLite; model yanıtları betiklenmiş (MOCK: ağ çağrısı yok).
// Free Mode testleri ücretli çağrının GERÇEKTEN engellendiğini, sağlayıcıya (stream) hiç istek gitmediğini doğrular.
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, realpathSync, existsSync } from 'node:fs'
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
import { mapOpenRouterModel, pricingAllZero, type OpenRouterEndpoint } from '../src/main/providers/openrouter'
import { FreeModeGuard, FreeModeBlockedError, isLocalHost, isOllamaCloudModel } from '../src/main/modes/free-guard'
import { manualCapabilityNotes } from '../src/main/modes/manual'
import type { ProviderChatEvent } from '../src/main/providers/openai-compatible'
import { ModelCatalog } from '../src/main/providers/catalog'
import { startMockServer, type MockServer } from './mock-llm-server.mts'
import type { ChatStreamEvent, ModelInfo, ProviderStatus } from '../src/shared/types'
import { FREE_NO_MODEL_MESSAGE } from '../src/shared/mode-types'
import { DEFAULT_SETTINGS } from '../src/main/settings'
import { buildAgentViews } from '../src/main/agent/tracker'

const cipher: Cipher = { isEncryptionAvailable: () => true, encryptString: (s) => Buffer.from(s).reverse(), decryptString: (b) => Buffer.from(b).reverse().toString() }
type Opts = Parameters<StreamFn>[0]

const say = (t: string, u?: [number, number], cost?: number): ProviderChatEvent[] => [
  { type: 'text', delta: t },
  ...(u ? [{ type: 'usage', promptTokens: u[0], completionTokens: u[1], ...(cost !== undefined ? { costUsd: cost } : {}) } as ProviderChatEvent] : []),
  { type: 'done', finishReason: 'stop' }
]
const sys = (o: Opts): string => (typeof o.messages[0]?.content === 'string' ? (o.messages[0].content as string) : '')
const whoOf = (o: Opts): string => {
  const s = sys(o)
  if (s.startsWith("Sen CodePartner'ın MERKEZİ ORCHESTRATOR")) return 'planner'
  if (s.startsWith("Sen CodePartner'ın merkezi orchestrator modelisin")) return 'synth'
  return /^Sen CodePartner'ın (araştırma|kod|test|inceleme|yaratıcı içerik) ajanısın/.test(s) ? 'sub' : 'main'
}
const local = (id: string, params: string, tools: 'yes' | 'no' = 'yes'): ModelInfo => ({
  providerId: 'ollama',
  id,
  displayName: id,
  parameterSize: params,
  capabilities: { text: true, tools, streaming: 'yes', vision: 'no', reasoning: 'no', contextLength: 64_000 }
})
// OpenRouter katalog girdileri gerçek eşleyiciden geçer (zeroPriceVerified gerçek kurala göre hesaplanır)
const or = (id: string, pricing: Record<string, string>, params: string[] = ['tools', 'temperature']): ModelInfo =>
  mapOpenRouterModel({ id, name: id, context_length: 128_000, pricing: pricing as never, architecture: { input_modalities: ['text'], output_modalities: ['text'] }, supported_parameters: params })
const ZERO = { prompt: '0', completion: '0' }
const PAID = { prompt: '0.000002', completion: '0.000008' }
const T = (id: string, agent: string, deps: string[] = [], extra: Record<string, unknown> = {}) => ({
  id,
  title: `Görev ${id}`,
  description: `${id} görevini yap: ayrıntılı açıklama`,
  agent,
  dependsOn: deps,
  expectedOutput: `${id} çıktısı`,
  completionCriteria: `${id} tamam`,
  ...extra
})
const plan = (tasks: unknown[]): ProviderChatEvent[] =>
  say('```json\n' + JSON.stringify({ analysis: { taskType: 'complex_engineering', complexity: 'complex', requiredCapabilities: ['code_read'], expectedOutput: 'x', privacy: 'cloud_allowed' }, mode: 'delegate', summary: 'Plan', tasks }) + '\n```', [400, 300])
const COMPLEX = 'Animasyonlu bir ürün tanıtım web sitesi oluştur: ana sayfa, ürün galerisi, animasyonlar ve testler. Ayrıca README ve kod incelemesi de yap.'

let base: string
let ptys: PtyManager
beforeEach(() => {
  base = realpathSync.native(mkdtempSync(path.join(os.tmpdir(), 'cp-modes-')))
  ptys = new PtyManager({ onData: () => {}, onExit: () => {} })
})
afterEach(() => {
  ptys.disposeAll()
  rmSync(base, { recursive: true, force: true })
})

interface Req {
  who: string
  provider: string
  model: string
  baseUrl: string
  extraBody: Record<string, unknown> | undefined
}

interface SetupOpts {
  local?: ModelInfo[]
  localConnected?: boolean
  orModels?: ModelInfo[]
  endpoints?: Record<string, Array<Record<string, string>>>
  session: { providerId: string; modelId: string }
  settings?: Parameters<SettingsService['update']>[0]
  respond?: (o: Opts, who: string, n: number) => ProviderChatEvent[] | Promise<ProviderChatEvent[]>
  image?: { describe?: () => { engine: string; endpoint: string | null; local: boolean } }
  dbFile?: string
}

function setup(o: SetupOpts) {
  const root = path.join(base, 'proj')
  mkdirSync(path.join(root, 'src'), { recursive: true })
  writeFileSync(path.join(root, 'README.md'), '# demo\n')
  const db = openDatabase(o.dbFile ?? ':memory:').db
  const repos = createRepos(db)
  const settings = new SettingsService(repos.kv)
  settings.update({ permissions: { defaultMode: 'auto' }, ...(o.settings ?? {}) })
  const secrets = new SecretStore(db, cipher)
  secrets.set(secretNameFor('openrouter'), 'sk-or-v1-test-0000000000')
  const requests: Req[] = []
  const events: ChatStreamEvent[] = []
  const endpointCalls: string[] = []
  let n = 0
  const stream: StreamFn = async function* (opts) {
    const who = whoOf(opts)
    const provider = opts.baseUrl.includes('openrouter') ? 'openrouter' : 'ollama'
    requests.push({ who, provider, model: opts.model, baseUrl: opts.baseUrl, extraBody: opts.extraBody })
    const evs = o.respond ? await o.respond(opts, who, n++) : who === 'planner' ? plan([T('T1', 'research')]) : say(`${who} yanıtı (${opts.model})`, [120, 30])
    for (const e of evs) {
      await new Promise((r) => setTimeout(r, 1))
      yield e
    }
  }
  const orModels = o.orModels ?? []
  const statuses: ProviderStatus[] = [
    { providerId: 'ollama', kind: 'ollama', name: 'Ollama', locality: 'local', enabled: true, baseUrl: 'http://localhost:11434', connected: o.localConnected ?? true, models: o.local ?? [], checkedAt: Date.now() },
    { providerId: 'openrouter', kind: 'openrouter', name: 'OpenRouter', locality: 'cloud', enabled: true, baseUrl: 'https://openrouter.ai/api/v1', connected: true, hasKey: true, needsKey: false, models: [], checkedAt: Date.now() }
  ]
  const all = (): ModelInfo[] => [...(o.local ?? []), ...orModels]
  const catalog = {
    find: async (ref: { providerId: string; modelId: string }) => all().find((m) => m.providerId === ref.providerId && m.id === ref.modelId) ?? null,
    status: async () => statuses,
    openRouterCatalog: async () => orModels
  } as unknown as ModelCatalog
  const imageCalls: string[] = []
  const agent = new AgentRuntime({
    repos,
    settings,
    catalog,
    registry: createDefaultRegistry(),
    permissions: new PermissionEngine(),
    ptys,
    backups: new BackupStore(path.join(base, 'backups')),
    providers: new ProviderRegistry(settings, secrets, repos.customProviders),
    stream,
    freeEndpoints: async (_base: string, id: string): Promise<OpenRouterEndpoint[]> => {
      endpointCalls.push(id)
      const m = orModels.find((x) => x.id === id)
      if (!m) throw new Error('HTTP 404')
      const list = o.endpoints?.[id] ?? [m.zeroPriceVerified ? ZERO : PAID]
      return list.map((pricing, i) => ({ name: `ep${i}`, providerName: `Sağlayıcı ${i}`, pricing, status: 0 }))
    },
    image: {
      installed: () => true,
      generate: async (r) => {
        imageCalls.push(r.prompt)
        const png = Buffer.concat([Buffer.from([0x89]), Buffer.from('PNG'), Buffer.alloc(16)])
        return { png, result: { width: r.width, height: r.height, model: 'z-image-turbo', steps: r.steps, seed: 1, elapsedSec: 0.1 } as never }
      },
      ...(o.image?.describe ? { describe: o.image.describe } : {})
    },
    emit: (e) => events.push(e)
  })
  const p = repos.projects.upsert('proj', root)
  const s = repos.sessions.create(p.id, 'Yeni sohbet', o.session.providerId, o.session.modelId)
  const run = async (task: string, opts: { retryOf?: string } = {}) => {
    const r = agent.send(s.id, task, opts)
    await r.done
    return r.requestId
  }
  return { db, repos, settings, agent, root, projectId: p.id, sessionId: s.id, requests, events, endpointCalls, imageCalls, run }
}

const lastAssistant = (e: ReturnType<typeof setup>) => [...e.repos.messages.list(e.sessionId)].reverse().find((m) => m.role === 'assistant')!
const usageOf = (e: ReturnType<typeof setup>) => e.repos.usage.listByAgents(e.repos.agents.listByRoots([e.sessionId]).map((a) => a.id))
const modeEvents = (e: ReturnType<typeof setup>) => e.events.filter((x): x is Extract<ChatStreamEvent, { type: 'mode' }> => x.type === 'mode')

// ============================================================================================
describe('Free Mode güvenlik katmanı — birim (fiyat/uç nokta/sağlayıcı kuralları)', () => {
  const settingsWith = (free: Partial<typeof DEFAULT_SETTINGS.modes.free> = {}) => {
    const s = structuredClone(DEFAULT_SETTINGS)
    s.modes.free = { ...s.modes.free, allowCloud: true, cloudAck: true, ...free }
    return s
  }
  const providers: Record<string, { id: string; name: string; locality: 'local' | 'cloud'; enabled: boolean; chatBaseUrl: string; kind: string }> = {
    ollama: { id: 'ollama', name: 'Ollama', locality: 'local', enabled: true, chatBaseUrl: 'http://localhost:11434/v1', kind: 'ollama' },
    openrouter: { id: 'openrouter', name: 'OpenRouter', locality: 'cloud', enabled: true, chatBaseUrl: 'https://openrouter.ai/api/v1', kind: 'openrouter' },
    'custom:remote': { id: 'custom:remote', name: 'Uzak', locality: 'cloud', enabled: true, chatBaseUrl: 'https://api.example.com/v1', kind: 'custom' },
    'custom:lan': { id: 'custom:lan', name: 'LAN', locality: 'local', enabled: true, chatBaseUrl: 'http://192.168.1.20:8080/v1', kind: 'custom' }
  }
  const catalog = [
    or('good/coder:free', ZERO),
    or('trick/model:free', { prompt: '0', completion: '0.000001' }),
    or('hidden/fee', { prompt: '0', completion: '0', request: '0.002' }),
    or('openrouter/auto', { prompt: '-1', completion: '-1' }),
    or('openrouter/free', ZERO),
    or('paid/big', PAID),
    or('multi/ep:free', ZERO)
  ]
  const mkGuard = (o: { settings?: ReturnType<typeof settingsWith>; endpoints?: Record<string, Array<Record<string, unknown>>>; providers?: typeof providers } = {}) => {
    const events: Array<{ verdict: string; reason: string; stage: string; kind: string }> = []
    const g = new FreeModeGuard({
      settings: () => o.settings ?? settingsWith(),
      provider: (id) => {
        const p = (o.providers ?? providers)[id]
        if (!p) throw new Error(`yok: ${id}`)
        return p
      },
      openRouterCatalog: async () => catalog,
      fetchEndpoints: async (_b, id) => (o.endpoints?.[id] ?? [catalog.find((m) => m.id === id)?.zeroPriceVerified ? ZERO : PAID]).map((pricing, i) => ({ name: `e${i}`, providerName: `P${i}`, pricing, status: 0 })),
      record: (e) => events.push(e)
    })
    return { g, events }
  }
  const ctx = { requestId: 'r1', sessionId: null, agentId: null, stage: 'call' as const }

  it('fiyat kuralı: tüm alanlar tam $0; ada (":free") güvenilmez; -1/eksik/ek ücret alanı reddedilir', () => {
    expect(pricingAllZero({ prompt: '0', completion: '0' })).toBe(true)
    expect(pricingAllZero({ prompt: '0', completion: '0', request: '0', image: '0', discount: 0.5 })).toBe(true)
    expect(pricingAllZero({ prompt: '0', completion: '0.000001' })).toBe(false)
    expect(pricingAllZero({ prompt: '0', completion: '0', request: '0.002' })).toBe(false)
    expect(pricingAllZero({ prompt: '-1', completion: '-1' })).toBe(false)
    expect(pricingAllZero({ prompt: '0' })).toBe(false)
    expect(pricingAllZero({ prompt: '0', completion: '' })).toBe(false)
    expect(pricingAllZero(undefined)).toBe(false)
    // Eşleyici: ":free" adı free=true yapsa da zeroPriceVerified fiyata bakar
    const trick = catalog.find((m) => m.id === 'trick/model:free')!
    expect(trick.free).toBe(true)
    expect(trick.zeroPriceVerified).toBe(false)
  })

  it('14) yerel/bulut/özel sağlayıcı ve ücretli kaynak kuralları (Claude, Ollama bulut modeli, uzak adres)', async () => {
    const { g } = mkGuard()
    expect(g.precheck({ providerId: 'ollama', modelId: 'gemma4:12b' }).ok).toBe(true)
    expect(g.precheck({ providerId: 'ollama', modelId: 'gpt-oss:120b-cloud' }).reason).toMatch(/bulut modeli/)
    expect(isOllamaCloudModel('qwen3-coder:480b-cloud')).toBe(true)
    expect(isOllamaCloudModel('gemma4:12b')).toBe(false)
    expect(g.precheck({ providerId: 'claude-agent', modelId: 'default' }).reason).toMatch(/abonelik ücretsiz sayılmaz/)
    expect(g.precheck({ providerId: 'anthropic', modelId: 'sonnet' }).ok).toBe(false)
    expect(g.precheck({ providerId: 'custom:remote', modelId: 'x' }).reason).toMatch(/doğrulanamaz/)
    expect(g.precheck({ providerId: 'custom:lan', modelId: 'x' }).ok).toBe(true)
    const remoteOllama = mkGuard({ providers: { ...providers, ollama: { ...providers.ollama!, chatBaseUrl: 'https://ollama.example.com/v1' } } }).g
    expect(remoteOllama.precheck({ providerId: 'ollama', modelId: 'gemma4:12b' }).reason).toMatch(/yerel ağda değil/)
    expect(isLocalHost('http://127.0.0.1:8188')).toBe(true)
    expect(isLocalHost('http://[::1]:11434')).toBe(true)
    expect(isLocalHost('https://api.openai.com')).toBe(false)
    expect(isLocalHost('http://172.32.0.1')).toBe(false)
  })

  it('14) OpenRouter: katalog + TÜM uç noktalar $0 olmalı; yönlendirici modeller ve değişken fiyat reddedilir', async () => {
    const { g } = mkGuard({ endpoints: { 'multi/ep:free': [ZERO, { prompt: '0.0000001', completion: '0' }] } })
    expect((await g.verify({ providerId: 'openrouter', modelId: 'good/coder:free' })).ok).toBe(true)
    expect((await g.verify({ providerId: 'openrouter', modelId: 'trick/model:free' })).reason).toMatch(/\$0 değil/)
    expect((await g.verify({ providerId: 'openrouter', modelId: 'hidden/fee' })).ok).toBe(false)
    expect((await g.verify({ providerId: 'openrouter', modelId: 'openrouter/auto' })).reason).toMatch(/Yönlendirici model/)
    expect((await g.verify({ providerId: 'openrouter', modelId: 'openrouter/free' })).reason).toMatch(/Yönlendirici model/)
    expect((await g.verify({ providerId: 'openrouter', modelId: 'paid/big' })).ok).toBe(false)
    expect((await g.verify({ providerId: 'openrouter', modelId: 'yok/model' })).reason).toMatch(/kataloğunda bulunamadı/)
    expect((await g.verify({ providerId: 'openrouter', modelId: 'multi/ep:free' })).reason).toMatch(/ücretli bir uç noktaya/)
    // Bulut izni yoksa $0 model bile kullanılmaz (yerelden buluta izinsiz geçiş yok)
    const noCloud = mkGuard({ settings: settingsWith({ allowCloud: false, cloudAck: false }) }).g
    expect((await noCloud.verify({ providerId: 'openrouter', modelId: 'good/coder:free' })).reason).toMatch(/kapalı/)
    const noAck = mkGuard({ settings: settingsWith({ allowCloud: true, cloudAck: false }) }).g
    expect((await noAck.verify({ providerId: 'openrouter', modelId: 'good/coder:free' })).ok).toBe(false)
  })

  it('14) assertLlm engeller ve kaydeder; postCall ihlali gizlemez; OpenRouter isteğine $0 fiyat tavanı eklenir', async () => {
    const { g, events } = mkGuard()
    await expect(g.assertLlm({ providerId: 'openrouter', modelId: 'paid/big' }, ctx)).rejects.toBeInstanceOf(FreeModeBlockedError)
    await expect(g.assertLlm({ providerId: 'openrouter', modelId: 'paid/big' }, ctx)).rejects.toThrow(FREE_NO_MODEL_MESSAGE)
    expect(events.filter((e) => e.verdict === 'blocked')).toHaveLength(2)
    expect(() => g.assertClaude(ctx)).toThrow(FreeModeBlockedError)
    expect(events.at(-1)).toMatchObject({ kind: 'claude', verdict: 'blocked' })
    // Çağrı sonrası sağlayıcı maliyet bildirirse: ihlal kaydı + model bu oturumda engellenir
    await g.assertLlm({ providerId: 'openrouter', modelId: 'good/coder:free' }, ctx)
    g.postCall({ providerId: 'openrouter', modelId: 'good/coder:free' }, 0.0004, ctx)
    expect(events.at(-1)).toMatchObject({ verdict: 'violation' })
    expect((await g.verify({ providerId: 'openrouter', modelId: 'good/coder:free' })).ok).toBe(false)
    expect(g.extraBody('openrouter')).toEqual({ provider: { max_price: { prompt: 0, completion: 0, request: 0, image: 0 } } })
    expect(g.extraBody('ollama')).toBeUndefined()
    // Medya: yalnızca yerel motor
    expect(() => g.assertMedia({ kind: 'image', engine: 'Z-Image', endpoint: 'http://127.0.0.1:8188', local: true }, ctx)).not.toThrow()
    expect(() => g.assertMedia({ kind: 'image', engine: 'bulut-gorsel', endpoint: 'https://api.paid-images.example', local: false }, ctx)).toThrow(FreeModeBlockedError)
    expect(() => g.assertMedia({ kind: 'tts', engine: 'x', endpoint: 'https://tts.example.com', local: true }, ctx)).toThrow(FreeModeBlockedError)
  })

  it('Manual: model istenen yeteneğe sahip değilse bilgilendirme notu üretilir (görev devredilmez)', () => {
    const notes = manualCapabilityNotes({
      analysis: { requiredCaps: ['vision'], engineCap: 'image_generation', unsupportedReason: null },
      model: local('kucuk:3b', '3B', 'no'),
      modelLabel: 'kucuk:3b',
      toolsEnabled: true,
      media: { tts: false, image: false, video: false }
    })
    expect(notes.join('\n')).toMatch(/Görsel üretimi .* kapalı veya kurulu değil/)
    expect(notes.join('\n')).toMatch(/desteklemiyor: Görsel girdi|desteklemiyor: .*[Vv]ision|desteklemiyor/)
    expect(notes.at(-1)).toMatch(/başka modele devredilmez/)
  })
})

// ============================================================================================
describe('Çalışma modları — çalışma zamanı (gerçek AgentRuntime + Orchestrator, betiklenmiş model)', () => {
  it('1) Manual: seçilen model korunur — merkezi analiz, planlama, alt ajan ve sentez hep aynı modelle', async () => {
    const e = setup({
      local: [local('small:3b', '3B'), local('big:32b', '32B')],
      session: { providerId: 'ollama', modelId: 'small:3b' },
      settings: {
        modes: { default: 'manual' },
        orchestrator: { enabled: true, planApproval: 'auto', centralModel: { providerId: 'ollama', modelId: 'big:32b' } },
        routing: { enabled: true },
        claudeAgent: { backends: { research: 'claude-agent', code: 'claude-agent', test: 'native', review: 'native', creative: 'native' }, dataAck: true }
      },
      respond: (o, who) => (who === 'planner' ? plan([T('T1', 'research', [], { preferredModel: 'ollama/big:32b' }), T('T2', 'code', ['T1'], { priority: 'high' })]) : say(`${who} ok`, [100, 20]))
    })
    const rid = await e.run(COMPLEX)
    expect(e.requests.length).toBeGreaterThanOrEqual(3)
    expect(new Set(e.requests.map((r) => r.model))).toEqual(new Set(['small:3b']))
    expect(e.requests.some((r) => r.who === 'planner')).toBe(true)
    expect(e.requests.some((r) => r.who === 'sub')).toBe(true)
    // Claude Agent arka ucu Manual'da kullanılmaz; alt ajanlar yerleşik arka uçla aynı modelde
    const agents = e.repos.agents.listByRoots([e.sessionId])
    expect(agents.filter((a) => a.role !== 'main').every((a) => a.backend === 'native' && a.modelId === 'small:3b')).toBe(true)
    expect(e.repos.modes.runMode(rid)?.mode).toBe('manual')
    expect(e.repos.routing.list({ sessionId: e.sessionId })).toHaveLength(0)
    expect(e.repos.sessions.get(e.sessionId).modelId).toBe('small:3b')
    // 2.1.1: planlayıcı T1 için big:32b önerse de Manual'da plan kartında başka model görünmez
    const o = e.agent.orchestrations(e.sessionId)[0]!
    expect(o.tasks.every((t) => !t.preferredModel || t.preferredModel.modelId === 'small:3b')).toBe(true)
    expect(o.tasks.every((t) => !t.routing?.modelLabel || /small:3b/.test(t.routing.modelLabel))).toBe(true)
  })

  it('2) Manual: otomatik geçiş engellenir — otomatik yönlendirme açık olsa da oturum modeli değişmez, sağlayıcı hatasında yedeğe geçilmez', async () => {
    const e = setup({
      local: [local('small:3b', '3B'), local('big:32b', '32B')],
      session: { providerId: 'ollama', modelId: 'small:3b' },
      settings: { modes: { default: 'manual' }, router: { mode: 'auto' }, orchestrator: { enabled: true, planApproval: 'auto' } },
      respond: (_o, who) => {
        if (who === 'planner') return plan([T('T1', 'code', [], { priority: 'high' })])
        if (who === 'sub') throw new Error('HTTP 503: service unavailable')
        return say('ok', [50, 10])
      }
    })
    await e.run(COMPLEX)
    expect(e.events.some((x) => x.type === 'route')).toBe(false)
    expect(e.requests.every((r) => r.model === 'small:3b')).toBe(true)
    expect(e.repos.sessions.get(e.sessionId).modelId).toBe('small:3b')
    const o = e.agent.orchestrations(e.sessionId)[0]!
    expect(o.tasks[0]!.status).toBe('failed')
    expect(o.tasks[0]!.routing).toBeFalsy()
  })

  it('3) Intelligent: görev başına otomatik model seçimi (karar kaydı, gerekçe)', async () => {
    const e = setup({
      local: [local('small:3b', '3B'), local('mid:8b', '8B'), local('big:32b', '32B')],
      session: { providerId: 'ollama', modelId: 'mid:8b' },
      settings: { modes: { default: 'intelligent' }, orchestrator: { enabled: true, planApproval: 'auto' } },
      respond: (o, who) => (who === 'planner' ? plan([T('T1', 'code', [], { capability: 'code_write', priority: 'high' }), T('T2', 'research', [], { capability: 'code_read' })]) : say(`r ${o.model}`, [80, 20]))
    })
    const rid = await e.run(COMPLEX)
    expect(e.repos.modes.runMode(rid)?.mode).toBe('intelligent')
    const decisions = e.repos.routing.list({ sessionId: e.sessionId }).filter((d) => d.taskId)
    expect(decisions.length).toBe(2)
    expect(decisions.every((d) => d.source === 'automatic' && d.decision.rationale.length > 0)).toBe(true)
    const code = decisions.find((d) => d.taskId === 'T1')!
    expect(code.chosen?.modelId).toBe('big:32b')
  })

  it('4) Uzman ajan sabitleme: Intelligent\'ta sabit model kullanılır; Free\'de ücretli sabit model yok sayılır (gerekçeli)', async () => {
    const pin = { providerId: 'ollama', modelId: 'small:3b' }
    const e = setup({
      local: [local('small:3b', '3B'), local('big:32b', '32B')],
      session: { providerId: 'ollama', modelId: 'big:32b' },
      settings: { modes: { default: 'intelligent' }, orchestrator: { enabled: true, planApproval: 'auto' }, routing: { enabled: true } },
      respond: (_o, who) => (who === 'planner' ? plan([T('T1', 'code', [], { capability: 'code_write', priority: 'high' })]) : say('ok', [50, 10]))
    })
    e.settings.setRoutingPin('senior_coder', pin)
    await e.run(COMPLEX)
    const d = e.repos.routing.list({ sessionId: e.sessionId }).find((x) => x.taskId === 'T1')!
    expect(d.source).toBe('pinned')
    expect(d.chosen).toEqual(pin)
    expect(e.requests.filter((r) => r.who === 'sub').every((r) => r.model === 'small:3b')).toBe(true)

    const f = setup({
      local: [local('big:32b', '32B')],
      orModels: [or('paid/coder', PAID)],
      session: { providerId: 'ollama', modelId: 'big:32b' },
      settings: { modes: { default: 'free', free: { allowCloud: true, cloudAck: true, allowMcp: false } }, orchestrator: { enabled: true, planApproval: 'auto' } },
      respond: (_o, who) => (who === 'planner' ? plan([T('T1', 'code', [], { capability: 'code_write', priority: 'high' })]) : say('ok', [50, 10]))
    })
    f.settings.setRoutingPin('senior_coder', { providerId: 'openrouter', modelId: 'paid/coder' })
    await f.run(COMPLEX)
    const fd = f.repos.routing.list({ sessionId: f.sessionId }).find((x) => x.taskId === 'T1')!
    expect(fd.chosen).toEqual({ providerId: 'ollama', modelId: 'big:32b' })
    expect(fd.decision.rationale.join('\n')).toMatch(/sabit modeli kullanılmadı: Free Mode/)
    expect(f.requests.some((r) => r.model === 'paid/coder')).toBe(false)
  })

  it('5) Free: yerel model seçimi — oturum modeli ücretli olsa da görev yerel modelle, $0, bilgilendirmeyle', async () => {
    const e = setup({
      local: [local('gemma4:12b', '12B')],
      orModels: [or('paid/big', PAID), or('good/coder:free', ZERO)],
      session: { providerId: 'openrouter', modelId: 'paid/big' },
      settings: { modes: { default: 'free', free: { allowCloud: true, cloudAck: true, allowMcp: false } } }
    })
    const rid = await e.run('Bu fonksiyondaki küçük hatayı düzelt')
    expect(e.requests.length).toBeGreaterThan(0)
    expect(e.requests.every((r) => r.model === 'gemma4:12b' && r.provider === 'ollama')).toBe(true)
    const ev = modeEvents(e).at(-1)!
    expect(ev.mode).toBe('free')
    expect(ev.model).toEqual({ providerId: 'ollama', modelId: 'gemma4:12b' })
    expect(ev.notes.join(' ')).toMatch(/Free Mode doğrulamasından geçmedi/)
    // Oturumun kendi modeli sessizce değiştirilmez
    expect(e.repos.sessions.get(e.sessionId).modelId).toBe('paid/big')
    const rows = usageOf(e)
    expect(rows.every((r) => r.locality === 'local' && (r.costUsd ?? 0) === 0)).toBe(true)
    expect(e.repos.modes.runMode(rid)?.mode).toBe('free')
  })

  it('6) Free: doğrulanmış ücretsiz OpenRouter modeli kullanılır (yerel yokken); isteğe $0 fiyat tavanı eklenir', async () => {
    const e = setup({
      local: [],
      localConnected: false,
      orModels: [or('paid/big', PAID), or('trick/model:free', { prompt: '0', completion: '0.000001' }), or('good/coder:free', ZERO), or('openrouter/free', ZERO)],
      session: { providerId: 'openrouter', modelId: 'paid/big' },
      settings: { modes: { default: 'free', free: { allowCloud: true, cloudAck: true, allowMcp: false } } },
      respond: (o, who) => say(`${who} ${o.model}`, [200, 40], 0)
    })
    await e.run('Bu fonksiyondaki küçük hatayı düzelt')
    expect(e.requests.length).toBeGreaterThan(0)
    expect(e.requests.every((r) => r.model === 'good/coder:free')).toBe(true)
    expect(e.requests[0]!.extraBody).toMatchObject({ provider: { max_price: { prompt: 0, completion: 0, request: 0, image: 0 } }, usage: { include: true } })
    expect(e.endpointCalls).toContain('good/coder:free')
    const usage = usageOf(e)
    expect(usage.every((u) => u.modelId === 'good/coder:free' && u.costUsd === 0)).toBe(true)
    expect(e.repos.modes.report().freeApiCostUsd).toBe(0)
  })

  it('7) Free: ücretli model çağrısı engellenir — sağlayıcıya HİÇ istek gitmez; oturum modeli ücretli + yalnızca ücretli modeller', async () => {
    const e = setup({
      local: [],
      localConnected: false,
      orModels: [or('paid/big', PAID), or('trick/model:free', { prompt: '0', completion: '0.000001' }), or('openrouter/auto', { prompt: '-1', completion: '-1' })],
      session: { providerId: 'openrouter', modelId: 'paid/big' },
      settings: { modes: { default: 'free', free: { allowCloud: true, cloudAck: true, allowMcp: false } } }
    })
    await e.run('Bu fonksiyondaki küçük hatayı düzelt')
    expect(e.requests).toHaveLength(0)
    const msg = lastAssistant(e)
    expect(msg.meta?.error).toBe(FREE_NO_MODEL_MESSAGE)
    // Arayüz atlanıp seçim kancası ücretli modeli döndürse bile backend çağrı noktası engeller (savunma derinliği)
    ;(e.agent as unknown as { modeModel: () => Promise<unknown> }).modeModel = async () => ({ ref: { providerId: 'openrouter', modelId: 'paid/big' }, note: null })
    await e.run('Bu fonksiyondaki küçük hatayı düzelt')
    expect(e.requests).toHaveLength(0)
    const blocked = e.repos.modes.guardEvents({ sessionId: e.sessionId })
    expect(blocked.some((g) => g.verdict === 'blocked' && g.modelId === 'paid/big' && g.stage === 'call')).toBe(true)
    expect(lastAssistant(e).meta?.error).toMatch(/Free Mode güvenlik katmanı çağrıyı engelledi \(openrouter\/paid\/big\)/)
  })

  it('8) Free: uygun ücretsiz model yokken kontrollü durma — tam mesaj, ücretliye geçiş yok, bulut izni yoksa $0 bulut modeli de kullanılmaz', async () => {
    const e = setup({
      local: [],
      localConnected: false,
      orModels: [or('good/coder:free', ZERO), or('paid/big', PAID)],
      session: { providerId: 'openrouter', modelId: 'paid/big' },
      settings: { modes: { default: 'free' } }
    })
    await e.run('Bu fonksiyondaki küçük hatayı düzelt')
    expect(e.requests).toHaveLength(0)
    expect(lastAssistant(e).meta?.error).toBe(FREE_NO_MODEL_MESSAGE)
    expect(modeEvents(e).at(-1)!.notes).toEqual([FREE_NO_MODEL_MESSAGE])
    const main = e.repos.agents.listByRoots([e.sessionId]).find((a) => a.role === 'main')!
    expect(main.status).toBe('failed')
  })

  it('9) Free: medya üretiminde ücretli API engeli — yerel olmayan görsel motoru çağrılmaz; yerel motor çalışır', async () => {
    const toolTurn = (n: number): ProviderChatEvent[] =>
      n % 2 === 0
        ? [{ type: 'tool_call', id: `c${n}`, name: 'generate_image', args: JSON.stringify({ prompt: 'ürün tanıtım görseli, stüdyo ışığı', path: `img/a${n}.png` }) }, { type: 'done', finishReason: 'tool_calls' }]
        : say('bitti', [50, 10])
    const paid = setup({
      local: [local('gemma4:12b', '12B')],
      session: { providerId: 'ollama', modelId: 'gemma4:12b' },
      settings: { modes: { default: 'free' }, image: { enabled: true } },
      image: { describe: () => ({ engine: 'bulut-gorsel-api', endpoint: 'https://api.paid-images.example/v1', local: false }) },
      respond: (_o, _w, n) => toolTurn(n)
    })
    await paid.run('Ürün için bir tanıtım görseli üret')
    expect(paid.imageCalls).toHaveLength(0)
    expect(existsSync(path.join(paid.root, 'img/a0.png'))).toBe(false)
    const ev = paid.repos.modes.guardEvents({ sessionId: paid.sessionId })
    expect(ev.some((g) => g.kind === 'media' && g.stage === 'media' && g.verdict === 'blocked')).toBe(true)
    const tool = paid.repos.toolCalls.listBySession(paid.sessionId).find((t) => t.tool === 'generate_image')!
    expect(tool.status).toBe('error')

    const ok = setup({
      local: [local('gemma4:12b', '12B')],
      session: { providerId: 'ollama', modelId: 'gemma4:12b' },
      settings: { modes: { default: 'free' }, image: { enabled: true } },
      respond: (_o, _w, n) => toolTurn(n)
    })
    await ok.run('Ürün için bir tanıtım görseli üret')
    expect(ok.imageCalls).toHaveLength(1)
    expect(existsSync(path.join(ok.root, 'img/a0.png'))).toBe(true)
  })

  it('10) retry ve fallback sırasında ücretli yedek engellenir (aşama "fallback" ve "retry" olarak kaydedilir)', async () => {
    const e = setup({
      local: [],
      localConnected: false,
      orModels: [or('good/coder:free', ZERO), or('paid/big', PAID)],
      session: { providerId: 'openrouter', modelId: 'good/coder:free' },
      settings: { modes: { default: 'free', free: { allowCloud: true, cloudAck: true, allowMcp: false } }, orchestrator: { enabled: true, planApproval: 'auto' } },
      respond: (o, who) => {
        if (who === 'planner') return plan([T('T1', 'code', [], { capability: 'code_write', priority: 'high' })])
        if (who === 'sub') throw new Error('HTTP 503: service unavailable')
        return say('sentez', [50, 10], 0)
      }
    })
    // Yönlendirici hatası / bayat fiyat verisi benzetimi: karar adaylarına "$0 tahminli" ücretli model sızar
    const a = e.agent as unknown as { freeDecide: (i: unknown, s?: AbortSignal) => Promise<{ candidates: Array<Record<string, unknown>> }> }
    const orig = a.freeDecide.bind(e.agent)
    a.freeDecide = async (i, s) => {
      const d = await orig(i, s)
      d.candidates.push({ ref: { providerId: 'openrouter', modelId: 'paid/big' }, label: 'paid/big', providerName: 'OpenRouter', locality: 'cloud', estimatedCostUsd: 0, score: 0.1, excluded: null, needsConsent: null, reasons: [], parts: {} })
      return d
    }
    await e.run(COMPLEX)
    expect(e.requests.some((r) => r.model === 'paid/big')).toBe(false)
    const ev = e.repos.modes.guardEvents({ sessionId: e.sessionId })
    expect(ev.some((g) => g.modelId === 'paid/big' && g.stage === 'fallback' && g.verdict === 'blocked')).toBe(true)

    // Kullanıcının "yeniden dene"si: aynı denetim tekrar çalışır (aşama 'retry')
    ;(e.agent as unknown as { modeModel: () => Promise<unknown> }).modeModel = async () => ({ ref: { providerId: 'openrouter', modelId: 'paid/big' }, note: null })
    e.settings.update({ orchestrator: { enabled: false } })
    const mainId = e.repos.agents.listByRoots([e.sessionId]).find((x) => x.role === 'main')!.id
    await e.run('Bu fonksiyondaki küçük hatayı düzelt', { retryOf: mainId })
    expect(e.requests.some((r) => r.model === 'paid/big')).toBe(false)
    expect(e.repos.modes.guardEvents({ sessionId: e.sessionId }).some((g) => g.stage === 'retry' && g.modelId === 'paid/big')).toBe(true)
  })

  it('11) mod değişikliği aktif görevi bozmaz: çalışan görev başladığı mod ve modelle biter; yeni görev yeni modda', async () => {
    let release: () => void = () => {}
    const gate = new Promise<void>((r) => (release = r))
    let first = true
    const e = setup({
      local: [local('gemma4:12b', '12B')],
      orModels: [or('paid/big', PAID)],
      session: { providerId: 'openrouter', modelId: 'paid/big' },
      settings: { modes: { default: 'manual' } },
      respond: async (o) => {
        if (first) {
          first = false
          await gate
        }
        return say(`yanıt ${o.model}`, [100, 20], 0.0003)
      }
    })
    const r1 = e.agent.send(e.sessionId, 'Bu fonksiyondaki küçük hatayı düzelt')
    await new Promise((r) => setTimeout(r, 30))
    e.settings.update({ modes: { default: 'free' } })
    expect(e.agent.runningMode(e.sessionId)).toBe('manual')
    expect(e.agent.effectiveMode(e.sessionId).mode).toBe('free')
    release()
    await r1.done
    expect(e.requests[0]!.model).toBe('paid/big')
    expect(e.repos.modes.runMode(r1.requestId)?.mode).toBe('manual')
    expect(lastAssistant(e).meta?.error).toBeUndefined()
    const rid2 = await e.run('Bu fonksiyondaki küçük hatayı düzelt')
    expect(e.repos.modes.runMode(rid2)?.mode).toBe('free')
    expect(e.requests.at(-1)!.model).toBe('gemma4:12b')
  })

  it('12) oturum ve proje tercihleri korunur (oturum → proje → genel) ve 15) yeniden başlatmada mod korunur', async () => {
    const file = path.join(base, 'cp.db')
    const e = setup({ local: [local('gemma4:12b', '12B')], session: { providerId: 'ollama', modelId: 'gemma4:12b' }, dbFile: file })
    expect(e.agent.effectiveMode(e.sessionId)).toMatchObject({ mode: 'manual', source: 'global' })
    e.settings.update({ modes: { default: 'intelligent' } })
    e.repos.modes.setProjectMode(e.projectId, 'free')
    expect(e.agent.effectiveMode(e.sessionId)).toMatchObject({ mode: 'free', source: 'project' })
    e.repos.modes.setSessionMode(e.sessionId, 'manual')
    expect(e.agent.effectiveMode(e.sessionId)).toMatchObject({ mode: 'manual', source: 'session', project: 'free', global: 'intelligent' })
    const other = e.repos.sessions.create(e.projectId, 'İkinci', 'ollama', 'gemma4:12b')
    expect(e.agent.effectiveMode(other.id)).toMatchObject({ mode: 'free', source: 'project' })
    e.db.close()
    // Yeniden açılış: aynı veritabanından yeni ayar hizmeti ve çalışma zamanı
    const db2 = openDatabase(file).db
    const repos2: Repos = createRepos(db2)
    const settings2 = new SettingsService(repos2.kv)
    expect(settings2.get().modes.default).toBe('intelligent')
    expect(repos2.modes.sessionMode(e.sessionId)).toBe('manual')
    expect(repos2.modes.projectMode(e.projectId)).toBe('free')
    const agent2 = new AgentRuntime({
      repos: repos2,
      settings: settings2,
      catalog: { find: async () => null, status: async () => [] } as unknown as ModelCatalog,
      registry: createDefaultRegistry(),
      permissions: new PermissionEngine(),
      ptys,
      backups: new BackupStore(path.join(base, 'backups2')),
      providers: new ProviderRegistry(settings2, new SecretStore(db2, cipher), repos2.customProviders),
      emit: () => {}
    })
    expect(agent2.effectiveMode(e.sessionId).mode).toBe('manual')
    expect(agent2.effectiveMode(other.id).mode).toBe('free')
    repos2.modes.setSessionMode(e.sessionId, null)
    expect(agent2.effectiveMode(e.sessionId)).toMatchObject({ mode: 'free', source: 'project' })
    db2.close()
  })

  it('13) token/maliyet kayıtları doğru: modlar ayrı; bilinmeyen maliyet sıfır sayılmaz; Free API maliyeti $0, engellenenler sayılır', async () => {
    const e = setup({
      local: [local('gemma4:12b', '12B')],
      orModels: [or('paid/big', PAID), { ...or('mystery/model', PAID), pricing: undefined }],
      session: { providerId: 'openrouter', modelId: 'paid/big' },
      settings: { modes: { default: 'intelligent' } },
      respond: (o) => (o.model === 'paid/big' ? say('p', [1000, 200], 0.0036) : o.model === 'mystery/model' ? say('m', [300, 50]) : say('l', [400, 80]))
    })
    await e.run('Bu fonksiyondaki küçük hatayı düzelt') // intelligent, ücretli, sağlayıcı maliyeti 0.0036
    e.repos.sessions.setModel(e.sessionId, 'openrouter', 'mystery/model')
    e.repos.modes.setSessionMode(e.sessionId, 'manual')
    await e.run('Bu fonksiyondaki küçük hatayı düzelt') // manual, fiyat bilinmiyor → maliyet bilinmiyor
    e.repos.modes.setSessionMode(e.sessionId, 'free')
    await e.run('Bu fonksiyondaki küçük hatayı düzelt') // free → yerel gemma
    e.repos.sessions.setModel(e.sessionId, 'openrouter', 'paid/big')
    ;(e.agent as unknown as { modeModel: () => Promise<unknown> }).modeModel = async () => ({ ref: { providerId: 'openrouter', modelId: 'paid/big' }, note: null })
    await e.run('Bu fonksiyondaki küçük hatayı düzelt') // free → engellenir
    const r = e.repos.modes.report()
    const row = (m: string) => r.byMode.find((x) => x.mode === m)!
    expect(row('intelligent')).toMatchObject({ tasks: 1, calls: 1, inputTokens: 1000, outputTokens: 200, unknownCostCalls: 0, localCalls: 0 })
    expect(row('intelligent').costUsd).toBeCloseTo(0.0036, 8)
    expect(row('manual')).toMatchObject({ tasks: 1, calls: 1, inputTokens: 300, outputTokens: 50, costUsd: 0, unknownCostCalls: 1 })
    expect(row('free')).toMatchObject({ tasks: 1, calls: 1, localCalls: 1, inputTokens: 400, outputTokens: 80, costUsd: 0, unknownCostCalls: 0 })
    expect(r.freeApiCostUsd).toBe(0)
    expect(r.blocked).toBe(1)
    expect(r.byModel.find((m) => m.modelId === 'paid/big' && m.mode === 'intelligent')).toMatchObject({ calls: 1, inputTokens: 1000 })
    expect(r.byProvider.find((p) => p.mode === 'free')).toMatchObject({ providerId: 'ollama', costUsd: 0 })
    expect(r.byTask).toHaveLength(4)
    // Ajan Merkezi: görevin modu ve gerçekten çağrılan modeller
    const views = buildAgentViews(e.repos, e.repos.agents.listByRoots([e.sessionId]), () => [])
    const fr = views.find((v) => v.operatingMode === 'free' && v.usedModels?.length)
    expect(fr?.usedModels).toEqual([{ providerId: 'ollama', modelId: 'gemma4:12b', calls: 1 }])
  })

  it('14) Free guard backend\'de: arayüz olmadan doğrudan çağrıda da Claude Agent arka ucu ve MCP araçları engellenir', async () => {
    const e = setup({
      local: [local('gemma4:12b', '12B')],
      session: { providerId: 'ollama', modelId: 'gemma4:12b' },
      settings: {
        modes: { default: 'free' },
        orchestrator: { enabled: true, planApproval: 'auto', centralModel: { providerId: 'claude-agent', modelId: 'default' } },
        claudeAgent: { backends: { research: 'claude-agent', code: 'claude-agent', test: 'claude-agent', review: 'claude-agent', creative: 'claude-agent' }, dataAck: true }
      },
      respond: (_o, who) => (who === 'planner' ? plan([T('T1', 'research')]) : say('ok', [50, 10]))
    })
    await e.run(COMPLEX)
    // Merkezi model ayarı Claude olsa da Free Mode yerel gemma'yı kullandı; alt ajanlar yerleşik arka uçta
    expect(e.requests.length).toBeGreaterThan(0)
    expect(e.requests.every((r) => r.model === 'gemma4:12b')).toBe(true)
    const agents = e.repos.agents.listByRoots([e.sessionId])
    expect(agents.every((a) => a.backend === 'native')).toBe(true)
    // MCP araçları Free Mode'da modele sunulmaz
    const rt = e.agent as unknown as { modeAllowsTool: (run: { mode: string }, t: { category: string }) => boolean }
    expect(rt.modeAllowsTool({ mode: 'free' }, { category: 'mcp' })).toBe(false)
    expect(rt.modeAllowsTool({ mode: 'intelligent' }, { category: 'mcp' })).toBe(true)
    e.settings.update({ modes: { free: { allowCloud: false, cloudAck: false, allowMcp: true } } })
    expect(rt.modeAllowsTool({ mode: 'free' }, { category: 'mcp' })).toBe(true)
  })

  it('Free kataloğu: yerel modeller, doğrulanmış $0 bulut modelleri, reddedilen "ücretsiz görünen" modeller (gerekçeli) ve görev önerileri', async () => {
    const e = setup({
      local: [local('gemma4:12b', '12B')],
      orModels: [or('good/coder:free', ZERO), or('trick/model:free', { prompt: '0', completion: '0.000001' }), or('openrouter/free', ZERO), or('openrouter/auto', { prompt: '-1', completion: '-1' }), or('paid/big', PAID)],
      session: { providerId: 'ollama', modelId: 'gemma4:12b' },
      settings: { modes: { default: 'free', free: { allowCloud: true, cloudAck: true, allowMcp: false } } }
    })
    const c = await e.agent.freeCatalog(true)
    expect(c.local.map((x) => x.ref.modelId)).toEqual(['gemma4:12b'])
    expect(c.cloud.map((x) => x.ref.modelId)).toEqual(['good/coder:free'])
    expect(c.cloud[0]!.verified).toBe(true)
    const rej = Object.fromEntries(c.rejected.map((x) => [x.ref.modelId, x.reason ?? '']))
    expect(rej['trick/model:free']).toMatch(/\$0 değil/)
    expect(rej['openrouter/free']).toMatch(/Yönlendirici/)
    expect(c.rejected.some((x) => x.ref.modelId === 'paid/big')).toBe(false)
    expect(c.byTask.find((t) => t.task === 'Günlük kodlama')?.choice).toMatch(/gemma4:12b \(yerel\)/)
    expect(c.media.find((m) => m.kind === 'animation')?.available).toBe(false)
  })
})

// ============================================================================================
// Entegrasyon (MOCK sunucu, gerçek HTTP): OpenRouter benzeri sahte sunucu — katalog, /models/{id}/endpoints ve
// /chat/completions gerçek fetch ile çağrılır. Gerçek sağlayıcı değildir; raporda "PASS (mock)" olarak işaretlenir.
describe('Free Mode — gerçek HTTP ile sahte OpenRouter sunucusu (mock entegrasyon)', () => {
  let server: MockServer | null = null
  afterEach(async () => {
    await server?.close()
    server = null
  })
  const KEY = 'sk-or-v1-mocktest-0000000000000000'

  async function env(o: { endpoints?: Record<string, Array<Record<string, string>>>; session: string }) {
    server = await startMockServer({ openRouterKey: KEY, chunks: ['Ücretsiz', ' yanıt'], orEndpoints: o.endpoints })
    const root = path.join(base, 'proj')
    mkdirSync(root, { recursive: true })
    const db = openDatabase(':memory:').db
    const repos = createRepos(db)
    const settings = new SettingsService(repos.kv)
    settings.update({
      permissions: { defaultMode: 'auto' },
      agent: { toolsEnabled: false },
      providers: { openrouter: { baseUrl: `${server.url}/api/v1` }, ollama: { enabled: false }, lmstudio: { enabled: false } },
      modes: { default: 'free', free: { allowCloud: true, cloudAck: true, allowMcp: false } }
    })
    const secrets = new SecretStore(db, cipher)
    secrets.set(secretNameFor('openrouter'), KEY)
    const providers = new ProviderRegistry(settings, secrets, repos.customProviders)
    const catalog = new ModelCatalog(settings, providers, repos.customProviders, repos.kv)
    const agent = new AgentRuntime({ repos, settings, catalog, registry: createDefaultRegistry(), permissions: new PermissionEngine(), ptys, backups: new BackupStore(path.join(base, 'b')), providers, emit: () => {} })
    const p = repos.projects.upsert('proj', root)
    const s = repos.sessions.create(p.id, 'Yeni sohbet', 'openrouter', o.session)
    return { repos, agent, sessionId: s.id }
  }
  const chats = () => server!.requests.filter((r) => r.url === '/api/v1/chat/completions')

  it('6) ücretsiz model: uç nokta fiyatları HTTP ile doğrulanır, istek gövdesinde provider.max_price = 0 gider', async () => {
    const e = await env({ session: 'google/gemma-4-31b-it:free' })
    const r = e.agent.send(e.sessionId, 'Merhaba, kısa bir özet yaz')
    await r.done
    expect(server!.requests.some((x) => x.url === '/api/v1/models/google/gemma-4-31b-it%3Afree/endpoints' || x.url === '/api/v1/models/google/gemma-4-31b-it:free/endpoints')).toBe(true)
    expect(chats()).toHaveLength(1)
    const body = chats()[0]!.body as { model: string; provider?: { max_price?: Record<string, number> } }
    expect(body.model).toBe('google/gemma-4-31b-it:free')
    expect(body.provider?.max_price).toEqual({ prompt: 0, completion: 0, request: 0, image: 0 })
    const msg = [...e.repos.messages.list(e.sessionId)].reverse().find((m) => m.role === 'assistant')!
    expect(msg.content).toBe('Ücretsiz yanıt')
  })

  it('7) ücretli uç noktası olan "ücretsiz" model: chat isteği HİÇ gönderilmez; ücretli oturum modeli: istek yalnızca doğrulanmış $0 modele', async () => {
    const e = await env({ session: 'google/gemma-4-31b-it:free', endpoints: { 'google/gemma-4-31b-it:free': [{ prompt: '0', completion: '0' }, { prompt: '0.0000003', completion: '0.0000005' }] } })
    await e.agent.send(e.sessionId, 'Merhaba').done
    expect(chats()).toHaveLength(0)
    const msg = [...e.repos.messages.list(e.sessionId)].reverse().find((m) => m.role === 'assistant')!
    expect(msg.meta?.error).toBe(FREE_NO_MODEL_MESSAGE)
    await server!.close()
    // Oturum modeli ücretli: ücretli modele HİÇ istek gitmez; Free Mode doğrulanmış $0 alternatifi kullanır
    const e2 = await env({ session: 'google/gemma-4-31b-it' })
    await e2.agent.send(e2.sessionId, 'Merhaba').done
    expect(chats().length).toBeGreaterThan(0)
    expect(chats().every((c) => (c.body as { model: string }).model === 'google/gemma-4-31b-it:free')).toBe(true)
    expect(chats().every((c) => !!(c.body as { provider?: unknown }).provider)).toBe(true)
  })
})
