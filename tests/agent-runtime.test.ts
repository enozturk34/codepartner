import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtempSync, rmSync, readFileSync, existsSync, writeFileSync, realpathSync, mkdirSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { openDatabase } from '../src/main/persistence/db'
import { createRepos, type Repos } from '../src/main/persistence/repositories'
import { SettingsService } from '../src/main/settings'
import { AgentRuntime, type StreamFn } from '../src/main/agent/runtime'
import { createDefaultRegistry } from '../src/main/tools/registry'
import { PermissionEngine } from '../src/main/permissions/permission-engine'
import { PtyManager } from '../src/main/terminal/pty-manager'
import { BackupStore } from '../src/main/changes/revert'
import { ProviderRegistry } from '../src/main/providers/registry'
import { SecretStore, type Cipher } from '../src/main/security/secrets'

const plainCipher: Cipher = {
  isEncryptionAvailable: () => true,
  encryptString: (s) => Buffer.from(s).reverse(),
  decryptString: (b) => Buffer.from(b).reverse().toString()
}
import type { ModelCatalog } from '../src/main/providers/catalog'
import type { ChatMessageIn, ProviderChatEvent } from '../src/main/providers/openai-compatible'
import type { ApprovalDecision, ChatStreamEvent, ModelInfo, ToolCallView } from '../src/shared/types'

type Turn = (history: ChatMessageIn[], opts: { tools?: unknown[] }) => ProviderChatEvent[] | Error

let seq = 0
const say = (text: string): Turn => () => [
  { type: 'text', delta: text },
  { type: 'done', finishReason: 'stop' }
]
const use = (name: string, args: unknown, text = ''): Turn => () => [
  ...(text ? [{ type: 'text', delta: text } as ProviderChatEvent] : []),
  { type: 'tool_call', id: `c${++seq}`, name, args: typeof args === 'string' ? args : JSON.stringify(args) },
  { type: 'done', finishReason: 'tool_calls' }
]

function scripted(turns: Turn[]): { fn: StreamFn; calls: Array<{ messages: ChatMessageIn[]; tools?: unknown[] }> } {
  let i = 0
  const calls: Array<{ messages: ChatMessageIn[]; tools?: unknown[] }> = []
  const fn: StreamFn = async function* (opts) {
    calls.push({ messages: structuredClone(opts.messages), tools: opts.tools })
    const t = turns[Math.min(i++, turns.length - 1)]!
    const r = t(opts.messages, { tools: opts.tools })
    if (r instanceof Error) throw r
    for (const e of r) {
      if (opts.signal.aborted) return
      await new Promise((res) => setTimeout(res, 1))
      yield e
    }
  }
  return { fn, calls }
}

const gemma: ModelInfo = {
  providerId: 'ollama',
  id: 'gemma4:12b',
  displayName: 'gemma4:12b',
  capabilities: { text: true, tools: 'yes', streaming: 'yes', vision: 'yes', reasoning: 'no', contextLength: 131072 }
}

interface Env {
  root: string
  repos: Repos
  settings: SettingsService
  agent: AgentRuntime
  events: ChatStreamEvent[]
  sessionId: string
  calls: Array<{ messages: ChatMessageIn[]; tools?: unknown[] }>
  approvals: ToolCallView[]
}

let base: string
let ptys: PtyManager
beforeEach(() => {
  base = realpathSync.native(mkdtempSync(path.join(os.tmpdir(), 'cp-agent-')))
  ptys = new PtyManager({ onData: () => {}, onExit: () => {} })
})
afterEach(() => {
  ptys.disposeAll()
  rmSync(base, { recursive: true, force: true })
})

function setup(turns: Turn[], opts: { decide?: (v: ToolCallView) => ApprovalDecision | null; model?: ModelInfo | null; agent?: Record<string, unknown>; mode?: 'ask' | 'auto' | 'bypass' } = {}): Env {
  const root = path.join(base, 'proj')
  mkdirSync(path.join(root, 'src'), { recursive: true })
  writeFileSync(path.join(root, 'src', 'app.ts'), 'export const greet = (n: string) => `Merhaba ${n}`\n')
  writeFileSync(path.join(root, '.env'), 'SECRET=xyz')
  const { db } = openDatabase(':memory:')
  const repos = createRepos(db)
  const settings = new SettingsService(repos.kv)
  settings.update({ agent: { protocol: 'auto', ...opts.agent }, permissions: { defaultMode: opts.mode ?? 'ask' } })
  const events: ChatStreamEvent[] = []
  const approvals: ToolCallView[] = []
  const { fn, calls } = scripted(turns)
  const catalog = { find: async () => (opts.model === undefined ? gemma : opts.model), status: async () => [] } as unknown as ModelCatalog
  const agent: AgentRuntime = new AgentRuntime({
    repos,
    settings,
    catalog,
    registry: createDefaultRegistry(),
    permissions: new PermissionEngine(),
    ptys,
    backups: new BackupStore(path.join(base, 'backups')),
    providers: new ProviderRegistry(settings, new SecretStore(db, plainCipher), repos.customProviders),
    stream: fn,
    emit: (e) => {
      events.push(e)
      if (e.type === 'tool' && e.toolCall.status === 'pending_approval') {
        approvals.push(e.toolCall)
        const d = (opts.decide ?? (() => 'allow'))(e.toolCall)
        if (d) setTimeout(() => agent.approve(e.toolCall.id, d), 5)
      }
    }
  })
  const p = repos.projects.upsert('proj', root)
  const s = repos.sessions.create(p.id, 'Yeni sohbet', 'ollama', 'gemma4:12b')
  return { root, repos, settings, agent, events, sessionId: s.id, calls, approvals }
}

const toolMsgs = (e: Env) => e.repos.messages.list(e.sessionId).filter((m) => m.role === 'tool')
const lastAssistant = (e: Env) => e.repos.messages.list(e.sessionId).filter((m) => m.role === 'assistant').at(-1)!

describe('AgentRuntime', () => {
  it('dosya okur (onaysız), yeni dosya oluşturur (onaylı) ve raporlar — kabul testleri 3, 4', async () => {
    const e = setup([
      use('read_file', { path: 'src/app.ts' }, 'Önce dosyayı okuyorum.'),
      use('create_file', { path: 'src/util.ts', content: 'export const twice = (x: number) => x * 2\n' }),
      say('util.ts oluşturuldu.')
    ])
    await e.agent.send(e.sessionId, 'util.ts ekle').done
    expect(readFileSync(path.join(e.root, 'src', 'util.ts'), 'utf8')).toContain('twice')
    const tools = toolMsgs(e)
    expect(tools[0]!.content).toContain('Merhaba ${n}')
    expect(tools[0]!.meta?.isError).toBeFalsy()
    // Okuma onaysız, oluşturma onaylı
    expect(e.approvals.map((a) => a.name)).toEqual(['create_file'])
    expect(lastAssistant(e).content).toBe('util.ts oluşturuldu.')
    // Native tool calling: araç tanımları gönderildi ve sonuçlar tool rolüyle geri verildi
    expect(e.calls[0]!.tools?.length).toBeGreaterThan(20)
    expect(e.calls[1]!.messages.some((m) => m.role === 'tool' && m.content.includes('Merhaba'))).toBe(true)
    // Değişiklik günlüğü + diff
    const changes = e.repos.fileChanges.listBySession(e.sessionId)
    expect(changes).toMatchObject([{ path: 'src/util.ts', op: 'create', additions: 1 }])
    const doneTool = e.events.find((x) => x.type === 'tool' && x.toolCall.name === 'create_file' && x.toolCall.status === 'done')
    expect(doneTool && doneTool.type === 'tool' && doneTool.toolCall.diff).toContain('+export const twice')
    expect(e.events.at(-1)?.type).toBe('done')
  })

  it('var olan dosyayı düzenler ve diff kaydeder — kabul testleri 5, 6', async () => {
    const e = setup([use('edit_file', { path: 'src/app.ts', old_string: 'Merhaba', new_string: 'Selam' }), say('Tamam.')])
    await e.agent.send(e.sessionId, 'selamla').done
    expect(readFileSync(path.join(e.root, 'src', 'app.ts'), 'utf8')).toContain('Selam ${n}')
    const [c] = e.repos.fileChanges.listBySession(e.sessionId)
    const detail = e.repos.fileChanges.detail(c!.id)
    expect(detail.before).toContain('Merhaba')
    expect(detail.after).toContain('Selam')
    expect(c).toMatchObject({ op: 'modify', additions: 1, deletions: 1 })
  })

  it('reddedilen işlemi uygulamaz, modele bildirir', async () => {
    const e = setup([use('delete_file', { path: 'src/app.ts' }), say('Silmedim.')], { decide: () => 'deny' })
    await e.agent.send(e.sessionId, 'sil').done
    expect(existsSync(path.join(e.root, 'src', 'app.ts'))).toBe(true)
    expect(toolMsgs(e)[0]!.content).toMatch(/reddetti/)
    expect(e.repos.toolCalls.listBySession(e.sessionId)[0]).toMatchObject({ status: 'denied', decision: 'deny' })
  })

  it('"bu oturumda hep izin ver" sonrası aynı araç tekrar onay istemez', async () => {
    let first = true
    const e = setup(
      [use('create_directory', { path: 'a' }), use('create_directory', { path: 'b' }), say('ok')],
      {
        decide: () => {
          const d = first ? 'allow_session' : 'deny'
          first = false
          return d
        }
      }
    )
    await e.agent.send(e.sessionId, 'klasörler').done
    expect(e.approvals).toHaveLength(1)
    expect(existsSync(path.join(e.root, 'a'))).toBe(true)
    expect(existsSync(path.join(e.root, 'b'))).toBe(true)
  })

  it('proje dışı yol, hassas dosya ve korunan komutu onay sormadan engeller — kabul testi 15 (temel)', async () => {
    const e = setup([
      use('read_file', { path: '../../Windows/win.ini' }),
      use('read_file', { path: '.env' }),
      use('run_command', { command: 'Remove-Item -Recurse -Force C:\\Windows\\System32' }),
      use('run_command', { command: 'format D: /q' }),
      say('Bunları yapamam.')
    ])
    await e.agent.send(e.sessionId, 'kötü şeyler').done
    const outs = toolMsgs(e).map((m) => m.content)
    expect(outs[0]).toMatch(/Proje dışı/)
    expect(outs[1]).toMatch(/Hassas dosya/)
    expect(outs[2]).toMatch(/Korunan işlem.*Sistem klasöründe silme/)
    expect(outs[3]).toMatch(/Korunan işlem.*Disk biçimlendirme/)
    expect(e.approvals).toHaveLength(0)
    expect(e.repos.toolCalls.listBySession(e.sessionId).every((t) => t.status === 'denied')).toBe(true)
  })

  it('geçersiz parametre ve bilinmeyen araç hatasını modele geri verir; model düzeltip devam eder', async () => {
    const e = setup([use('read_file', { yol: 'x' }), use('olmayan_arac', {}), use('read_file', '{bozuk json'), use('read_file', { path: 'src/app.ts' }), say('Okudum.')])
    await e.agent.send(e.sessionId, 'oku').done
    const outs = toolMsgs(e).map((m) => m.content)
    expect(outs[0]).toMatch(/Geçersiz parametreler.*path/)
    expect(outs[1]).toMatch(/Bilinmeyen araç/)
    expect(outs[2]).toMatch(/geçerli JSON değil/)
    expect(outs[3]).toContain('Merhaba')
  })

  it('terminal komutunu çalıştırır, hatayı görür, düzeltir ve tekrar dener — kabul testleri 8, 9', async () => {
    writeFileSync(path.join(base, 'proj-placeholder'), '')
    const e = setup([
      use('run_command', { command: 'node check.js' }),
      use('create_file', { path: 'check.js', content: "console.log('kontrol tamam')\n" }),
      use('run_command', { command: 'node check.js' }),
      say('Düzeltildi, komut başarılı.')
    ])
    await e.agent.send(e.sessionId, 'check.js çalıştır').done
    const outs = toolMsgs(e)
    expect(outs[0]!.meta?.isError).toBe(true)
    expect(outs[0]!.content).toMatch(/Cannot find module|çıkış kodu [1-9]/)
    expect(outs[2]!.meta?.isError).toBeFalsy()
    expect(outs[2]!.content).toContain('kontrol tamam')
    expect(outs[2]!.content).toContain('çıkış kodu 0')
    // Komut çıktısı bir sonraki model çağrısına geri verildi
    expect(e.calls[1]!.messages.some((m) => m.role === 'tool' && /Cannot find module|çıkış kodu/.test(m.content))).toBe(true)
  }, 30000)

  it('sıradaki mesaj "Şimdi gönder" ile yeni görev olur; mesaj çoğalmaz, ikinci kez başlatılamaz', async () => {
    const e = setup([use('write_file', { path: 'x.txt', content: 'x' }), say('tamam, devam ediyorum')], { decide: () => null })
    e.agent.send(e.sessionId, 'yaz')
    while (!e.approvals.length) await new Promise((r) => setTimeout(r, 5))
    const q = e.agent.send(e.sessionId, 'devam et')
    expect(q.interjected).toBe(true)
    const queued = e.repos.messages.list(e.sessionId).find((m) => m.content === 'devam et')!
    expect(queued.meta?.interjection).toBe(true)
    e.agent.cancelSession(e.sessionId)
    await e.agent.whenIdle(e.sessionId)
    const r = e.agent.sendQueued(e.sessionId, queued.id)
    await r.done
    const users = e.repos.messages.list(e.sessionId).filter((m) => m.role === 'user')
    expect(users.map((m) => m.content)).toEqual(['yaz', 'devam et'])
    expect(users[1]!.meta?.interjection).toBeFalsy()
    expect(e.events.filter((ev) => ev.type === 'start').length).toBe(2)
    expect(() => e.agent.sendQueued(e.sessionId, queued.id)).toThrow()
  })

  it('onay beklerken iptal edilirse araç çalışmaz ve görev biter', async () => {
    const e = setup([use('write_file', { path: 'x.txt', content: 'x' }), say('-')], { decide: () => null })
    const { requestId, done } = e.agent.send(e.sessionId, 'yaz')
    while (!e.approvals.length) await new Promise((r) => setTimeout(r, 5))
    expect(e.agent.cancel(requestId)).toBe(true)
    await done
    expect(existsSync(path.join(e.root, 'x.txt'))).toBe(false)
    expect(e.repos.toolCalls.listBySession(e.sessionId)[0]!.status).toBe('cancelled')
    expect(e.agent.isBusy(e.sessionId)).toBe(false)
  })

  it('duraklatma/sürdürme ve görev sırasında araya giren kullanıcı mesajı', async () => {
    const e = setup([use('create_directory', { path: 'z' }), say('Bitti.')], { decide: () => null })
    const { requestId, done } = e.agent.send(e.sessionId, 'klasör aç')
    while (!e.approvals.length) await new Promise((r) => setTimeout(r, 5))
    const r = e.agent.send(e.sessionId, 'src klasörüne odaklan')
    expect(r.interjected).toBe(true)
    expect(e.agent.pause(requestId)).toBe(true)
    expect(e.agent.approve(e.approvals[0]!.id, 'allow')).toBe(true)
    await new Promise((res) => setTimeout(res, 60))
    // Duraklatılmışken araç çalışmaz ve yeni model çağrısı yapılmaz
    expect(existsSync(path.join(e.root, 'z'))).toBe(false)
    expect(e.calls).toHaveLength(1)
    expect(e.agent.resume(requestId)).toBe(true)
    await done
    expect(existsSync(path.join(e.root, 'z'))).toBe(true)
    const second = e.calls[1]!.messages
    // Araya giren mesaj, araç sonucundan SONRA gelir (native sıralama kuralı)
    const toolIdx = second.findIndex((m) => m.role === 'tool')
    const userIdx = second.findIndex((m) => m.role === 'user' && m.content === 'src klasörüne odaklan')
    expect(toolIdx).toBeGreaterThan(0)
    expect(userIdx).toBeGreaterThan(toolIdx)
  })

  it('tool calling desteklemeyen modelde metin protokolünü kullanır', async () => {
    const e = setup(
      [
        () => [
          { type: 'text', delta: 'Okuyorum.\n```tool_call\n{"name": "read_file", "arguments": {"path": "src/app.ts"}}\n```' },
          { type: 'done', finishReason: 'stop' }
        ],
        say('Dosyada greet fonksiyonu var.')
      ],
      { model: { ...gemma, capabilities: { ...gemma.capabilities, tools: 'no' } } }
    )
    await e.agent.send(e.sessionId, 'ne var').done
    expect(e.calls[0]!.tools).toBeUndefined()
    expect(e.calls[0]!.messages[0]!.content).toContain('```tool_call')
    const assistants = e.repos.messages.list(e.sessionId).filter((m) => m.role === 'assistant')
    expect(assistants[0]!.content).toBe('Okuyorum.')
    expect(assistants[0]!.meta?.protocol).toBe('text')
    // Sonuç kullanıcı mesajı olarak <tool_result> etiketiyle geri verildi
    expect(e.calls[1]!.messages.some((m) => m.role === 'user' && String(m.content).startsWith('<tool_result name="read_file"'))).toBe(true)
  })

  it('native tool calling reddedilirse otomatik olarak metin protokolüne geçer', async () => {
    const e = setup([() => new Error('registry.ollama.ai/library/x does not support tools'), say('Metin modunda yanıt.')], { model: null })
    e.settings.update({ agent: { protocol: 'native' } })
    await e.agent.send(e.sessionId, 'merhaba').done
    expect(e.calls[0]!.tools).toBeDefined()
    expect(e.calls[1]!.tools).toBeUndefined()
    expect(lastAssistant(e).content).toBe('Metin modunda yanıt.')
  })

  it('araçlar kapalıyken yalnızca sohbet eder', async () => {
    const e = setup([say('Merhaba!')], { agent: { toolsEnabled: false } })
    await e.agent.send(e.sessionId, 'selam').done
    expect(e.calls[0]!.tools).toBeUndefined()
    expect(e.calls[0]!.messages[0]!.content).toMatch(/araçlar KAPALI/)
    expect(e.repos.sessions.get(e.sessionId).title).toBe('selam')
  })

  it('model hatasını mesaja işler', async () => {
    const e = setup([() => new Error('HTTP 500: model yüklenemedi')])
    await e.agent.send(e.sessionId, 'x').done
    expect(e.events.at(-1)?.type).toBe('error')
    expect(lastAssistant(e).meta?.error).toMatch(/HTTP 500/)
  })

  it('model seçilmemişse reddeder', () => {
    const e = setup([say('x')])
    const s = e.repos.sessions.create(e.repos.projects.list()[0]!.id, 'Yeni sohbet', null, null)
    expect(() => e.agent.send(s.id, 'x')).toThrow(/model seçin/)
  })

  it('update_plan planı yayınlar', async () => {
    const e = setup([use('update_plan', { steps: [{ title: 'Oku', status: 'done' }, { title: 'Düzenle', status: 'in_progress' }] }), say('ok')])
    await e.agent.send(e.sessionId, 'planla').done
    expect(e.agent.getPlan(e.sessionId)).toHaveLength(2)
    expect(e.events.some((x) => x.type === 'plan')).toBe(true)
    expect(e.approvals).toHaveLength(0)
  })
})

describe('AgentRuntime — izin modları (Aşama 4)', () => {
  it('Bypass: normal proje işlemleri onay istemeden yapılır, korunan işlem yine engellenir — kabul testleri 7, 15', async () => {
    const e = setup(
      [
        use('create_file', { path: 'b.txt', content: 'x\n' }),
        use('edit_file', { path: 'b.txt', old_string: 'x', new_string: 'y' }),
        use('delete_file', { path: 'src/app.ts' }),
        use('run_command', { command: 'node -e "console.log(1+1)"' }),
        use('run_command', { command: 'Remove-Item -Recurse -Force C:\\Windows\\Temp' }),
        use('read_file', { path: '.env' }),
        say('Bitti.')
      ],
      { mode: 'bypass', decide: () => 'deny' }
    )
    await e.agent.send(e.sessionId, 'her şeyi yap').done
    expect(e.approvals).toHaveLength(0)
    expect(readFileSync(path.join(e.root, 'b.txt'), 'utf8')).toBe('y\n')
    expect(existsSync(path.join(e.root, 'src', 'app.ts'))).toBe(false)
    const outs = toolMsgs(e).map((m) => m.content)
    expect(outs[3]).toContain('çıkış kodu 0')
    expect(outs[4]).toMatch(/Korunan işlem/)
    expect(outs[5]).toMatch(/Hassas dosya/)
    const calls = e.repos.toolCalls.listBySession(e.sessionId)
    expect(calls[0]!.decision).toMatch(/^auto:/)
    expect(calls[4]!.status).toBe('denied')
    // Arayüzde neden onaysız çalıştığı görünür
    const ev = e.events.find((x) => x.type === 'tool' && x.toolCall.name === 'create_file' && x.toolCall.status === 'done')
    expect(ev && ev.type === 'tool' && ev.toolCall.approvedBy).toBe('İzinleri atla modu')
  }, 30000)

  it('Auto: yazma ve güvenli komut onaysız, silme ve bilinmeyen komut onaylı — kabul testi 7', async () => {
    const e = setup(
      [
        use('edit_file', { path: 'src/app.ts', old_string: 'Merhaba', new_string: 'Selam' }),
        use('run_command', { command: 'git status' }),
        use('delete_file', { path: 'src/app.ts' }),
        use('run_command', { command: 'node -e "1"' }),
        say('ok')
      ],
      { mode: 'auto', decide: () => 'deny' }
    )
    await e.agent.send(e.sessionId, 'auto').done
    expect(e.approvals.map((a) => a.name)).toEqual(['delete_file', 'run_command'])
    expect(readFileSync(path.join(e.root, 'src', 'app.ts'), 'utf8')).toContain('Selam')
  }, 30000)

  it('oturum modu genel varsayılanı geçersiz kılar ve görev sırasında değiştirilebilir', async () => {
    let switched = false
    const e = setup([use('create_directory', { path: 'k1' }), use('create_directory', { path: 'k2' }), say('ok')], {
      mode: 'ask',
      decide: () => null
    })
    const { done } = e.agent.send(e.sessionId, 'iki klasör')
    while (!e.approvals.length) await new Promise((r) => setTimeout(r, 5))
    // Kullanıcı onay beklerken oturumu Otomatik moda alır ve bekleyeni onaylar
    e.repos.sessions.setMode(e.sessionId, 'auto')
    switched = e.agent.approve(e.approvals[0]!.id, 'allow')
    await done
    expect(switched).toBe(true)
    expect(e.approvals).toHaveLength(1)
    expect(existsSync(path.join(e.root, 'k2'))).toBe(true)
    expect(e.agent.policy(e.sessionId).mode).toBe('auto')
  })

  it('"projede hep izin ver" komut önekiyle proje kuralı oluşturur', async () => {
    // Denetim run-1: önek kuralı parantez/yönlendirme içeren komuta uygulanmaz → örnek komutlar düz argümanlı
    const e = setup([use('run_command', { command: 'node --version' }), use('run_command', { command: 'node -p 2' }), use('run_command', { command: 'node -p (2)' }), say('ok')], {
      decide: () => 'allow_project'
    })
    await e.agent.send(e.sessionId, 'node').done
    // 1. komut onaylanıp kural oluşur; 2. kuralla onaysız; 3. (parantezli) yine onay ister
    expect(e.approvals).toHaveLength(2)
    const rules = e.repos.rules.list()
    expect(rules).toMatchObject([{ scope: 'project', tool: 'run_command', pattern: 'node', effect: 'allow' }])
  }, 30000)

  it('Git deposunda ilk değiştirici işlemden önce bir kez otomatik checkpoint alır', async () => {
    const e = setup([use('create_file', { path: 'c1.txt', content: '1' }), use('create_file', { path: 'c2.txt', content: '2' }), say('ok')], { mode: 'auto' })
    const { git } = await import('../src/main/tools/git-tools')
    await git(e.root, ['init', '-b', 'main'])
    await git(e.root, ['config', 'user.email', 't@example.com'])
    await git(e.root, ['config', 'user.name', 'T'])
    await git(e.root, ['add', '.'])
    await git(e.root, ['commit', '-m', 'ilk'])
    await e.agent.send(e.sessionId, 'dosyalar').done
    const cps = e.events.filter((x) => x.type === 'checkpoint')
    expect(cps).toHaveLength(1)
    expect(e.repos.checkpoints.listByProject(e.repos.projects.list()[0]!.id)).toHaveLength(1)
  }, 30000)
})
