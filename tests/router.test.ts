// Aşama 9.5: Intelligent Model Router — kriterler, maliyet/başarı, gizlilik (yerelden buluta izinsiz geçiş yok).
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
import { routeModel, switchNeedsConsent, type RouteCandidate } from '../src/main/agent/router'
import { computePerformance } from '../src/main/usage/performance'
import type { ModelCatalog } from '../src/main/providers/catalog'
import type { ChatStreamEvent, ModelInfo, PerformanceReport, ProviderStatus, RouterSettings, TaskCategory } from '../src/shared/types'

const cipher: Cipher = { isEncryptionAvailable: () => true, encryptString: (s) => Buffer.from(s).reverse(), decryptString: (b) => Buffer.from(b).reverse().toString() }
const info = (providerId: string, id: string, o: Partial<ModelInfo['capabilities']> = {}, pricing?: ModelInfo['pricing']): ModelInfo => ({
  providerId,
  id,
  displayName: id,
  capabilities: { text: true, tools: 'yes', streaming: 'yes', vision: 'no', reasoning: 'no', contextLength: 32000, ...o },
  ...(pricing ? { pricing } : {})
})
const cand = (m: ModelInfo, locality: 'local' | 'cloud', available = true): RouteCandidate => ({ ref: { providerId: m.providerId, modelId: m.id }, info: m, locality, available })
const prefs = (p: Partial<RouterSettings> = {}): RouterSettings => ({ mode: 'recommend', preferLocal: false, maxCostPerTaskUsd: null, preferredModels: [], ...p })
const emptyPerf: PerformanceReport = { rows: [], byCategory: [], highlights: { mostSuccessful: null, mostEconomical: null, fastest: null, bestToolCalling: null }, bestByCategory: [], thresholds: { minTasks: 3, minToolCalls: 5, minCategoryTasks: 2 } }

describe('Yönlendirici kriterleri', () => {
  const local = info('ollama', 'gemma')
  const cheapCloud = info('openrouter', 'x/cheap', {}, { prompt: 1e-7, completion: 2e-7 })
  const pricey = info('openrouter', 'x/pricey', {}, { prompt: 1e-4, completion: 1e-4 })
  const noTools = info('ollama', 'notools', { tools: 'no' })
  const tiny = info('ollama', 'tiny', { contextLength: 4000 })
  const unknownPrice = info('openrouter', 'x/unknown')
  const base = { category: 'bugfix' as TaskCategory, needsTools: true, needsVision: false, estimatedTokens: 5000, current: { providerId: 'ollama', modelId: 'gemma' }, currentLocality: 'local' as const, perf: emptyPerf }

  it('yetenek, bağlam, kullanılabilirlik ve maliyet sınırına göre eler', () => {
    const d = routeModel({ ...base, candidates: [cand(local, 'local'), cand(noTools, 'local'), cand(tiny, 'local'), cand(pricey, 'cloud'), cand(unknownPrice, 'cloud'), cand(info('ollama', 'off'), 'local', false)], prefs: prefs({ maxCostPerTaskUsd: 0.1 }) })
    const ex = Object.fromEntries(d.scores.filter((s) => s.excluded).map((s) => [s.ref.modelId, s.excluded!]))
    expect(ex.notools).toMatch(/Tool calling/)
    expect(ex.tiny).toMatch(/Bağlam penceresi/)
    expect(ex['x/pricey']).toMatch(/maliyet sınırı/)
    expect(ex['x/unknown']).toMatch(/Fiyat bilinmiyor/)
    expect(ex.off).toMatch(/bağlı değil/)
    expect(d.recommended).toEqual({ providerId: 'ollama', modelId: 'gemma' })
  })

  it('geçmiş başarı (görev türü) maliyetin önüne geçebilir; veri yoksa nötr ve ucuz/yerel öne çıkar', () => {
    // Veri yok: yerel ($0) ile ucuz bulut arasında yerel önde
    const d0 = routeModel({ ...base, candidates: [cand(local, 'local'), cand(cheapCloud, 'cloud')], prefs: prefs() })
    expect(d0.recommended!.modelId).toBe('gemma')
    expect(d0.scores[0]!.reasons).toContain('Geçmiş başarı verisi yok (nötr)')
    // Yerel model bug fixing'de başarısız, bulut başarılı → bulut önerilir ama otomatik geçiş için onay gerekir
    const perf: PerformanceReport = {
      ...emptyPerf,
      byCategory: [
        { providerId: 'ollama', modelId: 'gemma', category: 'bugfix', tasks: 4, completed: 0, failed: 4, cancelled: 0, successRate: 0, testRuns: 0, testSuccessRate: null, toolCalls: 0, toolSuccessRate: null, avgDurationMs: null, avgInputTokens: null, avgOutputTokens: null, cacheHitRate: null, avgCostUsd: 0, costPerCompletedTask: null, costUnknownTasks: 0, retries: 0, locality: 'local' },
        { providerId: 'openrouter', modelId: 'x/cheap', category: 'bugfix', tasks: 4, completed: 4, failed: 0, cancelled: 0, successRate: 1, testRuns: 0, testSuccessRate: null, toolCalls: 0, toolSuccessRate: null, avgDurationMs: null, avgInputTokens: null, avgOutputTokens: 500, cacheHitRate: null, avgCostUsd: 0.001, costPerCompletedTask: 0.001, costUnknownTasks: 0, retries: 0, locality: 'cloud' }
      ]
    }
    const d1 = routeModel({ ...base, candidates: [cand(local, 'local'), cand(cheapCloud, 'cloud')], perf, prefs: prefs() })
    expect(d1.recommended!.modelId).toBe('x/cheap')
    expect(d1).toMatchObject({ requiresConsent: true, switchAllowed: false })
    // Gizlilik tercihi: bulut tamamen elenir
    const d2 = routeModel({ ...base, candidates: [cand(local, 'local'), cand(cheapCloud, 'cloud')], perf, prefs: prefs({ preferLocal: true }) })
    expect(d2.recommended!.modelId).toBe('gemma')
    expect(d2.scores.find((s) => s.ref.modelId === 'x/cheap')!.excluded).toMatch(/Gizlilik/)
  })

  it('onay kuralı: yerel→yerel serbest; yerel→bulut ve bulut→başka bulut sağlayıcısı onaylı; aynı bulut sağlayıcısı serbest', () => {
    expect(switchNeedsConsent({ providerId: 'ollama', modelId: 'a' }, 'local', cand(info('lmstudio', 'b'), 'local'))).toBe(false)
    expect(switchNeedsConsent({ providerId: 'ollama', modelId: 'a' }, 'local', cand(info('openrouter', 'b'), 'cloud'))).toBe(true)
    expect(switchNeedsConsent({ providerId: 'openrouter', modelId: 'a' }, 'cloud', cand(info('openrouter', 'b'), 'cloud'))).toBe(false)
    expect(switchNeedsConsent({ providerId: 'openrouter', modelId: 'a' }, 'cloud', cand(info('custom:00000000-0000-0000-0000-000000000000', 'b'), 'cloud'))).toBe(true)
  })
})

describe('Otomatik mod (runtime)', () => {
  let dir: string
  let ptys: PtyManager
  beforeEach(() => {
    dir = realpathSync.native(mkdtempSync(path.join(os.tmpdir(), 'cp-router-')))
    ptys = new PtyManager({ onData: () => {}, onExit: () => {} })
  })
  afterEach(() => {
    ptys.disposeAll()
    rmSync(dir, { recursive: true, force: true })
  })

  function setup(mode: RouterSettings['mode'], seedFor: string) {
    const root = path.join(dir, 'p')
    mkdirSync(root, { recursive: true })
    writeFileSync(path.join(root, 'a.ts'), 'x\n')
    const { db } = openDatabase(':memory:')
    const repos: Repos = createRepos(db)
    const settings = new SettingsService(repos.kv)
    // Aşama 10.6: otomatik model geçişi yalnızca Intelligent modda (Manual'da otomatik geçiş yok)
    settings.update({ modes: { default: 'intelligent' }, router: { mode }, permissions: { defaultMode: 'auto' } })
    const secrets = new SecretStore(db, cipher)
    secrets.set(secretNameFor('openrouter'), 'sk-or-v1-123456789')
    const models = { small: info('ollama', 'small'), big: info('ollama', 'big'), cloud: info('openrouter', 'x/cloud', {}, { prompt: 1e-7, completion: 2e-7 }) }
    const statuses = [
      { providerId: 'ollama', kind: 'ollama', name: 'Ollama', locality: 'local', enabled: true, baseUrl: '', connected: true, models: [models.small, models.big], checkedAt: 0 },
      { providerId: 'openrouter', kind: 'openrouter', name: 'OpenRouter', locality: 'cloud', enabled: true, baseUrl: '', connected: true, hasKey: true, needsKey: false, models: [models.cloud], checkedAt: 0 }
    ] as ProviderStatus[]
    const used: string[] = []
    const stream: StreamFn = async function* (o) {
      used.push(o.model)
      yield { type: 'text', delta: 'ok' }
      yield { type: 'usage', promptTokens: 10, completionTokens: 2 }
      yield { type: 'done', finishReason: 'stop' }
    }
    const events: ChatStreamEvent[] = []
    const agent = new AgentRuntime({
      repos,
      settings,
      catalog: { find: async (r: { modelId: string }) => Object.values(models).find((m) => m.id === r.modelId) ?? null, status: async () => statuses } as unknown as ModelCatalog,
      registry: createDefaultRegistry(),
      permissions: new PermissionEngine(),
      ptys,
      backups: new BackupStore(path.join(dir, 'b')),
      providers: new ProviderRegistry(settings, secrets, repos.customProviders),
      stream,
      emit: (e) => events.push(e)
    })
    const p = repos.projects.upsert('p', root)
    // Gerçek görev geçmişi: seedFor modeli bug fixing'de başarılı, 'small' başarısız
    const s0 = repos.sessions.create(p.id, 'geçmiş', 'ollama', 'small')
    let n = 0
    const add = (providerId: string, modelId: string, status: 'completed' | 'failed'): void => {
      const id = `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`
      repos.agents.create({ id, requestId: `r${n}`, rootSessionId: s0.id, sessionId: s0.id, projectId: p.id, parentAgentId: null, toolCallId: null, name: 'Ana ajan', role: 'main', task: 'hata düzelt', instruction: null, category: 'bugfix', status: 'running', providerId, modelId, backend: 'native', retryOf: null })
      repos.agents.update(id, { status, startedAt: 1, finishedAt: 2 })
    }
    for (let i = 0; i < 3; i++) add('ollama', 'small', 'failed')
    // Bulut senaryosunda yerel 'big' de bu görev türünde başarısız geçmişe sahip
    if (seedFor.startsWith('openrouter')) for (let i = 0; i < 3; i++) add('ollama', 'big', 'failed')
    const [pid, mid] = seedFor.split('|') as [string, string]
    for (let i = 0; i < 3; i++) add(pid, mid, 'completed')
    const s = repos.sessions.create(p.id, 's', 'ollama', 'small')
    return { repos, agent, sessionId: s.id, used, events }
  }

  it('yerel→yerel: daha başarılı yerel modele görevden önce geçilir; token kaydı yeni modelle', async () => {
    const e = setup('auto', 'ollama|big')
    await e.agent.send(e.sessionId, 'login sayfasındaki hatayı düzelt').done
    expect(e.used).toEqual(['big'])
    expect(e.repos.sessions.get(e.sessionId).modelId).toBe('big')
    const route = e.events.find((x) => x.type === 'route') as Extract<ChatStreamEvent, { type: 'route' }>
    expect(route).toMatchObject({ applied: true, from: { modelId: 'small' }, to: { modelId: 'big' } })
    const a = e.repos.agents.list({ rootSessionId: e.sessionId })[0]!
    expect(a.modelId).toBe('big')
    expect(e.repos.usage.listByAgent(a.id)[0]!.modelId).toBe('big')
  })

  it('yerelden buluta otomatik geçiş YOK: bulut yalnızca öneri, model değişmez', async () => {
    const e = setup('auto', 'openrouter|x/cloud')
    await e.agent.send(e.sessionId, 'login sayfasındaki hatayı düzelt').done
    expect(e.used).toEqual(['small'])
    expect(e.repos.sessions.get(e.sessionId).providerId).toBe('ollama')
    const route = e.events.find((x) => x.type === 'route') as Extract<ChatStreamEvent, { type: 'route' }>
    expect(route).toMatchObject({ applied: false, to: { providerId: 'openrouter', modelId: 'x/cloud' } })
    expect(route.reason).toMatch(/onay/)
    // Öneri IPC'si aynı kararı verir
    const d = await e.agent.recommendModel(e.sessionId, 'login sayfasındaki hatayı düzelt')
    expect(d).toMatchObject({ requiresConsent: true, switchAllowed: false })
  })

  it('Öneri ve Manuel modlarında model değişmez', async () => {
    for (const mode of ['recommend', 'manual'] as const) {
      const e = setup(mode, 'ollama|big')
      await e.agent.send(e.sessionId, 'login sayfasındaki hatayı düzelt').done
      expect(e.used).toEqual(['small'])
      expect(e.events.some((x) => x.type === 'route')).toBe(false)
    }
  })

  it('performans raporu yönlendirici için gerçek kayıtlardan gelir', () => {
    const e = setup('recommend', 'ollama|big')
    const perf = computePerformance(e.repos, {}, (p) => (p === 'openrouter' ? 'cloud' : 'local'))
    expect(perf.byCategory.find((r) => r.modelId === 'big' && r.category === 'bugfix')).toMatchObject({ tasks: 3, successRate: 1 })
  })
})
