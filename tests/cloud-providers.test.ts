// Aşama 5: OpenRouter, özel sağlayıcılar, şifreli anahtar, maliyet ve bulut geçiş kuralları.
import { describe, it, expect, afterEach, beforeEach } from 'vitest'
import { mkdtempSync, mkdirSync, rmSync, realpathSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { openDatabase, type Db } from '../src/main/persistence/db'
import { createRepos, type Repos } from '../src/main/persistence/repositories'
import { SettingsService } from '../src/main/settings'
import { SecretStore, type Cipher } from '../src/main/security/secrets'
import { ProviderRegistry, secretNameFor } from '../src/main/providers/registry'
import { ModelCatalog } from '../src/main/providers/catalog'
import { estimateCost, mapOpenRouterModel, testOpenRouterKey } from '../src/main/providers/openrouter'
import { AgentRuntime } from '../src/main/agent/runtime'
import { createDefaultRegistry } from '../src/main/tools/registry'
import { PermissionEngine } from '../src/main/permissions/permission-engine'
import { PtyManager } from '../src/main/terminal/pty-manager'
import { BackupStore } from '../src/main/changes/revert'
import { invokeSchemas } from '../src/main/ipc/schemas'
import { redact } from '../src/main/logger'
import type { ChatStreamEvent } from '../src/shared/types'
import { startMockServer, type MockServer } from './mock-llm-server.mts'

const KEY = 'sk-or-v1-test0123456789abcdefSECRET'
// DPAPI yerine test şifrelemesi: düz metin saklanmadığını doğrulamak için ters çevirme + XOR
const cipher: Cipher = {
  isEncryptionAvailable: () => true,
  encryptString: (s) => Buffer.from([...Buffer.from(s)].map((b) => b ^ 0x2a)),
  decryptString: (b) => Buffer.from([...b].map((x) => x ^ 0x2a)).toString()
}

let server: MockServer | null = null
let db: Db
let repos: Repos
let settings: SettingsService
let secrets: SecretStore
let registry: ProviderRegistry
let catalog: ModelCatalog

beforeEach(async () => {
  server = await startMockServer({ openRouterKey: KEY, chunks: ['Bulut', 'tan merhaba'] })
  db = openDatabase(':memory:').db
  repos = createRepos(db)
  settings = new SettingsService(repos.kv)
  settings.update({ providers: { openrouter: { baseUrl: `${server.url}/api/v1` }, ollama: { enabled: false }, lmstudio: { enabled: false } } })
  secrets = new SecretStore(db, cipher)
  registry = new ProviderRegistry(settings, secrets, repos.customProviders)
  catalog = new ModelCatalog(settings, registry, repos.customProviders, repos.kv)
})
afterEach(async () => {
  await server?.close()
  server = null
  db.close()
})

describe('OpenRouter kataloğu', () => {
  it('dinamik listeyi eşler: ücretsiz, fiyat, bağlam, araç ve görsel yetenekleri — openrouter/free dahil', async () => {
    const list = await catalog.openRouterCatalog(true)
    expect(list.map((m) => m.id)).toEqual(['google/gemma-4-31b-it', 'google/gemma-4-31b-it:free', 'openrouter/free', 'openrouter/auto'])
    const g = list[0]!
    expect(g).toMatchObject({ free: false, pricing: { prompt: 0.0000002, completion: 0.0000004 }, capabilities: { tools: 'yes', vision: 'yes', contextLength: 262144, maxOutputTokens: 8192 } })
    expect(list[1]).toMatchObject({ free: true, capabilities: { tools: 'no', vision: 'no' } })
    expect(list.find((m) => m.id === 'openrouter/free')).toMatchObject({ free: true, capabilities: { tools: 'yes', reasoning: 'yes' } })
    // Yönlendirici fiyatı -1 (değişken) → fiyat bilinmiyor
    expect(list.find((m) => m.id === 'openrouter/auto')!.pricing).toBeUndefined()
  })

  it('katalog önbelleğe yazılır; sunucu erişilemezse önbellek kullanılır', async () => {
    await catalog.openRouterCatalog(true)
    await server!.close()
    server = null
    const fresh = new ModelCatalog(settings, registry, repos.customProviders, repos.kv)
    const list = await fresh.openRouterCatalog(true)
    expect(list).toHaveLength(4)
  })

  it('yetenekler bilinmiyorsa "unknown" kalır (varsayılmaz)', () => {
    const m = mapOpenRouterModel({ id: 'x/y' })
    expect(m.capabilities).toMatchObject({ tools: 'unknown', vision: 'unknown', reasoning: 'unknown' })
    expect(m.pricing).toBeUndefined()
  })

  it('maliyet hesabı', () => {
    expect(estimateCost({ promptTokens: 1000, completionTokens: 500 }, { prompt: 0.000002, completion: 0.000006 })).toBeCloseTo(0.005)
    expect(estimateCost({ promptTokens: 1, completionTokens: 1 }, undefined)).toBeUndefined()
  })
})

describe('API anahtarı', () => {
  it('anahtar doğrulama: geçerli anahtar bilgisini döndürür, geçersizde anlaşılır hata (anahtar sızdırmadan)', async () => {
    const info = await testOpenRouterKey(`${server!.url}/api/v1`, KEY)
    expect(info).toMatchObject({ usage: 0.0123, limit: 10, isFreeTier: false })
    await expect(testOpenRouterKey(`${server!.url}/api/v1`, 'sk-or-v1-yanlisanahtar0000')).rejects.toThrow(/geçersiz/)
  })

  it('şifreli saklanır ve düz metin veritabanında bulunmaz — kabul testi 11', () => {
    secrets.set(secretNameFor('openrouter'), KEY)
    const raw = (db.prepare('SELECT cipher FROM secrets WHERE name = ?').get('provider:openrouter') as { cipher: string }).cipher
    expect(raw).not.toContain(KEY)
    expect(Buffer.from(raw, 'base64').toString()).not.toContain('SECRET')
    // Veritabanının tamamında (tüm tablolar) anahtar geçmez
    for (const t of ['app_settings', 'model_providers', 'messages']) {
      const rows = db.prepare(`SELECT * FROM ${t}`).all()
      expect(JSON.stringify(rows)).not.toContain(KEY)
    }
    expect(registry.hasKey('openrouter')).toBe(true)
  })

  it('anahtar yoksa OpenRouter istek başlığı hazırlanamaz', () => {
    expect(() => registry.resolve('openrouter').authHeaders()).toThrow(/anahtarı ayarlanmamış/)
  })

  it('logger anahtar biçimlerini maskeler', () => {
    expect(redact(`fetch failed Authorization: Bearer ${KEY}`)).not.toContain('SECRET')
    expect(redact(`key=${KEY}`)).not.toContain('SECRET')
  })
})

function agentWith(events: ChatStreamEvent[]): { agent: AgentRuntime; root: string; ptys: PtyManager } {
  const root = realpathSync.native(mkdtempSync(path.join(os.tmpdir(), 'cp-cloud-')))
  mkdirSync(path.join(root, 'src'))
  const ptys = new PtyManager({ onData: () => {}, onExit: () => {} })
  const agent = new AgentRuntime({
    repos,
    settings,
    catalog,
    registry: createDefaultRegistry(),
    permissions: new PermissionEngine(),
    ptys,
    backups: new BackupStore(path.join(root, '..', 'cp-cloud-backups')),
    providers: registry,
    emit: (e) => events.push(e)
  })
  return { agent, root, ptys }
}

describe('OpenRouter ile ajan oturumu — kabul testi 10', () => {
  it('anahtar başlıkta gönderilir; streaming yanıt, token kullanımı ve maliyet kaydedilir; anahtar hiçbir çıktıya sızmaz', async () => {
    secrets.set(secretNameFor('openrouter'), KEY)
    const events: ChatStreamEvent[] = []
    const { agent, root, ptys } = agentWith(events)
    const p = repos.projects.upsert('p', root)
    const s = repos.sessions.create(p.id, 'Yeni sohbet', 'openrouter', 'google/gemma-4-31b-it')
    await agent.send(s.id, 'merhaba bulut').done
    const chat = server!.requests.find((r) => r.url === '/api/v1/chat/completions')!
    expect(chat.auth).toBe(`Bearer ${KEY}`)
    expect(chat.body).toMatchObject({ model: 'google/gemma-4-31b-it', stream: true, usage: { include: true } })
    // Model native tool calling destekliyor → araç tanımları gönderildi
    expect((chat.body as { tools?: unknown[] }).tools?.length).toBeGreaterThan(20)
    const last = repos.messages.list(s.id).at(-1)!
    expect(last.content).toBe('Buluttan merhaba')
    expect(last.meta).toMatchObject({ providerId: 'openrouter', usage: { promptTokens: 12, completionTokens: 5 }, costUsd: 0.00042 })
    // Anahtar ne promptlarda ne olaylarda ne de veritabanı mesajlarında
    expect(JSON.stringify(chat.body)).not.toContain(KEY)
    expect(JSON.stringify(events)).not.toContain(KEY)
    expect(JSON.stringify(repos.messages.list(s.id))).not.toContain(KEY)
    ptys.disposeAll()
    rmSync(root, { recursive: true, force: true })
  })

  it('anahtar yoksa görev başlamadan anlaşılır hata verir', () => {
    const { agent, root, ptys } = agentWith([])
    const p = repos.projects.upsert('p', root)
    const s = repos.sessions.create(p.id, 'Yeni sohbet', 'openrouter', 'openrouter/free')
    expect(() => agent.send(s.id, 'x')).toThrow(/API anahtarı ayarlanmamış/)
    ptys.disposeAll()
    rmSync(root, { recursive: true, force: true })
  })

  it('model oturum sırasında değiştirilebilir (yerel ↔ bulut) ve geçmiş korunur', async () => {
    secrets.set(secretNameFor('openrouter'), KEY)
    const { agent, root, ptys } = agentWith([])
    const p = repos.projects.upsert('p', root)
    const s = repos.sessions.create(p.id, 'Yeni sohbet', 'openrouter', 'openrouter/free')
    await agent.send(s.id, 'ilk soru').done
    repos.sessions.setModel(s.id, 'openrouter', 'google/gemma-4-31b-it:free')
    await agent.send(s.id, 'ikinci soru').done
    const chats = server!.requests.filter((r) => r.url === '/api/v1/chat/completions')
    expect(chats.map((c) => (c.body as { model: string }).model)).toEqual(['openrouter/free', 'google/gemma-4-31b-it:free'])
    // İkinci istekte önceki konuşma da gönderildi
    const msgs = (chats[1]!.body as { messages: Array<{ role: string; content: string }> }).messages
    expect(msgs.some((m) => m.role === 'user' && m.content === 'ilk soru')).toBe(true)
    // tools desteklemeyen :free model → metin protokolü (tools gönderilmez)
    expect((chats[1]!.body as { tools?: unknown }).tools).toBeUndefined()
    ptys.disposeAll()
    rmSync(root, { recursive: true, force: true })
  })
})

describe('özel OpenAI uyumlu sağlayıcı', () => {
  it('kaydedilir, modelleri beyan edilen yeteneklerle listelenir; anahtar şifreli ve yalnızca başlıkta', async () => {
    const c = repos.customProviders.save({
      name: 'Şirket vLLM',
      baseUrl: `${server!.url}/v1`,
      locality: 'cloud',
      enabled: true,
      models: [{ id: 'qwen3-coder', contextWindow: 65536, tools: true, vision: false, streaming: false }]
    })
    secrets.set(secretNameFor(c.id), 'custom-key-123456789')
    expect(registry.isCloud(c.id)).toBe(true)
    const st = (await catalog.status(true)).find((x) => x.providerId === c.id)!
    expect(st).toMatchObject({ kind: 'custom', connected: true, hasKey: true })
    expect(st.models[0]).toMatchObject({ id: 'qwen3-coder', capabilities: { tools: 'yes', vision: 'no', streaming: 'no', contextLength: 65536 } })
    expect(server!.requests.find((r) => r.url === '/v1/models')!.auth).toBe('Bearer custom-key-123456789')
  })

  it('streaming kapalı modelde akışsız istek atar ve yanıtı işler', async () => {
    const c = repos.customProviders.save({
      name: 'Akışsız',
      baseUrl: `${server!.url}/v1`,
      locality: 'local',
      enabled: true,
      models: [{ id: 'm1', tools: false, vision: false, streaming: false }]
    })
    const { agent, root, ptys } = agentWith([])
    const p = repos.projects.upsert('p', root)
    const s = repos.sessions.create(p.id, 'Yeni sohbet', c.id, 'm1')
    await agent.send(s.id, 'selam').done
    const req = server!.requests.find((r) => r.url === '/v1/chat/completions')!
    expect(req.body).toMatchObject({ stream: false, model: 'm1' })
    expect(repos.messages.list(s.id).at(-1)).toMatchObject({ content: 'Buluttan merhaba', meta: { usage: { promptTokens: 7, completionTokens: 3 } } })
    ptys.disposeAll()
    rmSync(root, { recursive: true, force: true })
  })
})

describe('IPC şemaları (Aşama 5)', () => {
  it('yerel sağlayıcıya anahtar verilemez; uzak http adresine anahtar gönderilemez', () => {
    expect(invokeSchemas['providers:setKey'].safeParse({ providerId: 'ollama', key: 'abcdefghij' }).success).toBe(false)
    expect(invokeSchemas['providers:setKey'].safeParse({ providerId: 'openrouter', key: 'boşluk içeren anahtar' }).success).toBe(false)
    expect(invokeSchemas['providers:setKey'].safeParse({ providerId: 'openrouter', key: KEY }).success).toBe(true)
    const base = { name: 'x', locality: 'cloud', enabled: true, models: [{ id: 'm', tools: false, vision: false, streaming: true }] }
    expect(invokeSchemas['customProviders:save'].safeParse({ ...base, baseUrl: 'http://api.example.com/v1', apiKey: 'abcdefghij' }).success).toBe(false)
    expect(invokeSchemas['customProviders:save'].safeParse({ ...base, baseUrl: 'https://api.example.com/v1', apiKey: 'abcdefghij' }).success).toBe(true)
    expect(invokeSchemas['customProviders:save'].safeParse({ ...base, baseUrl: 'http://localhost:8000/v1', apiKey: 'abcdefghij' }).success).toBe(true)
    expect(invokeSchemas['sessions:setModel'].safeParse({ id: crypto.randomUUID(), model: { providerId: 'evil', modelId: 'x' } }).success).toBe(false)
  })

  it('OpenRouter adresi https olmalı (localhost hariç)', () => {
    expect(() => settings.update({ providers: { openrouter: { baseUrl: 'http://evil.example.com/api/v1' } } })).toThrow()
  })

  it('1.0.1: Claude Code modeli yeni oturumların varsayılanı olabilir (açık sohbet yokken model seçimi); geçersizler reddedilir', () => {
    const upd = invokeSchemas['settings:update']
    for (const modelId of ['opus', 'fable', 'default', 'claude-opus-5-5']) {
      expect(upd.safeParse({ defaultModel: { providerId: 'claude-agent', modelId } }).success).toBe(true)
    }
    expect(upd.safeParse({ defaultModel: { providerId: 'claude-agent', modelId: '../evil' } }).success).toBe(false)
    expect(upd.safeParse({ defaultModel: { providerId: 'evil', modelId: 'x' } }).success).toBe(false)
    expect(invokeSchemas['sessions:create'].safeParse({ projectId: crypto.randomUUID(), model: { providerId: 'claude-agent', modelId: 'sonnet' } }).success).toBe(true)
    // Ayar servisi de kabul eder ve yeniden yüklemede korunur
    settings.update({ defaultModel: { providerId: 'claude-agent', modelId: 'opus' } })
    expect(new SettingsService(repos.kv).get().defaultModel).toEqual({ providerId: 'claude-agent', modelId: 'opus' })
    expect(() => settings.update({ defaultModel: { providerId: 'claude-agent', modelId: 'rm -rf' } })).toThrow()
  })
})
