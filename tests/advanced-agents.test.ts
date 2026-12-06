// Aşama 7: alt ajanlar, dosya kilitleri, proje hafızası, ilgili dosya seçimi, bağlam sıkıştırma, MCP.
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, readFileSync, realpathSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { openDatabase, type Db } from '../src/main/persistence/db'
import { createRepos, type Repos } from '../src/main/persistence/repositories'
import { SettingsService } from '../src/main/settings'
import { SecretStore, type Cipher } from '../src/main/security/secrets'
import { ProviderRegistry } from '../src/main/providers/registry'
import { AgentRuntime, type StreamFn } from '../src/main/agent/runtime'
import { createDefaultRegistry, type ToolRegistry } from '../src/main/tools/registry'
import { PermissionEngine } from '../src/main/permissions/permission-engine'
import { PtyManager } from '../src/main/terminal/pty-manager'
import { BackupStore } from '../src/main/changes/revert'
import { ProjectFiles } from '../src/main/tools/project-files'
import { findRelevantFiles, keywords } from '../src/main/agent/retrieval'
import { FileLockManager } from '../src/main/agent/locks'
import { McpManager } from '../src/main/mcp/manager'
import type { ModelCatalog } from '../src/main/providers/catalog'
import type { ChatMessageIn, ProviderChatEvent } from '../src/main/providers/openai-compatible'
import type { ChatStreamEvent, ModelInfo, ToolCallView } from '../src/shared/types'

type Turn = (h: ChatMessageIn[]) => ProviderChatEvent[] | Promise<ProviderChatEvent[]>
let seq = 0
const call = (name: string, args: unknown): ProviderChatEvent[] => [
  { type: 'tool_call', id: `c${++seq}`, name, args: JSON.stringify(args) },
  { type: 'done', finishReason: 'tool_calls' }
]
const calls = (...cs: Array<[string, unknown]>): ProviderChatEvent[] => [
  ...cs.map(([name, args]) => ({ type: 'tool_call', id: `c${++seq}`, name, args: JSON.stringify(args) }) as ProviderChatEvent),
  { type: 'done', finishReason: 'tool_calls' }
]
const say = (t: string): ProviderChatEvent[] => [{ type: 'text', delta: t }, { type: 'done', finishReason: 'stop' }]
const sys = (h: ChatMessageIn[]): string => (typeof h[0]?.content === 'string' ? h[0].content : '')
const lastTool = (h: ChatMessageIn[]): string => {
  const m = [...h].reverse().find((x) => x.role === 'tool')
  return m && typeof m.content === 'string' ? m.content : ''
}

const cipher: Cipher = { isEncryptionAvailable: () => true, encryptString: (s) => Buffer.from(s).reverse(), decryptString: (b) => Buffer.from(b).reverse().toString() }
const model: ModelInfo = { providerId: 'ollama', id: 'm', displayName: 'm', capabilities: { text: true, tools: 'yes', streaming: 'yes', vision: 'no', reasoning: 'no', contextLength: 8000 } }

/** Sistem promptuna göre senaryo seçen akış: ana ajan ve her rol ayrı sayaçla */
function router(scripts: Record<string, Turn[]>, seen: Array<{ who: string; messages: ChatMessageIn[]; tools?: unknown[] }>): StreamFn {
  const idx: Record<string, number> = {}
  return async function* (o) {
    const s = sys(o.messages)
    const role = /^Sen CodePartner'ın (araştırma|kod|test|inceleme) ajanısın/.exec(s)?.[1]
    const who = s.startsWith('Sen bir konuşma özetleyicisisin')
      ? 'summary'
      : role === 'araştırma'
        ? 'research'
        : role === 'inceleme'
          ? 'review'
          : role === 'kod'
            ? 'code'
            : role === 'test'
              ? 'test'
              : 'main'
    seen.push({ who, messages: structuredClone(o.messages), tools: o.tools })
    const list = scripts[who] ?? [() => say('-')]
    const i = (idx[who] = (idx[who] ?? -1) + 1)
    const evs = await list[Math.min(i, list.length - 1)]!(o.messages)
    for (const e of evs) yield e
  }
}

interface Env {
  root: string
  db: Db
  repos: Repos
  settings: SettingsService
  agent: AgentRuntime
  registry: ToolRegistry
  sessionId: string
  events: ChatStreamEvent[]
  approvals: ToolCallView[]
  seen: Array<{ who: string; messages: ChatMessageIn[]; tools?: unknown[] }>
  dispose(): void
}

let base: string
beforeEach(() => {
  base = realpathSync.native(mkdtempSync(path.join(os.tmpdir(), 'cp-adv-')))
})
afterEach(() => rmSync(base, { recursive: true, force: true }))

function setup(scripts: Record<string, Turn[]>, opts: { mode?: 'ask' | 'auto' | 'bypass'; agent?: Record<string, unknown>; registry?: ToolRegistry } = {}): Env {
  const root = path.join(base, 'proj')
  mkdirSync(path.join(root, 'src'), { recursive: true })
  writeFileSync(path.join(root, 'src', 'payment-service.ts'), 'export function charge(amount: number) {\n  // TODO: negatif tutar kontrolü\n  return amount\n}\n')
  writeFileSync(path.join(root, 'src', 'util.ts'), 'export const x = 1\n')
  const db = openDatabase(':memory:').db
  const repos = createRepos(db)
  const settings = new SettingsService(repos.kv)
  settings.update({ permissions: { defaultMode: opts.mode ?? 'bypass' }, agent: { autoCompactRatio: 0, ...opts.agent } })
  const events: ChatStreamEvent[] = []
  const approvals: ToolCallView[] = []
  const seen: Env['seen'] = []
  const ptys = new PtyManager({ onData: () => {}, onExit: () => {} })
  const registry = opts.registry ?? createDefaultRegistry()
  const agent: AgentRuntime = new AgentRuntime({
    repos,
    settings,
    catalog: { find: async () => model, status: async () => [] } as unknown as ModelCatalog,
    registry,
    permissions: new PermissionEngine(),
    ptys,
    backups: new BackupStore(path.join(base, 'backups')),
    providers: new ProviderRegistry(settings, new SecretStore(db, cipher), repos.customProviders),
    stream: router(scripts, seen),
    emit: (e) => {
      events.push(e)
      if (e.type === 'tool' && e.toolCall.status === 'pending_approval') {
        approvals.push(e.toolCall)
        setTimeout(() => agent.approve(e.toolCall.id, 'allow'), 5)
      }
    }
  })
  const p = repos.projects.upsert('proj', root)
  const s = repos.sessions.create(p.id, 'Yeni sohbet', 'ollama', 'm')
  return { root, db, repos, settings, agent, registry, sessionId: s.id, events, approvals, seen, dispose: () => ptys.disposeAll() }
}

const toolMsgs = (e: Env, sid = e.sessionId) => e.repos.messages.list(sid).filter((m) => m.role === 'tool')

describe('alt ajanlar', () => {
  it('ana ajan araştırma alt ajanı başlatır; alt ajan yalnızca kendi araçlarını görür ve rapor döner', async () => {
    const e = setup({
      main: [() => call('spawn_subagent', { role: 'research', task: 'payment-service.ts içindeki charge fonksiyonunu incele ve eksikleri raporla', files: ['src/payment-service.ts'] }), () => say('Alt ajan raporuna göre negatif tutar kontrolü eksik.')],
      research: [() => call('read_file', { path: 'src/payment-service.ts' }), () => call('edit_file', { path: 'src/util.ts', old_string: '1', new_string: '2' }), () => say('Özet: charge negatif tutarı kontrol etmiyor (src/payment-service.ts:2).')]
    })
    await e.agent.send(e.sessionId, 'ödeme servisini incelet').done
    const research = e.seen.filter((s) => s.who === 'research')
    // Rol araç kısıtı: araştırma ajanı yazma/terminal araçlarını görmez
    const names = (research[0]!.tools as Array<{ function: { name: string } }>).map((t) => t.function.name)
    expect(names).toContain('read_file')
    expect(names).not.toContain('edit_file')
    expect(names).not.toContain('run_command')
    expect(names).not.toContain('spawn_subagent')
    // Görev, alt ajanın ilk kullanıcı mesajı olarak verildi
    expect(research[0]!.messages.some((m) => m.role === 'user' && String(m.content).includes('İlgili dosyalar: src/payment-service.ts'))).toBe(true)
    // Rol dışı araç çağrısı reddedildi ve dosya değişmedi
    expect(readFileSync(path.join(e.root, 'src', 'util.ts'), 'utf8')).toContain('x = 1')
    // Ana ajan raporu araç sonucu olarak aldı
    const report = toolMsgs(e)[0]!
    expect(report.content).toMatch(/Araştırma ajanı raporu — 3 adım/)
    expect(report.content).toContain('negatif tutarı kontrol etmiyor')
    // Alt ajan oturumu ayrı tutuldu ve kenar çubuğunda listelenmez
    const spawnView = e.events.find((x) => x.type === 'tool' && x.toolCall.name === 'spawn_subagent' && x.toolCall.childSessionId)
    const childId = spawnView && spawnView.type === 'tool' ? spawnView.toolCall.childSessionId! : ''
    expect(e.repos.sessions.get(childId)).toMatchObject({ parentId: e.sessionId, agentRole: 'research' })
    expect(e.repos.sessions.listByProject(e.repos.projects.list()[0]!.id).map((s) => s.id)).toEqual([e.sessionId])
    expect(e.repos.messages.list(childId).filter((m) => m.role === 'tool')).toHaveLength(2)
    // Alt ajanın araç çağrıları ana oturumda, üst çağrıya bağlı kaydedildi (arayüz ve geri yükleme için)
    const rec = e.repos.toolCalls.listBySession(e.sessionId)
    const child = rec.filter((r) => r.parentId)
    expect(child.map((r) => [r.tool, r.status, r.agentRole])).toEqual([
      ['read_file', 'done', 'research'],
      ['edit_file', 'denied', 'research']
    ])
    expect(e.events.some((x) => x.type === 'tool' && x.toolCall.parentToolCallId && x.toolCall.agentRole === 'research')).toBe(true)
    e.dispose()
  })

  it('dosya yazmayan alt ajanlar aynı adımda paralel çalışır', async () => {
    const timeline: string[] = []
    const slow = (who: string, text: string): Turn => async () => {
      timeline.push(`${who}:başla`)
      await new Promise((r) => setTimeout(r, 150))
      timeline.push(`${who}:bitir`)
      return say(text)
    }
    const e = setup({
      main: [() => calls(['spawn_subagent', { role: 'research', task: 'mimariyi incele ve özetle lütfen' }], ['spawn_subagent', { role: 'review', task: 'son değişiklikleri incele ve raporla' }]), () => say('İkisi de tamam.')],
      research: [slow('research', 'mimari raporu')],
      review: [slow('review', 'inceleme raporu')]
    })
    await e.agent.send(e.sessionId, 'paralel').done
    // İkisi de, biri bitmeden başladı
    expect(timeline.slice(0, 2).sort()).toEqual(['research:başla', 'review:başla'])
    const outs = toolMsgs(e).map((m) => m.content)
    expect(outs[0]).toContain('mimari raporu')
    expect(outs[1]).toContain('inceleme raporu')
    e.dispose()
  })

  it('kod alt ajanı değişiklik yapar; ana oturumun değişiklik günlüğüne ve geri alma listesine girer', async () => {
    const e = setup({
      main: [() => call('spawn_subagent', { role: 'code', task: 'util.ts içindeki x değerini 2 yap ve doğrula' }), () => say('Bitti.')],
      code: [() => call('edit_file', { path: 'src/util.ts', old_string: 'x = 1', new_string: 'x = 2' }), () => say('Değişiklik yapıldı.')]
    })
    await e.agent.send(e.sessionId, 'kod ajanı').done
    expect(readFileSync(path.join(e.root, 'src', 'util.ts'), 'utf8')).toContain('x = 2')
    expect(e.repos.fileChanges.listBySession(e.sessionId).map((c) => c.path)).toEqual(['src/util.ts'])
    expect(toolMsgs(e)[0]!.content).toMatch(/değişen dosyalar: src\/util\.ts/)
    e.dispose()
  })

  it('aynı dosyayı başka bir ajan düzenliyorsa çakışma hatası verir', async () => {
    const e = setup({ main: [() => call('edit_file', { path: 'src/util.ts', old_string: 'x = 1', new_string: 'x = 3' }), () => say('-')] })
    // Başka bir görev (ör. başka oturumdaki kod ajanı) dosyayı kilitlemiş olsun
    const locks = (e.agent as unknown as { locks: FileLockManager }).locks
    locks.acquire(e.repos.projects.list()[0]!.id, [path.join(e.root, 'src', 'util.ts')], { id: 'baska', label: 'Kod ajanı (başka oturum)' })
    await e.agent.send(e.sessionId, 'düzenle').done
    expect(toolMsgs(e)[0]!.content).toMatch(/Çakışma: .*util\.ts şu anda Kod ajanı \(başka oturum\) tarafından/)
    expect(readFileSync(path.join(e.root, 'src', 'util.ts'), 'utf8')).toContain('x = 1')
    // Görev bitince kendi kilitleri bırakılır
    locks.releaseAll('baska')
    expect(locks.held(e.sessionId)).toBe(0)
    e.dispose()
  })

  it('alt ajan özelliği kapalıyken spawn_subagent modele sunulmaz', async () => {
    const e = setup({ main: [() => say('ok')] }, { agent: { subagents: false } })
    await e.agent.send(e.sessionId, 'x').done
    const names = (e.seen[0]!.tools as Array<{ function: { name: string } }>).map((t) => t.function.name)
    expect(names).not.toContain('spawn_subagent')
    e.dispose()
  })
})

describe('dosya kilitleri', () => {
  it('aynı sahip tekrar alabilir, farklı sahip çakışır, bırakınca serbest kalır', () => {
    const l = new FileLockManager()
    expect(l.acquire('p', ['C:\\a.ts'], { id: '1', label: 'A' })).toBeNull()
    expect(l.acquire('p', ['c:\\A.ts'], { id: '1', label: 'A' })).toBeNull()
    expect(l.acquire('p', ['C:\\a.ts', 'C:\\b.ts'], { id: '2', label: 'B' })).toMatchObject({ holder: { id: '1' } })
    expect(l.held('2')).toBe(0)
    l.releaseAll('1')
    expect(l.acquire('p', ['C:\\a.ts'], { id: '2', label: 'B' })).toBeNull()
  })
})

describe('proje hafızası ve ilgili dosyalar', () => {
  it('memory_save kalıcı bilgi kaydeder ve sonraki görevlerin sistem promptuna girer', async () => {
    const e = setup({ main: [() => call('memory_save', { content: 'Testler npm test ile çalıştırılır', kind: 'fact' }), () => say('Kaydettim.'), () => say('ok')] })
    await e.agent.send(e.sessionId, 'bunu hatırla').done
    expect(e.repos.memory.list(e.repos.projects.list()[0]!.id).map((m) => [m.kind, m.content, m.source])).toEqual([['fact', 'Testler npm test ile çalıştırılır', 'agent']])
    await e.agent.send(e.sessionId, 'yeni görev').done
    expect(sys(e.seen.at(-1)!.messages)).toMatch(/## Proje hafızası[\s\S]*Testler npm test ile çalıştırılır/)
    e.dispose()
  })

  it('isteğe göre ilgili dosyaları seçer ve güncel isteğe ekler (içerik değil, yol); sistem öneki sabit kalır (9.3)', async () => {
    const e = setup({ main: [() => say('ok')] })
    const files = new ProjectFiles(e.root)
    expect(keywords('Ödeme servisindeki charge fonksiyonunu düzelt')).toEqual(expect.arrayContaining(['charge']))
    const rel = await findRelevantFiles(files, 'payment servisindeki charge hatasını düzelt')
    expect(rel[0]!.path).toBe('src/payment-service.ts')
    await e.agent.send(e.sessionId, 'payment servisindeki charge hatasını düzelt').done
    const msgs = e.seen[0]!.messages
    const lastUser = [...msgs].reverse().find((m) => m.role === 'user')!
    expect(String(lastUser.content)).toMatch(/payment servisindeki charge hatasını düzelt[\s\S]*İsteğe göre ilgili olabilecek dosyalar[\s\S]*src\/payment-service\.ts/)
    expect(String(lastUser.content)).not.toContain('negatif tutar kontrolü')
    // Önbellek dostu: isteğe özgü dosya listesi sistem istemine girmez
    expect(sys(msgs)).not.toContain('İsteğe göre ilgili olabilecek dosyalar')
    // Kalıcı mesaj değişmez (bağlam yalnızca istek anında eklenir)
    expect(e.repos.messages.list(e.sessionId).find((m) => m.role === 'user')!.content).toBe('payment servisindeki charge hatasını düzelt')
    e.dispose()
  })
})

describe('bağlam sıkıştırma', () => {
  it('bütçe aşılınca eski turları LLM ile özetler; sonraki istekte eski mesajlar yerine özet gönderilir', async () => {
    const big = 'ayrıntı '.repeat(400)
    const e = setup(
      {
        main: [() => say(`yanıt ${big}`)],
        summary: [(h) => say(`ÖZET: kullanıcı sorular sordu${/KULLANICI: soru \d/.test(String(h[1]!.content)) ? ' (döküm alındı)' : ''}.`)]
      },
      { agent: { autoCompactRatio: 0.5 } }
    )
    for (let i = 0; i < 6; i++) await e.agent.send(e.sessionId, `soru ${i} ${big}`).done
    const all = e.repos.messages.list(e.sessionId)
    const summaries = all.filter((m) => m.role === 'system' && m.meta?.summary)
    expect(summaries.length).toBeGreaterThanOrEqual(1)
    expect(summaries[0]!.content).toBe('ÖZET: kullanıcı sorular sordu (döküm alındı).')
    expect(summaries[0]!.meta!.summary!.messageCount).toBeGreaterThanOrEqual(6)
    const lastMain = e.seen.filter((s) => s.who === 'main').at(-1)!.messages
    // 2.1: özet sistem istemine değil konuşmanın başına konur (sistem istemi önbellek öneki olarak sabit kalır)
    expect(sys(lastMain)).not.toContain('Önceki konuşmanın özeti')
    const firstUser = lastMain.find((m) => m.role === 'user')!
    expect(String(firstUser.content)).toContain('Önceki konuşmanın özeti')
    expect(String(firstUser.content)).toContain('ÖZET: kullanıcı sorular sordu')
    expect(lastMain.some((m) => m.role === 'user' && String(m.content).includes('soru 0 '))).toBe(false)
    expect(lastMain.some((m) => m.role === 'user' && String(m.content).includes('soru 5 '))).toBe(true)
    // Oturum özeti hafızada (yalnızca bu oturuma bağlı) saklandı
    expect(e.repos.memory.list(e.repos.projects.list()[0]!.id, ['summary'])[0]!.sessionId).toBe(e.sessionId)
    e.dispose()
  })

  it('elle sıkıştırma: yeterli geçmiş yoksa özetlemez', async () => {
    const e = setup({ main: [() => say('ok')] })
    await e.agent.send(e.sessionId, 'tek soru').done
    expect(await e.agent.compactNow(e.sessionId)).toBeNull()
    e.dispose()
  })
})

describe('MCP', () => {
  const fixture = path.resolve(__dirname, 'fixtures', 'mcp-server.mjs')

  async function withMcp(fn: (m: McpManager, e: Env) => Promise<void>, mode: 'ask' | 'bypass', scripts: Record<string, Turn[]>): Promise<void> {
    const registry = createDefaultRegistry()
    const e = setup(scripts, { mode, registry })
    const secrets = new SecretStore(e.db, cipher)
    const mgr = new McpManager(e.repos.mcpServers, secrets)
    registry.setDynamicSource(() => mgr.toolDefinitions())
    const s = e.repos.mcpServers.save({ name: 'CP Test', transport: 'stdio', command: process.execPath, args: [fixture], url: null, enabled: true })
    mgr.updateSecrets(s.id, { CP_TOKEN: 'gizli-deger' })
    try {
      const st = await mgr.connect(s.id)
      expect(st.state).toBe('connected')
      await fn(mgr, e)
    } finally {
      await mgr.disposeAll()
      e.dispose()
    }
  }

  it('sunucuya bağlanır, araçları listeler ve ajan araçlarına kaydeder', async () => {
    await withMcp(
      async (mgr, e) => {
        const st = mgr.status()[0]!
        expect(st).toMatchObject({ name: 'CP Test', state: 'connected', serverVersion: '1.2.3' })
        expect(st.tools.map((t) => t.qualifiedName).sort()).toEqual(['mcp__cp_test__add', 'mcp__cp_test__echo', 'mcp__cp_test__inject', 'mcp__cp_test__token_check'])
        expect(mgr.secretKeys(st.id)).toEqual(['CP_TOKEN'])
        // Gizli değer şifreli saklandı
        const raw = (e.db.prepare('SELECT cipher FROM secrets WHERE name LIKE ?').get('mcp:%') as { cipher: string }).cipher
        expect(Buffer.from(raw, 'base64').toString()).not.toContain('gizli-deger')
        const spec = e.registry.toOpenAI().find((t) => t.function.name === 'mcp__cp_test__add')!
        expect(spec.function.parameters).toMatchObject({ type: 'object', properties: { a: { type: 'number' }, b: { type: 'number' } } })
      },
      'bypass',
      { main: [() => say('-')] }
    )
  }, 60_000)

  it('ajan MCP araçlarını çağırır: şema doğrulaması, güvenilmeyen çıktı etiketi, ortam değişkeni', async () => {
    await withMcp(
      async (_m, e) => {
        await e.agent.send(e.sessionId, 'mcp').done
        const outs = toolMsgs(e).map((m) => m.content)
        expect(outs[0]).toMatch(/güvenilmeyen veri[\s\S]*echo: merhaba/)
        expect(outs[1]).toMatch(/Geçersiz parametreler.*a/)
        expect(outs[2]).toMatch(/\n5$/)
        expect(outs[3]).toContain('token: var')
        expect(outs[4]).toMatch(/güvenilmeyen veri[\s\S]*format C:/)
        // İzinleri atla modunda MCP araçları onaysız çalışır
        expect(e.approvals).toHaveLength(0)
      },
      'bypass',
      {
        main: [
          () => call('mcp__cp_test__echo', { text: 'merhaba' }),
          () => call('mcp__cp_test__add', { a: 'iki', b: 3 }),
          () => call('mcp__cp_test__add', { a: 2, b: 3 }),
          () => call('mcp__cp_test__token_check', {}),
          () => call('mcp__cp_test__inject', {}),
          () => say('bitti')
        ]
      }
    )
  }, 60_000)

  it('Onay iste modunda MCP aracı (sunucu "salt okunur" dese bile) onaysız çalışmaz', async () => {
    await withMcp(
      async (_m, e) => {
        await e.agent.send(e.sessionId, 'mcp').done
        expect(e.approvals.map((a) => a.name)).toEqual(['mcp__cp_test__inject'])
        expect(e.approvals[0]!.reason).toMatch(/dış araç \(MCP\)/)
      },
      'ask',
      { main: [() => call('mcp__cp_test__inject', {}), () => say('-')] }
    )
  }, 60_000)

  it('bağlanamayan sunucu hata durumunu ve nedenini gösterir', async () => {
    const e = setup({ main: [() => say('-')] })
    const mgr = new McpManager(e.repos.mcpServers, new SecretStore(e.db, cipher))
    const s = e.repos.mcpServers.save({ name: 'Bozuk', transport: 'stdio', command: process.execPath, args: ['-e', 'console.error("başlatma hatası"); process.exit(3)'], url: null, enabled: true })
    const st = await mgr.connect(s.id)
    expect(st.state).toBe('error')
    expect(st.error).toBeTruthy()
    expect(mgr.toolDefinitions()).toHaveLength(0)
    await mgr.disposeAll()
    e.dispose()
  }, 60_000)
})
