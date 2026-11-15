// Aşama 9.1: Model Performance Intelligence ve kontrollü benchmark.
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
import { computePerformance, TEST_COMMAND_RE } from '../src/main/usage/performance'
import { BenchmarkRunner, BENCHMARK_TASKS } from '../src/main/usage/benchmark'
import type { ModelCatalog } from '../src/main/providers/catalog'
import type { ProviderChatEvent } from '../src/main/providers/openai-compatible'
import type { AgentStatus, ModelInfo, TaskCategory } from '../src/shared/types'

const cipher: Cipher = { isEncryptionAvailable: () => true, encryptString: (s) => Buffer.from(s).reverse(), decryptString: (b) => Buffer.from(b).reverse().toString() }
const local = (p: string): 'local' | 'cloud' => (p === 'openrouter' ? 'cloud' : 'local')

let base: string
let ptys: PtyManager
beforeEach(() => {
  base = realpathSync.native(mkdtempSync(path.join(os.tmpdir(), 'cp-perf-')))
  ptys = new PtyManager({ onData: () => {}, onExit: () => {} })
})
afterEach(() => {
  ptys.disposeAll()
  rmSync(base, { recursive: true, force: true })
})

function seed(repos: Repos, sessionId: string, projectId: string) {
  let n = 0
  return (o: {
    provider: string
    model: string
    status: AgentStatus
    category: TaskCategory | null
    durationMs: number
    usage: Array<{ input: number | null; output: number | null; cached?: number | null; cost: number | null }>
    tools?: Array<{ tool: string; status: 'done' | 'error' | 'denied'; command?: string }>
    retryOf?: string
  }): string => {
    const id = `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`
    repos.agents.create({ id, requestId: `r${n}`, rootSessionId: sessionId, sessionId, projectId, parentAgentId: null, toolCallId: null, name: 'Ana ajan', role: 'main', task: 't', instruction: null, category: o.category, status: 'running', providerId: o.provider, modelId: o.model, backend: 'native', retryOf: o.retryOf ?? null })
    const started = Date.now() - 100_000
    repos.agents.update(id, { status: o.status, startedAt: started, finishedAt: started + o.durationMs })
    for (const u of o.usage) {
      repos.usage.add({
        agentId: id, parentAgentId: null, sessionId, agentSessionId: sessionId, projectId, providerId: o.provider, modelId: o.model, locality: local(o.provider), backend: 'native',
        providerRequestId: null, runId: `r${n}`, purpose: 'agent', inputTokens: u.input, outputTokens: u.output, cachedTokens: u.cached ?? null, cacheWriteTokens: null, reasoningTokens: null,
        totalTokens: u.input !== null && u.output !== null ? u.input + u.output : null, usageSource: u.input === null ? 'unavailable' : 'provider', costUsd: u.cost,
        costSource: u.cost === null ? 'unavailable' : local(o.provider) === 'local' ? 'local' : 'provider', pricingId: null, requestedAt: started, respondedAt: started + 10, status: 'ok', finishReason: 'stop'
      })
    }
    for (const [i, t] of (o.tools ?? []).entries()) {
      const tid = `${id}-t${i}`
      repos.toolCalls.create({ id: tid, sessionId, messageId: null, tool: t.tool, args: JSON.stringify(t.command ? { command: t.command } : {}), status: 'running', agentId: id })
      repos.toolCalls.update(tid, { status: t.status })
    }
    return id
  }
}

describe('Model performansı (gerçek kayıtlardan)', () => {
  it('başarı, test, tool calling, süre, token, önbellek, maliyet ve tekrar ölçümleri', () => {
    const { db } = openDatabase(':memory:')
    const repos = createRepos(db)
    const p = repos.projects.upsert('p', base)
    const s = repos.sessions.create(p.id, 's', 'ollama', 'gemma')
    const add = seed(repos, s.id, p.id)
    // Yerel gemma: 3 tamamlandı + 1 başarısız (+1 iptal, başarı oranına katılmaz)
    const failed = add({ provider: 'ollama', model: 'gemma', status: 'failed', category: 'bugfix', durationMs: 4000, usage: [{ input: 100, output: 10, cost: 0 }], tools: [{ tool: 'run_command', status: 'error', command: 'npm test' }] })
    add({ provider: 'ollama', model: 'gemma', status: 'completed', category: 'bugfix', durationMs: 2000, usage: [{ input: 200, output: 20, cost: 0 }], tools: [{ tool: 'read_file', status: 'done' }, { tool: 'run_command', status: 'done', command: 'npx vitest run' }], retryOf: failed })
    add({ provider: 'ollama', model: 'gemma', status: 'completed', category: 'codegen', durationMs: 2000, usage: [{ input: 300, output: 30, cost: 0 }], tools: [{ tool: 'edit_file', status: 'done' }, { tool: 'edit_file', status: 'error' }, { tool: 'write_file', status: 'denied' }] })
    add({ provider: 'ollama', model: 'gemma', status: 'completed', category: 'codegen', durationMs: 4000, usage: [{ input: null, output: null, cost: 0 }], tools: [{ tool: 'read_file', status: 'done' }] })
    add({ provider: 'ollama', model: 'gemma', status: 'cancelled', category: 'codegen', durationMs: 100, usage: [] })
    // Bulut model: 3 tamamlandı, önbellek bildiriyor; biri maliyeti bilinmeyen
    add({ provider: 'openrouter', model: 'cloud/x', status: 'completed', category: 'bugfix', durationMs: 1000, usage: [{ input: 1000, output: 100, cached: 800, cost: 0.01 }], tools: [{ tool: 'read_file', status: 'done' }] })
    add({ provider: 'openrouter', model: 'cloud/x', status: 'completed', category: 'bugfix', durationMs: 1000, usage: [{ input: 1000, output: 100, cached: 200, cost: 0.02 }], tools: [{ tool: 'read_file', status: 'done' }] })
    add({ provider: 'openrouter', model: 'cloud/x', status: 'completed', category: 'codegen', durationMs: 1000, usage: [{ input: 1000, output: 100, cost: null }], tools: [{ tool: 'read_file', status: 'done' }] })

    const r = computePerformance(repos, {}, local)
    const g = r.rows.find((x) => x.modelId === 'gemma')!
    expect(g).toMatchObject({ tasks: 4, completed: 3, failed: 1, cancelled: 1, successRate: 0.75, testRuns: 2, testSuccessRate: 0.5, toolCalls: 6, retries: 1, locality: 'local', costPerCompletedTask: 0, costUnknownTasks: 0 })
    expect(g.toolSuccessRate).toBeCloseTo(4 / 6)
    expect(g.avgDurationMs).toBe(3000)
    // Token ortalaması yalnızca token bildirilen görevlerden (bildirmeyen görev tahminle doldurulmaz)
    expect(g.avgInputTokens).toBe(200)
    expect(g.avgOutputTokens).toBe(20)
    expect(g.cacheHitRate).toBeNull()
    const c = r.rows.find((x) => x.modelId === 'cloud/x')!
    expect(c).toMatchObject({ tasks: 3, successRate: 1, costUnknownTasks: 1, costPerCompletedTask: null, locality: 'cloud' })
    expect(c.cacheHitRate).toBeCloseTo(1000 / 2000)
    expect(c.avgCostUsd).toBeCloseTo(0.015)
    // Öne çıkanlar (eşik: en az 3 görev / 5 araç çağrısı)
    expect(r.highlights.mostSuccessful).toMatchObject({ modelId: 'cloud/x', value: 1, sample: 3 })
    expect(r.highlights.fastest).toMatchObject({ modelId: 'cloud/x', value: 1000 })
    expect(r.highlights.mostEconomical).toMatchObject({ modelId: 'gemma', value: 0 })
    expect(r.highlights.bestToolCalling).toMatchObject({ modelId: 'gemma', sample: 6 })
    // Kategoriye göre: bug fixing'de iki model de 2 görev (gemma 0.5, cloud 1.0)
    expect(r.bestByCategory.find((b) => b.category === 'bugfix')!.best).toMatchObject({ modelId: 'cloud/x', value: 1 })
    expect(r.bestByCategory.find((b) => b.category === 'testing')!.best).toBeNull()
    // Kategori filtresi
    expect(computePerformance(repos, { category: 'codegen' }, local).rows.find((x) => x.modelId === 'gemma')).toMatchObject({ tasks: 2, completed: 2 })
  })

  it('veri yoksa tahmin üretilmez: tüm ölçümler ve öne çıkanlar boş', () => {
    const { db } = openDatabase(':memory:')
    const repos = createRepos(db)
    const r = computePerformance(repos, {}, local)
    expect(r.rows).toEqual([])
    expect(Object.values(r.highlights).every((h) => h === null)).toBe(true)
    expect(r.bestByCategory.every((b) => b.best === null)).toBe(true)
  })

  it('test komutu tanıma', () => {
    for (const c of ['npm test', 'npm run test', 'npx vitest run', 'pytest -q', 'go test ./...', 'cargo test', 'dotnet test']) expect(TEST_COMMAND_RE.test(c), c).toBe(true)
    for (const c of ['npm run build', 'node -e "1"', 'git status']) expect(TEST_COMMAND_RE.test(c), c).toBe(false)
  })
})

describe('Kontrollü benchmark', () => {
  function env(o: { cost?: number } = {}): { db: Db; repos: Repos; agent: AgentRuntime; runner: BenchmarkRunner; projectId: string; tools: string[][] } {
    const root = path.join(base, 'proj')
    mkdirSync(root, { recursive: true })
    writeFileSync(path.join(root, 'README.md'), '# demo\n')
    const { db } = openDatabase(':memory:')
    const repos = createRepos(db)
    const settings = new SettingsService(repos.kv)
    const secrets = new SecretStore(db, cipher)
    secrets.set(secretNameFor('openrouter'), 'sk-or-v1-test-123456789')
    const tools: string[][] = []
    const stream: StreamFn = async function* (opts) {
      tools.push(((opts.tools ?? []) as Array<{ function: { name: string } }>).map((t) => t.function.name))
      const evs: ProviderChatEvent[] =
        opts.messages.filter((m) => m.role === 'tool').length === 0
          ? [{ type: 'tool_call', id: `c${tools.length}`, name: 'read_file', args: '{"path":"README.md"}' }, { type: 'usage', promptTokens: 50, completionTokens: 5, ...(o.cost ? { costUsd: o.cost } : {}) }, { type: 'done', finishReason: 'tool_calls' }]
          : [{ type: 'text', delta: 'Özet: demo.' }, { type: 'usage', promptTokens: 60, completionTokens: 6, ...(o.cost ? { costUsd: o.cost } : {}) }, { type: 'done', finishReason: 'stop' }]
      for (const e of evs) yield e
    }
    const model: ModelInfo = { providerId: 'ollama', id: 'm', displayName: 'm', capabilities: { text: true, tools: 'yes', streaming: 'yes', vision: 'no', reasoning: 'no', contextLength: 8000 } }
    const catalog = { find: async () => model, status: async () => [] } as unknown as ModelCatalog
    const providers = new ProviderRegistry(settings, secrets, repos.customProviders)
    const agent = new AgentRuntime({ repos, settings, catalog, registry: createDefaultRegistry(), permissions: new PermissionEngine(), ptys, backups: new BackupStore(path.join(base, 'b')), providers, stream, emit: () => {} })
    const p = repos.projects.upsert('proj', root)
    return { db, repos, agent, runner: new BenchmarkRunner(repos, agent, providers, catalog), projectId: p.id, tools }
  }
  const waitDone = async (r: BenchmarkRunner): Promise<void> => {
    for (let i = 0; i < 300 && r.status()?.running; i++) await new Promise((res) => setTimeout(res, 10))
  }

  it('yerel modelle salt okunur görevler çalışır; kayıtlar "benchmark" amacıyla ve kategoriyle tutulur', async () => {
    const e = env()
    await e.runner.start({ projectId: e.projectId, models: [{ providerId: 'ollama', modelId: 'm' }], taskIds: ['summary', 'review'], budgetUsd: null, ack: false })
    await waitDone(e.runner)
    const st = e.runner.status()!
    expect(st.items.map((i) => i.status)).toEqual(['completed', 'completed'])
    // Benchmark görevleri dosya değiştiren veya komut çalıştıran araçları görmez
    for (const list of e.tools) for (const forbidden of ['write_file', 'edit_file', 'create_file', 'delete_file', 'run_command']) expect(list).not.toContain(forbidden)
    const agents = st.items.map((i) => e.repos.agents.get(i.agentId!))
    expect(agents.map((a) => a.category)).toEqual(['research', 'review'])
    const usage = e.repos.usage.listByAgents(agents.map((a) => a.id))
    expect(usage.length).toBe(4)
    expect(usage.every((u) => u.purpose === 'benchmark')).toBe(true)
    // Performans raporu benchmark sonuçlarını içerir
    expect(computePerformance(e.repos, { projectId: e.projectId }, local).rows[0]).toMatchObject({ modelId: 'm', tasks: 2, completed: 2 })
  })

  it('bulut modeli: ücretli kullanım onayı ve bütçe zorunlu; bütçe aşılınca kalan görevler çalışmaz', async () => {
    const e = env({ cost: 0.01 })
    const models = [{ providerId: 'openrouter', modelId: 'google/gemma-4-31b-it' }]
    await expect(e.runner.start({ projectId: e.projectId, models, taskIds: ['summary'], budgetUsd: 1, ack: false })).rejects.toMatchObject({ code: 'ACK_REQUIRED' })
    await expect(e.runner.start({ projectId: e.projectId, models, taskIds: ['summary'], budgetUsd: null, ack: true })).rejects.toMatchObject({ code: 'BUDGET_REQUIRED' })
    await e.runner.start({ projectId: e.projectId, models, taskIds: BENCHMARK_TASKS.map((t) => t.id), budgetUsd: 0.005, ack: true })
    await waitDone(e.runner)
    const st = e.runner.status()!
    // İlk çağrı ($0.01) bütçeyi aştı → aynı görevin sonraki çağrısı yapılmadı; kalan görevler atlandı
    expect(st.items[0]!.status).toBe('failed')
    expect(st.items.slice(1).map((i) => i.status)).toEqual(['skipped', 'skipped'])
    expect(st.spentUsd).toBeCloseTo(0.01)
    expect(e.tools.length).toBe(1)
  })
})
