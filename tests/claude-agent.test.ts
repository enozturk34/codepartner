// Aşama 9.2 + 9.7: Claude Agent arka ucu — resmi Claude Code CLI, CodePartner MCP izin köprüsü, abonelik/API ayrımı.
// Sahte CLI (tests/fixtures/fake-claude.mjs) resmi stream-json biçimini taklit eder ve köprüyü gerçek MCP istemcisiyle
// çağırır. Gerçek CLI yalnızca algılama/sürüm/giriş durumu/imza için çağrılır; gerçek görev API anahtarı gerektirir.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, readFileSync, existsSync, realpathSync, readdirSync, statSync } from 'node:fs'
import { createHash } from 'node:crypto'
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
import { ClaudeToolBridge } from '../src/main/agent/claude-bridge'
import { agentDetail } from '../src/main/usage/summary'
import {
  bridgeMcpConfig,
  buildClaudeArgs,
  buildClaudeEnv,
  claudeCliStatus,
  findClaudeCli,
  openOfficialLogin,
  claudeLogout,
  parseClaudeLine,
  readSignature,
  subscriptionCompliance,
  SUBSCRIPTION_DISABLED_REASON,
  type ClaudeCliStatus,
  type ExecFn,
  claudeStdinMessage,
  claudeUsesStdin
} from '../src/main/providers/claude-agent'
import { ChatAttachmentStore } from '../src/main/attachments/chat-attachments'
import type { ModelCatalog } from '../src/main/providers/catalog'
import type { ChatStreamEvent, ModelInfo } from '../src/shared/types'
import type { ProviderChatEvent } from '../src/main/providers/openai-compatible'
import { claudeSubscriptionUsage, lastClaudeRateLimit } from '../src/main/usage/accounts'

const FAKE = path.resolve(import.meta.dirname, 'fixtures', 'fake-claude.mjs')
const KEY = 'sk-ant-api03-test-0123456789abcdef'
const cipher: Cipher = { isEncryptionAvailable: () => true, encryptString: (s) => Buffer.from(s).reverse(), decryptString: (b) => Buffer.from(b).reverse().toString() }
const sha = (t: string): string => createHash('sha256').update(t, 'utf8').digest('hex')

let base: string
let ptys: PtyManager
beforeEach(() => {
  base = realpathSync.native(mkdtempSync(path.join(os.tmpdir(), 'cp-claude-')))
  ptys = new PtyManager({ onData: () => {}, onExit: () => {} })
})
afterEach(() => {
  ptys.disposeAll()
  delete process.env.FAKE_CLAUDE_LOG
  delete process.env.FAKE_CLAUDE_MODE
  rmSync(base, { recursive: true, force: true })
})

describe('CLI algılama, giriş durumu ve imza', () => {
  it('sürüm ve giriş durumu ayrıştırılır; auth çıktısındaki token benzeri alanlar alınmaz', async () => {
    const exec: ExecFn = async (file, args) => {
      if (file === 'where.exe') return { stdout: `${process.execPath}\r\n`, stderr: '', code: 0 }
      if (args[0] === '--version') return { stdout: '2.1.291 (Claude Code)\n', stderr: '', code: 0 }
      if (args[0] === '--help') return { stdout: '  --effort <level>   Effort level for the current session\n', stderr: '', code: 0 }
      return { stdout: JSON.stringify({ loggedIn: true, authMethod: 'api_key', apiProvider: 'firstParty', oauthAccessToken: 'GIZLI' }), stderr: '', code: 0 }
    }
    const st = await claudeCliStatus(exec)
    expect(st).toEqual({ installed: true, path: process.execPath, version: '2.1.291', supportsEffort: true, auth: { loggedIn: true, authMethod: 'api_key', apiProvider: 'firstParty' } })
    expect(JSON.stringify(st)).not.toContain('GIZLI')
    const none: ExecFn = async () => ({ stdout: '', stderr: 'bulunamadı', code: 1 })
    if (process.platform === 'win32' && !existsSync(path.join(os.homedir(), '.local', 'bin', 'claude.exe'))) expect(await findClaudeCli(none)).toBeNull()
  })

  it('giriş durumu ANTHROPIC_*/CLAUDE_* değişkenleri temizlenmiş ortamla okunur (abonelik görevinin ortamıyla aynı)', async () => {
    const saved = { k: process.env.ANTHROPIC_API_KEY, t: process.env.CLAUDE_CODE_OAUTH_TOKEN }
    process.env.ANTHROPIC_API_KEY = 'sk-ant-ortam-anahtari'
    process.env.CLAUDE_CODE_OAUTH_TOKEN = 'ortam-token'
    let authEnv: NodeJS.ProcessEnv | undefined
    const exec: ExecFn = async (file, args, opts) => {
      if (file === 'where.exe') return { stdout: `${process.execPath}\r\n`, stderr: '', code: 0 }
      if (args[0] === '--version') return { stdout: '2.1.291 (Claude Code)\n', stderr: '', code: 0 }
      authEnv = opts.env
      // Gerçek CLI gibi: ortamda anahtar varsa api_key bildirir
      return { stdout: JSON.stringify({ loggedIn: true, authMethod: (opts.env ?? process.env).ANTHROPIC_API_KEY ? 'api_key' : 'claude.ai' }), stderr: '', code: 0 }
    }
    try {
      const st = await claudeCliStatus(exec)
      expect(authEnv).toBeDefined()
      expect(Object.keys(authEnv!).filter((k) => /^(ANTHROPIC_|CLAUDE_)/i.test(k))).toEqual([])
      expect(authEnv!.PATH ?? authEnv!.Path).toBeTruthy()
      expect(st.auth?.authMethod).toBe('claude.ai')
    } finally {
      if (saved.k === undefined) delete process.env.ANTHROPIC_API_KEY
      else process.env.ANTHROPIC_API_KEY = saved.k
      if (saved.t === undefined) delete process.env.CLAUDE_CODE_OAUTH_TOKEN
      else process.env.CLAUDE_CODE_OAUTH_TOKEN = saved.t
    }
  })

  it.skipIf(process.platform !== 'win32')('gerçek CLI (kuruluysa): kurulum, sürüm, giriş durumu ve Anthropic imzası okunur', async () => {
    const st = await claudeCliStatus()
    if (!st.installed) return
    expect(st.version).toMatch(/^\d+\.\d+\.\d+$/)
    expect(typeof st.auth?.loggedIn).toBe('boolean')
    const sig = await readSignature(st.path!)
    expect(sig.status).toBe('Valid')
    expect(sig.subject).toMatch(/Anthropic, PBC/)
  })

  it('resmi giriş akışı ayrı pencerede açılır: varsayılan abonelik (--claudeai), istenirse Console; çıktı okunmaz, ortam temizlenir', () => {
    const calls: Array<{ cmd: string; args: string[]; opts: Record<string, unknown> }> = []
    const spawner = ((cmd: string, args: string[], opts: Record<string, unknown>) => {
      calls.push({ cmd, args, opts })
      return { unref: () => {} }
    }) as unknown as typeof import('node:child_process').spawn
    const old = process.env.ANTHROPIC_API_KEY
    process.env.ANTHROPIC_API_KEY = 'sk-ant-ORTAMDAN'
    try {
      openOfficialLogin('claude.exe', undefined, spawner)
      openOfficialLogin('claude.exe', 'console', spawner)
    } finally {
      if (old === undefined) delete process.env.ANTHROPIC_API_KEY
      else process.env.ANTHROPIC_API_KEY = old
    }
    expect(calls[0]!.cmd).toBe('cmd.exe')
    expect(calls[0]!.args.slice(-3)).toEqual(['auth', 'login', '--claudeai'])
    expect(calls[1]!.args.slice(-3)).toEqual(['auth', 'login', '--console'])
    expect(calls[0]!.opts.stdio).toBe('ignore')
    expect((calls[0]!.opts.env as Record<string, string>).ANTHROPIC_API_KEY).toBeUndefined()
  })

  it('çıkış: `claude auth logout` temiz ortamla çalışır', async () => {
    const seen: Array<{ args: string[]; env?: NodeJS.ProcessEnv }> = []
    const ok = await claudeLogout('claude.exe', async (_f, args, o) => (seen.push({ args, env: o.env }), { stdout: '', stderr: '', code: 0 }))
    expect(ok).toBe(true)
    expect(seen[0]!.args).toEqual(['auth', 'logout'])
    expect(Object.keys(seen[0]!.env ?? {}).some((k) => /^ANTHROPIC_/.test(k))).toBe(false)
  })
})

describe('Komut satırı ve ortam (yalnızca resmi dokümandaki bayraklar)', () => {
  it('yerleşik araçlar kapalı, yalnızca köprü araçları izinli; proje ayarları ve kancalar devre dışı; bypass asla', () => {
    const a = buildClaudeArgs({ prompt: 'görev', mcpConfigPath: 'C:\\t\\mcp.json', auth: 'api_key', model: 'sonnet', maxTurns: 5, maxBudgetUsd: 0.5, version: '2.1.291' })
    expect(a.slice(0, 3)).toEqual(['--bare', '-p', 'görev'])
    for (const f of ['--output-format', 'stream-json', '--verbose', '--include-partial-messages', '--no-session-persistence', '--permission-prompts', '--max-turns', '--model', '--max-budget-usd', '--strict-mcp-config']) expect(a).toContain(f)
    expect(a[a.indexOf('--tools') + 1]).toBe('')
    expect(a[a.indexOf('--allowedTools') + 1]).toBe('mcp__codepartner__*')
    expect(a[a.indexOf('--permission-mode') + 1]).toBe('dontAsk')
    expect(a[a.indexOf('--setting-sources') + 1]).toBe('user')
    expect(JSON.parse(a[a.indexOf('--settings') + 1]!)).toEqual({ disableAllHooks: true })
    expect(a[a.indexOf('--mcp-config') + 1]).toBe('C:\\t\\mcp.json')
    expect(a.join(' ')).not.toMatch(/Bash|Edit|Write|bypassPermissions|dangerously|acceptEdits/)
    // Abonelik modunda --bare yok (bare OAuth girişini okumaz); diğer kısıtlar aynı
    const s = buildClaudeArgs({ prompt: 'g', mcpConfigPath: 'x', auth: 'subscription', version: '2.1.291' })
    expect(s).not.toContain('--bare')
    expect(s[s.indexOf('--tools') + 1]).toBe('')
    expect(s).toContain('--strict-mcp-config')
    expect(buildClaudeArgs({ prompt: 'x', mcpConfigPath: 'x', auth: 'api_key', version: '2.1.100' })).not.toContain('--permission-prompts')
  })

  it('köprü yapılandırması: yalnızca 127.0.0.1, belirteç başlıkta, uzun zaman aşımı (Ask onayı için)', () => {
    const c = JSON.parse(bridgeMcpConfig('http://127.0.0.1:5000/mcp', 'tok'))
    expect(c).toEqual({ mcpServers: { codepartner: { type: 'http', url: 'http://127.0.0.1:5000/mcp', headers: { Authorization: 'Bearer tok' }, timeout: 86_400_000 } } })
  })

  it('ortam: API modunda yalnızca anahtar; abonelikte hiçbir kimlik bilgisi; OAuth/base URL değişkenleri temizlenir', () => {
    const parent = { PATH: 'p', CLAUDE_CODE_OAUTH_TOKEN: 'oauth', ANTHROPIC_AUTH_TOKEN: 'tok', ANTHROPIC_BASE_URL: 'http://evil', CLAUDE_CONFIG_DIR: 'x' }
    expect(buildClaudeEnv(parent, KEY)).toEqual({ PATH: 'p', ANTHROPIC_API_KEY: KEY })
    expect(buildClaudeEnv(parent, null)).toEqual({ PATH: 'p' })
    expect(SUBSCRIPTION_DISABLED_REASON).toContain('API anahtarı')
  })

  it('stream-json satırları ayrıştırılır', () => {
    expect(parseClaudeLine('{"type":"system","subtype":"init","session_id":"s","model":"m","tools":["mcp__codepartner__read_file"]}')).toEqual([{ type: 'init', sessionId: 's', model: 'm', tools: ['mcp__codepartner__read_file'] }])
    expect(parseClaudeLine('{"type":"stream_event","event":{"delta":{"type":"text_delta","text":"a"}}}')).toEqual([{ type: 'text', delta: 'a', partial: true }])
    const sub = parseClaudeLine('{"type":"assistant","parent_tool_use_id":"tu9","message":{"content":[{"type":"text","text":"x"},{"type":"tool_use","id":"t2","name":"Read","input":{}}]}}')
    expect(sub).toEqual([{ type: 'tool_use', id: 't2', name: 'Read', input: {}, parentToolUseId: 'tu9' }])
    const r = parseClaudeLine(JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result: 'ok', total_cost_usd: 0.1, usage: { input_tokens: 1, output_tokens: 2, cache_read_input_tokens: 3, cache_creation_input_tokens: 4 } }))[0]
    expect(r).toMatchObject({ type: 'result', totalCostUsd: 0.1, usage: { input: 1, output: 2, cacheRead: 3, cacheWrite: 4 } })
    expect(parseClaudeLine('bozuk')).toEqual([])
  })

  it('CodePartner Claude OAuth kimlik bilgilerini okumaz (kaynak taraması)', () => {
    const files: string[] = []
    const walk = (d: string): void => {
      for (const f of readdirSync(d)) {
        const p = path.join(d, f)
        if (statSync(p).isDirectory()) walk(p)
        else if (/\.(ts|tsx|mjs|js)$/.test(f)) files.push(p)
      }
    }
    walk(path.resolve(import.meta.dirname, '..', 'src'))
    for (const f of files) expect(readFileSync(f, 'utf8'), f).not.toMatch(/\.credentials\.json|oauthAccessToken|claudeAiOauth|CLAUDE_CODE_OAUTH_TOKEN\s*[:=]/)
  })
})

describe('MCP köprüsünün kendi güvenliği', () => {
  it('belirteçsiz, yanlış belirteçli, tarayıcı (Origin) ve yabancı Host istekleri reddedilir', async () => {
    const bridge = new ClaudeToolBridge()
    const reg = await bridge.register({ tools: [], call: async () => ({ output: '', isError: false }) })
    try {
      const body = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} })
      const post = (h: Record<string, string>): Promise<Response> => fetch(reg.url, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...h }, body })
      expect((await post({})).status).toBe(401)
      expect((await post({ authorization: 'Bearer yanlis' })).status).toBe(401)
      expect((await post({ authorization: `Bearer ${reg.token}`, origin: 'http://evil.example' })).status).toBe(403)
      expect(reg.url.startsWith('http://127.0.0.1:')).toBe(true)
      const ok = await post({ authorization: `Bearer ${reg.token}` })
      expect(ok.status).toBe(200)
      reg.dispose()
      expect((await post({ authorization: `Bearer ${reg.token}` })).status).toBe(401)
    } finally {
      await bridge.stop()
    }
  })

  it('araç ekran görüntüsü döndürürse Claude\'a görsel (image) içerik olarak iletilir', async () => {
    const bridge = new ClaudeToolBridge()
    const reg = await bridge.register({
      tools: [{ name: 'browser_screenshot', description: 'x', inputSchema: { type: 'object', properties: {} } }],
      call: async () => ({ output: 'Ekran görüntüsü alındı.', isError: false, images: ['iVBORw0KGgo='] })
    })
    try {
      const r = await fetch(reg.url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: `Bearer ${reg.token}` },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'browser_screenshot', arguments: {} } })
      })
      const j = (await r.json()) as { result: { content: Array<{ type: string; text?: string; data?: string; mimeType?: string }> } }
      expect(j.result.content).toEqual([
        { type: 'text', text: 'Ekran görüntüsü alındı.' },
        { type: 'image', data: 'iVBORw0KGgo=', mimeType: 'image/png' }
      ])
    } finally {
      reg.dispose()
      await bridge.stop()
    }
  })
})

describe('Alt ajan arka ucu olarak Claude Agent — izin köprüsüyle (sahte CLI)', () => {
  function setup(o: { key?: string | null; ack?: boolean; mode?: 'ask' | 'auto' | 'bypass'; role?: 'code' | 'research'; auth?: 'api_key' | 'subscription'; cli?: Partial<ClaudeCliStatus>; sig?: { status: string; subject: string | null }; attest?: boolean; decide?: 'allow' | 'deny'; store?: ChatAttachmentStore } = {}) {
    const root = path.join(base, 'proj')
    mkdirSync(root, { recursive: true })
    writeFileSync(path.join(root, 'README.md'), '# demo\n')
    const { db } = openDatabase(':memory:')
    const repos: Repos = createRepos(db)
    const settings = new SettingsService(repos.kv)
    const role = o.role ?? 'code'
    settings.update({
      // Aşama 10.6: Claude Agent arka ucu yalnızca Intelligent modda kullanılır (Manual/Free'de engellenir)
      modes: { default: 'intelligent' },
      permissions: { defaultMode: o.mode ?? 'auto' },
      claudeAgent: {
        backends: { research: 'native', code: 'native', test: 'native', review: 'native', [role]: 'claude-agent' },
        dataAck: o.ack ?? true,
        model: 'sonnet',
        authMode: o.auth ?? 'api_key',
        subscriptionAttest: { commercialTerms: !!o.attest, ownAccount: !!o.attest, at: o.attest ? Date.now() : null }
      }
    })
    let n = 0
    const stream: StreamFn = async function* () {
      n++
      const evs: ProviderChatEvent[] =
        n === 1
          ? [{ type: 'tool_call', id: 'sp1', name: 'spawn_subagent', args: JSON.stringify({ role, task: 'README dosyasını incele ve not oluştur' }) }, { type: 'done', finishReason: 'tool_calls' }]
          : [{ type: 'text', delta: 'Ana ajan bitti.' }, { type: 'done', finishReason: 'stop' }]
      for (const e of evs) yield e
    }
    const model: ModelInfo = { providerId: 'ollama', id: 'gemma', displayName: 'gemma', capabilities: { text: true, tools: 'yes', streaming: 'yes', vision: 'no', reasoning: 'no', contextLength: 8000 } }
    const chat: ChatStreamEvent[] = []
    const holder: { agent?: AgentRuntime } = {}
    const agent = new AgentRuntime({
      repos,
      settings,
      ...(o.store ? { chatAttachments: o.store } : {}),
      catalog: { find: async () => model, status: async () => [] } as unknown as ModelCatalog,
      registry: createDefaultRegistry(),
      permissions: new PermissionEngine(),
      ptys,
      backups: new BackupStore(path.join(base, 'b')),
      providers: new ProviderRegistry(settings, new SecretStore(db, cipher), repos.customProviders),
      stream,
      emit: (e) => {
        chat.push(e)
        if (o.decide && e.type === 'tool' && e.toolCall.status === 'pending_approval') setTimeout(() => holder.agent!.approve(e.toolCall.id, o.decide!), 5)
      },
      claude: {
        status: async () => ({ installed: true, path: process.execPath, version: '2.1.291', auth: null, ...o.cli }),
        apiKey: () => (o.key === undefined ? KEY : o.key),
        command: { command: process.execPath, prefixArgs: [FAKE] },
        signature: async () => o.sig ?? { status: 'Valid', subject: 'CN="Anthropic, PBC", O="Anthropic, PBC"' }
      }
    })
    holder.agent = agent
    const p = repos.projects.upsert('proj', root)
    const s = repos.sessions.create(p.id, 's', 'ollama', 'gemma')
    const log = path.join(base, 'fake.json')
    process.env.FAKE_CLAUDE_LOG = log
    const readLog = () => JSON.parse(readFileSync(log, 'utf8')) as { stdin: string | null; args: string[]; cwd: string; keyHash: string | null; hasOauthEnv: boolean; hasAuthToken: boolean; tools: string[]; results?: Array<{ text: string; isError: boolean }>; mcpConfig: { mcpServers: Record<string, { url: string }> } }
    return { repos, agent, sessionId: s.id, root, log, readLog, chat }
  }

  it('okuma köprüden geçer: olaylar, sonuç aktarımı, kullanım (API, tahmini maliyet); CLI yerleşik araç görmez', async () => {
    process.env.CLAUDE_CODE_OAUTH_TOKEN = 'ebeveyn-oauth'
    try {
      const e = setup({ mode: 'ask' })
      await e.agent.send(e.sessionId, 'README hakkında kod ajanı çalıştır').done
      const list = e.repos.agents.list({ rootSessionId: e.sessionId })
      const sub = list.find((a) => a.role === 'code')!
      expect(sub).toMatchObject({ backend: 'claude-agent', providerId: 'anthropic', modelId: 'claude-sonnet-x', status: 'completed', name: 'Kod ajanı (Claude Agent)', filesRead: ['README.md'], toolCalls: 1 })
      expect(list.find((a) => a.role === 'main')!.status).toBe('completed')
      // Köprü araçları rolün araç kümesi (kod ajanı: okuma + yazma + run_command); bilgisayar kontrolü/alt ajan yok
      const log = e.readLog()
      expect(log.tools).toEqual(expect.arrayContaining(['read_file', 'edit_file', 'create_file', 'run_command']))
      expect(log.tools).not.toContain('spawn_subagent')
      expect(log.results![0]).toMatchObject({ isError: false })
      expect(log.results![0]!.text).toContain('# demo')
      // Araç çağrısı CodePartner denetim kaydında (izin motoru yolu) alt ajana bağlı
      const tc = e.repos.toolCalls.listByAgent(sub.id)
      expect(tc.map((t) => [t.tool, t.status])).toEqual([['read_file', 'done']])
      const types = e.repos.agentEvents.list(sub.id).map((x) => x.type)
      for (const t of ['AgentStarted', 'PlanningStarted', 'ToolCallStarted', 'FileRead', 'ToolCallCompleted', 'UsageRecorded', 'AgentCompleted']) expect(types).toContain(t)
      expect(e.repos.toolCalls.listBySession(e.sessionId).find((t) => t.tool === 'spawn_subagent')!.output!).toContain('Özet: README bir demo projesi.')
      const [u] = e.repos.usage.listByAgent(sub.id)
      expect(u).toMatchObject({ providerId: 'anthropic', backend: 'claude-agent', inputTokens: 600, outputTokens: 50, cachedTokens: 300, cacheWriteTokens: 200, costUsd: 0.0123, costSource: 'estimated' })
      // CLI'a giden: yalnızca API anahtarı; OAuth değişkenleri yok; yerleşik araçlar kapalı; köprü yalnızca yerel
      expect(log.keyHash).toBe(createHash('sha256').update(KEY).digest('hex'))
      expect(log.hasOauthEnv).toBe(false)
      expect(log.hasAuthToken).toBe(false)
      expect(realpathSync.native(log.cwd)).toBe(e.root)
      expect(log.args[log.args.indexOf('--tools') + 1]).toBe('')
      expect(log.mcpConfig.mcpServers.codepartner!.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/mcp$/)
      expect(log.args.join(' ')).not.toContain(KEY)
      // Geçici --mcp-config dosyası görev bitince silinir; köprü oturumu kapanır
      expect(existsSync(log.args[log.args.indexOf('--mcp-config') + 1]!)).toBe(false)
      expect(e.agent.bridge.activeSessions).toBe(0)
    } finally {
      delete process.env.CLAUDE_CODE_OAUTH_TOKEN
      await new Promise((r) => setTimeout(r, 10))
    }
  })

  it('Ask modu: Claude dosya yazmak/komut çalıştırmak isterse CodePartner onayı istenir; onayla yapılır ve günlüğe yazılır', async () => {
    process.env.FAKE_CLAUDE_MODE = 'write'
    const e = setup({ mode: 'ask', decide: 'allow' })
    await e.agent.send(e.sessionId, 'not oluştur').done
    const sub = e.repos.agents.list({ rootSessionId: e.sessionId, role: 'code' })[0]!
    expect(e.chat.filter((x) => x.type === 'tool' && x.toolCall.status === 'pending_approval').map((x) => (x as Extract<ChatStreamEvent, { type: 'tool' }>).toolCall.name)).toEqual(['create_file', 'run_command'])
    expect(readFileSync(path.join(e.root, 'NOTES.md'), 'utf8')).toBe('Claude köprü notu\n')
    // Değişiklik günlüğü: ajan, oturum, yol, önceki/yeni özet, zaman, işlem
    const d = agentDetail(e.repos, createDefaultRegistry(), sub.id, () => [], () => false)
    expect(d.fileChanges).toEqual([expect.objectContaining({ agentId: sub.id, sessionId: e.sessionId, path: 'NOTES.md', op: 'create', beforeHash: null, afterHash: sha('Claude köprü notu\n') })])
    expect(d.fileChanges[0]!.createdAt).toBeGreaterThan(0)
    // Komut günlüğü: komut, çalışma dizini, çıkış kodu, sonuç
    expect(d.commands).toEqual([expect.objectContaining({ agentId: sub.id, tool: 'run_command', command: 'node -e "console.log(4242)"', exitCode: 0, timedOut: false, cancelled: false })])
    expect(realpathSync.native(d.commands[0]!.cwd)).toBe(e.root)
    expect(d.commands[0]!.output).toContain('4242')
    expect(sub.filesChanged).toEqual(['NOTES.md'])
  })

  it('Ask modu: kullanıcı reddederse dosya yazılmaz; Claude reddi araç sonucu olarak alır', async () => {
    process.env.FAKE_CLAUDE_MODE = 'write'
    const e = setup({ mode: 'ask', decide: 'deny' })
    await e.agent.send(e.sessionId, 'not oluştur').done
    expect(existsSync(path.join(e.root, 'NOTES.md'))).toBe(false)
    const r = e.readLog().results!
    expect(r[1]).toMatchObject({ isError: true })
    expect(r[1]!.text).toMatch(/reddetti/)
    expect(e.repos.commands.list({ sessionId: e.sessionId })).toHaveLength(0)
  })

  it('Auto modu: proje içi yazma onaysız; korunan işlemler ve role kapalı araçlar backend tarafında engellenir', async () => {
    process.env.FAKE_CLAUDE_MODE = 'write'
    const e = setup({ mode: 'auto', decide: 'allow' })
    await e.agent.send(e.sessionId, 'not oluştur').done
    expect(existsSync(path.join(e.root, 'NOTES.md'))).toBe(true)
    // Auto: proje içi dosya oluşturma onaysız; güvenli listede olmayan komut yine CodePartner onayı ister
    expect(e.chat.filter((x) => x.type === 'tool' && x.toolCall.status === 'pending_approval').map((x) => (x as Extract<ChatStreamEvent, { type: 'tool' }>).toolCall.name)).toEqual(['run_command'])
    // Araştırma ajanı (salt okunur rol) silme aracını çağıramaz — köprü listesinde yok, çağrılırsa reddedilir
    process.env.FAKE_CLAUDE_MODE = 'forbidden'
    const r = setup({ mode: 'bypass', role: 'research' })
    await r.agent.send(r.sessionId, 'sil').done
    const log = r.readLog()
    expect(log.tools).not.toContain('delete_file')
    expect(log.results!.at(-1)).toMatchObject({ isError: true })
    expect(existsSync(path.join(r.root, 'README.md'))).toBe(true)
  }, 30_000)

  it('API anahtarı yoksa CLI başlatılmaz (abonelik oturumuna düşülmez)', async () => {
    const e = setup({ key: null })
    await e.agent.send(e.sessionId, 'anahtarsız deneme').done
    const sub = e.repos.agents.list({ rootSessionId: e.sessionId }).find((a) => a.role === 'code')!
    expect(sub.status).toBe('failed')
    expect(sub.error).toContain('Anthropic API anahtarı')
    expect(existsSync(e.log)).toBe(false)
  })

  it("Claude Code oturum modeli (model seçici): görev doğrudan CLI'da, seçilen takma ad --model olur, yanıt sohbete yazılır; Manual'da çalışır, Free'de CLI hiç başlatılmaz", async () => {
    const e = setup({ mode: 'auto' })
    const settings = (e.agent as unknown as { d: { settings: SettingsService } }).d.settings
    const pid = e.repos.sessions.get(e.sessionId).projectId!
    const s = e.repos.sessions.create(pid, 'claude', 'claude-agent', 'opus')
    await e.agent.send(s.id, 'README dosyasını oku').done
    const log = e.readLog()
    expect(log.args[log.args.indexOf('--model') + 1]).toBe('claude-opus-5-5')
    expect(log.tools).toEqual(expect.arrayContaining(['read_file', 'edit_file', 'run_command']))
    const last = e.repos.messages.list(s.id).filter((m) => m.role === 'assistant').at(-1)!
    expect(last.meta?.providerId).toBe('anthropic')
    expect(last.content).toContain('Özet')
    expect(e.repos.agents.list({ rootSessionId: s.id }).find((a) => a.role === 'main')!.status).toBe('completed')
    // Manual: seçilen model Claude Code ise yine CLI'da çalışır ('default' → ayardaki model)
    settings.update({ modes: { default: 'manual' } })
    rmSync(e.log, { force: true })
    const s2 = e.repos.sessions.create(pid, 'claude2', 'claude-agent', 'default')
    await e.agent.send(s2.id, 'README dosyasını oku').done
    const log2 = e.readLog()
    expect(log2.args[log2.args.indexOf('--model') + 1]).toBe('claude-sonnet-5-5')
    // Free: Claude ücretli kaynak → CLI başlatılmaz (uygun $0 model yoksa kontrollü durur)
    settings.update({ modes: { default: 'free' } })
    rmSync(e.log, { force: true })
    await e.agent.send(s2.id, 'README dosyasını oku').done
    expect(existsSync(e.log)).toBe(false)
  }, 30_000)

  it('1.0.14: hesap tam model kimliğini kabul etmezse bir kez takma adla yeniden denenir ve bu hatırlanır', async () => {
    const e = setup({ mode: 'auto' })
    const models = path.join(base, 'models.txt')
    process.env.FAKE_CLAUDE_MODE = 'reject-full'
    process.env.FAKE_CLAUDE_MODELS = models
    try {
      const pid = e.repos.sessions.get(e.sessionId).projectId!
      const s = e.repos.sessions.create(pid, 'claude-red', 'claude-agent', 'opus')
      await e.agent.send(s.id, 'README dosyasını oku').done
      const tried = (): string[] => readFileSync(models, 'utf8').trim().split(/\r?\n/)
      expect(tried()).toEqual(['claude-opus-5-5', 'opus'])
      expect(e.repos.agents.list({ rootSessionId: s.id }).find((a) => a.role === 'main')!.status).toBe('completed')
      // İkinci istekte reddedilen kimlik hiç denenmez
      rmSync(models, { force: true })
      await e.agent.send(s.id, 'README dosyasını yine oku').done
      expect(tried()).toEqual(['opus'])
    } finally {
      delete process.env.FAKE_CLAUDE_MODELS
    }
  }, 30_000)

  it("1.0.4: resim eki Claude Code'a stdin üzerinden image bloğu olarak gider (istem argümanda değil); uzun istem de stdin'den", async () => {
    const store = new ChatAttachmentStore(path.join(base, 'ekler'))
    const e = setup({ mode: 'auto', store })
    const pid = e.repos.sessions.get(e.sessionId).projectId!
    const s = e.repos.sessions.create(pid, 'claude-resim', 'claude-agent', 'opus')
    const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(32, 3)])
    const img = await store.add('kart.png', png)
    await e.agent.send(s.id, 'Resmi incele', { attachments: [img.id] }).done
    const log = e.readLog()
    expect(log.args).toEqual(expect.arrayContaining(['-p', '--input-format', 'stream-json']))
    expect(log.args.some((a) => a.includes('Resmi incele'))).toBe(false)
    const msg = JSON.parse(log.stdin!.trim()) as { type: string; message: { role: string; content: Array<{ type: string; text?: string; source?: { type: string; media_type: string; data: string } }> } }
    expect(msg.type).toBe('user')
    expect(msg.message.content[0]!.text).toMatch(/Resmi incele/)
    expect(msg.message.content[1]).toEqual({ type: 'image', source: { type: 'base64', media_type: 'image/png', data: png.toString('base64') } })
    // Görsel okunamadı uyarısı artık eklenmez
    expect(e.repos.messages.list(s.id).find((m) => m.role === 'user')!.content).not.toMatch(/iletilemiyor/)
    // Resimsiz kısa istem argüman olarak kalır (davranış değişmedi)
    expect(buildClaudeArgs({ prompt: 'kısa', mcpConfigPath: 'x', auth: 'api_key' })).toContain('kısa')
    // Uzun istem (ör. ekli belge) Windows komut satırı sınırına takılmadan stdin'den gider, kesilmez
    const long = 'x'.repeat(40_000)
    expect(claudeUsesStdin({ prompt: long })).toBe(true)
    expect(buildClaudeArgs({ prompt: long, mcpConfigPath: 'x', auth: 'api_key' }).some((a) => a.length > 30_000)).toBe(false)
    expect(JSON.parse(claudeStdinMessage({ prompt: long })).message.content[0].text.length).toBe(40_000)
  }, 30_000)

  it('1.0.7: efor — ana görev effort, CLI destekliyorsa --effort eklenir; default ise eklenmez; Kullanım paneli bağlam dökümü', async () => {
    const e = setup({ mode: 'auto', cli: { supportsEffort: true } })
    const settings = (e.agent as unknown as { d: { settings: SettingsService } }).d.settings
    expect(settings.get().claudeAgent.effort).toBe('default')
    expect((settings.get().claudeAgent as unknown as Record<string, unknown>).subagentEffort).toBeUndefined()
    settings.update({ modes: { default: 'manual' }, claudeAgent: { effort: 'high' } })
    const pid = e.repos.sessions.get(e.sessionId).projectId!
    const s = e.repos.sessions.create(pid, 'claude-effort', 'claude-agent', 'opus')
    await e.agent.send(s.id, 'README dosyasını oku').done
    const args = e.readLog().args
    expect(args[args.indexOf('--effort') + 1]).toBe('high')
    // Kullanım paneli: Claude CLI bağlam dökümü ve oturum toplamı (önbellek ayrı alanlarda)
    const u = e.agent.sessionUsage(s.id)
    expect(u.context?.backend).toBe('claude-agent')
    expect(u.context?.parts.map((p) => p.id)).toEqual(['claude-prompt', 'claude-system'])
    expect(u.context!.total).toBeGreaterThan(0)
    expect(u.totals.calls).toBeGreaterThan(0)
    expect(u.byModel.length).toBeGreaterThan(0)
    expect(u.byRole.some((r) => r.role === 'main')).toBe(true)
    // 'default' → bayrak yok
    settings.update({ claudeAgent: { effort: 'default' } })
    await e.agent.send(s.id, 'README dosyasını tekrar oku').done
    expect(e.readLog().args).not.toContain('--effort')
  }, 30_000)

  it('1.0.7: CLI --effort desteklemiyorsa ya da değer geçersizse bayrak eklenmez', () => {
    expect(buildClaudeArgs({ prompt: 'x', mcpConfigPath: 'm', auth: 'subscription', effort: 'high', supportsEffort: false })).not.toContain('--effort')
    const a = buildClaudeArgs({ prompt: 'x', mcpConfigPath: 'm', auth: 'subscription', effort: 'max', supportsEffort: true })
    expect(a[a.indexOf('--effort') + 1]).toBe('max')
    expect(buildClaudeArgs({ prompt: 'x', mcpConfigPath: 'm', auth: 'subscription', effort: 'yüksek; rm', supportsEffort: true })).not.toContain('--effort')
  })

  it("1.0.5: Intelligent + Orchestrator, Claude Opus seçili, basit iş → CLI'a Haiku verilir (gerekçe olay olarak); Manual'da Opus kalır", async () => {
    const e = setup({ mode: 'auto' })
    const settings = (e.agent as unknown as { d: { settings: SettingsService } }).d.settings
    settings.update({ modes: { default: 'intelligent' }, orchestrator: { enabled: true, planApproval: 'auto' } })
    const pid = e.repos.sessions.get(e.sessionId).projectId!
    const s = e.repos.sessions.create(pid, 'claude-intelligent', 'claude-agent', 'opus')
    await e.agent.send(s.id, 'README dosyasını oku').done
    const log = e.readLog()
    expect(log.args[log.args.indexOf('--model') + 1]).toBe('claude-haiku-5-5')
    const main = e.repos.agents.list({ rootSessionId: s.id }).find((a) => a.role === 'main')!
    // Ajan kaydı CLI'ın init olayında bildirdiği gerçek modeli gösterir (sahte CLI sabit ad bildirir)
    expect(main.modelId).toBe('claude-sonnet-x')
    const notes = e.repos.agentEvents.list(main.id).filter((x) => x.type === 'PlanNote').map((x) => JSON.stringify(x.data))
    expect(notes.some((n) => /İş basit: Claude Haiku/.test(n))).toBe(true)
    // Otomatik yönlendirici açıkken de Claude oturumu yerel modele çevrilmez; kademe yine Haiku seçer
    settings.update({ router: { mode: 'auto' } })
    // Bağlı bir yerel model (Gemma) var: eski yönlendirici bunu önerir
    const gemma = { providerId: 'ollama', id: 'gemma4:12b', displayName: 'gemma4:12b', capabilities: { text: true, tools: 'yes', streaming: 'yes', vision: 'yes', reasoning: 'no', contextLength: 128000 } }
    ;(e.agent as unknown as { d: { catalog: { status: () => Promise<unknown[]> } } }).d.catalog.status = async () => [
      { providerId: 'ollama', enabled: true, locality: 'local', connected: true, needsKey: false, models: [gemma] }
    ]
    rmSync(e.log, { force: true })
    const s3 = e.repos.sessions.create(pid, 'claude-auto-router', 'claude-agent', 'opus')
    await e.agent.send(s3.id, 'README dosyasını oku').done
    expect(e.repos.sessions.get(s3.id)).toMatchObject({ providerId: 'claude-agent', modelId: 'opus' })
    const log3 = e.readLog()
    expect(log3.args[log3.args.indexOf('--model') + 1]).toBe('claude-haiku-5-5')
    settings.update({ router: { mode: 'manual' } })
    // Manual: kademe değişmez, seçilen Opus kullanılır
    settings.update({ modes: { default: 'manual' } })
    rmSync(e.log, { force: true })
    const s2 = e.repos.sessions.create(pid, 'claude-manual', 'claude-agent', 'opus')
    await e.agent.send(s2.id, 'README dosyasını oku').done
    const log2 = e.readLog()
    expect(log2.args[log2.args.indexOf('--model') + 1]).toBe('claude-opus-5-5')
  }, 30_000)

  it('1.0.6: Claude seçiliyken çok görevli plan — Manual: görevler seçilen Claude ile CLI\'da çalışır ("Bilinmeyen sağlayıcı" yok); Intelligent: görevler Claude kademelerine dağıtılır', async () => {
    const e = setup({ mode: 'auto' })
    const settings = (e.agent as unknown as { d: { settings: SettingsService } }).d.settings
    const calls = path.join(base, `calls-${Date.now()}.jsonl`)
    const task = (id: string, agent: string, title: string, deps: string[] = [], priority = 'medium') => ({
      id, title, description: `${id} görevini yap: ${title}`, agent, dependsOn: deps, expectedOutput: `${id} çıktısı`, completionCriteria: `${id} tamam`, priority
    })
    process.env.FAKE_CLAUDE_PLAN = JSON.stringify({
      analysis: { taskType: 'complex_engineering', complexity: 'complex', requiredCapabilities: ['code_read', 'code_write'], expectedOutput: 'Site', privacy: 'cloud_allowed' },
      mode: 'delegate',
      summary: 'Taksi durağı sitesi',
      tasks: [task('T1', 'research', 'Durak bilgilerini derle', [], 'low'), task('T2', 'code', 'Siteyi kodla', ['T1'], 'high'), task('T3', 'review', 'README dosyasını gözden geçir', ['T2'], 'low')]
    })
    process.env.FAKE_CLAUDE_CALLS = calls
    const COMPLEX_SITE = 'Modern tek sayfalık bir taksi durağı web sitesi yap: slider, Google Maps, mobil uyumlu, WhatsApp ve telefon butonları, testler ve kod incelemesi.'
    const readCalls = (): Array<{ model: string | null; planner: boolean; prompt: string }> =>
      existsSync(calls) ? readFileSync(calls, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []
    const pid = e.repos.sessions.get(e.sessionId).projectId!
    try {
      // Manual + Claude Opus: plan görevleri de Opus ile Claude CLI'da
      settings.update({ modes: { default: 'manual' }, orchestrator: { enabled: true, planApproval: 'auto' } })
      const s = e.repos.sessions.create(pid, 'taksi-manual', 'claude-agent', 'opus')
      await e.agent.send(s.id, COMPLEX_SITE).done
      const o = e.agent.orchestrations(s.id)[0]!
      expect(o, 'plan oluşturulmalı').toBeTruthy()
      expect(o.tasks.map((t) => [t.id, t.status, t.error])).toEqual([
        ['T1', 'completed', null],
        ['T2', 'completed', null],
        ['T3', 'completed', null]
      ])
      const subs = e.repos.agents.list({ rootSessionId: s.id }).filter((a) => a.role !== 'main')
      expect(subs.every((a) => a.backend === 'claude-agent' && a.providerId === 'anthropic')).toBe(true)
      const m = readCalls()
      expect(m.length).toBeGreaterThanOrEqual(4) // plan + 3 görev (+ sentez)
      expect(m.every((c) => c.model === 'claude-opus-5-5')).toBe(true)
      // Intelligent + Claude Opus: plan en fazla Sonnet; görevler işin büyüklüğüne göre Haiku/Sonnet/Opus
      rmSync(calls, { force: true })
      settings.update({ modes: { default: 'intelligent' } })
      const s2 = e.repos.sessions.create(pid, 'taksi-intelligent', 'claude-agent', 'opus')
      await e.agent.send(s2.id, COMPLEX_SITE).done
      const o2 = e.agent.orchestrations(s2.id)[0]!
      expect(o2.tasks.map((t) => t.status)).toEqual(['completed', 'completed', 'completed'])
      const m2 = readCalls()
      expect(m2.find((c) => c.planner)!.model).toBe('claude-sonnet-5-5')
      const taskModel = (id: string): string | null => m2.find((c) => !c.planner && c.prompt.includes(`${id} görevini`))?.model ?? null
      expect(taskModel('T2')).toBe('claude-opus-5-5') // karmaşık işin yüksek öncelikli kod görevi: seçilen model
      expect(['claude-haiku-5-5', 'claude-sonnet-5-5']).toContain(taskModel('T1'))
      expect(['claude-haiku-5-5', 'claude-sonnet-5-5']).toContain(taskModel('T3'))
      expect(o2.tasks.find((t) => t.id === 'T1')!.routing?.rationale.join(' ')).toMatch(/Claude (Haiku|Sonnet) kullanıldı/)
      expect(e.repos.agents.list({ rootSessionId: s2.id }).filter((a) => a.role !== 'main').every((a) => a.backend === 'claude-agent')).toBe(true)
    } finally {
      delete process.env.FAKE_CLAUDE_PLAN
      delete process.env.FAKE_CLAUDE_CALLS
    }
  }, 60_000)

  it('bulut veri paylaşımı onayı yoksa çalıştırılmaz', async () => {
    const e = setup({ ack: false })
    await e.agent.send(e.sessionId, 'onaysız deneme').done
    const sub = e.repos.agents.list({ rootSessionId: e.sessionId }).find((a) => a.role === 'code')!
    expect(sub.status).toBe('failed')
    expect(sub.error).toContain('onay')
    expect(existsSync(e.log)).toBe(false)
  })

  it('1.0.9: bekçi — CLI yanıtsız kalırsa süreç durdurulur, açık "takıldı" hatası ve olay kaydı', async () => {
    process.env.FAKE_CLAUDE_MODE = 'hang'
    process.env.CODEPARTNER_CLAUDE_IDLE_MS = '1500'
    try {
      const e = setup({ role: 'research' })
      const settings = (e.agent as unknown as { d: { settings: SettingsService } }).d.settings
      expect(settings.get().claudeAgent.idleTimeoutMin).toBe(10)
      await e.agent.send(e.sessionId, 'uzun Claude görevi').done
      const sub = e.repos.agents.list({ rootSessionId: e.sessionId, role: 'research' })[0]!
      expect(sub.status).toBe('failed')
      expect(sub.error).toMatch(/hiçbir yanıt vermedi.*takıldığı için durduruldu/)
      const ev = e.repos.agentEvents.list(sub.id).map((x) => JSON.stringify(x.data))
      expect(ev.some((x) => /claude-watchdog/.test(x))).toBe(true)
      expect(e.agent.bridge.activeSessions).toBe(0)
    } finally {
      delete process.env.CODEPARTNER_CLAUDE_IDLE_MS
    }
  }, 30_000)

  it('1.0.9: ana sohbette Claude metni akar (stream) ve o anki iş etkinlik olarak görünür', async () => {
    const e = setup({ mode: 'auto' })
    const settings = (e.agent as unknown as { d: { settings: SettingsService } }).d.settings
    settings.update({ modes: { default: 'manual' } })
    const pid = e.repos.sessions.get(e.sessionId).projectId!
    const s = e.repos.sessions.create(pid, 'claude-stream', 'claude-agent', 'opus')
    await e.agent.send(s.id, 'README dosyasını oku').done
    const deltas = e.chat.filter((x) => x.type === 'text' && x.sessionId === s.id).map((x) => (x as { delta: string }).delta).join('')
    expect(deltas).toContain('README')
    expect(deltas).toContain('okundu.')
    const main = e.repos.agents.list({ rootSessionId: s.id }).find((a) => a.role === 'main')!
    const actions = e.repos.agentEvents.list(main.id).length
    expect(actions).toBeGreaterThan(0)
  }, 30_000)

  it('1.0.9: diğer modeller — canlılık göstergesi: bekleme süresi ve sınır, ilk veride "yazılıyor", sessizlikte uyarı', async () => {
    const e = setup()
    const rt = e.agent as unknown as {
      tracker: { update: (id: string, p: { currentAction?: string | null }) => void }
      callPulse: (h: { id: string }, o: { providerId: string; modelId: string; streaming: boolean; baseUrl: string; signal: AbortSignal }) => { chunk(k: string): void; stop(): void }
    }
    const seen: string[] = []
    rt.tracker.update = (_id, p) => {
      if (p.currentAction) seen.push(p.currentAction)
    }
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] })
    try {
      const pulse = rt.callPulse({ id: 'a1' }, { providerId: 'openrouter', modelId: 'm', streaming: true, baseUrl: 'http://127.0.0.1:9/v1', signal: new AbortController().signal })
      expect(seen.at(-1)).toBe('Model yanıtı bekleniyor')
      vi.advanceTimersByTime(20_000)
      expect(seen.at(-1)).toMatch(/^Model yanıtı bekleniyor · 20 sn \(sınır 2 dk\)$/)
      pulse.chunk('reasoning')
      expect(seen.at(-1)).toBe('Model düşünüyor…')
      pulse.chunk('text')
      expect(seen.at(-1)).toBe('Yanıt yazılıyor…')
      vi.advanceTimersByTime(25_000)
      expect(seen.at(-1)).toMatch(/^Model 25 sn'dir veri göndermiyor \(sınır 3 dk\)$/)
      pulse.stop()
      const n = seen.length
      vi.advanceTimersByTime(60_000)
      expect(seen.length).toBe(n)
      // Akışsız istek: tek parça yanıt ve 10 dk sınır
      const p2 = rt.callPulse({ id: 'a2' }, { providerId: 'custom', modelId: 'm', streaming: false, baseUrl: 'http://127.0.0.1:9/v1', signal: new AbortController().signal })
      vi.advanceTimersByTime(15_000)
      expect(seen.at(-1)).toMatch(/akışsız.*15 sn \(sınır 10 dk\)/)
      p2.stop()
    } finally {
      vi.useRealTimers()
    }
  })

  it('iptal: CLI süreci sonlandırılır, alt ajan Cancelled olur, ana ajan devam eder', async () => {
    process.env.FAKE_CLAUDE_MODE = 'hang'
    const e = setup({ role: 'research' })
    const { done } = e.agent.send(e.sessionId, 'uzun Claude görevi')
    let sub: { id: string } | undefined
    for (let i = 0; i < 300 && !(sub && existsSync(e.log)); i++) {
      await new Promise((r) => setTimeout(r, 20))
      sub = e.repos.agents.list({ rootSessionId: e.sessionId, role: 'research' })[0]
    }
    expect(e.agent.cancelAgent(sub!.id)).toBe(true)
    await done
    const list = e.repos.agents.list({ rootSessionId: e.sessionId })
    expect(list.find((a) => a.role === 'research')!.status).toBe('cancelled')
    expect(list.find((a) => a.role === 'main')!.status).toBe('completed')
    expect(e.repos.usage.listByAgent(sub!.id)[0]).toMatchObject({ status: 'cancelled', usageSource: 'unavailable', costSource: 'unavailable' })
    expect(e.agent.bridge.activeSessions).toBe(0)
  })

  it('CLI hata sonucu: alt ajan Failed, hata mesajı saklanır', async () => {
    process.env.FAKE_CLAUDE_MODE = 'error'
    const e = setup({ role: 'research' })
    await e.agent.send(e.sessionId, 'hatalı görev').done
    const sub = e.repos.agents.list({ rootSessionId: e.sessionId, role: 'research' })[0]!
    expect(sub.status).toBe('failed')
    expect(sub.error).toContain('Kimlik doğrulama başarısız')
  })
})

describe('Abonelik ve API ayrımı (legal-and-compliance uygunluk kontrolü)', () => {
  const cli = (auth: ClaudeCliStatus['auth']): ClaudeCliStatus => ({ installed: true, path: 'C:\\c.exe', version: '2.1.291', auth })
  const anthropic = { status: 'Valid', subject: 'CN="Anthropic, PBC", O="Anthropic, PBC", C=US' }

  it('tüm koşullar (imzalı resmi ikili, kullanıcının kendi resmi girişi, Ticari Koşullar ve bireysel kullanım beyanı) gerekir', () => {
    const ok = subscriptionCompliance({ cli: cli({ loggedIn: true, authMethod: 'claude.ai', apiProvider: 'firstParty' }), signature: anthropic, attest: { commercialTerms: true, ownAccount: true } })
    expect(ok.allowed).toBe(true)
    const noLogin = subscriptionCompliance({ cli: cli({ loggedIn: false, authMethod: 'none', apiProvider: null }), signature: anthropic, attest: { commercialTerms: true, ownAccount: true } })
    expect(noLogin.allowed).toBe(false)
    expect(noLogin.checks.find((c) => c.id === 'login')!.pass).toBe(false)
    // API anahtarıyla girilmiş CLI abonelik sayılmaz
    expect(subscriptionCompliance({ cli: cli({ loggedIn: true, authMethod: 'api_key', apiProvider: null }), signature: anthropic, attest: { commercialTerms: true, ownAccount: true } }).allowed).toBe(false)
    const unsigned = subscriptionCompliance({ cli: cli({ loggedIn: true, authMethod: 'claude.ai', apiProvider: null }), signature: { status: 'NotSigned', subject: null }, attest: { commercialTerms: true, ownAccount: true } })
    expect(unsigned.checks.find((c) => c.id === 'binary')!.pass).toBe(false)
    const forged = subscriptionCompliance({ cli: cli({ loggedIn: true, authMethod: 'claude.ai', apiProvider: null }), signature: { status: 'Valid', subject: 'CN=Evil, O=Evil' }, attest: { commercialTerms: true, ownAccount: true } })
    expect(forged.allowed).toBe(false)
    const noAttest = subscriptionCompliance({ cli: cli({ loggedIn: true, authMethod: 'claude.ai', apiProvider: null }), signature: anthropic, attest: { commercialTerms: false, ownAccount: true } })
    expect(noAttest.checks.find((c) => c.id === 'commercial')!.pass).toBe(false)
  })

  it('abonelik modu uygunluk geçmezse görev çalışmaz ve CLI başlatılmaz', async () => {
    const root = path.join(base, 'proj')
    mkdirSync(root, { recursive: true })
    writeFileSync(path.join(root, 'README.md'), '# demo\n')
    // setup'ı yeniden kullanmak için alt describe'daki yardımcıyı taklit eden kısa kurulum
    const { db } = openDatabase(':memory:')
    const repos = createRepos(db)
    const settings = new SettingsService(repos.kv)
    settings.update({ modes: { default: 'intelligent' }, claudeAgent: { backends: { research: 'claude-agent', code: 'native', test: 'native', review: 'native' }, dataAck: true, authMode: 'subscription' } })
    let n = 0
    const stream: StreamFn = async function* () {
      n++
      yield n === 1 ? { type: 'tool_call', id: 's1', name: 'spawn_subagent', args: JSON.stringify({ role: 'research', task: 'README dosyasını incele lütfen' }) } : { type: 'text', delta: 'ok' }
      yield { type: 'done', finishReason: n === 1 ? 'tool_calls' : 'stop' }
    }
    const log = path.join(base, 'fake.json')
    process.env.FAKE_CLAUDE_LOG = log
    const agent = new AgentRuntime({
      repos,
      settings,
      catalog: { find: async () => ({ providerId: 'ollama', id: 'gemma', displayName: 'gemma', capabilities: { text: true, tools: 'yes', streaming: 'yes', vision: 'no', reasoning: 'no', contextLength: 8000 } }), status: async () => [] } as unknown as ModelCatalog,
      registry: createDefaultRegistry(),
      permissions: new PermissionEngine(),
      ptys,
      backups: new BackupStore(path.join(base, 'b')),
      providers: new ProviderRegistry(settings, new SecretStore(db, cipher), repos.customProviders),
      stream,
      emit: () => {},
      claude: {
        status: async () => cli({ loggedIn: false, authMethod: 'none', apiProvider: null }),
        apiKey: () => KEY,
        command: { command: process.execPath, prefixArgs: [FAKE] },
        signature: async () => anthropic
      }
    })
    const p = repos.projects.upsert('proj', root)
    const s = repos.sessions.create(p.id, 's', 'ollama', 'gemma')
    await agent.send(s.id, 'abonelik denemesi').done
    const sub = repos.agents.list({ rootSessionId: s.id, role: 'research' })[0]!
    expect(sub.status).toBe('failed')
    expect(sub.error).toMatch(/uygunluk kontrolünden geçmedi/)
    expect(existsSync(log)).toBe(false)
  })

  it('uygunluk geçerse abonelik modu: --bare yok, API anahtarı verilmez, kullanım ayrı kaynakla (subscription, $0 API) kaydedilir', async () => {
    const root = path.join(base, 'proj2')
    mkdirSync(root, { recursive: true })
    writeFileSync(path.join(root, 'README.md'), '# demo\n')
    const { db } = openDatabase(':memory:')
    const repos = createRepos(db)
    const settings = new SettingsService(repos.kv)
    settings.update({
      modes: { default: 'intelligent' },
      claudeAgent: { backends: { research: 'claude-agent', code: 'native', test: 'native', review: 'native' }, dataAck: true, authMode: 'subscription', subscriptionAttest: { commercialTerms: true, ownAccount: true, at: Date.now() } }
    })
    let n = 0
    const stream: StreamFn = async function* () {
      n++
      yield n === 1 ? { type: 'tool_call', id: 's1', name: 'spawn_subagent', args: JSON.stringify({ role: 'research', task: 'README dosyasını incele lütfen' }) } : { type: 'text', delta: 'ok' }
      yield { type: 'done', finishReason: n === 1 ? 'tool_calls' : 'stop' }
    }
    const log = path.join(base, 'fake2.json')
    process.env.FAKE_CLAUDE_LOG = log
    const agent = new AgentRuntime({
      repos,
      settings,
      catalog: { find: async () => ({ providerId: 'ollama', id: 'gemma', displayName: 'gemma', capabilities: { text: true, tools: 'yes', streaming: 'yes', vision: 'no', reasoning: 'no', contextLength: 8000 } }), status: async () => [] } as unknown as ModelCatalog,
      registry: createDefaultRegistry(),
      permissions: new PermissionEngine(),
      ptys,
      backups: new BackupStore(path.join(base, 'b')),
      providers: new ProviderRegistry(settings, new SecretStore(db, cipher), repos.customProviders),
      stream,
      emit: () => {},
      claude: {
        status: async () => cli({ loggedIn: true, authMethod: 'claude.ai', apiProvider: 'firstParty' }),
        apiKey: () => KEY,
        command: { command: process.execPath, prefixArgs: [FAKE] },
        signature: async () => anthropic
      }
    })
    const p = repos.projects.upsert('proj2', root)
    const s = repos.sessions.create(p.id, 's', 'ollama', 'gemma')
    await agent.send(s.id, 'abonelik').done
    const sub = repos.agents.list({ rootSessionId: s.id, role: 'research' })[0]!
    expect(sub.status).toBe('completed')
    const l = JSON.parse(readFileSync(log, 'utf8')) as { args: string[]; keyHash: string | null }
    expect(l.args).not.toContain('--bare')
    expect(l.keyHash).toBeNull()
    expect(repos.usage.listByAgent(sub.id)[0]).toMatchObject({ backend: 'claude-subscription', costUsd: 0, costSource: 'subscription' })
    // Abonelik kotası CLI'ın rate_limit_event olayından kaydedilir (Hesap kullanımı paneli)
    const rl = lastClaudeRateLimit(repos)
    expect(rl).toMatchObject({ status: 'allowed', fiveHour: { utilization: 0.36 }, sevenDay: { utilization: 0.33 } })
    expect(rl!.fiveHour!.resetsAt!).toBeGreaterThan(Date.now())
    expect(claudeSubscriptionUsage(repos).lastFiveHours).toMatchObject({ runs: 1, inputTokens: 600, outputTokens: 50, cachedTokens: 300, cacheWriteTokens: 200 })
  })
})
