// Aşama 10.4: Merkezi AI Orchestrator — şartnamedeki 12 senaryo, gerçek AgentRuntime + izin motoru + SQLite üzerinde.
// Model yanıtları betiklenmiştir (mock); gerçek model sonuçları tests/live/orchestrator.live.test.ts ile ayrı raporlanır.
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync, realpathSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { openDatabase, type Db } from '../src/main/persistence/db'
import { createRepos, type Repos } from '../src/main/persistence/repositories'
import { SettingsService } from '../src/main/settings'
import { SecretStore, type Cipher } from '../src/main/security/secrets'
import { ProviderRegistry } from '../src/main/providers/registry'
import { AgentRuntime, type AgentDeps, type StreamFn } from '../src/main/agent/runtime'
import { createDefaultRegistry } from '../src/main/tools/registry'
import { PermissionEngine } from '../src/main/permissions/permission-engine'
import { PtyManager } from '../src/main/terminal/pty-manager'
import { BackupStore } from '../src/main/changes/revert'
import type { ProviderChatEvent } from '../src/main/providers/openai-compatible'
import type { ModelCatalog } from '../src/main/providers/catalog'
import { heuristicAnalysis, matchCategories } from '../src/main/agent/orchestrator/classify'
import { capabilityStatus } from '../src/main/agent/orchestrator/capabilities'
import { buildPlan, findCycle, parsePlan } from '../src/main/agent/orchestrator/plan'
import { dispatch } from '../src/main/agent/orchestrator/dispatcher'
import type { ChatStreamEvent, ModelInfo, OrchestrationView, PlanTask, ProviderStatus } from '../src/shared/types'

const cipher: Cipher = { isEncryptionAvailable: () => true, encryptString: (s) => Buffer.from(s).reverse(), decryptString: (b) => Buffer.from(b).reverse().toString() }
const mkModel = (id: string, ctx = 32_000, extra: Partial<ModelInfo> = {}): ModelInfo => ({
  providerId: 'ollama',
  id,
  displayName: id,
  capabilities: { text: true, tools: 'yes', streaming: 'yes', vision: 'no', reasoning: 'no', contextLength: ctx },
  ...extra
})

type Opts = Parameters<StreamFn>[0]
type Turn = (o: Opts) => ProviderChatEvent[] | Promise<ProviderChatEvent[]>
let seq = 0
const call = (name: string, args: unknown): ProviderChatEvent[] => [{ type: 'tool_call', id: `t${++seq}`, name, args: JSON.stringify(args) }, { type: 'done', finishReason: 'tool_calls' }]
const say = (t: string, u?: [number, number]): ProviderChatEvent[] => [
  { type: 'text', delta: t },
  ...(u ? [{ type: 'usage', promptTokens: u[0], completionTokens: u[1] } as ProviderChatEvent] : []),
  { type: 'done', finishReason: 'stop' }
]
const hang: Turn = (o) => new Promise((res) => o.signal.addEventListener('abort', () => res([{ type: 'done', finishReason: 'cancelled' }]), { once: true }))

function sys(o: Opts): string {
  return typeof o.messages[0]?.content === 'string' ? (o.messages[0].content as string) : ''
}
function lastUser(o: Opts): string {
  const u = [...o.messages].reverse().find((m) => m.role === 'user')
  return typeof u?.content === 'string' ? u.content : ''
}
/** Çağrıyı kimin yaptığını sistem isteminden çıkarır */
function whoOf(o: Opts): string {
  const s = sys(o)
  if (s.startsWith("Sen CodePartner'ın MERKEZİ ORCHESTRATOR")) return 'planner'
  if (s.startsWith("Sen CodePartner'ın merkezi orchestrator modelisin")) return 'synth'
  const role = /^Sen CodePartner'ın (araştırma|kod|test|inceleme|yaratıcı içerik) ajanısın/.exec(s)?.[1]
  if (!role) return 'main'
  return { araştırma: 'research', kod: 'code', test: 'test', inceleme: 'review', 'yaratıcı içerik': 'creative' }[role]!
}

interface Req {
  who: string
  model: string
  task: string
  system: string
  at: number
}

interface Env {
  root: string
  db: Db
  repos: Repos
  settings: SettingsService
  agent: AgentRuntime
  sessionId: string
  chat: ChatStreamEvent[]
  orch: OrchestrationView[]
  requests: Req[]
}

let base: string
let ptys: PtyManager
beforeEach(() => {
  base = realpathSync.native(mkdtempSync(path.join(os.tmpdir(), 'cp-orch-')))
  ptys = new PtyManager({ onData: () => {}, onExit: () => {} })
})
afterEach(() => {
  ptys.disposeAll()
  rmSync(base, { recursive: true, force: true })
})

/**
 * scripts: kim → sıradaki yanıtlar. Alt ajan betikleri görev başlığına göre de seçilebilir: `byTask` görev açıklamasındaki
 * anahtar → yanıt listesi.
 */
function setup(
  scripts: Record<string, Turn[]>,
  o: {
    models?: ModelInfo[]
    statuses?: ProviderStatus[]
    mode?: 'ask' | 'auto' | 'bypass'
    approval?: 'ask' | 'auto'
    byTask?: Record<string, Turn[]>
    onChat?: (e: ChatStreamEvent, a: AgentRuntime) => void
    orchestrator?: Record<string, unknown>
    deps?: Partial<AgentDeps>
  } = {}
): Env {
  const root = path.join(base, 'proj')
  mkdirSync(path.join(root, 'src'), { recursive: true })
  writeFileSync(path.join(root, 'src', 'app.ts'), 'export const x = 1\n')
  writeFileSync(path.join(root, 'README.md'), '# demo\n')
  const db = openDatabase(':memory:').db
  const repos = createRepos(db)
  const settings = new SettingsService(repos.kv)
  // Aşama 10.6: ayrı merkezi model / Claude arka ucu Intelligent modun özelliği (Manual'da tek model)
  settings.update({ modes: { default: 'intelligent' }, permissions: { defaultMode: o.mode ?? 'auto' }, orchestrator: { enabled: true, planApproval: o.approval ?? 'auto', ...(o.orchestrator ?? {}) } })
  const chat: ChatStreamEvent[] = []
  const orch: OrchestrationView[] = []
  const requests: Req[] = []
  const idx: Record<string, number> = {}
  const models = o.models ?? [mkModel('m')]
  const stream: StreamFn = async function* (opts) {
    const who = whoOf(opts)
    const task = lastUser(opts)
    requests.push({ who, model: opts.model, task, system: sys(opts), at: Date.now() })
    let list = scripts[who] ?? [() => say('-')]
    let k = who
    if (o.byTask && who !== 'main' && who !== 'planner' && who !== 'synth') {
      // Yeniden kullanılan ajan oturumunda birden çok görev olabilir: en son görev mesajı esas alınır
      // (CodePartner notları — ör. doğrulama kapısı — görev mesajı değildir; görev başlığını içeren son mesaj aranır)
      const texts = [...opts.messages].reverse().filter((m) => m.role === 'user').map((m) => (typeof m.content === 'string' ? m.content : ''))
      const firstText = texts.find((t) => Object.keys(o.byTask!).some((key) => t.includes(key))) ?? ''
      const hit = Object.keys(o.byTask).find((key) => firstText.includes(key))
      if (hit) {
        list = o.byTask[hit]!
        k = `task:${hit}`
      }
    }
    const i = (idx[k] = (idx[k] ?? -1) + 1)
    const evs = await list[Math.min(i, list.length - 1)]!(opts)
    for (const e of evs) {
      await new Promise((r) => setTimeout(r, 1))
      yield e
    }
  }
  const statuses: ProviderStatus[] = o.statuses ?? [
    { providerId: 'ollama', kind: 'ollama', name: 'Ollama', locality: 'local', enabled: true, baseUrl: 'http://localhost:11434', connected: true, models, checkedAt: Date.now() }
  ]
  const catalog = {
    find: async (ref: { providerId: string; modelId: string }) => statuses.flatMap((s) => s.models).find((m) => m.providerId === ref.providerId && m.id === ref.modelId) ?? null,
    status: async () => statuses
  } as unknown as ModelCatalog
  const holder: { agent?: AgentRuntime } = {}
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
    emit: (e) => {
      chat.push(e)
      o.onChat?.(e, holder.agent!)
    },
    emitOrchestration: (e) => orch.push(e.orchestration),
    ...(o.deps ?? {})
  })
  holder.agent = agent
  const p = repos.projects.upsert('proj', root)
  const s = repos.sessions.create(p.id, 'Yeni sohbet', 'ollama', models[0]!.id)
  return { root, db, repos, settings, agent, sessionId: s.id, chat, orch, requests }
}

const plan = (tasks: unknown[], extra: Record<string, unknown> = {}): ProviderChatEvent[] =>
  say(
    '```json\n' +
      JSON.stringify({
        analysis: { taskType: 'complex_engineering', complexity: 'complex', requiredCapabilities: ['code_read', 'code_write'], expectedOutput: 'Çalışan site', privacy: 'cloud_allowed' },
        mode: 'delegate',
        summary: 'Plan özeti',
        tasks,
        ...extra
      }) +
      '\n```',
    [400, 300]
  )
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
const COMPLEX = 'Animasyonlu bir ürün tanıtım web sitesi oluştur: ana sayfa, ürün galerisi, animasyonlar, görseller, seslendirmeli tanıtım videosu ve testler. Ayrıca README ve kod incelemesi de yap.'
const latest = (e: Env): OrchestrationView => e.agent.orchestrations(e.sessionId)[0]!

describe('Sınıflandırma, yetenek kaydı, plan doğrulama (birim)', () => {
  it('17 kategoriden doğru türü ve karmaşıklığı çıkarır; desteklenmeyen yetenekleri işaretler', () => {
    const caps = capabilityStatus({ toolEnabled: (t) => t.category !== 'media' && t.category !== 'browser' && t.category !== 'desktop', vision: 'no' })
    expect(caps.find((c) => c.id === 'music_generation')).toMatchObject({ available: false })
    expect(caps.find((c) => c.id === 'image_generation')).toMatchObject({ available: false })
    expect(caps.find((c) => c.id === 'code_write')).toMatchObject({ available: true })
    const simple = heuristicAnalysis({ task: 'README dosyasını oku ve özetle', historyTokens: 0, capabilities: caps, preferLocal: false, centralLocal: true })
    expect(simple).toMatchObject({ complexity: 'simple', taskType: 'research', unsupported: [] })
    const music = heuristicAnalysis({ task: 'Bu oyun için arka plan müziği üret', historyTokens: 0, capabilities: caps, preferLocal: true, centralLocal: true })
    expect(music.taskType).toBe('music_generation')
    expect(music.unsupported).toContain('music_generation')
    expect(music.privacy).toBe('local_only')
    const complex = heuristicAnalysis({ task: COMPLEX, historyTokens: 100, capabilities: caps, preferLocal: false, centralLocal: true })
    expect(complex.complexity).toBe('complex')
    expect(complex.taskType).toBe('complex_engineering')
    expect(matchCategories('Uygulamadaki çökme hatasını düzelt')).toContain('debugging')
  })

  it('plan doğrulaması: bilinmeyen bağımlılık, döngü, sınırlar, bulut modele otomatik geçiş reddi', () => {
    const caps = capabilityStatus({ toolEnabled: () => true, vision: 'no' })
    const central = { ref: { providerId: 'ollama', modelId: 'm' }, info: mkModel('m'), locality: 'local' as const, available: true }
    const cloud = { ref: { providerId: 'openrouter', modelId: 'x/y' }, info: { ...mkModel('x/y'), providerId: 'openrouter', pricing: { prompt: 1e-6, completion: 2e-6 } }, locality: 'cloud' as const, available: true }
    const raw = (tasks: unknown[]) => {
      const r = parsePlan(JSON.stringify({ analysis: { taskType: 'research', complexity: 'complex' }, mode: 'delegate', tasks }))
      if (!r.ok) throw new Error(r.error)
      return r.plan
    }
    const args = { capabilities: caps, central, candidates: [central, cloud], limits: { maxTasks: 5, maxAgents: 3 }, tokensPerTask: { input: 1000, output: 100 }, preferLocal: false }
    expect(buildPlan({ ...args, raw: raw([T('A', 'research', ['Z'])]) })).toMatchObject({ ok: false, error: expect.stringContaining('bilinmeyen') })
    expect(buildPlan({ ...args, raw: raw([T('A', 'research', ['B']), T('B', 'research', ['A'])]) })).toMatchObject({ ok: false, error: expect.stringContaining('döngü') })
    expect(buildPlan({ ...args, raw: raw([1, 2, 3, 4, 5, 6].map((n) => T(`T${n}`, 'research'))) })).toMatchObject({ ok: false, error: expect.stringContaining('sınır 5') })
    expect(buildPlan({ ...args, raw: raw([1, 2, 3, 4].map((n) => T(`T${n}`, 'research'))) })).toMatchObject({ ok: false, error: expect.stringContaining('ajan') })
    const r = buildPlan({ ...args, raw: raw([T('A', 'research', [], { preferredModel: 'openrouter/x/y' }), T('B', 'creative', [], { capability: 'music_generation' })]) })
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.tasks[0]).toMatchObject({ preferredModel: null, estimatedCostUsd: 0, modelNote: expect.stringContaining('otomatik geçilmez') })
    expect(r.tasks[1]).toMatchObject({ status: 'unsupported', error: expect.stringContaining('Müzik') })
    expect(findCycle([{ id: 'a', deps: ['b'] }, { id: 'b', deps: [] }])).toBeNull()
    expect(parsePlan('plan yok')).toMatchObject({ ok: false })
  })

  it('dispatcher: eşzamanlılık sınırı, yazan roller sırayla, aynı ajan anahtarı sıralı', async () => {
    const mk = (id: string, role: PlanTask['role'], deps: string[] = [], agentKey?: string): PlanTask => ({
      id, title: id, description: id, parentTaskId: null, assignedAgent: agentKey ?? id, role, requiredCapability: null, preferredModel: null, modelNote: null,
      dependencies: deps, expectedOutput: '', completionCriteria: '', priority: 'medium', estimatedCostUsd: 0, status: 'pending', agentId: null, result: null, error: null, startedAt: null, finishedAt: null
    })
    const tasks = [mk('r1', 'research'), mk('r2', 'research'), mk('r3', 'research'), mk('c1', 'code'), mk('c2', 'code'), mk('k1', 'review', [], 'same'), mk('k2', 'review', [], 'same')]
    let active = 0
    let peak = 0
    const writers = new Set<string>()
    let writerPeak = 0
    const sameRunning = new Set<string>()
    await dispatch(tasks, {
      signal: new AbortController().signal,
      maxConcurrent: 3,
      onChange: () => {},
      gate: async () => null,
      run: async (t) => {
        active++
        peak = Math.max(peak, active)
        if (t.role === 'code') writers.add(t.id), (writerPeak = Math.max(writerPeak, writers.size))
        if (t.assignedAgent === 'same') {
          expect(sameRunning.size).toBe(0)
          sameRunning.add(t.id)
        }
        await new Promise((r) => setTimeout(r, 15))
        active--
        writers.delete(t.id)
        sameRunning.delete(t.id)
        return { status: 'completed', result: 'ok', error: null }
      }
    })
    expect(peak).toBeLessThanOrEqual(3)
    expect(writerPeak).toBe(1)
    expect(tasks.every((t) => t.status === 'completed')).toBe(true)
  })
})

describe('Orchestrator — 12 senaryo (gerçek çalışma zamanı, betiklenmiş model)', () => {
  it('1) basit görevi merkezi model doğrudan tamamlar: plan çağrısı ve alt ajan yok', async () => {
    const e = setup({ main: [() => call('read_file', { path: 'README.md' }), () => say('README bir demo projesi.', [50, 10])] })
    await e.agent.send(e.sessionId, 'README dosyasını oku ve özetle').done
    expect(e.requests.map((r) => r.who)).toEqual(['main', 'main'])
    const agents = e.repos.agents.list({ rootSessionId: e.sessionId })
    expect(agents).toHaveLength(1)
    expect(agents[0]).toMatchObject({ role: 'main', status: 'completed' })
    const o = latest(e)
    expect(o).toMatchObject({ mode: 'direct', status: 'completed', tasks: [] })
    expect(o.analysis).toMatchObject({ complexity: 'simple', source: 'heuristic' })
    const last = e.repos.messages.list(e.sessionId).at(-1)!
    expect(last.content).toBe('README bir demo projesi.')
  })

  it('1b) model "direct" kararı verirse yine alt ajan oluşturulmaz', async () => {
    const e = setup({
      planner: [() => say(JSON.stringify({ analysis: { taskType: 'routine_coding', complexity: 'moderate' }, mode: 'direct', tasks: [], summary: 'Tek ajan yeter' }))],
      main: [() => say('Yaptım.')]
    })
    await e.agent.send(e.sessionId, 'Bir web sitesi için küçük bir yardımcı fonksiyon yaz ve README dosyasına da ekle ve testini yaz').done
    expect(e.requests.map((r) => r.who)).toEqual(['planner', 'main'])
    expect(e.repos.agents.list({ rootSessionId: e.sessionId })).toHaveLength(1)
    expect(latest(e)).toMatchObject({ mode: 'direct', summary: 'Tek ajan yeter', status: 'completed' })
  })

  it('2–6) karmaşık görev 9 adıma ayrılır, çoklu ajan, bağımlılık sırası, sonuçların aktarımı ve birleştirilmesi', async () => {
    const tasks = [
      T('T1', 'research', [], { title: 'Gereksinim ve içerik analizi', agentKey: 'research-1', capability: 'code_read', priority: 'high' }),
      T('T2', 'research', ['T1'], { title: 'Bilgi mimarisi ve sayfa yapısı', agentKey: 'research-1', capability: 'code_read' }),
      T('T3', 'code', ['T2'], { title: 'Sayfa iskeleti ve stil', agentKey: 'code-1', capability: 'code_write' }),
      T('T4', 'creative', ['T2'], { title: 'Ürün görselleri', agentKey: 'creative-1', capability: 'image_generation' }),
      T('T5', 'code', ['T3'], { title: 'CSS/JS animasyonları', agentKey: 'code-1', capability: 'code_write' }),
      T('T6', 'creative', ['T2'], { title: 'Motion design klibi', agentKey: 'creative-2', capability: 'motion_design' }),
      T('T7', 'creative', ['T4'], { title: 'Seslendirmeli tanıtım videosu', agentKey: 'creative-1', capability: 'narrated_video' }),
      T('T8', 'test', ['T5'], { title: 'Derleme ve testler', agentKey: 'test-1', capability: 'terminal' }),
      T('T9', 'review', ['T5', 'T8'], { title: 'Kod incelemesi', agentKey: 'review-1', capability: 'git' })
    ]
    const e = setup(
      { planner: [() => plan(tasks)], synth: [() => say('## Özet\nSite iskeleti ve animasyonlar hazır; görsel/video/motion adımları bu kurulumda yapılamadı.', [900, 200])] },
      {
        byTask: {
          'T1 görevini': [() => say('T1 RAPORU: hedef kitle geliştiriciler.', [100, 20])],
          'T2 görevini': [() => say('T2 RAPORU: 3 bölüm.', [100, 20])],
          'T3 görevini': [() => call('create_file', { path: 'site/index.html', content: '<h1>Ürün</h1>\n' }), () => say('Bitti.', [100, 10]), () => say('T3 RAPORU: site/index.html yazıldı (statik dosya; çalıştırılacak test yok).', [120, 30])],
          'T5 görevini': [() => call('create_file', { path: 'site/anim.css', content: '@keyframes x {}\n' }), () => say('Bitti.', [100, 10]), () => say('T5 RAPORU: animasyonlar eklendi (doğrulanacak test yok).', [120, 30])],
          'T8 görevini': [() => say('T8 RAPORU: testler geçti.', [80, 10])],
          'T9 görevini': [() => say('T9 RAPORU: sorun yok.', [80, 10])]
        }
      }
    )
    await e.agent.send(e.sessionId, COMPLEX).done
    const o = latest(e)
    // 2) alt görevlere ayrıldı (9 adım)
    expect(o.mode).toBe('delegate')
    expect(o.tasks.map((t) => t.id)).toEqual(['T1', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'T8', 'T9'])
    // Desteklenmeyen yetenekler kullanılabilir gösterilmez: görsel/video kapalı (kurulu değil), motion design yok
    const st = Object.fromEntries(o.tasks.map((t) => [t.id, t.status]))
    // T7 (anlatımlı video) bu test ortamında kurulu değil → kendisi desteklenmiyor (bağımlılık atlama zinciri 4b'de)
    expect(st).toEqual({ T1: 'completed', T2: 'completed', T3: 'completed', T4: 'unsupported', T5: 'completed', T6: 'unsupported', T7: 'unsupported', T8: 'completed', T9: 'completed' })
    expect(o.tasks.find((t) => t.id === 'T6')!.error).toContain('motion design')
    expect(o.tasks.find((t) => t.id === 'T7')!.error).toContain('Anlatımlı video')
    expect(e.requests.some((r) => r.who === 'creative')).toBe(false)
    // 3) birden fazla ajan; yeniden kullanılan ajan (research-1, code-1) aynı alt oturumda
    const subs = e.repos.agents.list({ rootSessionId: e.sessionId }).filter((a) => a.role !== 'main')
    expect(subs).toHaveLength(6)
    const main = e.repos.agents.list({ rootSessionId: e.sessionId }).find((a) => a.role === 'main')!
    expect(subs.every((s) => s.parentAgentId === main.id)).toBe(true)
    const byTask = (id: string) => subs.find((s) => s.id === o.tasks.find((t) => t.id === id)!.agentId)!
    expect(byTask('T1').sessionId).toBe(byTask('T2').sessionId)
    expect(byTask('T3').sessionId).toBe(byTask('T5').sessionId)
    expect(byTask('T3').sessionId).not.toBe(byTask('T1').sessionId)
    // 4) bağımlılık sırası: her görev bağımlılıkları bittikten sonra başladı
    for (const t of o.tasks.filter((x) => x.startedAt)) for (const d of t.dependencies) expect(t.startedAt!).toBeGreaterThanOrEqual(o.tasks.find((x) => x.id === d)!.finishedAt!)
    const order = e.requests.filter((r) => !['main', 'planner', 'synth'].includes(r.who)).map((r) => /(T\d) görevini/.exec(r.task)?.[1] ?? r.who)
    expect(order.indexOf('T2')).toBeGreaterThan(order.indexOf('T1'))
    expect(order.indexOf('T9')).toBeGreaterThan(order.indexOf('T8'))
    // 5) bağımlı görevin sonucu sonraki ajana, tüm sonuçlar merkezi modele aktarıldı
    const t3Req = e.requests.find((r) => r.who === 'code')!
    const t3First = e.repos.messages.list(byTask('T3').sessionId).find((m) => m.role === 'user')!.content
    expect(t3First).toContain('T2 RAPORU')
    expect(t3First).toContain('bunları YAPMA')
    expect(t3Req).toBeTruthy()
    const synth = e.requests.find((r) => r.who === 'synth')!
    for (const id of ['T1', 'T2', 'T3', 'T5', 'T8', 'T9']) expect(synth.task).toContain(`${id} RAPORU`)
    expect(synth.task).toContain('[unsupported]')
    // 6) sonuçlar birleştirildi: tek nihai yanıt
    const last = e.repos.messages.list(e.sessionId).at(-1)!
    expect(last.role).toBe('assistant')
    expect(last.content).toContain('Site iskeleti ve animasyonlar hazır')
    expect(existsSync(path.join(e.root, 'site', 'index.html'))).toBe(true)
    expect(existsSync(path.join(e.root, 'site', 'anim.css'))).toBe(true)
    // Tamamlanamayan görev olduğu için durum dürüstçe "failed" (kısmi), ana ajan da öyle
    expect(o.status).toBe('failed')
    expect(o.error).toContain('T7')
    // Canlı güncellemeler gerçek olaylardan: yayınlanan durumlar ilerleme yüzdesi içermez
    expect(e.orch.map((x) => x.status)).toEqual(expect.arrayContaining(['analyzing', 'planning', 'running', 'synthesizing', 'failed']))
    expect(JSON.stringify(e.orch.at(-1))).not.toMatch(/progress|percent/i)
    const evs = e.repos.agentEvents.list(main.id).map((x) => x.type)
    for (const t of ['OrchestrationStarted', 'PlanCreated', 'PlanApproved', 'TaskResultReceived', 'OrchestrationCompleted']) expect(evs).toContain(t)
  })

  it('4b) başarısız KOD görevinin bağımlıları atlanır; bağımsız görev devam eder', async () => {
    const e = setup(
      { planner: [() => plan([T('A', 'code'), T('B', 'research', ['A']), T('C', 'review')])], synth: [() => say('özet')] },
      { byTask: { 'A görevini': [() => { throw new Error('model çöktü') }], 'C görevini': [() => say('C RAPORU')] } }
    )
    await e.agent.send(e.sessionId, COMPLEX).done
    const st = Object.fromEntries(latest(e).tasks.map((t) => [t.id, t.status]))
    expect(st).toEqual({ A: 'failed', B: 'skipped', C: 'completed' })
    expect(e.requests.some((r) => r.task.includes('B görevini'))).toBe(false)
  })

  it('4c) 1.0.6: başarısız araştırma/görsel görevi zinciri durdurmaz; bağımlı görev eksik girdiyi bilerek çalışır', async () => {
    const e = setup(
      { planner: [() => plan([T('A', 'research'), T('B', 'code', ['A'])])], synth: [() => say('özet')] },
      { byTask: { 'A görevini': [() => { throw new Error('model çöktü') }], 'B görevini': [() => say('B RAPORU')] } }
    )
    await e.agent.send(e.sessionId, COMPLEX).done
    const st = Object.fromEntries(latest(e).tasks.map((t) => [t.id, t.status]))
    expect(st).toEqual({ A: 'failed', B: 'completed' })
    const b = e.requests.find((r) => r.task.includes('B görevini'))!
    expect(b.task).toContain('Tamamlanamayan bağımlı görevler')
    expect(b.task).toMatch(/A \(.*\).*model çöktü/)
    expect(b.task).toContain('yer tutucu')
  })

  it('7) merkezi model değiştirilir: yeni görev yeni modelle, çalışan görev ve oturum modeli etkilenmez', async () => {
    const models = [mkModel('m'), mkModel('m2')]
    let changeDuring: (() => void) | null = null
    const e = setup(
      {
        planner: [() => plan([T('A', 'research')])],
        research: [
          async () => {
            changeDuring?.()
            return say('A RAPORU')
          }
        ],
        synth: [() => say('sentez')]
      },
      { models, orchestrator: { centralModel: { providerId: 'ollama', modelId: 'm2' } } }
    )
    changeDuring = () => e.settings.update({ orchestrator: { centralModel: { providerId: 'ollama', modelId: 'm' } } })
    await e.agent.send(e.sessionId, COMPLEX).done
    // Görev boyunca m2 (anlık görüntü) — ayar ortada değişse de
    expect(e.requests.filter((r) => ['planner', 'research', 'synth'].includes(r.who)).map((r) => r.model)).toEqual(['m2', 'm2', 'm2'])
    expect(latest(e).centralModel).toEqual({ providerId: 'ollama', modelId: 'm2' })
    const main1 = e.repos.agents.list({ rootSessionId: e.sessionId, role: 'main' })[0]!
    expect(main1.modelId).toBe('m2')
    // Oturumun kendi modeli değişmedi
    expect(e.repos.sessions.get(e.sessionId)).toMatchObject({ providerId: 'ollama', modelId: 'm' })
    // Sonraki görev yeni ayarla (m)
    e.requests.length = 0
    e.settings.update({ orchestrator: { centralModel: { providerId: 'ollama', modelId: 'm2' } } })
    e.settings.update({ orchestrator: { centralModel: null } })
    await e.agent.send(e.sessionId, 'README dosyasını oku ve özetle').done
    expect(e.requests.map((r) => r.model)).toEqual(['m'])
    // Kullanılamayan merkezi model kontrollü hata verir (oturum bozulmaz)
    e.settings.update({ orchestrator: { centralModel: { providerId: 'ollama', modelId: 'yok-model' } } })
    await e.agent.send(e.sessionId, 'README dosyasını oku ve özetle').done
    const err = e.chat.filter((c) => c.type === 'error').at(-1)
    expect(err && err.type === 'error' && err.error).toContain('yok-model')
    expect(e.repos.sessions.get(e.sessionId).modelId).toBe('m')
  })

  it('8) token ve maliyet: merkezi + alt ajan kayıtları ayrı, toplam = tüm kayıtlar (çift sayım yok), tahmini maliyet, görev bütçesi', async () => {
    const priced: ModelInfo = { ...mkModel('cloud/x'), providerId: 'openrouter', pricing: { prompt: 1e-6, completion: 4e-6 } }
    const statuses: ProviderStatus[] = [
      { providerId: 'ollama', kind: 'ollama', name: 'Ollama', locality: 'local', enabled: true, baseUrl: 'http://x', connected: true, models: [mkModel('m')], checkedAt: 0 },
      { providerId: 'openrouter', kind: 'openrouter', name: 'OpenRouter', locality: 'cloud', enabled: true, baseUrl: 'http://localhost:1', connected: true, hasKey: true, models: [priced], checkedAt: 0 }
    ]
    const e = setup(
      { planner: [() => plan([T('A', 'research'), T('B', 'review', ['A'])])], synth: [() => say('sentez', [1000, 100])] },
      { statuses, byTask: { 'A görevini': [() => say('A RAPORU', [300, 50])], 'B görevini': [() => say('B RAPORU', [200, 40])] } }
    )
    await e.agent.send(e.sessionId, COMPLEX).done
    const o = latest(e)
    const main = e.repos.agents.list({ rootSessionId: e.sessionId, role: 'main' })[0]!
    const recs = e.repos.usage.list({ sessionId: e.sessionId })
    const central = recs.filter((r) => r.agentId === main.id)
    expect(central.map((r) => r.purpose)).toEqual(['orchestration', 'orchestration'])
    expect(central.reduce((n, r) => n + (r.inputTokens ?? 0), 0)).toBe(1400)
    const subs = recs.filter((r) => r.agentId !== main.id)
    expect(subs.reduce((n, r) => n + (r.inputTokens ?? 0), 0)).toBe(500)
    expect(o.usage.central.input).toBe(1400)
    expect(o.usage.subagents.input).toBe(500)
    expect(o.usage.total.input).toBe(1900)
    expect(o.usage.total.total).toBe(recs.reduce((n, r) => n + (r.totalTokens ?? 0), 0))
    expect(o.usage.byTask.A!.input).toBe(300)
    // Ana ajanın alt ağaç toplamı da aynı (her kayıt tek ajana ait)
    const view = e.agent.tracker.view(main.id)
    expect(view.subtreeUsage.input).toBe(1900)
    expect(view.usage.input).toBe(1400)
    // Yerel model → tahmini ve gerçek maliyet 0
    expect(o.estimatedCostUsd).toBe(0)
    expect(o.usage.total.costUsd).toBe(0)
  })

  it('8b) görev bütçesi aşılınca yeni alt ajan başlatılmaz', async () => {
    const e = setup(
      { planner: [() => plan([T('A', 'research'), T('B', 'review')])], synth: [() => say('sentez')] },
      { orchestrator: { taskBudgetUsd: 0.005, maxConcurrent: 1 }, byTask: { 'A görevini': [() => say('A RAPORU', [300, 50])] } }
    )
    // Yerel model maliyeti 0 olduğundan bütçe aşımı için alt ajan kaydına maliyet yazılır (bulut çağrısı benzetimi)
    const orig = e.repos.usage.add.bind(e.repos.usage)
    e.repos.usage.add = (u) => orig(u.purpose === 'agent' ? ({ ...u, costUsd: 0.01, costSource: 'provider' } as typeof u) : u)
    await e.agent.send(e.sessionId, COMPLEX).done
    const o = latest(e)
    expect(o.budgetUsd).toBe(0.005)
    expect(o.tasks.find((t) => t.id === 'A')!.status).toBe('completed')
    const b = o.tasks.find((t) => t.id === 'B')!
    expect(b.status).toBe('skipped')
    expect(b.error).toMatch(/Görev bütçesi/)
    expect(e.requests.some((r) => r.task.includes('B görevini'))).toBe(false)
    // Sentez çağrısı da bütçe yüzünden yapılmaz; sonuçlar deterministik özetle sunulur
    expect(e.requests.some((r) => r.who === 'synth')).toBe(false)
    expect(e.repos.messages.list(e.sessionId).at(-1)!.content).toContain('birleştirilemedi')
    const main = e.repos.agents.list({ rootSessionId: e.sessionId, role: 'main' })[0]!
    expect(e.repos.agentEvents.list(main.id).some((x) => x.type === 'BudgetExceeded' && (x.data as { label?: string }).label === 'Görev bütçesi')).toBe(true)
  })

  it('9) alt ajan iptal edilir: yalnızca o görev iptal, bağımlısı atlanır, diğerleri ve sentez devam eder', async () => {
    const e = setup(
      { planner: [() => plan([T('A', 'code'), T('B', 'review', ['A']), T('C', 'research')])], synth: [() => say('sentez')] },
      {
        byTask: { 'A görevini': [hang], 'C görevini': [() => say('C RAPORU')] },
        onChat: () => {}
      }
    )
    const { done } = e.agent.send(e.sessionId, COMPLEX)
    for (let i = 0; i < 200; i++) {
      const a = e.agent.orchestrations(e.sessionId)[0]?.tasks.find((t) => t.id === 'A')
      if (a?.agentId && e.repos.agents.find(a.agentId)?.status === 'planning') {
        expect(e.agent.cancelAgent(a.agentId)).toBe(true)
        break
      }
      await new Promise((r) => setTimeout(r, 5))
    }
    await done
    const o = latest(e)
    const st = Object.fromEntries(o.tasks.map((t) => [t.id, t.status]))
    expect(st).toEqual({ A: 'cancelled', B: 'skipped', C: 'completed' })
    expect(e.repos.agents.get(o.tasks[0]!.agentId!).status).toBe('cancelled')
    expect(e.requests.some((r) => r.who === 'synth')).toBe(true)
  })

  it('9b) ana görev iptali tüm alt ajanları ve orchestration kaydını iptal eder', async () => {
    const e = setup({ planner: [() => plan([T('A', 'research'), T('B', 'research')])] }, { byTask: { 'A görevini': [hang], 'B görevini': [hang] } })
    const { requestId, done } = e.agent.send(e.sessionId, COMPLEX)
    for (let i = 0; i < 200 && e.repos.agents.list({ rootSessionId: e.sessionId }).filter((a) => a.role !== 'main' && a.status === 'planning').length < 2; i++) await new Promise((r) => setTimeout(r, 5))
    e.agent.cancel(requestId)
    await done
    expect(latest(e).status).toBe('cancelled')
    expect(e.repos.agents.list({ rootSessionId: e.sessionId }).every((a) => a.status === 'cancelled')).toBe(true)
  })

  it('10) plan onayı: onay beklenir; onaylanınca çalışır, reddedilince hiçbir alt ajan başlamaz', async () => {
    const scripts = { planner: [() => plan([T('A', 'research')])], research: [() => say('A RAPORU')], synth: [() => say('sentez')] }
    // Onay
    const e = setup(scripts, { approval: 'ask' })
    const { done } = e.agent.send(e.sessionId, COMPLEX)
    for (let i = 0; i < 200 && latest(e)?.status !== 'awaiting_approval'; i++) await new Promise((r) => setTimeout(r, 5))
    expect(latest(e).status).toBe('awaiting_approval')
    expect(e.repos.agents.list({ rootSessionId: e.sessionId, role: 'main' })[0]!.status).toBe('waiting_approval')
    await new Promise((r) => setTimeout(r, 30))
    expect(e.requests.map((r) => r.who)).toEqual(['planner'])
    expect(e.agent.decidePlan(latest(e).id, 'approve')).toBe(true)
    await done
    expect(latest(e).status).toBe('completed')
    expect(e.requests.map((r) => r.who)).toEqual(['planner', 'research', 'synth'])
    // Ret
    const r = setup(scripts, { approval: 'ask' })
    const p = r.agent.send(r.sessionId, COMPLEX)
    for (let i = 0; i < 200 && latest(r)?.status !== 'awaiting_approval'; i++) await new Promise((x) => setTimeout(x, 5))
    expect(r.agent.decidePlan(latest(r).id, 'reject')).toBe(true)
    await p.done
    expect(latest(r).status).toBe('rejected')
    expect(r.requests.map((x) => x.who)).toEqual(['planner'])
    expect(r.repos.agents.list({ rootSessionId: r.sessionId }).filter((a) => a.role !== 'main')).toHaveLength(0)
    expect(r.repos.messages.list(r.sessionId).at(-1)!.content).toContain('Plan reddedildi')
    // Görev sırasında kullanıcı müdahalesi (araya girme) sonraki ajanlara ve sentezde merkezi modele iletilir
    const m = setup({ planner: [() => plan([T('A', 'research'), T('B', 'research', ['A'])])], synth: [() => say('sentez')] }, { approval: 'ask', byTask: { 'A görevini': [() => say('A RAPORU')], 'B görevini': [() => say('B RAPORU')] } })
    const mp = m.agent.send(m.sessionId, COMPLEX)
    for (let i = 0; i < 200 && latest(m)?.status !== 'awaiting_approval'; i++) await new Promise((x) => setTimeout(x, 5))
    expect(m.agent.send(m.sessionId, 'Not: Türkçe başlık kullanın').interjected).toBe(true)
    m.agent.decidePlan(latest(m).id, 'approve')
    await mp.done
    expect(m.requests.find((x) => x.task.includes('A görevini'))!.task).toContain('Türkçe başlık kullanın')
    expect(m.requests.find((x) => x.who === 'synth')!.task).toContain('Türkçe başlık kullanın')
  })

  it('11) izin motoru korunur: Ask modunda alt ajan yazması onay bekler (otomatik plan onayı izin vermez); korunan işlem Bypass\'ta da engellenir', async () => {
    const pending: string[] = []
    const e = setup(
      { planner: [() => plan([T('W', 'code'), T('P', 'test')])], synth: [() => say('sentez')] },
      {
        mode: 'ask',
        approval: 'auto',
        byTask: {
          'W görevini': [() => call('create_file', { path: 'gizli.txt', content: 'x' }), () => say('W RAPORU')],
          'P görevini': [() => call('run_command', { command: 'npm publish' }), () => say('P RAPORU')]
        },
        onChat: (ev, a) => {
          if (ev.type === 'tool' && ev.toolCall.status === 'pending_approval') {
            pending.push(ev.toolCall.name)
            setTimeout(() => a.approve(ev.toolCall.id, 'deny'), 5)
          }
        }
      }
    )
    await e.agent.send(e.sessionId, COMPLEX).done
    expect(pending).toContain('create_file')
    expect(existsSync(path.join(e.root, 'gizli.txt'))).toBe(false)
    const calls = e.repos.toolCalls.listBySession(e.sessionId)
    expect(calls.find((c) => c.tool === 'create_file')).toMatchObject({ status: 'denied' })
    expect(calls.find((c) => c.tool === 'run_command')).toMatchObject({ status: 'denied' })
    expect(calls.find((c) => c.tool === 'run_command')!.output).toContain('Korunan işlem')
    // Bypass: korunan işlem yine engellenir
    const b = setup({ planner: [() => plan([T('P', 'test')])], synth: [() => say('sentez')] }, { mode: 'bypass', byTask: { 'P görevini': [() => call('run_command', { command: 'npm publish' }), () => say('P RAPORU')] } })
    await b.agent.send(b.sessionId, COMPLEX).done
    expect(b.repos.toolCalls.listBySession(b.sessionId).find((c) => c.tool === 'run_command')).toMatchObject({ status: 'denied' })
    // Rol araç kısıtı: araştırma ajanı yazamaz
    const r = setup({ planner: [() => plan([T('R', 'research')])], synth: [() => say('sentez')] }, { byTask: { 'R görevini': [() => call('write_file', { path: 'x.txt', content: 'x' }), () => say('R')] } })
    await r.agent.send(r.sessionId, COMPLEX).done
    expect(r.repos.toolCalls.listBySession(r.sessionId).find((c) => c.tool === 'write_file')).toMatchObject({ status: 'denied' })
    expect(existsSync(path.join(r.root, 'x.txt'))).toBe(false)
  })

  it('11b) derinlik ve ajan sınırları: sonsuz alt ajan oluşamaz', async () => {
    // maxDepth 1: alt ajan alt ajan başlatamaz (araç sunulmaz, çağrılırsa reddedilir)
    const e = setup(
      { main: [() => call('spawn_subagent', { role: 'code', task: 'Alt görev: dosyayı düzenle lütfen' }), () => say('bitti')], code: [() => call('spawn_subagent', { role: 'research', task: 'iç içe alt ajan görevi' }), () => say('kod raporu')] },
      { orchestrator: { enabled: false, maxDepth: 1 } }
    )
    await e.agent.send(e.sessionId, 'tek iş').done
    const nested = e.repos.toolCalls.listBySession(e.sessionId).filter((c) => c.tool === 'spawn_subagent')
    expect(nested).toHaveLength(2)
    expect(nested[1]).toMatchObject({ status: 'denied' })
    expect(e.repos.agents.list({ rootSessionId: e.sessionId })).toHaveLength(2)
    // maxDepth 2: iç içe tek seviye izinli, üçüncü seviye reddedilir
    const d = setup(
      {
        main: [() => call('spawn_subagent', { role: 'code', task: 'Alt görev: dosyayı düzenle lütfen' }), () => say('bitti')],
        code: [() => call('spawn_subagent', { role: 'research', task: 'iç içe alt ajan görevi' }), () => say('kod raporu')],
        research: [() => call('spawn_subagent', { role: 'research', task: 'üçüncü seviye görev' }), () => say('araştırma raporu')]
      },
      { orchestrator: { enabled: false, maxDepth: 2 } }
    )
    await d.agent.send(d.sessionId, 'tek iş').done
    const agents = d.repos.agents.list({ rootSessionId: d.sessionId })
    expect(agents).toHaveLength(3)
    const spawns = d.repos.toolCalls.listBySession(d.sessionId).filter((c) => c.tool === 'spawn_subagent')
    expect(spawns.map((c) => c.status)).toEqual(['done', 'done', 'denied'])
    expect(spawns[2]!.output).toContain('derinlik')
    // maxAgents: görev başına toplam ajan sınırı
    const n = setup(
      { main: [() => [...[1, 2, 3].map((i) => ({ type: 'tool_call', id: `x${i}`, name: 'spawn_subagent', args: JSON.stringify({ role: 'research', task: `paralel araştırma ${i}` }) }) as ProviderChatEvent), { type: 'done', finishReason: 'tool_calls' }], () => say('bitti')], research: [() => say('r')] },
      { orchestrator: { enabled: false, maxAgents: 2 } }
    )
    await n.agent.send(n.sessionId, 'tek iş').done
    const sp = n.repos.toolCalls.listBySession(n.sessionId).filter((c) => c.tool === 'spawn_subagent')
    expect(sp.filter((c) => c.status === 'done')).toHaveLength(2)
    expect(sp.find((c) => c.status === 'denied')!.output).toContain('ajan sınırı')
  })

  it('12) bağlam sınırı: görev merkezi modelin penceresine sığmazsa model çağrılmadan kontrollü hata; sağlayıcı bağlam hatası da yönetilir', async () => {
    const e = setup({ planner: [() => plan([T('A', 'research')])] }, { models: [mkModel('m', 2000)] })
    const huge = `${COMPLEX}\n${'Bu çok uzun bir gereksinim satırıdır ve ayrıntı içerir. '.repeat(400)}`
    await e.agent.send(e.sessionId, huge).done
    expect(e.requests).toHaveLength(0)
    const o = latest(e)
    expect(o.status).toBe('failed')
    expect(o.error).toContain('bağlam penceresine sığmıyor')
    expect(e.repos.agents.list({ rootSessionId: e.sessionId })[0]).toMatchObject({ status: 'failed', error: expect.stringContaining('bağlam') })
    expect(e.repos.messages.list(e.sessionId).at(-1)!.content).toContain('bağlam penceresine sığmıyor')
    // Sağlayıcı "context length exceeded" hatası planlama sırasında
    const p = setup({
      planner: [
        () => {
          throw new Error('400: This model\'s maximum context length is 8192 tokens')
        }
      ]
    })
    await p.agent.send(p.sessionId, COMPLEX).done
    expect(latest(p)).toMatchObject({ status: 'failed', error: expect.stringContaining('bağlam sınırına') })
    expect(p.repos.agents.list({ rootSessionId: p.sessionId })[0]!.status).toBe('failed')
    // Sentez sırasında bağlam hatası: alt ajan sonuçları kaybolmaz, deterministik özet sunulur
    const s = setup({
      planner: [() => plan([T('A', 'research')])],
      research: [() => say('A RAPORU')],
      synth: [
        () => {
          throw new Error('prompt is too long')
        }
      ]
    })
    await s.agent.send(s.sessionId, COMPLEX).done
    const last = s.repos.messages.list(s.sessionId).at(-1)!
    expect(last.content).toContain('birleştirilemedi')
    expect(last.content).toContain('A Görev A: completed')
  })

  it('geçersiz plan JSON: bir kez düzeltme istenir, yine geçersizse merkezi model doğrudan yapar', async () => {
    const e = setup({ planner: [() => say('bu json değil'), () => say('{"mode":"delegate"}')], main: [() => say('Doğrudan yaptım.')] })
    await e.agent.send(e.sessionId, COMPLEX).done
    expect(e.requests.map((r) => r.who)).toEqual(['planner', 'planner', 'main'])
    expect(e.requests[1]!.task).toContain('Önceki yanıtın reddedildi')
    expect(latest(e)).toMatchObject({ mode: 'direct', status: 'completed' })
    expect(latest(e).summary).toContain('Plan üretilemedi')
  })

  it('merkezi model ayar listesi sağlayıcılardan dinamik gelir; yetenek bilgisi doğru', async () => {
    const e = setup({}, { models: [mkModel('gemma-x', 32768), mkModel('vis', 8192, { capabilities: { text: true, tools: 'no', streaming: 'yes', vision: 'yes', reasoning: 'no', contextLength: 8192 } })] })
    const list = await e.agent.centralModels()
    const g = list.find((m) => m.ref.modelId === 'gemma-x')!
    expect(g).toMatchObject({ providerName: 'Ollama', locality: 'local', contextLength: 32768, tools: 'yes', vision: 'no', streaming: 'yes', pricePerMTok: { input: 0, output: 0 }, available: true })
    expect(list.find((m) => m.ref.modelId === 'vis')!.warnings.join(' ')).toContain('tool calling')
    expect(list.some((m) => m.ref.providerId === 'claude-agent')).toBe(true)
    const caps = await e.agent.capabilities()
    expect(caps.find((c) => c.id === 'image_generation')!.available).toBe(false)
    expect(caps.find((c) => c.id === 'music_generation')!.available).toBe(false)
  })

  it('yaratıcı içerik ajanı medya araçlarını yalnızca ayar açık ve bileşen kuruluyken görür; diğer roller hiç görmez', async () => {
    const tts = { name: 'text_to_speech', category: 'media' }
    const off = setup({})
    expect(off.agent.toolAvailable(tts, 'creative')).toBe(false)
    const on = setup({}, { deps: { voice: { installed: () => true, speak: async () => ({ path: 'x.wav', durationSec: 1, engine: 'ema' as const, style: null }) } as unknown as AgentDeps['voice'] } })
    expect(on.agent.toolAvailable(tts, 'creative')).toBe(false)
    on.settings.update({ voice: { enabled: true } })
    expect(on.agent.toolAvailable(tts, 'creative')).toBe(true)
    for (const r of ['research', 'code', 'test', 'review'] as const) expect(on.agent.toolAvailable(tts, r)).toBe(false)
    expect((await on.agent.capabilities()).find((c) => c.id === 'text_to_speech')!.available).toBe(true)
    // Desteklenmeyen yetenekler kurulumdan bağımsız olarak kullanılamaz kalır
    for (const id of ['music_generation', 'audio_generation', 'motion_design', 'ai_video_model']) expect((await on.agent.capabilities()).find((c) => c.id === id)!.available).toBe(false)
  })

  it('uygulama kapanırken yarıda kalan orchestration iptal olarak işaretlenir', () => {
    const e = setup({})
    const agentRec = e.repos.agents.create({ id: 'a1', requestId: 'r', rootSessionId: e.sessionId, sessionId: e.sessionId, projectId: null, parentAgentId: null, toolCallId: null, name: 'Ana ajan', role: 'main', task: 't', instruction: null, category: null, status: 'running', providerId: 'ollama', modelId: 'm', backend: 'native', retryOf: null })
    e.repos.orchestrations.save({ id: 'o1', requestId: 'r', sessionId: e.sessionId, mainAgentId: agentRec.id, centralModel: { providerId: 'ollama', modelId: 'm' }, status: 'running', mode: 'delegate', approvalMode: 'auto', analysis: null, tasks: [], summary: null, error: null, budgetUsd: null, estimatedCostUsd: null, createdAt: 1, finishedAt: null })
    expect(e.repos.orchestrations.markInterrupted()).toBe(1)
    expect(e.repos.orchestrations.get('o1')).toMatchObject({ status: 'cancelled' })
  })
})

// Claude Code merkezi model (9.7 sınırları): sahte CLI ile planlama çağrısının bayrakları
describe('Claude merkezi model (sahte CLI)', () => {
  it('planlama/sentez çağrısı araçsız: --tools "", --strict-mcp-config (boş), --setting-sources user; köprü sunucusu yok', async () => {
    const FAKE = path.resolve(import.meta.dirname, 'fixtures', 'fake-claude.mjs')
    const log = path.join(base, 'fake.json')
    process.env.FAKE_CLAUDE_LOG = log
    process.env.FAKE_CLAUDE_RESULT = JSON.stringify({ analysis: { taskType: 'research', complexity: 'moderate' }, mode: 'direct', tasks: [], summary: 'Claude: doğrudan' })
    try {
      const db = openDatabase(':memory:').db
      const repos = createRepos(db)
      const settings = new SettingsService(repos.kv)
      settings.update({ modes: { default: 'intelligent' }, orchestrator: { enabled: true, centralModel: { providerId: 'claude-agent', modelId: 'default' } }, claudeAgent: { dataAck: true }, permissions: { defaultMode: 'auto' } })
      const root = path.join(base, 'p2')
      mkdirSync(root, { recursive: true })
      writeFileSync(path.join(root, 'README.md'), '# demo\n')
      const secrets = new SecretStore(db, cipher)
      const agent = new AgentRuntime({
        repos,
        settings,
        catalog: { find: async () => mkModel('m'), status: async () => [] } as unknown as ModelCatalog,
        registry: createDefaultRegistry(),
        permissions: new PermissionEngine(),
        ptys,
        backups: new BackupStore(path.join(base, 'b2')),
        providers: new ProviderRegistry(settings, secrets, repos.customProviders),
        stream: async function* () {
          yield { type: 'done', finishReason: 'stop' } as ProviderChatEvent
        },
        emit: () => {},
        claude: {
          status: async () => ({ installed: true, path: process.execPath, version: '2.1.291', auth: null }),
          apiKey: () => 'sk-ant-test-0000',
          command: { command: process.execPath, prefixArgs: [FAKE] }
        }
      })
      const p = repos.projects.upsert('p2', root)
      const s = repos.sessions.create(p.id, 's', 'ollama', 'm')
      await agent.send(s.id, COMPLEX).done
      const o = agent.orchestrations(s.id)[0]!
      expect(o.centralModel).toEqual({ providerId: 'claude-agent', modelId: 'default' })
      // İlk CLI çağrısı = planlama (sonra doğrudan yürütme köprüyle yapılır; log son çağrıyı tutar)
      const calls = JSON.parse(readFileSync(log, 'utf8')) as { args: string[] }
      expect(calls.args).toContain('--strict-mcp-config')
      expect(calls.args[calls.args.indexOf('--tools') + 1]).toBe('')
      expect(calls.args[calls.args.indexOf('--setting-sources') + 1]).toBe('user')
      expect(calls.args).not.toContain('--dangerously-skip-permissions')
      const recs = repos.usage.list({ sessionId: s.id })
      expect(recs.some((r) => r.purpose === 'orchestration' && r.providerId === 'anthropic')).toBe(true)
    } finally {
      delete process.env.FAKE_CLAUDE_LOG
      delete process.env.FAKE_CLAUDE_RESULT
    }
  })
})
