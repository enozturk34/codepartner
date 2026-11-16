// ask_user aracı: soru kartı yanıtı bekler, yanıt modele araç sonucu olarak gider; iptalde serbest kalır; alt ajan soramaz.
// MOCK: betiklenmiş model (ağ yok), gerçek AgentRuntime + SQLite.
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, realpathSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { openDatabase } from '../src/main/persistence/db'
import { createRepos } from '../src/main/persistence/repositories'
import { SettingsService } from '../src/main/settings'
import { SecretStore, type Cipher } from '../src/main/security/secrets'
import { ProviderRegistry } from '../src/main/providers/registry'
import { AgentRuntime, type StreamFn } from '../src/main/agent/runtime'
import { createDefaultRegistry, askUser } from '../src/main/tools/registry'
import { PermissionEngine } from '../src/main/permissions/permission-engine'
import { PtyManager } from '../src/main/terminal/pty-manager'
import { BackupStore } from '../src/main/changes/revert'
import type { ModelCatalog } from '../src/main/providers/catalog'
import type { ProviderChatEvent } from '../src/main/providers/openai-compatible'
import type { ChatStreamEvent, ModelInfo, ProviderStatus } from '../src/shared/types'
import type { ToolContext } from '../src/main/tools/types'

const cipher: Cipher = { isEncryptionAvailable: () => true, encryptString: (s) => Buffer.from(s).reverse(), decryptString: (b) => Buffer.from(b).reverse().toString() }
const ASK = { question: 'Hangi yaklaşım?', options: [{ label: 'Hızlı' }, { label: 'Kapsamlı', recommended: true }] }
const local: ModelInfo = { providerId: 'ollama', id: 'm', displayName: 'm', capabilities: { text: true, tools: 'yes', streaming: 'yes', vision: 'no', reasoning: 'no', contextLength: 64_000 } }

let base: string
let ptys: PtyManager
beforeEach(() => {
  base = realpathSync.native(mkdtempSync(path.join(os.tmpdir(), 'cp-ask-')))
  ptys = new PtyManager({ onData: () => {}, onExit: () => {} })
})
afterEach(() => {
  ptys.disposeAll()
  rmSync(base, { recursive: true, force: true })
})

function setup() {
  const root = path.join(base, 'proj')
  mkdirSync(root, { recursive: true })
  writeFileSync(path.join(root, 'README.md'), '# demo\n')
  const db = openDatabase(':memory:').db
  const repos = createRepos(db)
  const settings = new SettingsService(repos.kv)
  settings.update({ permissions: { defaultMode: 'auto' } })
  const seen: Array<Array<{ role: string; content: unknown }>> = []
  let n = 0
  const stream: StreamFn = async function* (o) {
    seen.push(structuredClone(o.messages) as never)
    const evs: ProviderChatEvent[] =
      n++ === 0
        ? [{ type: 'tool_call', id: 'call_ask_1', name: 'ask_user', args: JSON.stringify(ASK) } as ProviderChatEvent, { type: 'done', finishReason: 'tool_calls' }]
        : [{ type: 'text', delta: 'Tamam.' }, { type: 'done', finishReason: 'stop' }]
    for (const e of evs) yield e
  }
  const statuses: ProviderStatus[] = [{ providerId: 'ollama', kind: 'ollama', name: 'Ollama', locality: 'local', enabled: true, baseUrl: 'http://localhost:11434', connected: true, models: [local], checkedAt: Date.now() }]
  const catalog = { find: async () => local, status: async () => statuses, openRouterCatalog: async () => [] } as unknown as ModelCatalog
  const events: ChatStreamEvent[] = []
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
    emit: (e) => events.push(e)
  })
  const p = repos.projects.upsert('proj', root)
  const s = repos.sessions.create(p.id, 'Yeni sohbet', 'ollama', 'm')
  return { agent, repos, sessionId: s.id, seen, events }
}

const until = async (fn: () => boolean, ms = 5000): Promise<void> => {
  const t0 = Date.now()
  while (!fn()) {
    if (Date.now() - t0 > ms) throw new Error('zaman aşımı')
    await new Promise((r) => setTimeout(r, 10))
  }
}

describe('ask_user — kullanıcıya seçenekli soru', () => {
  it('soru yanıt gelene kadar bekler; seçilen seçenek modele araç sonucu olarak gider', async () => {
    const e = setup()
    const r = e.agent.send(e.sessionId, 'bir şey yap')
    const toolEv = () => e.events.find((x): x is Extract<ChatStreamEvent, { type: 'tool' }> => x.type === 'tool' && x.toolCall.name === 'ask_user' && x.toolCall.status === 'running')
    await until(() => !!toolEv())
    await new Promise((res) => setTimeout(res, 50))
    // Yanıt gelmeden model yeniden çağrılmaz
    expect(e.seen).toHaveLength(1)
    expect(e.agent.answer('baska_cagri', 'x')).toBe(false)
    expect(e.agent.answer('call_ask_1', 'Kapsamlı')).toBe(true)
    await r.done
    expect(e.seen).toHaveLength(2)
    const toolMsg = e.seen[1]!.find((m) => m.role === 'tool')!
    expect(String(toolMsg.content)).toBe('Kullanıcı seçti: Kapsamlı')
    // İkinci yanıt kabul edilmez (soru kapandı)
    expect(e.agent.answer('call_ask_1', 'Hızlı')).toBe(false)
  })

  it('seçenek dışı serbest yanıt ayrıca belirtilir', async () => {
    const e = setup()
    const r = e.agent.send(e.sessionId, 'bir şey yap')
    await until(() => e.agent.answer('call_ask_1', 'Önce testleri yaz'))
    await r.done
    expect(String(e.seen[1]!.find((m) => m.role === 'tool')!.content)).toBe('Kullanıcının yanıtı (seçenek dışı): Önce testleri yaz')
  })

  it('görev iptal edilirse bekleyen soru serbest kalır, model yeniden çağrılmaz', async () => {
    const e = setup()
    const r = e.agent.send(e.sessionId, 'bir şey yap')
    await until(() => e.events.some((x) => x.type === 'tool' && x.toolCall.name === 'ask_user' && x.toolCall.status === 'running'))
    e.agent.cancel(r.requestId)
    await r.done
    expect(e.seen).toHaveLength(1)
    expect(e.agent.answer('call_ask_1', 'Hızlı')).toBe(false)
  })

  it('soru sorma bağlamı yoksa (alt ajan) araç hata döndürür ve beklemez; süre sınırı 24 saat', async () => {
    const res = await askUser.execute(ASK as never, { toolCallId: 'x', signal: new AbortController().signal } as unknown as ToolContext)
    expect(res.isError).toBe(true)
    expect(res.output).toMatch(/alt ajan/)
    expect(askUser.timeoutSec).toBe(24 * 3600)
    expect(askUser.schema.safeParse({ question: 'Soru?', options: [{ label: 'tek' }] }).success).toBe(false)
  })
})
