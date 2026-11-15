// Aşama 10.5: yönlendiricinin gerçek AgentRuntime + Orchestrator + SQLite üzerinde çalışması (betiklenmiş model yanıtları).
// Kapsam: görev başına uzman model, karar kaydı + doğru muhasebe (13), sağlayıcı hatasında yedek (11), sabit model erişilemez →
// onay (6), manuel seçim ve bulut onayı (7, 12), Ajan Yönetim Merkezi özeti.
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, realpathSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { openDatabase } from '../src/main/persistence/db'
import { createRepos, type Repos } from '../src/main/persistence/repositories'
import { SettingsService } from '../src/main/settings'
import { SecretStore, type Cipher } from '../src/main/security/secrets'
import { ProviderRegistry } from '../src/main/providers/registry'
import { AgentRuntime, type StreamFn } from '../src/main/agent/runtime'
import { createDefaultRegistry } from '../src/main/tools/registry'
import { PermissionEngine } from '../src/main/permissions/permission-engine'
import { PtyManager } from '../src/main/terminal/pty-manager'
import { BackupStore } from '../src/main/changes/revert'
import type { ProviderChatEvent } from '../src/main/providers/openai-compatible'
import type { ModelCatalog } from '../src/main/providers/catalog'
import { buildAgentViews } from '../src/main/agent/tracker'
import type { ModelInfo, OrchestrationView, ProviderStatus } from '../src/shared/types'

const cipher: Cipher = { isEncryptionAvailable: () => true, encryptString: (s) => Buffer.from(s).reverse(), decryptString: (b) => Buffer.from(b).reverse().toString() }
type Opts = Parameters<StreamFn>[0]
type Turn = (o: Opts) => ProviderChatEvent[] | Promise<ProviderChatEvent[]>

const say = (t: string, u?: [number, number]): ProviderChatEvent[] => [
  { type: 'text', delta: t },
  ...(u ? [{ type: 'usage', promptTokens: u[0], completionTokens: u[1] } as ProviderChatEvent] : []),
  { type: 'done', finishReason: 'stop' }
]
const sys = (o: Opts): string => (typeof o.messages[0]?.content === 'string' ? (o.messages[0].content as string) : '')
const whoOf = (o: Opts): string => {
  const s = sys(o)
  if (s.startsWith("Sen CodePartner'ın MERKEZİ ORCHESTRATOR")) return 'planner'
  if (s.startsWith("Sen CodePartner'ın merkezi orchestrator modelisin")) return 'synth'
  return /^Sen CodePartner'ın (araştırma|kod|test|inceleme|yaratıcı içerik) ajanısın/.test(s) ? 'sub' : 'main'
}
const firstUser = (o: Opts): string => {
  const u = o.messages.find((m) => m.role === 'user')
  return typeof u?.content === 'string' ? u.content : ''
}
const mk = (id: string, params: string, ctx = 32_000): ModelInfo => ({
  providerId: 'ollama',
  id,
  displayName: id,
  parameterSize: params,
  capabilities: { text: true, tools: 'yes', streaming: 'yes', vision: 'no', reasoning: 'no', contextLength: ctx }
})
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
const TASK = 'Animasyonlu bir ürün tanıtım web sitesi oluştur: ana sayfa, ürün galerisi, animasyonlar ve testler. Ayrıca README ve kod incelemesi de yap.'

let base: string
let ptys: PtyManager
beforeEach(() => {
  base = realpathSync.native(mkdtempSync(path.join(os.tmpdir(), 'cp-route-')))
  ptys = new PtyManager({ onData: () => {}, onExit: () => {} })
})
afterEach(() => {
  ptys.disposeAll()
  rmSync(base, { recursive: true, force: true })
})

interface Env {
  repos: Repos
  settings: SettingsService
  agent: AgentRuntime
  sessionId: string
  requests: Array<{ who: string; model: string; task: string }>
  orch: OrchestrationView[]
}

function setup(o: { models: ModelInfo[]; statuses?: ProviderStatus[]; planTasks: unknown[]; sub?: (o: Opts) => ProviderChatEvent[]; approval?: 'ask' | 'auto'; onOrch?: (v: OrchestrationView, a: AgentRuntime) => void }): Env {
  const root = path.join(base, 'proj')
  mkdirSync(path.join(root, 'src'), { recursive: true })
  writeFileSync(path.join(root, 'README.md'), '# demo\n')
  const db = openDatabase(':memory:').db
  const repos = createRepos(db)
  const settings = new SettingsService(repos.kv)
  // Aşama 10.6: görev başına yönlendirme Intelligent modun özelliği
  settings.update({ modes: { default: 'intelligent' }, permissions: { defaultMode: 'auto' }, orchestrator: { enabled: true, planApproval: o.approval ?? 'auto' } })
  const requests: Env['requests'] = []
  const orch: OrchestrationView[] = []
  const stream: StreamFn = async function* (opts) {
    const who = whoOf(opts)
    requests.push({ who, model: opts.model, task: firstUser(opts) })
    const evs = who === 'planner' ? plan(o.planTasks) : who === 'synth' ? say('Sentez tamam', [300, 50]) : who === 'sub' ? (o.sub ?? (() => say('Rapor', [100, 20])))(opts) : say('-')
    for (const e of evs) {
      await new Promise((r) => setTimeout(r, 1))
      yield e
    }
  }
  const statuses: ProviderStatus[] = o.statuses ?? [{ providerId: 'ollama', kind: 'ollama', name: 'Ollama', locality: 'local', enabled: true, baseUrl: 'http://localhost:11434', connected: true, models: o.models, checkedAt: Date.now() }]
  const catalog = {
    find: async (ref: { providerId: string; modelId: string }) => statuses.flatMap((s) => s.models).find((m) => m.providerId === ref.providerId && m.id === ref.modelId) ?? null,
    status: async () => statuses
  } as unknown as ModelCatalog
  const holder: { a?: AgentRuntime } = {}
  const agent = new AgentRuntime({
    repos,
    settings,
    catalog,
    registry: createDefaultRegistry(),
    permissions: new PermissionEngine(),
    ptys,
    backups: new BackupStore(path.join(base, 'backups')),
    providers: new ProviderRegistry(settings, new SecretStore(db, cipher), repos.customProviders),
    stream,
    emit: () => {},
    emitOrchestration: (e) => {
      orch.push(e.orchestration)
      o.onOrch?.(e.orchestration, holder.a!)
    }
  })
  holder.a = agent
  const p = repos.projects.upsert('proj', root)
  const s = repos.sessions.create(p.id, 'Yeni sohbet', 'ollama', o.models[0]!.id)
  return { repos, settings, agent, sessionId: s.id, requests, orch }
}

const latest = (e: Env): OrchestrationView => e.agent.orchestrations(e.sessionId)[0]!

describe('Yönlendirici + Orchestrator çalışma zamanı', () => {
  it('görev başına uzman model; karar kaydı, ajan bağlantısı ve 13) doğru muhasebe', async () => {
    const models = [mk('mid:8b', '8B'), mk('big:32b', '32B'), mk('small:3b', '3B')]
    const e = setup({
      models,
      planTasks: [T('T1', 'research', [], { capability: 'code_read' }), T('T2', 'code', ['T1'], { capability: 'code_write', priority: 'high' }), T('T3', 'test', ['T2'], { capability: 'terminal' })],
      sub: (o) => say(`Rapor ${o.model}`, [1000, 100])
    })
    await e.agent.send(e.sessionId, TASK).done
    const o = latest(e)
    expect(o.status).toBe('completed')
    const r = (id: string) => o.tasks.find((t) => t.id === id)!.routing!
    // Araştırma (orta) → standart kademe; öncelikli kod (karmaşık) → güçlü; test (basit) → hafif
    expect(r('T1')).toMatchObject({ category: 'technical_research', source: 'automatic', model: { providerId: 'ollama', modelId: 'mid:8b' } })
    expect(r('T2')).toMatchObject({ category: 'complex_coding', profile: 'senior_coder', model: { modelId: 'big:32b' } })
    expect(r('T3')).toMatchObject({ category: 'testing', profile: 'tester', model: { modelId: 'small:3b' } })
    // Alt ajan istekleri gerçekten seçilen modelle yapıldı
    const subModel = (k: string) => e.requests.find((q) => q.who === 'sub' && q.task.includes(`${k} görevini`))!.model
    expect([subModel('T1'), subModel('T2'), subModel('T3')]).toEqual(['mid:8b', 'big:32b', 'small:3b'])
    // Karar kayıtları: merkezi + 3 görev; ajan kimlikleri ve gerçek kullanım (usage_records) bağlı
    const recs = e.agent.routingDecisions({ orchestrationId: o.id })
    expect(recs).toHaveLength(4)
    const main = recs.find((x) => !x.taskId)!
    expect(main).toMatchObject({ profile: 'orchestrator', source: 'manual', status: 'completed', chosen: { modelId: 'mid:8b' }, agentId: o.mainAgentId })
    expect(o.centralRouting?.profile).toBe('orchestrator')
    for (const t of o.tasks) {
      const d = recs.find((x) => x.taskId === t.id)!
      expect(d.agentId).toBe(t.agentId)
      expect(d.status).toBe('completed')
      expect(d.actual).toMatchObject({ calls: 1, input: 1000, output: 100 })
      expect(d.decision.candidates.length).toBeGreaterThanOrEqual(3)
      expect(d.estimatedCostUsd).toBe(0)
    }
    // Muhasebe: karar kayıtlarındaki gerçek kullanım = orchestration toplamı (çift sayım yok)
    const sumIn = recs.reduce((n, x) => n + (x.actual?.input ?? 0), 0)
    expect(sumIn).toBe(o.usage.total.input)
    expect(e.repos.usage.totalsByAgent([o.mainAgentId]).get(o.mainAgentId)!.input).toBe(main.actual!.input)
    // Ajan Yönetim Merkezi: seçim kaynağı, kategori, gerekçe, tahmin
    const views = buildAgentViews(e.repos, e.repos.agents.list({ rootSessionId: e.sessionId }), () => [])
    const sub = views.find((v) => v.id === o.tasks[1]!.agentId)!
    expect(sub.routing).toMatchObject({ source: 'automatic', category: 'complex_coding', group: 'software', estimatedCostUsd: 0 })
    expect(sub.routing!.rationale.length).toBeGreaterThan(0)
    expect(views.find((v) => v.id === o.mainAgentId)!.routing).toMatchObject({ profile: 'orchestrator', source: 'manual' })
  })

  it('11) sağlayıcı hatası: aynı sınıfta daha pahalı olmayan yedeğe geçilir, kayda işlenir', async () => {
    const models = [mk('flaky:32b', '32B'), mk('steady:30b', '30B')]
    const e = setup({
      models,
      planTasks: [T('T1', 'code', [], { capability: 'code_write', priority: 'high' })],
      sub: (o) => {
        if (o.model === 'flaky:32b') throw new Error('HTTP 503 Service Unavailable')
        return say('Rapor tamam', [200, 20])
      }
    })
    await e.agent.send(e.sessionId, TASK).done
    const o = latest(e)
    const t = o.tasks[0]!
    expect(t.status).toBe('completed')
    expect(t.routing!.fallbacks).toHaveLength(1)
    expect(t.routing!.fallbacks[0]).toMatchObject({ from: { modelId: 'flaky:32b' }, to: { modelId: 'steady:30b' } })
    expect(t.preferredModel).toEqual({ providerId: 'ollama', modelId: 'steady:30b' })
    const rec = e.agent.routingDecisions({ orchestrationId: o.id }).find((x) => x.taskId === 'T1')!
    expect(rec.fallbacks[0]!.reason).toMatch(/Sağlayıcı hatası/)
    expect(rec.chosen).toEqual({ providerId: 'ollama', modelId: 'steady:30b' })
  })

  it('11) yedek yoksa durur ve seçenek sunar (sahte başarı yok)', async () => {
    const e = setup({
      models: [mk('only:32b', '32B')],
      planTasks: [T('T1', 'code', [], { capability: 'code_write', priority: 'high' })],
      sub: () => {
        throw new Error('fetch failed (ECONNREFUSED)')
      }
    })
    await e.agent.send(e.sessionId, TASK).done
    const o = latest(e)
    expect(o.tasks[0]!.status).toBe('failed')
    expect(o.tasks[0]!.result).toMatch(/kurallara uyan .*yedek model yok/)
    expect(o.tasks[0]!.routing!.fallbacks[0]).toMatchObject({ to: null })
  })

  it('6) sabit model erişilemez → otomatik değiştirilmez, otomatik modda da onay beklenir; 7) manuel seçimle devam', async () => {
    const models = [mk('mid:8b', '8B'), mk('big:32b', '32B')]
    let sent = false
    const e = setup({
      models,
      planTasks: [T('T1', 'code', [], { capability: 'code_write' })],
      onOrch: (v, a) => {
        if (v.status !== 'awaiting_approval' || sent) return
        sent = true
        void (async () => {
          const t = v.tasks[0]!
          expect(t.status).toBe('unsupported')
          expect(t.routing).toMatchObject({ source: 'pinned', blocked: true, requiresApproval: true })
          expect(t.error).toMatch(/otomatik olarak değiştirilmedi/)
          const after = await a.setTaskModel(v.id, 'T1', { providerId: 'ollama', modelId: 'mid:8b' }, false)
          expect(after.tasks[0]).toMatchObject({ status: 'pending', preferredModel: { modelId: 'mid:8b' } })
          expect(after.tasks[0]!.routing).toMatchObject({ source: 'manual', blocked: false })
          a.decidePlan(v.id, 'approve')
        })()
      }
    })
    e.agent.router.invalidate()
    e.settings.setRoutingPin('routine_coder', { providerId: 'ollama', modelId: 'gone:7b' })
    e.settings.setRoutingPin('senior_coder', { providerId: 'ollama', modelId: 'gone:7b' })
    await e.agent.send(e.sessionId, TASK).done
    const o = latest(e)
    expect(sent).toBe(true)
    expect(o.tasks[0]!.status).toBe('completed')
    expect(e.requests.find((q) => q.who === 'sub')!.model).toBe('mid:8b')
    expect(e.agent.routingDecisions({ orchestrationId: o.id }).find((x) => x.taskId === 'T1')).toMatchObject({ source: 'manual', status: 'completed' })
  })

  it('12) manuel bulut seçimi açık onay ister; gizlilik tercihi bulut seçimini engeller', async () => {
    const cloud: ModelInfo = { providerId: 'openrouter', id: 'acme/strong', displayName: 'Acme Strong', pricing: { prompt: 3e-6, completion: 15e-6 }, capabilities: { text: true, tools: 'yes', streaming: 'yes', vision: 'no', reasoning: 'yes', contextLength: 128_000 } }
    const local = mk('mid:8b', '8B')
    const statuses: ProviderStatus[] = [
      { providerId: 'ollama', kind: 'ollama', name: 'Ollama', locality: 'local', enabled: true, baseUrl: 'x', connected: true, models: [local], checkedAt: 0 },
      { providerId: 'openrouter', kind: 'openrouter', name: 'OpenRouter', locality: 'cloud', enabled: true, baseUrl: 'x', connected: true, hasKey: true, needsKey: false, models: [cloud], checkedAt: 0 }
    ]
    const errors: string[] = []
    let done = false
    const e = setup({
      models: [local],
      statuses,
      approval: 'ask',
      planTasks: [T('T1', 'research', [], { capability: 'code_read' })],
      onOrch: (v, a) => {
        if (v.status !== 'awaiting_approval' || done) return
        done = true
        void (async () => {
          // Yerel merkezi model → bulut otomatik seçilmez
          expect(v.tasks[0]!.routing!.locality).toBe('local')
          expect(v.tasks[0]!.routing!.alternatives.find((x) => x.ref.modelId === 'acme/strong')!.needsConsent).toMatch(/onayı gerekir/)
          await a.setTaskModel(v.id, 'T1', { providerId: 'openrouter', modelId: 'acme/strong' }, false).catch((err: Error & { code?: string }) => errors.push(`${err.code}: ${err.message}`))
          const ok = await a.setTaskModel(v.id, 'T1', { providerId: 'openrouter', modelId: 'acme/strong' }, true)
          expect(ok.tasks[0]!.routing).toMatchObject({ source: 'manual', locality: 'cloud' })
          a.decidePlan(v.id, 'reject')
        })()
      }
    })
    await e.agent.send(e.sessionId, TASK).done
    expect(done).toBe(true)
    expect(errors[0]).toMatch(/^CLOUD_CONFIRM_REQUIRED: .*Onaylamanız gerekir/)
    expect(latest(e).status).toBe('rejected')
    // Plan onayı beklenmiyorken değişiklik reddedilir
    await expect(e.agent.setTaskModel(latest(e).id, 'T1', { providerId: 'ollama', modelId: 'mid:8b' }, false)).rejects.toThrow(/yalnızca plan onayı beklerken/)
    // Gizlilik tercihi: kayıt düzeyinde bulut elenir
    e.settings.update({ router: { preferLocal: true } })
    const d = await e.agent.routingPreview(e.sessionId, 'utils.ts dosyasına fonksiyon ekle')
    expect(d.candidates.find((c) => c.ref.modelId === 'acme/strong')!.excluded).toMatch(/yalnızca yerel/)
    expect(d.chosenLocality).toBe('local')
  })

  it('yönlendirici kapalıyken 10.4 davranışı korunur (karar kaydı yok)', async () => {
    const e = setup({ models: [mk('mid:8b', '8B'), mk('big:32b', '32B')], planTasks: [T('T1', 'research', [], { capability: 'code_read' })] })
    e.settings.update({ routing: { enabled: false } })
    await e.agent.send(e.sessionId, TASK).done
    const o = latest(e)
    expect(o.status).toBe('completed')
    expect(o.tasks[0]!.routing).toBeUndefined()
    expect(e.agent.routingDecisions({ sessionId: e.sessionId })).toHaveLength(0)
    expect(e.requests.find((q) => q.who === 'sub')!.model).toBe('mid:8b')
  })
})
