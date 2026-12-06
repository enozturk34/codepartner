// 1.0.1: bulut modellerine yanıt başına çıktı üst sınırı (max_tokens). Gerçek AgentRuntime + SQLite, betiklenmiş model (MOCK);
// istek gövdesi gerçek HTTP sahte sunucusuyla ayrıca doğrulanır.
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, realpathSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { openDatabase } from '../src/main/persistence/db'
import { createRepos } from '../src/main/persistence/repositories'
import { SettingsService } from '../src/main/settings'
import { SecretStore, type Cipher } from '../src/main/security/secrets'
import { ProviderRegistry, secretNameFor } from '../src/main/providers/registry'
import { AgentRuntime, type StreamFn } from '../src/main/agent/runtime'
import { createDefaultRegistry } from '../src/main/tools/registry'
import { PermissionEngine } from '../src/main/permissions/permission-engine'
import { PtyManager } from '../src/main/terminal/pty-manager'
import { BackupStore } from '../src/main/changes/revert'
import { mapOpenRouterModel } from '../src/main/providers/openrouter'
import { streamChat, type ProviderChatEvent } from '../src/main/providers/openai-compatible'
import type { ModelCatalog } from '../src/main/providers/catalog'
import type { ModelInfo, ProviderStatus } from '../src/shared/types'
import { startMockServer, type MockServer } from './mock-llm-server.mts'

const cipher: Cipher = { isEncryptionAvailable: () => true, encryptString: (s) => Buffer.from(s).reverse(), decryptString: (b) => Buffer.from(b).reverse().toString() }
const PAID = { prompt: '0.000002', completion: '0.000008' }
const orModel = (id: string, maxOut?: number): ModelInfo =>
  mapOpenRouterModel({ id, name: id, context_length: 128_000, pricing: PAID as never, architecture: { input_modalities: ['text'], output_modalities: ['text'] }, supported_parameters: ['tools'], ...(maxOut ? { top_provider: { max_completion_tokens: maxOut } } : {}) })
const localModel: ModelInfo = { providerId: 'ollama', id: 'gemma4:12b', displayName: 'gemma4:12b', capabilities: { text: true, tools: 'yes', streaming: 'yes', vision: 'no', reasoning: 'no', contextLength: 64_000 } }

let base: string
let ptys: PtyManager
beforeEach(() => {
  base = realpathSync.native(mkdtempSync(path.join(os.tmpdir(), 'cp-cap-')))
  ptys = new PtyManager({ onData: () => {}, onExit: () => {} })
})
afterEach(() => {
  ptys.disposeAll()
  rmSync(base, { recursive: true, force: true })
})

function setup(o: { session: { providerId: string; modelId: string }; models: ModelInfo[]; cap?: number; finish?: string }) {
  const root = path.join(base, 'proj')
  mkdirSync(root, { recursive: true })
  writeFileSync(path.join(root, 'README.md'), '# demo\n')
  const { db } = openDatabase(':memory:')
  const repos = createRepos(db)
  const settings = new SettingsService(repos.kv)
  settings.update({ permissions: { defaultMode: 'auto' }, agent: { toolsEnabled: false, ...(o.cap !== undefined ? { cloudMaxOutputTokens: o.cap } : {}) } })
  const secrets = new SecretStore(db, cipher)
  secrets.set(secretNameFor('openrouter'), 'sk-or-v1-test-0000000000')
  const sent: Array<{ model: string; maxTokens: number | undefined }> = []
  const stream: StreamFn = async function* (opts) {
    sent.push({ model: opts.model, maxTokens: opts.maxTokens })
    const evs: ProviderChatEvent[] = [
      { type: 'text', delta: 'Uzun bir yanıtın başı' },
      { type: 'usage', promptTokens: 10, completionTokens: 5 },
      { type: 'done', finishReason: o.finish ?? 'stop' }
    ]
    for (const e of evs) yield e
  }
  const statuses: ProviderStatus[] = [
    { providerId: 'ollama', kind: 'ollama', name: 'Ollama', locality: 'local', enabled: true, baseUrl: 'http://localhost:11434', connected: true, models: [localModel], checkedAt: Date.now() },
    { providerId: 'openrouter', kind: 'openrouter', name: 'OpenRouter', locality: 'cloud', enabled: true, baseUrl: 'https://openrouter.ai/api/v1', connected: true, hasKey: true, needsKey: false, models: [], checkedAt: Date.now() }
  ]
  const catalog = {
    find: async (ref: { providerId: string; modelId: string }) => o.models.find((m) => m.providerId === ref.providerId && m.id === ref.modelId) ?? null,
    status: async () => statuses,
    openRouterCatalog: async () => o.models.filter((m) => m.providerId === 'openrouter')
  } as unknown as ModelCatalog
  const agent = new AgentRuntime({
    repos,
    settings,
    catalog,
    registry: createDefaultRegistry(),
    permissions: new PermissionEngine(),
    ptys,
    backups: new BackupStore(path.join(base, 'b')),
    providers: new ProviderRegistry(settings, secrets, repos.customProviders),
    stream,
    emit: () => {}
  })
  const p = repos.projects.upsert('proj', root)
  const s = repos.sessions.create(p.id, 'Sohbet', o.session.providerId, o.session.modelId)
  const run = async (task: string) => {
    const r = agent.send(s.id, task)
    await r.done
  }
  const last = () => [...repos.messages.list(s.id)].reverse().find((m) => m.role === 'assistant')!
  return { sent, run, last }
}

describe('bulut modeli çıktı sınırı (max_tokens)', () => {
  it('bulut modeli: varsayılan 16.384 token gönderilir', async () => {
    const e = setup({ session: { providerId: 'openrouter', modelId: 'acme/paid' }, models: [orModel('acme/paid')] })
    await e.run('merhaba')
    expect(e.sent.length).toBeGreaterThan(0)
    expect(e.sent.every((r) => r.maxTokens === 16_384)).toBe(true)
  })

  it('modelin kataloğdaki üst sınırı daha küçükse o kullanılır', async () => {
    const e = setup({ session: { providerId: 'openrouter', modelId: 'acme/small-out' }, models: [orModel('acme/small-out', 4096)] })
    await e.run('merhaba')
    expect(e.sent.every((r) => r.maxTokens === 4096)).toBe(true)
  })

  it('ayar 0 (Sınırsız) → sınır gönderilmez', async () => {
    const e = setup({ session: { providerId: 'openrouter', modelId: 'acme/paid' }, models: [orModel('acme/paid')], cap: 0 })
    await e.run('merhaba')
    expect(e.sent.every((r) => r.maxTokens === undefined)).toBe(true)
  })

  it('yerel model (ücret yok) → sınır gönderilmez', async () => {
    const e = setup({ session: { providerId: 'ollama', modelId: 'gemma4:12b' }, models: [localModel] })
    await e.run('merhaba')
    expect(e.sent.length).toBeGreaterThan(0)
    expect(e.sent.every((r) => r.maxTokens === undefined)).toBe(true)
  })

  it('ücretsiz bulut modeli: ayardaki tavan değil modelin kendi üst sınırı; üst sınır bilinmiyorsa sınır yok', async () => {
    const free = (id: string, maxOut?: number): ModelInfo =>
      mapOpenRouterModel({ id, name: id, context_length: 128_000, pricing: { prompt: '0', completion: '0' } as never, architecture: { input_modalities: ['text'], output_modalities: ['text'] }, supported_parameters: ['tools'], ...(maxOut ? { top_provider: { max_completion_tokens: maxOut } } : {}) })
    const a = setup({ session: { providerId: 'openrouter', modelId: 'acme/big:free' }, models: [free('acme/big:free', 131_072)], cap: 32_768 })
    await a.run('merhaba')
    expect(a.sent.every((r) => r.maxTokens === 131_072)).toBe(true)
    const b = setup({ session: { providerId: 'openrouter', modelId: 'acme/nolimit:free' }, models: [free('acme/nolimit:free')], cap: 32_768 })
    await b.run('merhaba')
    expect(b.sent.every((r) => r.maxTokens === undefined)).toBe(true)
    // Kesilirse uyarı ayarı değil modelin sınırını söyler
    const c = setup({ session: { providerId: 'openrouter', modelId: 'acme/big:free' }, models: [free('acme/big:free', 131_072)], cap: 32_768, finish: 'length' })
    await c.run('uzun bir şey yaz')
    expect(c.last().content).toMatch(/> ⚠️ Yanıt, modelin kendi çıktı üst sınırında \(131\.072 token\) kesildi/)
  })

  it('bulut yanıtı sınırda kesilirse (finish_reason=length) sohbette uyarı görünür; yerelde görünmez', async () => {
    const c = setup({ session: { providerId: 'openrouter', modelId: 'acme/paid' }, models: [orModel('acme/paid')], cap: 8192, finish: 'length' })
    await c.run('uzun bir şey yaz')
    expect(c.last().content).toMatch(/^Uzun bir yanıtın başı\n\n> ⚠️ Yanıt, bulut modeli çıktı sınırında \(8\.192 token\) kesildi/)
    const l = setup({ session: { providerId: 'ollama', modelId: 'gemma4:12b' }, models: [localModel], finish: 'length' })
    await l.run('uzun bir şey yaz')
    expect(l.last().content).toBe('Uzun bir yanıtın başı')
  })
})

describe('istek gövdesi (gerçek HTTP, sahte sunucu)', () => {
  let server: MockServer | null = null
  afterEach(async () => {
    await server?.close()
    server = null
  })
  it('maxTokens verilince max_tokens gönderilir; verilmezse alan hiç yoktur', async () => {
    server = await startMockServer({ chunks: ['ok'] })
    const run = async (maxTokens?: number) => {
      for await (const _ of streamChat({ baseUrl: `${server!.url}/v1`, model: 'm', messages: [{ role: 'user', content: 'x' }], signal: new AbortController().signal, ...(maxTokens ? { maxTokens } : {}) })) {
        // tüket
      }
    }
    await run(1234)
    await run()
    const bodies = server.requests.filter((r) => r.url === '/v1/chat/completions').map((r) => r.body as Record<string, unknown>)
    expect(bodies).toHaveLength(2)
    expect(bodies[0]!.max_tokens).toBe(1234)
    expect('max_tokens' in bodies[1]!).toBe(false)
  })
})

describe('çıktı sınırında kesilen yanıt (2.1: parçalı yazma)', () => {
  type Turn = { text?: string; call?: { name: string; args: string }; finish: string }
  function scripted(turns: Turn[]) {
    const root = path.join(base, 'proj')
    mkdirSync(root, { recursive: true })
    const { db } = openDatabase(':memory:')
    const repos = createRepos(db)
    const settings = new SettingsService(repos.kv)
    settings.update({ permissions: { defaultMode: 'bypass' }, agent: { toolsEnabled: true, cloudMaxOutputTokens: 16_384 } })
    const secrets = new SecretStore(db, cipher)
    secrets.set(secretNameFor('openrouter'), 'sk-or-v1-test-0000000000')
    const seen: string[] = []
    let i = 0
    const stream: StreamFn = async function* (opts) {
      seen.push(JSON.stringify(opts.messages.slice(-1)))
      const t = turns[Math.min(i++, turns.length - 1)]!
      if (t.text) yield { type: 'text', delta: t.text }
      if (t.call) yield { type: 'tool_call', id: `c${i}`, name: t.call.name, args: t.call.args }
      yield { type: 'usage', promptTokens: 10, completionTokens: 5 }
      yield { type: 'done', finishReason: t.finish }
    }
    const statuses: ProviderStatus[] = [{ providerId: 'openrouter', kind: 'openrouter', name: 'OpenRouter', locality: 'cloud', enabled: true, baseUrl: 'https://openrouter.ai/api/v1', connected: true, hasKey: true, needsKey: false, models: [], checkedAt: Date.now() }]
    const model = orModel('acme/paid')
    const agent = new AgentRuntime({
      repos,
      settings,
      catalog: { find: async () => model, status: async () => statuses, openRouterCatalog: async () => [model] } as unknown as ModelCatalog,
      registry: createDefaultRegistry(),
      permissions: new PermissionEngine(),
      ptys,
      backups: new BackupStore(path.join(base, 'b')),
      providers: new ProviderRegistry(settings, secrets, repos.customProviders),
      stream,
      emit: () => {}
    })
    const p = repos.projects.upsert('proj', root)
    const s = repos.sessions.create(p.id, 'Sohbet', 'openrouter', 'acme/paid')
    return { root, repos, s, seen, run: async (task: string) => agent.send(s.id, task).done }
  }

  it('kesilen araç çağrısı çalıştırılmaz; modele parçalı yazması söylenir, append_file ile tamamlanır', async () => {
    const e = scripted([
      { call: { name: 'create_file', args: '{"path":"index.html","content":"<html><body>yarım' }, finish: 'length' },
      { call: { name: 'create_file', args: JSON.stringify({ path: 'index.html', content: '<html>\n' }) }, finish: 'tool_calls' },
      { call: { name: 'append_file', args: JSON.stringify({ path: 'index.html', content: '<body>tam</body></html>\n' }) }, finish: 'tool_calls' },
      { text: 'Bitti.', finish: 'stop' }
    ])
    await e.run('site yap')
    const fs = await import('node:fs')
    expect(fs.readFileSync(path.join(e.root, 'index.html'), 'utf8')).toBe('<html>\n<body>tam</body></html>\n')
    const tools = e.repos.messages.list(e.s.id).filter((m) => m.role === 'tool')
    expect(tools[0]!.meta?.isError).toBe(true)
    expect(tools[0]!.content).toMatch(/ÇALIŞTIRILMADI[\s\S]*append_file/)
    expect(tools[2]!.content).toMatch(/sonuna eklendi \(toplam 3 satır\)/)
  })

  it('içerik metne yazılıp kesilirse en fazla 2 kez otomatik not ile devam edilir; not kullanıcı mesajı sayılmaz', async () => {
    const e = scripted([{ text: '<html> uzun içerik…', finish: 'length' }])
    await e.run('site yap')
    const msgs = e.repos.messages.list(e.s.id)
    const notes = msgs.filter((m) => m.meta?.autoNote)
    expect(notes).toHaveLength(2)
    expect(notes.every((n) => n.role === 'user' && n.meta?.interjection && /kullanıcı mesajı değildir[\s\S]*append_file/.test(n.content))).toBe(true)
    // ilk istek + 2 yönlendirme = 3 model çağrısı, sonra durur
    expect(e.seen).toHaveLength(3)
    expect(msgs.filter((m) => m.role === 'assistant')).toHaveLength(3)
  })
})
