// Aşama 9.0: Ajan Yönetim Merkezi, Token Usage Engine, Cost Calculation Engine, bütçeler.
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, realpathSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { openDatabase, type Db } from '../src/main/persistence/db'
import { createRepos, type Repos } from '../src/main/persistence/repositories'
import { SettingsService } from '../src/main/settings'
import { SecretStore, type Cipher } from '../src/main/security/secrets'
import { ProviderRegistry, secretNameFor } from '../src/main/providers/registry'
import { AgentRuntime, type StreamFn } from '../src/main/agent/runtime'
import { createDefaultRegistry } from '../src/main/tools/registry'
import { PermissionEngine } from '../src/main/permissions/permission-engine'
import { PtyManager } from '../src/main/terminal/pty-manager'
import { BackupStore } from '../src/main/changes/revert'
import { streamChat, usageEvent, type ChatMessageIn, type ProviderChatEvent } from '../src/main/providers/openai-compatible'
import { mapOpenRouterModel } from '../src/main/providers/openrouter'
import { computeCost, cacheSavings } from '../src/main/usage/cost'
import { buildSummary, listAgents, agentDetail } from '../src/main/usage/summary'
import { categorize } from '../src/main/agent/categorize'
import { startMockServer } from './mock-llm-server.mts'
import type { ModelCatalog } from '../src/main/providers/catalog'
import type { AgentLiveEvent, BudgetEvent, ChatStreamEvent, ModelInfo } from '../src/shared/types'

const cipher: Cipher = { isEncryptionAvailable: () => true, encryptString: (s) => Buffer.from(s).reverse(), decryptString: (b) => Buffer.from(b).reverse().toString() }
const localModel: ModelInfo = { providerId: 'ollama', id: 'm', displayName: 'm', capabilities: { text: true, tools: 'yes', streaming: 'yes', vision: 'no', reasoning: 'no', contextLength: 8000 } }

type Opts = Parameters<StreamFn>[0]
type Turn = (o: Opts) => ProviderChatEvent[] | Promise<ProviderChatEvent[]>
let seq = 0
const call = (name: string, args: unknown): ProviderChatEvent[] => [{ type: 'tool_call', id: `t${++seq}`, name, args: JSON.stringify(args) }, { type: 'done', finishReason: 'tool_calls' }]
const calls = (...cs: Array<[string, unknown]>): ProviderChatEvent[] => [
  ...cs.map(([name, args]) => ({ type: 'tool_call', id: `t${++seq}`, name, args: JSON.stringify(args) }) as ProviderChatEvent),
  { type: 'done', finishReason: 'tool_calls' }
]
const say = (t: string): ProviderChatEvent[] => [{ type: 'text', delta: t }, { type: 'done', finishReason: 'stop' }]
const usage = (p: number, c: number, extra: Partial<Extract<ProviderChatEvent, { type: 'usage' }>> = {}): ProviderChatEvent => ({ type: 'usage', promptTokens: p, completionTokens: c, ...extra })
const withUsage = (evs: ProviderChatEvent[], u: ProviderChatEvent): ProviderChatEvent[] => [...evs.slice(0, -1), u, evs.at(-1)!]
/** Sinyal iptal edilene kadar bekler (uzun süren model çağrısı) */
const hang: Turn = (o) => new Promise((res) => o.signal.addEventListener('abort', () => res([{ type: 'done', finishReason: 'cancelled' }]), { once: true }))

function whoOf(o: Opts): string {
  const s = typeof o.messages[0]?.content === 'string' ? (o.messages[0].content as string) : ''
  const role = /^Sen CodePartner'ın (araştırma|kod|test|inceleme) ajanısın/.exec(s)?.[1]
  if (s.startsWith('Sen bir konuşma özetleyicisisin')) return 'summary'
  if (!role) return 'main'
  return { araştırma: 'research', kod: 'code', test: 'test', inceleme: 'review' }[role]!
}

interface Env {
  root: string
  db: Db
  repos: Repos
  settings: SettingsService
  agent: AgentRuntime
  sessionId: string
  projectId: string
  chat: ChatStreamEvent[]
  live: AgentLiveEvent[]
  budget: BudgetEvent[]
  requests: Array<{ who: string; messages: ChatMessageIn[] }>
}

let base: string
let ptys: PtyManager
beforeEach(() => {
  base = realpathSync.native(mkdtempSync(path.join(os.tmpdir(), 'cp-center-')))
  ptys = new PtyManager({ onData: () => {}, onExit: () => {} })
})
afterEach(() => {
  ptys.disposeAll()
  rmSync(base, { recursive: true, force: true })
})

function setup(scripts: Record<string, Turn[]>, o: { provider?: string; model?: ModelInfo | null; stream?: StreamFn; db?: Db; mode?: 'ask' | 'auto' | 'bypass'; onBudget?: (e: BudgetEvent, agent: AgentRuntime) => void } = {}): Env {
  const root = path.join(base, 'proj')
  mkdirSync(path.join(root, 'src'), { recursive: true })
  writeFileSync(path.join(root, 'src', 'app.ts'), 'export const x = 1\n')
  writeFileSync(path.join(root, 'README.md'), '# demo\n')
  const db = o.db ?? openDatabase(':memory:').db
  const repos = createRepos(db)
  const settings = new SettingsService(repos.kv)
  settings.update({ permissions: { defaultMode: o.mode ?? 'auto' } })
  const chat: ChatStreamEvent[] = []
  const live: AgentLiveEvent[] = []
  const budget: BudgetEvent[] = []
  const requests: Env['requests'] = []
  const idx: Record<string, number> = {}
  const fn: StreamFn =
    o.stream ??
    async function* (opts) {
      const who = whoOf(opts)
      requests.push({ who, messages: structuredClone(opts.messages) })
      const list = scripts[who] ?? [() => say('-')]
      const i = (idx[who] = (idx[who] ?? -1) + 1)
      const evs = await list[Math.min(i, list.length - 1)]!(opts)
      for (const e of evs) {
        await new Promise((r) => setTimeout(r, 1))
        yield e
      }
    }
  const secrets = new SecretStore(db, cipher)
  const catalog = { find: async () => (o.model === undefined ? localModel : o.model), status: async () => [] } as unknown as ModelCatalog
  const holder: { agent?: AgentRuntime } = {}
  const agent = new AgentRuntime({
    repos,
    settings,
    catalog,
    registry: createDefaultRegistry(),
    permissions: new PermissionEngine(),
    ptys,
    backups: new BackupStore(path.join(base, 'backups')),
    providers: new ProviderRegistry(settings, secrets, repos.customProviders),
    stream: fn,
    emit: (e) => chat.push(e),
    emitAgent: (e) => live.push(e),
    emitBudget: (e) => {
      budget.push(e)
      o.onBudget?.(e, holder.agent!)
    }
  })
  holder.agent = agent
  const p = repos.projects.upsert('proj', root)
  const s = repos.sessions.create(p.id, 'Yeni sohbet', o.provider ?? 'ollama', 'm')
  return { root, db, repos, settings, agent, sessionId: s.id, projectId: p.id, chat, live, budget, requests }
}

const plans = (): never[] => []

describe('Ajan kaydı, canlı olaylar ve durumlar', () => {
  it('ana ajan oluşturulur, gerçek olaylarla durum değiştirir ve canlı aktarılır', async () => {
    const env = setup({ main: [() => withUsage(call('read_file', { path: 'README.md' }), usage(50, 10)), () => withUsage(say('Bitti.'), usage(80, 5))] })
    const { done } = env.agent.send(env.sessionId, 'README dosyasını oku ve özetle')
    await done
    const [a] = env.repos.agents.list({ rootSessionId: env.sessionId })
    expect(a).toMatchObject({ role: 'main', name: 'Ana ajan', status: 'completed', providerId: 'ollama', modelId: 'm', steps: 2, toolCalls: 1, filesRead: ['README.md'], lastAction: expect.stringContaining('README.md') })
    expect(a!.startedAt).toBeGreaterThan(0)
    expect(a!.finishedAt).toBeGreaterThanOrEqual(a!.startedAt!)
    const types = env.repos.agentEvents.list(a!.id).map((e) => e.type)
    for (const t of ['AgentCreated', 'TaskAssigned', 'AgentStarted', 'PlanningStarted', 'ToolCallStarted', 'FileRead', 'ToolCallCompleted', 'UsageRecorded', 'AgentCompleted']) expect(types).toContain(t)
    expect(types.indexOf('AgentCreated')).toBeLessThan(types.indexOf('AgentStarted'))
    expect(types.at(-1)).toBe('AgentCompleted')
    // Canlı aktarım: arayüze giden durumlar sırayla planning → waiting_tool → running → completed
    const statuses = env.live.filter((e) => e.agent.id === a!.id).map((e) => e.agent.status)
    expect(statuses).toContain('planning')
    expect(statuses).toContain('waiting_tool')
    expect(statuses.at(-1)).toBe('completed')
    // Paylaşılan görünüm: kullanım toplamları
    const view = env.live.at(-1)!.agent
    expect(view.usage).toMatchObject({ calls: 2, input: 130, output: 15, costUsd: 0 })
  })

  it('terminal komutu ve dosya değişikliği olayları kaydedilir; onay beklerken Waiting for Approval', async () => {
    const env = setup({ main: [() => call('create_file', { path: 'a.txt', content: 'x' }), () => call('run_command', { command: 'node -e "console.log(1)"' }), () => say('tamam')] }, { mode: 'ask' })
    const { done } = env.agent.send(env.sessionId, 'dosya oluştur ve komut çalıştır')
    const approve = setInterval(() => {
      for (const e of env.chat) if (e.type === 'tool' && e.toolCall.status === 'pending_approval') env.agent.approve(e.toolCall.id, 'allow')
    }, 10)
    await done
    clearInterval(approve)
    const [a] = env.repos.agents.list({ rootSessionId: env.sessionId })
    const types = env.repos.agentEvents.list(a!.id).map((e) => e.type)
    expect(types).toContain('WaitingForApproval')
    expect(types).toContain('FileChanged')
    expect(types).toContain('TerminalCommandStarted')
    expect(types).toContain('TerminalCommandCompleted')
    expect(a!.filesChanged).toEqual(['a.txt'])
    expect(env.live.some((e) => e.agent.id === a!.id && e.agent.status === 'waiting_approval')).toBe(true)
    const detail = agentDetail(env.repos, createDefaultRegistry(), a!.id, plans, () => false)
    expect(detail.terminal[0]!.command).toContain('node -e')
    expect(detail.terminal[0]!.output).toContain('1')
    expect(detail.toolCalls.map((t) => t.name)).toEqual(['create_file', 'run_command'])
  })

  it('model hatasında ajan Failed olur, hata saklanır ve yeniden denenebilir', async () => {
    let fail = true
    const env = setup({
      main: [
        () => {
          if (fail) throw new Error('model çöktü')
          return say('ikinci deneme tamam')
        }
      ]
    })
    await env.agent.send(env.sessionId, 'görev').done
    const [a] = env.repos.agents.list({ rootSessionId: env.sessionId })
    expect(a).toMatchObject({ status: 'failed', error: 'model çöktü' })
    fail = false
    const { requestId } = env.agent.retryAgent(a!.id)
    expect(requestId).toBeTruthy()
    await new Promise((r) => setTimeout(r, 200))
    const all = env.repos.agents.list({ rootSessionId: env.sessionId })
    const retry = all.find((x) => x.retryOf === a!.id)!
    expect(retry.status).toBe('completed')
    expect(env.repos.agents.get(a!.id).status).toBe('failed')
  })
})

describe('Hiyerarşi, alt ajan iptali ve çift sayım yok', () => {
  it('alt ajan ana ajana bağlanır; üst toplam = alt ağaç toplamı; oturum toplamı çift saymaz', async () => {
    const env = setup({
      main: [
        () => withUsage(call('spawn_subagent', { role: 'research', task: 'README dosyasını incele', files: ['README.md'], context: 'kısa tut' }), usage(100, 20)),
        () => withUsage(say('Rapor alındı.'), usage(200, 10))
      ],
      research: [() => withUsage(call('read_file', { path: 'README.md' }), usage(40, 4)), () => withUsage(say('README bir demo.'), usage(60, 6))]
    })
    await env.agent.send(env.sessionId, 'README hakkında araştırma yap').done
    const list = env.repos.agents.list({ rootSessionId: env.sessionId })
    const main = list.find((a) => a.role === 'main')!
    const sub = list.find((a) => a.role === 'research')!
    expect(sub).toMatchObject({ parentAgentId: main.id, status: 'completed', name: 'Araştırma ajanı', task: 'README dosyasını incele', category: 'research' })
    expect(sub.instruction).toContain('İlgili dosyalar: README.md')
    expect(sub.instruction).toContain('kısa tut')
    expect(sub.toolCallId).toBeTruthy()
    const views = listAgents(env.repos, { sessionId: env.sessionId }, plans)
    const mv = views.find((v) => v.id === main.id)!
    const sv = views.find((v) => v.id === sub.id)!
    expect(mv.usage).toMatchObject({ calls: 2, input: 300, output: 30 })
    expect(sv.usage).toMatchObject({ calls: 2, input: 100, output: 10 })
    expect(mv.subtreeUsage).toMatchObject({ calls: 4, input: 400, output: 40 })
    // Oturum toplamı = tüm kayıtların toplamı (her kayıt tek ajanda) — alt ajanınki iki kez sayılmaz
    const session = env.repos.usage.totalsForSession(env.sessionId)
    expect(session).toMatchObject({ calls: 4, input: 400, output: 40 })
    expect(session.input).toBe(mv.subtreeUsage.input)
    // Alt ajan kullanım kaydı ana ajanı parent olarak taşır
    const subUsage = env.repos.usage.listByAgent(sub.id)
    expect(subUsage.every((u) => u.parentAgentId === main.id && u.sessionId === env.sessionId && u.agentSessionId === sub.sessionId)).toBe(true)
    // Detay: hiyerarşi ağacı
    const d = agentDetail(env.repos, createDefaultRegistry(), sub.id, plans, () => false)
    expect(d.tree.map((t) => t.id).sort()).toEqual([main.id, sub.id].sort())
    expect(agentDetail(env.repos, createDefaultRegistry(), main.id, plans, () => false).children.map((c) => c.id)).toEqual([sub.id])
  })

  it('alt ajan iptali kardeşini ve ana ajanı iptal etmez; ana ajan devam eder', async () => {
    const env = setup({
      main: [
        () =>
          calls(
            ['spawn_subagent', { role: 'research', task: 'A görevi (uzun)' }],
            ['spawn_subagent', { role: 'review', task: 'B görevi: değişiklikleri incele' }]
          ),
        () => say('İki rapor işlendi.')
      ],
      research: [hang],
      review: [() => new Promise((r) => setTimeout(() => r(say('B tamam')), 120))]
    })
    const { done } = env.agent.send(env.sessionId, 'paralel inceleme')
    let a: { id: string } | undefined
    for (let i = 0; i < 100 && !a; i++) {
      await new Promise((r) => setTimeout(r, 10))
      a = env.repos.agents.list({ rootSessionId: env.sessionId, role: 'research' })[0]
    }
    expect(env.agent.cancelAgent(a!.id)).toBe(true)
    await done
    const list = env.repos.agents.list({ rootSessionId: env.sessionId })
    expect(list.find((x) => x.role === 'research')!.status).toBe('cancelled')
    expect(list.find((x) => x.role === 'review')!.status).toBe('completed')
    expect(list.find((x) => x.role === 'main')!.status).toBe('completed')
    const tool = env.chat.filter((e) => e.type === 'tool' && e.toolCall.name === 'spawn_subagent').map((e) => (e as Extract<ChatStreamEvent, { type: 'tool' }>).toolCall)
    expect(tool.some((t) => t.status === 'cancelled' || (t.status === 'error' && (t.output ?? '').includes('iptal')))).toBe(true)
    expect(env.chat.at(-1)!.type).toBe('done')
  })

  it('ana görev iptal edilince alt ajanlar da iptal edilir; sonuçlar korunur', async () => {
    const env = setup({ main: [() => withUsage(call('spawn_subagent', { role: 'research', task: 'uzun süren araştırma görevi' }), usage(10, 1))], research: [hang] })
    const { requestId, done } = env.agent.send(env.sessionId, 'iptal testi')
    for (let i = 0; i < 100 && !env.repos.agents.list({ rootSessionId: env.sessionId, role: 'research' }).length; i++) await new Promise((r) => setTimeout(r, 10))
    env.agent.cancel(requestId)
    await done
    const list = env.repos.agents.list({ rootSessionId: env.sessionId })
    expect(list.map((x) => x.status)).toEqual(['cancelled', 'cancelled'])
    expect(env.repos.usage.totalsForSession(env.sessionId).input).toBe(10)
  })

  it('alt ajan duraklatılır ve devam ettirilir; durum Paused olur ve geri yüklenir', async () => {
    let release: () => void = () => {}
    const gate = new Promise<void>((r) => (release = r))
    const env = setup({
      main: [() => call('spawn_subagent', { role: 'research', task: 'README dosyasını oku' }), () => say('ok')],
      research: [async () => (await gate, call('read_file', { path: 'README.md' })), () => say('bitti')]
    })
    const { done } = env.agent.send(env.sessionId, 'duraklatma testi')
    let sub: { id: string } | undefined
    for (let i = 0; i < 100 && !sub; i++) {
      await new Promise((r) => setTimeout(r, 10))
      sub = env.repos.agents.list({ rootSessionId: env.sessionId, role: 'research' })[0]
    }
    expect(env.agent.pauseAgent(sub!.id)).toBe(true)
    expect(env.repos.agents.get(sub!.id).status).toBe('paused')
    release()
    await new Promise((r) => setTimeout(r, 60))
    // Duraklatılmışken araç çalışmaz
    expect(env.repos.agents.get(sub!.id).toolCalls).toBe(0)
    expect(env.agent.resumeAgent(sub!.id)).toBe(true)
    await done
    const types = env.repos.agentEvents.list(sub!.id).map((e) => e.type)
    expect(types).toContain('AgentPaused')
    expect(types).toContain('AgentResumed')
    expect(env.repos.agents.get(sub!.id).status).toBe('completed')
  })
})

describe('Token Usage Engine', () => {
  it('sağlayıcı ayrıntılı usage alanlarını ayrıştırır (cached, cache write, reasoning, total, generation id)', () => {
    const u = usageEvent(
      { prompt_tokens: 1000, completion_tokens: 200, total_tokens: 1200, cost: 0.0042, prompt_tokens_details: { cached_tokens: 600, cache_write_tokens: 100 }, completion_tokens_details: { reasoning_tokens: 50 } },
      'gen-123'
    )
    expect(u).toEqual({ type: 'usage', promptTokens: 1000, completionTokens: 200, totalTokens: 1200, costUsd: 0.0042, cachedTokens: 600, cacheWriteTokens: 100, reasoningTokens: 50, generationId: 'gen-123' })
    expect(usageEvent(null)).toBeNull()
    expect(usageEvent({})).toBeNull()
  })

  it('usage bildirilmezse token tahmini ÜRETİLMEZ (not available); yerel API maliyeti yine $0', async () => {
    const env = setup({ main: [() => say('usage yok')] })
    await env.agent.send(env.sessionId, 'merhaba').done
    const [a] = env.repos.agents.list({ rootSessionId: env.sessionId })
    const [r] = env.repos.usage.listByAgent(a!.id)
    expect(r).toMatchObject({ usageSource: 'unavailable', inputTokens: null, outputTokens: null, totalTokens: null, costUsd: 0, costSource: 'local', status: 'ok', locality: 'local' })
    const s = buildSummary(env.repos, { sessionId: env.sessionId })
    expect(s.cards).toMatchObject({ calls: 1, input: 0, total: 0, unknownUsageCalls: 1 })
  })

  it('gerçek sağlayıcı yanıt biçiminden (OpenRouter benzeri SSE) usage kaydı: sağlayıcı maliyeti öncelikli', async () => {
    const KEY = 'sk-or-v1-test-key-1234567890'
    const mock = await startMockServer({ openRouterKey: KEY, chunks: ['Mer', 'haba'] })
    try {
      const orModel = mapOpenRouterModel({ id: 'google/gemma-4-31b-it', pricing: { prompt: '0.0000002', completion: '0.0000004' }, supported_parameters: ['tools'] })
      const env = setup({}, { provider: 'openrouter', model: orModel, stream: streamChat })
      env.settings.update({ providers: { openrouter: { enabled: true, baseUrl: `${mock.url}/api/v1` } }, agent: { toolsEnabled: false } })
      new SecretStore(env.db, cipher).set(secretNameFor('openrouter'), KEY)
      env.repos.sessions.setModel(env.sessionId, 'openrouter', 'google/gemma-4-31b-it')
      await env.agent.send(env.sessionId, 'selam').done
      const [a] = env.repos.agents.list({ rootSessionId: env.sessionId })
      const [r] = env.repos.usage.listByAgent(a!.id)
      // Sahte sunucu usage: prompt 12, completion 5, cost 0.00042 (usage.include=true ile)
      expect(r).toMatchObject({ providerId: 'openrouter', locality: 'cloud', inputTokens: 12, outputTokens: 5, usageSource: 'provider', costUsd: 0.00042, costSource: 'provider' })
      expect(r!.pricingId).toBeTruthy()
      expect(env.repos.pricing.get(r!.pricingId!)!.pricing).toMatchObject({ prompt: 0.0000002, completion: 0.0000004 })
    } finally {
      await mock.close()
    }
  })
})

describe('Cost Calculation Engine', () => {
  const or = mapOpenRouterModel({
    id: 'anthropic/claude-sonnet-x',
    pricing: { prompt: '0.000003', completion: '0.000015', input_cache_read: '0.0000003', input_cache_write: '0.00000375' }
  })

  it('OpenRouter fiyatları (önbellek dahil) dinamik katalogdan eşleşir ve hesaplanır', () => {
    expect(or.pricing).toMatchObject({ prompt: 0.000003, completion: 0.000015, cacheRead: 0.0000003, cacheWrite: 0.00000375, currency: 'USD' })
    const r = computeCost({ locality: 'cloud', usage: { input: 10_000, output: 1000, cached: 6000, cacheWrite: 2000, reasoning: null, total: null }, pricing: or.pricing })
    // 2000 önbelleksiz × 3e-6 + 6000 okuma × 3e-7 + 2000 yazma × 3.75e-6 + 1000 çıktı × 1.5e-5
    expect(r.source).toBe('pricing')
    expect(r.costUsd).toBeCloseTo(0.006 + 0.0018 + 0.0075 + 0.015, 10)
    const s = cacheSavings({ input: 10_000, output: 1000, cached: 6000, cacheWrite: 2000, reasoning: null, total: null }, or.pricing)!
    expect(s.savings).toBeCloseTo(10_000 * 0.000003 - (0.006 + 0.0018 + 0.0075), 10)
  })

  it('sağlayıcının bildirdiği maliyet öncelikli; ücretsiz $0; yerel $0; yönlendirici/eksik fiyatta maliyet uydurulmaz', () => {
    const u = { input: 100, output: 10, cached: null, cacheWrite: null, reasoning: null, total: null }
    expect(computeCost({ locality: 'cloud', providerCost: 0.5, usage: u, pricing: or.pricing })).toEqual({ costUsd: 0.5, source: 'provider' })
    expect(computeCost({ locality: 'cloud', providerCost: 0.5, providerCostIsEstimate: true, usage: u })).toEqual({ costUsd: 0.5, source: 'estimated' })
    expect(computeCost({ locality: 'local', usage: u, pricing: or.pricing })).toEqual({ costUsd: 0, source: 'local' })
    const free = mapOpenRouterModel({ id: 'google/gemma-4-31b-it:free', pricing: { prompt: '0', completion: '0' } })
    expect(computeCost({ locality: 'cloud', usage: u, pricing: free.pricing, free: free.free })).toEqual({ costUsd: 0, source: 'free' })
    const router = mapOpenRouterModel({ id: 'openrouter/auto', pricing: { prompt: '-1', completion: '-1' } })
    expect(router.pricingVariable).toBe(true)
    expect(computeCost({ locality: 'cloud', usage: u, pricing: router.pricing, variable: true })).toEqual({ costUsd: null, source: 'unavailable' })
    expect(computeCost({ locality: 'cloud', usage: u, pricing: undefined })).toEqual({ costUsd: null, source: 'unavailable' })
    expect(computeCost({ locality: 'cloud', usage: null, pricing: or.pricing })).toEqual({ costUsd: null, source: 'unavailable' })
    // Önbellek okuma fiyatı bilinmiyorsa tahmini olarak işaretlenir
    const noCache = mapOpenRouterModel({ id: 'x/y', pricing: { prompt: '0.000001', completion: '0.000002' } })
    expect(computeCost({ locality: 'cloud', usage: { ...u, cached: 50 }, pricing: noCache.pricing }).source).toBe('estimated')
  })

  it('fiyat anlık görüntüsü: fiyat değişince yeni sürüm, eski kayıtlar eski fiyat ve maliyetle korunur', async () => {
    const m1 = mapOpenRouterModel({ id: 'a/b', pricing: { prompt: '0.000001', completion: '0.000002' } })
    const m2 = mapOpenRouterModel({ id: 'a/b', pricing: { prompt: '0.000005', completion: '0.000010' } })
    let model = m1
    const env = setup({ main: [() => withUsage(say('x'), usage(1000, 100))] }, { provider: 'openrouter', model: null })
    const engine = env.agent.usage
    const base = { agentId: null, parentAgentId: null, sessionId: env.sessionId, agentSessionId: env.sessionId, projectId: env.projectId, providerId: 'openrouter', modelId: 'a/b', locality: 'cloud' as const, runId: null, purpose: 'agent' as const, requestedAt: Date.now(), respondedAt: Date.now(), status: 'ok' as const, usage: { promptTokens: 1000, completionTokens: 100 } }
    const r1 = engine.record({ ...base, model })
    const r1b = engine.record({ ...base, model })
    model = m2
    const r2 = engine.record({ ...base, model })
    expect(r1.pricingId).toBe(r1b.pricingId)
    expect(r2.pricingId).not.toBe(r1.pricingId)
    expect(r1.costUsd).toBeCloseTo(1000 * 0.000001 + 100 * 0.000002, 12)
    expect(r2.costUsd).toBeCloseTo(1000 * 0.000005 + 100 * 0.00001, 12)
    const again = env.repos.usage.list({ sessionId: env.sessionId }).find((x) => x.id === r1.id)!
    expect(again.costUsd).toBeCloseTo(r1.costUsd!, 12)
    expect(env.repos.pricing.get(again.pricingId!)!.pricing!.prompt).toBe(0.000001)
  })
})

describe('Bütçeler', () => {
  it('uyarı eşiğinde uyarır; aşılınca yeni model çağrısını durdurur ve onay ister; "durdur" görevi bitirir', async () => {
    const env = setup(
      { main: [() => withUsage(call('list_files', {}), usage(80, 20)), () => withUsage(call('list_files', {}), usage(80, 20)), () => withUsage(say('son'), usage(10, 1))] },
      { onBudget: (e, agent) => e.type === 'approval' && setTimeout(() => agent.decideBudget(e.request.id, 'stop'), 5) }
    )
    env.repos.budgets.save({ scope: 'session', scopeId: env.sessionId, limitUsd: null, limitTokens: null, localLimitTokens: 150, warnRatio: 0.5, enabled: true })
    await env.agent.send(env.sessionId, 'bütçe testi').done
    const types = env.budget.map((e) => e.type)
    expect(types).toContain('warning')
    expect(types).toContain('approval')
    const approval = env.budget.find((e) => e.type === 'approval') as Extract<BudgetEvent, { type: 'approval' }>
    expect(approval.request.kind).toBe('model_call')
    expect(approval.request.reason).toContain('Oturum bütçesi')
    // 2 çağrı yapıldı (200 token), üçüncüsü yapılmadı
    expect(env.requests.filter((r) => r.who === 'main')).toHaveLength(2)
    const [a] = env.repos.agents.list({ rootSessionId: env.sessionId })
    expect(a).toMatchObject({ status: 'failed' })
    expect(a!.error).toContain('Bütçe')
    const evTypes = env.repos.agentEvents.list(a!.id).map((e) => e.type)
    expect(evTypes).toContain('BudgetWarning')
    expect(evTypes).toContain('BudgetExceeded')
    expect(env.agent.budgets.list()[0]!.state).toBe('exceeded')
  })

  it('"devam" onayıyla görev sürer; bulut maliyet sınırı yerel çağrıları engellemez', async () => {
    const env = setup(
      { main: [() => withUsage(call('list_files', {}), usage(100, 0)), () => withUsage(say('son'), usage(10, 1))] },
      { onBudget: (e, agent) => e.type === 'approval' && setTimeout(() => agent.decideBudget(e.request.id, 'continue'), 5) }
    )
    env.repos.budgets.save({ scope: 'daily', scopeId: null, limitUsd: 0.000001, limitTokens: null, localLimitTokens: 50, warnRatio: 0.8, enabled: true })
    await env.agent.send(env.sessionId, 'devam testi').done
    expect(env.budget.filter((e) => e.type === 'approval')).toHaveLength(1)
    expect(env.repos.agents.list({ rootSessionId: env.sessionId })[0]!.status).toBe('completed')
    expect(env.requests).toHaveLength(2)
  })

  it('bütçe aşılınca alt ajan görevlendirmesi onaysız yapılmaz', async () => {
    const env = setup(
      { main: [() => withUsage(call('spawn_subagent', { role: 'research', task: 'projeyi araştır ve raporla' }), usage(500, 0)), () => say('alt ajansız bitti')] },
      {
        onBudget: (e, agent) => {
          if (e.type !== 'approval') return
          setTimeout(() => agent.decideBudget(e.request.id, e.request.kind === 'spawn' ? 'stop' : 'continue'), 5)
        }
      }
    )
    env.repos.budgets.save({ scope: 'project', scopeId: env.projectId, limitUsd: null, limitTokens: null, localLimitTokens: 100, warnRatio: 0.9, enabled: true })
    await env.agent.send(env.sessionId, 'spawn bütçe').done
    const spawnReq = env.budget.find((e) => e.type === 'approval' && e.request.kind === 'spawn')
    expect(spawnReq).toBeTruthy()
    expect(env.repos.agents.list({ rootSessionId: env.sessionId, role: 'research' })).toHaveLength(0)
    expect(env.requests.filter((r) => r.who === 'research')).toHaveLength(0)
  })
})

describe('Pano ve kalıcılık', () => {
  it('pano kartları, grafikler ve geçmiş oturum raporları yeniden başlatmadan sonra korunur', async () => {
    const file = path.join(base, 'cp.db')
    const first = openDatabase(file).db
    const env = setup(
      {
        main: [() => withUsage(call('spawn_subagent', { role: 'research', task: 'kaynak kodunu incele' }), usage(100, 10)), () => withUsage(say('ok'), usage(100, 10))],
        research: [() => withUsage(say('rapor'), usage(500, 50))]
      },
      { db: first }
    )
    await env.agent.send(env.sessionId, 'pano testi').done
    // Yarıda kalmış bir ajan (uygulama kapanışı) simülasyonu
    const dangling = env.repos.agents.create({ id: '00000000-0000-4000-8000-000000000001', requestId: 'r', rootSessionId: env.sessionId, sessionId: env.sessionId, projectId: env.projectId, parentAgentId: null, toolCallId: null, name: 'Ana ajan', role: 'main', task: 't', instruction: null, category: null, status: 'running', providerId: 'ollama', modelId: 'm', backend: 'native', retryOf: null })
    first.close()

    const reopened = openDatabase(file).db
    try {
    const repos = createRepos(reopened)
    expect(repos.agents.markInterrupted()).toBe(1)
    expect(repos.agents.get(dangling.id)).toMatchObject({ status: 'cancelled', error: expect.stringContaining('yarıda') })
    const s = buildSummary(repos, { projectId: env.projectId })
    expect(s.cards).toMatchObject({ completedAgents: 2, cancelledAgents: 1, input: 700, output: 70, total: 770, calls: 3 })
    expect(s.cards.topTokenModel).toEqual({ providerId: 'ollama', modelId: 'm', total: 770 })
    expect(s.tokensByModel[0]).toMatchObject({ modelId: 'm', input: 700 })
    expect(s.tokensOverTime.reduce((a, p) => a + p.input, 0)).toBe(700)
    expect(s.bucket).toBe('hour')
    // Yerel model: maliyet $0, en çok maliyet oluşturan ajan yok
    expect(s.cards.costUsd).toBe(0)
    expect(s.cards.topCostAgent).toBeNull()
    // Filtre: ajan tipi
    expect(buildSummary(repos, { projectId: env.projectId, role: 'research' }).cards.input).toBe(500)
    expect(listAgents(repos, { sessionId: env.sessionId, status: 'completed' }, plans)).toHaveLength(2)
    } finally {
      reopened.close()
    }
  })

  it('görev kategorileri anahtar sözcüklerle belirlenir, belirsizse tahmin edilmez', () => {
    expect(categorize('login sayfasındaki hatayı düzelt', 'main')).toBe('bugfix')
    expect(categorize('testleri çalıştır', 'main')).toBe('testing')
    expect(categorize('yeni bir API endpoint ekle', 'main')).toBe('codegen')
    expect(categorize('merhaba', 'main')).toBeNull()
    expect(categorize('herhangi', 'review')).toBe('review')
  })
})
