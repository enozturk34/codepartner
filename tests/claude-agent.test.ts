// Aşama 9.2: Claude Agent arka ucu (resmi Claude Code CLI, yalnızca Anthropic API anahtarı).
// Sahte CLI (tests/fixtures/fake-claude.mjs) resmi stream-json biçimini taklit eder. Gerçek CLI yalnızca
// algılama/sürüm/giriş durumu için çağrılır; gerçek görev API anahtarı gerektirir (bu makinede NOT TESTED).
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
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
import {
  buildClaudeArgs,
  buildClaudeEnv,
  claudeCliStatus,
  findClaudeCli,
  openOfficialLogin,
  parseClaudeLine,
  permissionArgs,
  SUBSCRIPTION_DISABLED_REASON,
  type ExecFn
} from '../src/main/providers/claude-agent'
import type { ModelCatalog } from '../src/main/providers/catalog'
import type { ProviderChatEvent } from '../src/main/providers/openai-compatible'
import type { ModelInfo } from '../src/shared/types'

const FAKE = path.resolve(import.meta.dirname, 'fixtures', 'fake-claude.mjs')
const KEY = 'sk-ant-api03-test-0123456789abcdef'
const cipher: Cipher = { isEncryptionAvailable: () => true, encryptString: (s) => Buffer.from(s).reverse(), decryptString: (b) => Buffer.from(b).reverse().toString() }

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

describe('CLI algılama ve giriş durumu', () => {
  it('sürüm ve giriş durumu ayrıştırılır; auth çıktısındaki token benzeri alanlar alınmaz', async () => {
    const exec: ExecFn = async (file, args) => {
      if (file === 'where.exe') return { stdout: `${process.execPath}\r\n`, stderr: '', code: 0 }
      if (args[0] === '--version') return { stdout: '2.1.291 (Claude Code)\n', stderr: '', code: 0 }
      return { stdout: JSON.stringify({ loggedIn: true, authMethod: 'api_key', apiProvider: 'firstParty', oauthAccessToken: 'GIZLI' }), stderr: '', code: 0 }
    }
    const st = await claudeCliStatus(exec)
    expect(st).toEqual({ installed: true, path: process.execPath, version: '2.1.291', auth: { loggedIn: true, authMethod: 'api_key', apiProvider: 'firstParty' } })
    expect(JSON.stringify(st)).not.toContain('GIZLI')
    const none: ExecFn = async () => ({ stdout: '', stderr: 'bulunamadı', code: 1 })
    if (process.platform === 'win32' && !existsSync(path.join(os.homedir(), '.local', 'bin', 'claude.exe'))) expect(await findClaudeCli(none)).toBeNull()
  })

  it.skipIf(process.platform !== 'win32')('gerçek CLI (kuruluysa): kurulum, sürüm ve giriş durumu okunur', async () => {
    const st = await claudeCliStatus()
    if (!st.installed) return
    expect(st.version).toMatch(/^\d+\.\d+\.\d+$/)
    expect(typeof st.auth?.loggedIn).toBe('boolean')
  })

  it('resmi giriş akışı ayrı konsolda `claude auth login --console` ile açılır (CodePartner çıktıyı okumaz)', () => {
    const calls: Array<{ cmd: string; args: string[]; opts: Record<string, unknown> }> = []
    const spawner = ((cmd: string, args: string[], opts: Record<string, unknown>) => {
      calls.push({ cmd, args, opts })
      return { unref: () => {} }
    }) as unknown as typeof import('node:child_process').spawn
    openOfficialLogin('C:\\x\\claude.exe', spawner)
    expect(calls[0]!.cmd).toBe('cmd.exe')
    expect(calls[0]!.args.slice(-3)).toEqual(['auth', 'login', '--console'])
    expect(calls[0]!.opts.stdio).toBe('ignore')
  })
})

describe('Komut satırı ve ortam (yalnızca resmi dokümandaki bayraklar)', () => {
  it('headless stream-json bayrakları, izin eşlemesi; Bash ve bypass asla yok', () => {
    const a = buildClaudeArgs({ prompt: 'görev', role: 'code', mode: 'auto', model: 'sonnet', maxTurns: 5, maxBudgetUsd: 0.5, version: '2.1.291' })
    expect(a.slice(0, 3)).toEqual(['--bare', '-p', 'görev'])
    for (const f of ['--output-format', 'stream-json', '--verbose', '--include-partial-messages', '--no-session-persistence', '--permission-prompts', '--max-turns', '--model', '--max-budget-usd']) expect(a).toContain(f)
    expect(a[a.indexOf('--permission-mode') + 1]).toBe('acceptEdits')
    expect(a[a.indexOf('--tools') + 1]).toBe('Read,Grep,Glob,Edit,Write')
    for (const role of ['research', 'code', 'test', 'review'] as const) {
      for (const mode of ['ask', 'auto', 'bypass'] as const) {
        const p = permissionArgs(role, mode).args.join(' ')
        expect(p).not.toMatch(/Bash|bypassPermissions|dangerously/)
        if (mode === 'ask' || role !== 'code') expect(p).toBe('--permission-mode dontAsk --tools Read,Grep,Glob')
      }
    }
    // Eski CLI sürümünde --permission-prompts verilmez
    expect(buildClaudeArgs({ prompt: 'x', role: 'research', mode: 'ask', version: '2.1.100' })).not.toContain('--permission-prompts')
  })

  it('ortamda yalnızca API anahtarı aktarılır; OAuth/abonelik değişkenleri temizlenir', () => {
    const env = buildClaudeEnv({ PATH: 'p', CLAUDE_CODE_OAUTH_TOKEN: 'oauth', ANTHROPIC_AUTH_TOKEN: 'tok', ANTHROPIC_BASE_URL: 'http://evil', CLAUDE_CONFIG_DIR: 'x' }, KEY)
    expect(env).toEqual({ PATH: 'p', ANTHROPIC_API_KEY: KEY })
    expect(SUBSCRIPTION_DISABLED_REASON).toContain('API anahtarı')
  })

  it('stream-json satırları ayrıştırılır (init, metin, araç, sonuç ve kullanım)', () => {
    expect(parseClaudeLine('{"type":"system","subtype":"init","session_id":"s","model":"m","tools":["Read"]}')).toEqual([{ type: 'init', sessionId: 's', model: 'm', tools: ['Read'] }])
    expect(parseClaudeLine('{"type":"stream_event","event":{"delta":{"type":"text_delta","text":"a"}}}')).toEqual([{ type: 'text', delta: 'a', partial: true }])
    // Alt ajan mesajları (parent_tool_use_id) metin olarak ana çıktıya karışmaz; araç olayları ebeveyn kimliğiyle gelir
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
    for (const f of files) {
      const t = readFileSync(f, 'utf8')
      expect(t, f).not.toMatch(/\.credentials\.json|oauthAccessToken|claudeAiOauth|CLAUDE_CODE_OAUTH_TOKEN\s*[:=]/)
    }
  })
})

describe('Alt ajan arka ucu olarak Claude Agent (sahte CLI)', () => {
  function setup(o: { key?: string | null; ack?: boolean; mode?: 'ask' | 'auto' | 'bypass'; role?: 'code' | 'research' } = {}) {
    const root = path.join(base, 'proj')
    mkdirSync(root, { recursive: true })
    writeFileSync(path.join(root, 'README.md'), '# demo\n')
    const { db } = openDatabase(':memory:')
    const repos: Repos = createRepos(db)
    const settings = new SettingsService(repos.kv)
    const role = o.role ?? 'code'
    settings.update({ permissions: { defaultMode: o.mode ?? 'auto' }, claudeAgent: { backends: { research: 'native', code: 'native', test: 'native', review: 'native', [role]: 'claude-agent' }, dataAck: o.ack ?? true, model: 'sonnet' } })
    let n = 0
    const stream: StreamFn = async function* () {
      n++
      const evs: ProviderChatEvent[] =
        n === 1
          ? [{ type: 'tool_call', id: 'sp1', name: 'spawn_subagent', args: JSON.stringify({ role, task: 'README dosyasını incele ve özetle' }) }, { type: 'done', finishReason: 'tool_calls' }]
          : [{ type: 'text', delta: 'Ana ajan bitti.' }, { type: 'done', finishReason: 'stop' }]
      for (const e of evs) yield e
    }
    const model: ModelInfo = { providerId: 'ollama', id: 'gemma', displayName: 'gemma', capabilities: { text: true, tools: 'yes', streaming: 'yes', vision: 'no', reasoning: 'no', contextLength: 8000 } }
    const agent = new AgentRuntime({
      repos,
      settings,
      catalog: { find: async () => model, status: async () => [] } as unknown as ModelCatalog,
      registry: createDefaultRegistry(),
      permissions: new PermissionEngine(),
      ptys,
      backups: new BackupStore(path.join(base, 'b')),
      providers: new ProviderRegistry(settings, new SecretStore(db, cipher), repos.customProviders),
      stream,
      emit: () => {},
      claude: {
        status: async () => ({ installed: true, path: process.execPath, version: '2.1.291', auth: null }),
        apiKey: () => (o.key === undefined ? KEY : o.key),
        command: { command: process.execPath, prefixArgs: [FAKE] }
      }
    })
    const p = repos.projects.upsert('proj', root)
    const s = repos.sessions.create(p.id, 's', 'ollama', 'gemma')
    const log = path.join(base, 'fake.json')
    process.env.FAKE_CLAUDE_LOG = log
    return { repos, agent, sessionId: s.id, root, log }
  }

  it('görev gönderilir, olaylar izlenir, sonuç ana ajana aktarılır; kullanım ayrıştırılır (API, tahmini maliyet)', async () => {
    process.env.CLAUDE_CODE_OAUTH_TOKEN = 'ebeveyn-oauth'
    try {
      const e = setup({ mode: 'ask' })
      await e.agent.send(e.sessionId, 'README hakkında kod ajanı çalıştır').done
      const list = e.repos.agents.list({ rootSessionId: e.sessionId })
      const sub = list.find((a) => a.role === 'code')!
      expect(sub).toMatchObject({ backend: 'claude-agent', providerId: 'anthropic', modelId: 'claude-sonnet-x', status: 'completed', name: 'Kod ajanı (Claude Agent)', filesRead: ['README.md'], steps: 2, toolCalls: 1 })
      expect(list.find((a) => a.role === 'main')!.status).toBe('completed')
      const types = e.repos.agentEvents.list(sub.id).map((x) => x.type)
      for (const t of ['AgentStarted', 'PlanningStarted', 'ToolCallStarted', 'FileRead', 'ToolCallCompleted', 'UsageRecorded', 'AgentCompleted']) expect(types).toContain(t)
      // Sonuç ana ajana araç çıktısı olarak döner
      const toolOut = e.repos.toolCalls.listBySession(e.sessionId).find((t) => t.tool === 'spawn_subagent')!.output!
      expect(toolOut).toContain('Özet: README bir demo projesi.')
      // Kullanım: Anthropic usage → toplam giriş = input + cache read + cache write; maliyet CLI tahmini
      const [u] = e.repos.usage.listByAgent(sub.id)
      expect(u).toMatchObject({ providerId: 'anthropic', modelId: 'claude-sonnet-x', backend: 'claude-agent', locality: 'cloud', inputTokens: 600, outputTokens: 50, cachedTokens: 300, cacheWriteTokens: 200, costUsd: 0.0123, costSource: 'estimated', usageSource: 'provider', providerRequestId: 'sess-1' })
      // CLI'a giden: yalnızca API anahtarı (hash eşleşir), OAuth değişkenleri aktarılmaz, Ask modunda salt okunur araçlar
      const log = JSON.parse(readFileSync(e.log, 'utf8')) as { args: string[]; cwd: string; keyHash: string; hasOauthEnv: boolean; hasAuthToken: boolean }
      expect(log.keyHash).toBe(createHash('sha256').update(KEY).digest('hex'))
      expect(log.hasOauthEnv).toBe(false)
      expect(log.hasAuthToken).toBe(false)
      expect(realpathSync.native(log.cwd)).toBe(e.root)
      expect(log.args[log.args.indexOf('--tools') + 1]).toBe('Read,Grep,Glob')
      expect(log.args).toContain('--bare')
      expect(log.args[log.args.indexOf('--model') + 1]).toBe('sonnet')
      // Komut satırında anahtar yok
      expect(log.args.join(' ')).not.toContain(KEY)
    } finally {
      delete process.env.CLAUDE_CODE_OAUTH_TOKEN
    }
  })

  it('API anahtarı yoksa CLI başlatılmaz (abonelik oturumuna düşülmez)', async () => {
    const e = setup({ key: null })
    await e.agent.send(e.sessionId, 'anahtarsız deneme').done
    const sub = e.repos.agents.list({ rootSessionId: e.sessionId }).find((a) => a.role === 'code')!
    expect(sub.status).toBe('failed')
    expect(sub.error).toContain('Anthropic API anahtarı')
    expect(existsSync(e.log)).toBe(false)
  })

  it('bulut veri paylaşımı onayı yoksa çalıştırılmaz (yerel oturumdan buluta izinsiz geçiş yok)', async () => {
    const e = setup({ ack: false })
    await e.agent.send(e.sessionId, 'onaysız deneme').done
    const sub = e.repos.agents.list({ rootSessionId: e.sessionId }).find((a) => a.role === 'code')!
    expect(sub.status).toBe('failed')
    expect(sub.error).toContain('onay')
    expect(existsSync(e.log)).toBe(false)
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
