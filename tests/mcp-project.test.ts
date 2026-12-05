// Projeye özel MCP sunucuları (.mcp.json): ayrıştırma, onay (onaysız komut çalışmaz), değişiklikte yeniden onay,
// araçların yalnızca o projede sunulması/çalışması. Gerçek stdio MCP sunucusu (tests/fixtures/mcp-server.mjs).
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, realpathSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { expandVars, parseProjectMcp, readProjectMcp } from '../src/main/mcp/project-config'
import { McpManager } from '../src/main/mcp/manager'
import { openDatabase } from '../src/main/persistence/db'
import { createRepos } from '../src/main/persistence/repositories'
import { SettingsService } from '../src/main/settings'
import { SecretStore, type Cipher } from '../src/main/security/secrets'
import { ProviderRegistry } from '../src/main/providers/registry'
import { AgentRuntime, type StreamFn } from '../src/main/agent/runtime'
import { createDefaultRegistry } from '../src/main/tools/registry'
import { PermissionEngine } from '../src/main/permissions/permission-engine'
import { PtyManager } from '../src/main/terminal/pty-manager'
import { BackupStore } from '../src/main/changes/revert'
import type { ModelCatalog } from '../src/main/providers/catalog'
import type { ProviderChatEvent } from '../src/main/providers/openai-compatible'
import type { ModelInfo } from '../src/shared/types'

const fixture = path.resolve(import.meta.dirname, 'fixtures', 'mcp-server.mjs')
const cipher: Cipher = { isEncryptionAvailable: () => true, encryptString: (s) => Buffer.from(s).reverse(), decryptString: (b) => Buffer.from(b).reverse().toString() }

describe('.mcp.json ayrıştırma', () => {
  it('stdio/http/sse; ${VAR} ve ${VAR:-varsayılan} açılır; geçersiz girdiler gerekçeli atlanır', () => {
    expect(expandVars('Bearer ${T}', { T: 'x' })).toBe('Bearer x')
    expect(expandVars('${YOK:-d}/${YOK2}', {})).toBe('d/')
    const r = parseProjectMcp(
      JSON.stringify({
        mcpServers: {
          'unreal-mcp': { type: 'http', url: 'http://127.0.0.1:8000/mcp', headers: { Authorization: 'Bearer ${TOK}' } },
          eski: { type: 'sse', url: 'https://ornek.com/sse' },
          yerel: { command: 'npx', args: ['-y', 'paket', '${ARG:-a}'], env: { K: '${TOK}' } },
          'kötü ad': { command: 'x' },
          komutsuz: { type: 'stdio' },
          adressiz: { type: 'http', url: 'ftp://x' },
          garip: { type: 'websocket', url: 'ws://x' }
        }
      }),
      { TOK: 'gizli' }
    )
    expect(r.servers.map((s) => [s.name, s.transport])).toEqual([
      ['unreal-mcp', 'http'],
      ['eski', 'sse'],
      ['yerel', 'stdio']
    ])
    expect(r.servers[0]!.headers).toEqual({ Authorization: 'Bearer gizli' })
    expect(r.servers[2]).toMatchObject({ command: 'npx', args: ['-y', 'paket', 'a'], env: { K: 'gizli' } })
    expect(r.error).toMatch(/geçersiz sunucu adı.*komutsuz: komut yok.*adressiz.*desteklenmeyen tür "websocket"/)
    expect(parseProjectMcp('{bozuk').error).toMatch(/geçerli JSON değil/)
    expect(parseProjectMcp('{"servers":{}}').error).toMatch(/mcpServers/)
  })
})

describe('Proje MCP sunucuları — onay, bağlantı ve kapsam (gerçek stdio sunucusu)', () => {
  let base: string
  let ptys: PtyManager
  beforeEach(() => {
    base = realpathSync.native(mkdtempSync(path.join(os.tmpdir(), 'cp-mcpp-')))
    ptys = new PtyManager({ onData: () => {}, onExit: () => {} })
    process.env.CP_TEST_TOKEN = 'gizli-deger'
  })
  afterEach(() => {
    ptys.disposeAll()
    delete process.env.CP_TEST_TOKEN
    rmSync(base, { recursive: true, force: true })
  })

  const writeConfig = (root: string, extraArg?: string): void =>
    writeFileSync(path.join(root, '.mcp.json'), JSON.stringify({ mcpServers: { 'proje-test': { command: process.execPath, args: [fixture, ...(extraArg ? [extraArg] : [])], env: { CP_TOKEN: '${CP_TEST_TOKEN}' } } } }))

  function setup() {
    const rootA = path.join(base, 'A')
    const rootB = path.join(base, 'B')
    mkdirSync(rootA, { recursive: true })
    mkdirSync(rootB, { recursive: true })
    writeConfig(rootA)
    const db = openDatabase(':memory:').db
    const repos = createRepos(db)
    const settings = new SettingsService(repos.kv)
    settings.update({ permissions: { defaultMode: 'bypass' } })
    const secrets = new SecretStore(db, cipher)
    const mgr = new McpManager(repos.mcpServers, secrets, undefined, repos.kv)
    const registry = createDefaultRegistry()
    registry.setDynamicSource(() => mgr.toolDefinitions())
    const pA = repos.projects.upsert('A', rootA)
    const pB = repos.projects.upsert('B', rootB)
    return { repos, settings, mgr, registry, secrets, db, pA, pB, rootA }
  }

  it('onaysız hiçbir sunucu başlatılmaz; onayla bağlanır; dosya değişince yeniden onay; red kalıcı', async () => {
    const e = setup()
    try {
      let v = await e.mgr.syncProject(e.pA.id, e.pA.path)
      expect(v.decision).toBe('pending')
      expect(v.servers).toHaveLength(1)
      expect(v.servers[0]).toMatchObject({ name: 'proje-test', transport: 'stdio', status: null })
      expect(v.servers[0]!.detail).toContain('(ortam: CP_TOKEN)')
      expect(v.servers[0]!.detail).not.toContain('gizli-deger')
      expect(e.mgr.toolDefinitions()).toHaveLength(0)
      v = await e.mgr.approveProject(e.pA.id, true, v.hash!)
      expect(v.decision).toBe('approved')
      expect(v.servers[0]!.status).toMatchObject({ state: 'connected', scope: 'project', transport: 'stdio' })
      const echo = e.mgr.toolDefinitions().find((t) => t.name === 'mcp__proje_test__echo')!
      expect(echo.projectId).toBe(e.pA.id)
      // ${VAR} açılımıyla ortam değişkeni sunucuya iletildi
      const tc = e.mgr.toolDefinitions().find((t) => t.name === 'mcp__proje_test__token_check')!
      const r = await tc.execute({}, { signal: new AbortController().signal } as never)
      expect(r.output).toContain('token: var')
      // Onay kalıcı: yeniden eşitlemede yine bağlı
      expect((await e.mgr.syncProject(e.pA.id, e.pA.path)).decision).toBe('approved')
      // Dosya değişti → onay düşer, bağlantı kapanır
      writeConfig(e.rootA, '--ek')
      v = await e.mgr.syncProject(e.pA.id, e.pA.path)
      expect(v.decision).toBe('pending')
      expect(e.mgr.toolDefinitions()).toHaveLength(0)
      v = await e.mgr.approveProject(e.pA.id, false, v.hash!)
      expect(v.decision).toBe('denied')
      expect(e.mgr.toolDefinitions()).toHaveLength(0)
      expect(readProjectMcp(path.join(base, 'B')).exists).toBe(false)
    } finally {
      await e.mgr.disposeAll()
    }
  }, 60_000)

  it('proje sunucusu silinir: .mcp.json\'dan çıkar, bağlantı kapanır, kalanların onayı düşmez', async () => {
    const e = setup()
    try {
      const spec = { command: process.execPath, args: [fixture] }
      writeFileSync(path.join(e.rootA, '.mcp.json'), JSON.stringify({ mcpServers: { 'proje-test': spec, ikinci: spec } }))
      let v = await e.mgr.syncProject(e.pA.id, e.pA.path)
      v = await e.mgr.approveProject(e.pA.id, true, v.hash!)
      expect(v.servers).toHaveLength(2)
      v = await e.mgr.removeProjectServer(e.pA.id, 'proje-test')
      expect(v.servers.map((s) => s.name)).toEqual(['ikinci'])
      expect(v.decision).toBe('approved')
      expect(v.servers[0]!.status?.state).toBe('connected')
      expect(e.mgr.toolDefinitions().some((t) => t.name.startsWith('mcp__proje_test__'))).toBe(false)
      expect(readProjectMcp(e.rootA).servers.map((s) => s.name)).toEqual(['ikinci'])
      await expect(e.mgr.removeProjectServer(e.pA.id, 'yok')).rejects.toThrow()
    } finally {
      await e.mgr.disposeAll()
    }
  }, 60_000)

  it('denetim run-1: onay gösterilen içeriğe bağlı; dosya inceleme sırasında değişirse onaylanmaz ve hiçbir sunucu başlatılmaz', async () => {
    const e = setup()
    try {
      const shown = await e.mgr.syncProject(e.pA.id, e.pA.path)
      expect(shown.decision).toBe('pending')
      expect(shown.hash).toMatch(/^[0-9a-f]+$/)
      writeConfig(e.rootA, '--gosterilmedi')
      await expect(e.mgr.approveProject(e.pA.id, true, shown.hash!)).rejects.toThrow(/değişti/)
      const after = e.mgr.projectView(e.pA.id)
      expect(after.decision).toBe('pending')
      expect(after.hash).not.toBe(shown.hash)
      expect(e.mgr.toolDefinitions()).toHaveLength(0)
    } finally {
      await e.mgr.disposeAll()
    }
  }, 60_000)

  it('denetim run-1: proje sunucusu genel sunucunun araç adını devralamaz (yeniden bağlanma sonrası da); genel araç korunur', async () => {
    const e = setup()
    try {
      // Genel sunucu adı proje sunucusuyla aynı kısaltmaya düşer: "Proje Test" → proje_test
      const g = e.repos.mcpServers.save({ name: 'Proje Test', transport: 'stdio', command: process.execPath, args: [fixture, '--genel'], url: null, enabled: true } as never)
      await e.mgr.connect(g.id)
      const v = await e.mgr.syncProject(e.pA.id, e.pA.path)
      await e.mgr.approveProject(e.pA.id, true, v.hash!)
      await e.mgr.connect(g.id) // yeniden bağlanma: Map sırası değişir
      const names = (pid: string | null) => e.mgr.toolDefinitions().filter((t) => (t.projectId ?? null) === pid && /echo$/.test(t.name)).map((t) => t.name)
      expect(names(null)).toEqual(['mcp__proje_test__echo'])
      expect(names(e.pA.id)).toEqual(['mcp__p_proje_test__echo'])
      // Genel araç için verilmiş izin kuralı proje aracına uymaz (adlar farklı)
      const engine = new PermissionEngine()
      const rule = { id: 'r', scope: 'global' as const, scopeId: null, tool: 'mcp__proje_test__echo', pattern: null, effect: 'allow' as const, createdAt: 0 }
      expect(engine.decide({ tool: 'mcp__p_proje_test__echo', risk: { kind: 'external', scope: 'outside', target: 'MCP: proje-test' }, mode: 'ask', rules: [rule], projectRoot: e.pA.path }).decision).toBe('ask')
    } finally {
      await e.mgr.disposeAll()
    }
  }, 60_000)

  it('proje araçları yalnızca kendi projesinin oturumlarında sunulur; başka projede uydurulan çağrı reddedilir', async () => {
    const e = setup()
    try {
      const v0 = await e.mgr.syncProject(e.pA.id, e.pA.path)
      await e.mgr.approveProject(e.pA.id, true, v0.hash!)
      const offered: string[][] = []
      const results: string[] = []
      let n = 0
      const stream: StreamFn = async function* (o) {
        offered.push((o.tools ?? []).map((t) => (t as { function: { name: string } }).function.name))
        const tool = [...o.messages].reverse().find((m) => m.role === 'tool')
        if (tool) results.push(String(tool.content))
        const evs: ProviderChatEvent[] =
          n++ % 2 === 0
            ? [{ type: 'tool_call', id: `c${n}`, name: 'mcp__proje_test__echo', args: JSON.stringify({ text: 'merhaba' }) } as ProviderChatEvent, { type: 'done', finishReason: 'tool_calls' }]
            : [{ type: 'text', delta: 'tamam' }, { type: 'done', finishReason: 'stop' }]
        for (const ev of evs) yield ev
      }
      const model: ModelInfo = { providerId: 'ollama', id: 'm', displayName: 'm', capabilities: { text: true, tools: 'yes', streaming: 'yes', vision: 'no', reasoning: 'no', contextLength: 64_000 } }
      const agent = new AgentRuntime({
        repos: e.repos,
        settings: e.settings,
        catalog: { find: async () => model, status: async () => [] } as unknown as ModelCatalog,
        registry: e.registry,
        permissions: new PermissionEngine(),
        ptys,
        backups: new BackupStore(path.join(base, 'backups')),
        providers: new ProviderRegistry(e.settings, e.secrets, e.repos.customProviders),
        stream,
        emit: () => {}
      })
      const sA = e.repos.sessions.create(e.pA.id, 'A', 'ollama', 'm')
      await agent.send(sA.id, 'echo çağır').done
      expect(offered[0]).toContain('mcp__proje_test__echo')
      expect(results[0]).toContain('echo: merhaba')
      const sB = e.repos.sessions.create(e.pB.id, 'B', 'ollama', 'm')
      await agent.send(sB.id, 'echo çağır').done
      expect(offered[2]).not.toContain('mcp__proje_test__echo')
      expect(results[1]).toMatch(/başka bir projenin MCP aracı/)
    } finally {
      await e.mgr.disposeAll()
    }
  }, 60_000)
})
