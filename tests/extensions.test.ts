// Skills, özel komutlar, masaüstü bildirimleri ve canlı komut çıktısı.
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, realpathSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { commandText, expandCommand, listCommands, listSkills, parseFrontmatter, readSkillFile } from '../src/main/agent/extensions'
import { Notifier } from '../src/main/notifier'
import { runShellCommand } from '../src/main/tools/terminal-tools'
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
import type { ChatStreamEvent, ModelInfo, NotificationSettings, ToolCallView } from '../src/shared/types'

const cipher: Cipher = { isEncryptionAvailable: () => true, encryptString: (s) => Buffer.from(s).reverse(), decryptString: (b) => Buffer.from(b).reverse().toString() }
let base: string
beforeEach(() => {
  base = realpathSync.native(mkdtempSync(path.join(os.tmpdir(), 'cp-ext-')))
})
afterEach(() => rmSync(base, { recursive: true, force: true }))

const skill = (root: string, name: string, desc: string, body = 'Talimatlar.'): void => {
  mkdirSync(path.join(root, name), { recursive: true })
  writeFileSync(path.join(root, name, 'SKILL.md'), `---\nname: ${name}\ndescription: "${desc}"\n---\n\n# ${name}\n${body}\n`)
}

describe('Skills ve özel komutlar — dosya düzeni (Claude Code uyumlu)', () => {
  it('önbilgi, kapsam ve öncelik: proje > kullanıcı, .codepartner > .claude; SKILL.md olmayan klasör atlanır', () => {
    expect(parseFrontmatter('---\nname: a\ndescription: \'b c\'\n---\nGövde')).toEqual({ meta: { name: 'a', description: 'b c' }, body: 'Gövde' })
    expect(parseFrontmatter('önbilgisiz').meta).toEqual({})
    // Çok satırlı açıklamalar (gerçek Claude skill'lerinde kullanılan biçimler)
    expect(parseFrontmatter('---\nname: li-audit\ndescription: >-\n  Post-mortem on what\n  worked, why.\n---\nx').meta).toEqual({ name: 'li-audit', description: 'Post-mortem on what worked, why.' })
    expect(parseFrontmatter('---\ndescription: |\n  satır 1\n  satır 2\nname: x\n---\n').meta).toEqual({ description: 'satır 1\nsatır 2', name: 'x' })
    expect(parseFrontmatter('---\ndescription: ilk kısım\n  devamı\n---\n').meta.description).toBe('ilk kısım devamı')
    const proj = path.join(base, 'p')
    const home = path.join(base, 'h')
    skill(path.join(proj, '.codepartner', 'skills'), 'rapor', 'Proje raporu')
    skill(path.join(proj, '.claude', 'skills'), 'rapor', 'Gölgede kalır')
    skill(path.join(home, '.claude', 'skills'), 'mg-styles', 'Hareketli grafik')
    skill(path.join(home, '.codepartner', 'skills'), 'yaz', 'Yazı stili')
    mkdirSync(path.join(home, '.claude', 'skills', 'synced'), { recursive: true })
    const list = listSkills(proj, home)
    expect(list.map((s) => [s.key, s.compat])).toEqual([
      ['project:rapor', false],
      ['user:yaz', false],
      ['user:mg-styles', true]
    ])
    expect(list[0]!.description).toBe('Proje raporu')
    expect(listSkills(null, home).map((s) => s.name)).toEqual(['yaz', 'mg-styles'])
  })

  it('skill içeriği ve klasör dosyaları; klasör dışına çıkılamaz', () => {
    const root = path.join(base, 'h', '.codepartner', 'skills')
    skill(root, 'video', 'Video üret', 'Önce references/stil.md dosyasını oku.')
    mkdirSync(path.join(root, 'video', 'references'), { recursive: true })
    writeFileSync(path.join(root, 'video', 'references', 'stil.md'), 'Stil kuralları')
    writeFileSync(path.join(base, 'gizli.txt'), 'gizli')
    const [s] = listSkills(null, path.join(base, 'h'))
    const r = readSkillFile(s!)
    expect(r.content).toBe('# video\nÖnce references/stil.md dosyasını oku.')
    expect(r.files.sort()).toEqual(['SKILL.md', 'references/stil.md'])
    expect(readSkillFile(s!, 'references/stil.md').content).toBe('Stil kuralları')
    expect(() => readSkillFile(s!, '../../../../gizli.txt')).toThrow(/skill klasörü içindeki/)
  })

  it('komutlar: $ARGUMENTS ve $1..$9; argüman kullanmayan şablona argüman sona eklenir; açıklama önbilgiden ya da ilk satırdan', () => {
    const proj = path.join(base, 'p')
    mkdirSync(path.join(proj, '.codepartner', 'commands'), { recursive: true })
    writeFileSync(path.join(proj, '.codepartner', 'commands', 'incele.md'), '---\ndescription: Dosyayı incele\nargument-hint: <dosya> <odak>\n---\n$1 dosyasını $2 açısından incele. Tüm istek: $ARGUMENTS')
    mkdirSync(path.join(base, 'h', '.claude', 'commands'), { recursive: true })
    writeFileSync(path.join(base, 'h', '.claude', 'commands', 'test.md'), '# Testleri çalıştır\nnpm test çalıştır ve sonucu özetle.')
    const cmds = listCommands(proj, path.join(base, 'h'))
    expect(cmds.map((c) => [c.name, c.scope, c.compat, c.description, c.argumentHint])).toEqual([
      ['incele', 'project', false, 'Dosyayı incele', '<dosya> <odak>'],
      ['test', 'user', true, 'Testleri çalıştır', null]
    ])
    expect(commandText(cmds[0]!, 'src/a.ts "güvenlik ve hız"')).toBe('src/a.ts dosyasını güvenlik ve hız açısından incele. Tüm istek: src/a.ts "güvenlik ve hız"')
    expect(commandText(cmds[1]!, 'yalnızca birim')).toBe('# Testleri çalıştır\nnpm test çalıştır ve sonucu özetle.\n\nyalnızca birim')
    expect(expandCommand('Merhaba $1', '')).toBe('Merhaba')
  })
})

describe('Skills — ajan (gerçek AgentRuntime, betiklenmiş model)', () => {
  let ptys: PtyManager
  beforeEach(() => {
    ptys = new PtyManager({ onData: () => {}, onExit: () => {} })
  })
  afterEach(() => ptys.disposeAll())

  function setup(o: { disabled?: string[]; enabled?: boolean; turns: ProviderChatEvent[][] }) {
    const root = path.join(base, 'proj')
    const home = path.join(base, 'home')
    mkdirSync(root, { recursive: true })
    skill(path.join(root, '.codepartner', 'skills'), 'rapor-yaz', 'Rapor yazarken kullan', 'Rapor başlığı RAPOR-123 olmalı.')
    skill(path.join(home, '.claude', 'skills'), 'kapali-skill', 'Kapatılacak')
    const db = openDatabase(':memory:').db
    const repos = createRepos(db)
    const settings = new SettingsService(repos.kv)
    settings.update({ permissions: { defaultMode: 'auto' }, skills: { enabled: o.enabled ?? true, disabled: o.disabled ?? [] } })
    const seen: Array<{ system: string; tools: string[]; lastTool: string | null }> = []
    let n = 0
    const stream: StreamFn = async function* (opts) {
      seen.push({
        system: String(opts.messages[0]?.content ?? ''),
        tools: (opts.tools ?? []).map((t) => (t as { function: { name: string } }).function.name),
        lastTool: [...opts.messages].reverse().find((m) => m.role === 'tool')?.content as string | null
      })
      for (const e of o.turns[Math.min(n++, o.turns.length - 1)]!) yield e
    }
    const model: ModelInfo = { providerId: 'ollama', id: 'm', displayName: 'm', capabilities: { text: true, tools: 'yes', streaming: 'yes', vision: 'no', reasoning: 'no', contextLength: 64_000 } }
    const events: ChatStreamEvent[] = []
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
      extensionsHome: home,
      emit: (e) => events.push(e)
    })
    const p = repos.projects.upsert('proj', root)
    const s = repos.sessions.create(p.id, 's', 'ollama', 'm')
    return { agent, sessionId: s.id, seen, events }
  }
  const call = (name: string, args: unknown): ProviderChatEvent[] => [{ type: 'tool_call', id: `c-${name}-${Math.random()}`, name, args: JSON.stringify(args) } as ProviderChatEvent, { type: 'done', finishReason: 'tool_calls' }]
  const say: ProviderChatEvent[] = [{ type: 'text', delta: 'tamam' }, { type: 'done', finishReason: 'stop' }]

  it('istemde yalnızca ad + açıklama; use_skill içeriği yükler; kapatılan skill görünmez ve yüklenemez', async () => {
    const e = setup({ disabled: ['user:kapali-skill'], turns: [call('use_skill', { name: 'rapor-yaz' }), call('use_skill', { name: 'kapali-skill' }), say] })
    await e.agent.send(e.sessionId, 'rapor yaz').done
    expect(e.seen[0]!.system).toMatch(/# Skills[\s\S]*- rapor-yaz: Rapor yazarken kullan/)
    expect(e.seen[0]!.system).not.toContain('RAPOR-123')
    expect(e.seen[0]!.system).not.toContain('kapali-skill')
    expect(e.seen[0]!.tools).toContain('use_skill')
    expect(e.seen[1]!.lastTool).toContain('Rapor başlığı RAPOR-123 olmalı.')
    expect(e.seen[2]!.lastTool).toMatch(/bulunamadı ya da kapalı: kapali-skill/)
  })

  it('Skills kapalıyken istemde bölüm yok ve araç sunulmaz', async () => {
    const e = setup({ enabled: false, turns: [say] })
    await e.agent.send(e.sessionId, 'merhaba').done
    expect(e.seen[0]!.system).not.toContain('# Skills')
  })
})

describe('Masaüstü bildirimleri', () => {
  const S = (o: Partial<NotificationSettings> = {}): NotificationSettings => ({ enabled: true, completed: true, approval: true, question: true, onlyWhenUnfocused: true, ...o })
  const mk = (o: { s?: Partial<NotificationSettings>; focused?: boolean; benchmark?: boolean } = {}) => {
    const shown: Array<{ title: string; body: string }> = []
    const opened: string[] = []
    const n = new Notifier({
      settings: () => S(o.s),
      focused: () => !!o.focused,
      show: (x) => {
        shown.push({ title: x.title, body: x.body })
        x.onClick()
      },
      sessionTitle: () => (o.benchmark ? '[Benchmark] x' : 'Sohbetim'),
      isUserSession: () => !o.benchmark,
      openSession: (id) => opened.push(id)
    })
    return { n, shown, opened }
  }
  const tool = (o: Partial<ToolCallView>): ChatStreamEvent => ({ type: 'tool', sessionId: 's1', requestId: 'r', toolCall: { id: 't1', sessionId: 's1', name: 'run_command', args: '{}', summary: 'npm test', status: 'running', risk: { kind: 'none', scope: 'project' }, ...o } })

  it('tamamlandı / hata / onay / soru; tıklayınca sohbet açılır; aynı onay için tek bildirim', () => {
    const { n, shown, opened } = mk()
    n.handle({ type: 'done', sessionId: 's1', requestId: 'r', message: { id: 'm', sessionId: 's1', role: 'assistant', content: 'Testler geçti.\nAyrıntı', createdAt: 0 } as never })
    n.handle({ type: 'error', sessionId: 's1', requestId: 'r', error: 'Bağlantı koptu', message: null })
    n.handle(tool({ status: 'pending_approval' }))
    n.handle(tool({ status: 'pending_approval' }))
    n.handle(tool({ id: 'q1', name: 'ask_user', args: JSON.stringify({ question: 'Hangi yaklaşım?' }) }))
    expect(shown).toEqual([
      { title: 'Tamamlandı · Sohbetim', body: 'Testler geçti. Ayrıntı' },
      { title: 'Hata · Sohbetim', body: 'Bağlantı koptu' },
      { title: 'Onayınız gerekiyor · Sohbetim', body: 'npm test' },
      { title: 'Ajan bir soru soruyor · Sohbetim', body: 'Hangi yaklaşım?' }
    ])
    expect(opened).toEqual(['s1', 's1', 's1', 's1'])
  })

  it('pencere odaktayken, kapalıyken, iptalde, alt ajan çağrısında ve benchmark oturumunda gösterilmez', () => {
    expect(mk({ focused: true }).n.handle({ type: 'error', sessionId: 's1', requestId: 'r', error: 'x', message: null }) ?? 0).toBe(0)
    const a = mk({ focused: true })
    a.n.handle({ type: 'error', sessionId: 's1', requestId: 'r', error: 'x', message: null })
    expect(a.shown).toHaveLength(0)
    const b = mk({ focused: true, s: { onlyWhenUnfocused: false } })
    b.n.handle({ type: 'error', sessionId: 's1', requestId: 'r', error: 'x', message: null })
    expect(b.shown).toHaveLength(1)
    const c = mk({ s: { enabled: false } })
    c.n.handle(tool({ status: 'pending_approval' }))
    const d = mk()
    d.n.handle({ type: 'done', sessionId: 's1', requestId: 'r', message: { content: 'x', meta: { cancelled: true } } as never })
    d.n.handle(tool({ status: 'pending_approval', parentToolCallId: 'p' }))
    const e = mk({ benchmark: true })
    e.n.handle({ type: 'error', sessionId: 's1', requestId: 'r', error: 'x', message: null })
    const f = mk({ s: { approval: false } })
    f.n.handle(tool({ status: 'pending_approval' }))
    expect([c.shown, d.shown, e.shown, f.shown].every((x) => x.length === 0)).toBe(true)
  })
})

describe('Canlı komut çıktısı', () => {
  it('runShellCommand çıktıyı geldikçe bildirir; araç kartı çalışırken liveOutput taşır, bitince temizlenir', async () => {
    const chunks: string[] = []
    const r = await runShellCommand({ command: "Write-Output 'bir'; Start-Sleep -Milliseconds 600; Write-Output 'iki'", cwd: base, shell: 'powershell', timeoutMs: 20_000, signal: new AbortController().signal, onData: (c) => chunks.push(c) })
    expect(r.exitCode).toBe(0)
    expect(chunks.join('')).toMatch(/bir[\s\S]*iki/)
    expect(chunks.length).toBeGreaterThanOrEqual(2)

    const ptys = new PtyManager({ onData: () => {}, onExit: () => {} })
    try {
      const db = openDatabase(':memory:').db
      const repos = createRepos(db)
      const settings = new SettingsService(repos.kv)
      settings.update({ permissions: { defaultMode: 'bypass' } })
      let n = 0
      const stream: StreamFn = async function* () {
        const evs: ProviderChatEvent[] =
          n++ === 0
            ? [{ type: 'tool_call', id: 'rc1', name: 'run_command', args: JSON.stringify({ command: "Write-Output 'ilk-satir'; Start-Sleep -Milliseconds 1500; Write-Output 'son-satir'" }) } as ProviderChatEvent, { type: 'done', finishReason: 'tool_calls' }]
            : [{ type: 'text', delta: 'bitti' }, { type: 'done', finishReason: 'stop' }]
        for (const e of evs) yield e
      }
      const model: ModelInfo = { providerId: 'ollama', id: 'm', displayName: 'm', capabilities: { text: true, tools: 'yes', streaming: 'yes', vision: 'no', reasoning: 'no', contextLength: 64_000 } }
      const events: ChatStreamEvent[] = []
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
        emit: (e) => events.push(e)
      })
      mkdirSync(path.join(base, 'proj'), { recursive: true })
      const p = repos.projects.upsert('proj', path.join(base, 'proj'))
      const s = repos.sessions.create(p.id, 's', 'ollama', 'm')
      await agent.send(s.id, 'komut').done
      const views = events.filter((e): e is Extract<ChatStreamEvent, { type: 'tool' }> => e.type === 'tool' && e.toolCall.id === 'rc1').map((e) => e.toolCall)
      const live = views.filter((v) => v.status === 'running' && v.liveOutput)
      expect(live.length).toBeGreaterThanOrEqual(1)
      expect(live[0]!.liveOutput).toContain('ilk-satir')
      expect(live[0]!.liveOutput).not.toContain('son-satir')
      const last = views.at(-1)!
      expect(last.status).toBe('done')
      expect(last.liveOutput).toBeUndefined()
      expect(last.output).toMatch(/ilk-satir[\s\S]*son-satir/)
    } finally {
      ptys.disposeAll()
    }
  }, 30_000)
})
