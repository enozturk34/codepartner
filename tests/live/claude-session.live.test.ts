// 1.0.2 — Gerçek Claude Code oturum modeli (kullanıcının hatasının yolu): sohbet modeli doğrudan Claude (claude-agent/haiku),
// Manual mod, kullanıcının kendi abonelik girişi (gerçek CLI). Önce veri onayı yokken anlaşılır hata, sonra onayla gerçek yanıt.
// Kullanım abonelik kotasından düşer (token başına ücret yok); en küçük model ve tek kelimelik yanıt istenir.
//   npx vitest run -c vitest.live.config.mts tests/live/claude-session.live.test.ts
// Abonelik uygun değilse (giriş Claude hesabıyla değilse) BLOCKED olarak atlanır.
import { describe, it, expect, afterAll } from 'vitest'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, realpathSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { openDatabase } from '../../src/main/persistence/db'
import { createRepos } from '../../src/main/persistence/repositories'
import { SettingsService } from '../../src/main/settings'
import { SecretStore, type Cipher } from '../../src/main/security/secrets'
import { ProviderRegistry } from '../../src/main/providers/registry'
import { AgentRuntime } from '../../src/main/agent/runtime'
import { createDefaultRegistry } from '../../src/main/tools/registry'
import { PermissionEngine } from '../../src/main/permissions/permission-engine'
import { PtyManager } from '../../src/main/terminal/pty-manager'
import { BackupStore } from '../../src/main/changes/revert'
import { claudeCliStatus, readSignature, subscriptionCompliance } from '../../src/main/providers/claude-agent'
import { ChatAttachmentStore } from '../../src/main/attachments/chat-attachments'
import { findFfmpeg, runFfmpeg } from '../../src/main/video/ffmpeg'
import { readFileSync, copyFileSync } from 'node:fs'
import type { ModelCatalog } from '../../src/main/providers/catalog'

const cipher: Cipher = { isEncryptionAvailable: () => true, encryptString: (s) => Buffer.from(s).reverse(), decryptString: (b) => Buffer.from(b).reverse().toString() }
const cli = await claudeCliStatus()
const sig = cli.installed && cli.path ? await readSignature(cli.path) : null
const comp = subscriptionCompliance({ cli, signature: sig, attest: { commercialTerms: true, ownAccount: true } })
const results: Record<string, unknown> = { cli: { version: cli.version, auth: cli.auth }, allowed: comp.allowed }
const base = realpathSync.native(mkdtempSync(path.join(os.tmpdir(), 'cp-live-claude-session-')))
const ptys = new PtyManager({ onData: () => {}, onExit: () => {} })

afterAll(() => {
  ptys.disposeAll()
  writeFileSync(path.join(import.meta.dirname, 'last-claude-session.json'), JSON.stringify({ at: new Date().toISOString(), results }, null, 2))
  rmSync(base, { recursive: true, force: true })
})

describe.skipIf(!comp.allowed)('gerçek Claude Code oturum modeli (abonelik, Manual)', { timeout: 5 * 60_000 }, () => {
  it('veri onayı yokken anlaşılır hata; onay verilince Claude gerçekten yanıt verir, kullanım abonelikten ($0)', async () => {
    const root = path.join(base, 'proj')
    mkdirSync(root, { recursive: true })
    writeFileSync(path.join(root, 'README.md'), '# Demo\n')
    const { db } = openDatabase(':memory:')
    const repos = createRepos(db)
    const settings = new SettingsService(repos.kv)
    settings.update({
      permissions: { defaultMode: 'ask' },
      claudeAgent: { dataAck: false, maxTurns: 3, authMode: 'subscription', subscriptionAttest: { commercialTerms: true, ownAccount: true, at: Date.now() } }
    })
    const store = new ChatAttachmentStore(path.join(base, 'ekler'))
    const agent = new AgentRuntime({
      repos,
      settings,
      chatAttachments: store,
      catalog: { find: async () => null, status: async () => [], openRouterCatalog: async () => [] } as unknown as ModelCatalog,
      registry: createDefaultRegistry(),
      permissions: new PermissionEngine(),
      ptys,
      backups: new BackupStore(path.join(base, 'b')),
      providers: new ProviderRegistry(settings, new SecretStore(db, cipher), repos.customProviders),
      emit: () => {},
      claude: { status: async () => cli, apiKey: () => null, signature: async () => sig! }
    })
    const p = repos.projects.upsert('proj', root)
    const s = repos.sessions.create(p.id, 'Yeni sohbet', 'claude-agent', 'haiku')
    const last = () => [...repos.messages.list(s.id)].reverse().find((m) => m.role === 'assistant')
    // 1) Onay yok: kullanıcının gördüğü hata — artık çözüm yolunu söyler
    await agent.send(s.id, 'merhaba').done
    const err = last()?.meta?.error ?? last()?.content ?? ''
    results.withoutAck = err
    expect(err).toMatch(/Claude'a veri gönderme onayı verilmemiş[\s\S]*Ayarlar → Claude Agent/)
    // 2) Onay verildi (model seçicideki onay / Ayarlar anahtarı aynı ayarı açar): gerçek yanıt
    settings.update({ claudeAgent: { dataAck: true } })
    const t0 = Date.now()
    await agent.send(s.id, 'Bu bir bağlantı testidir. Yalnızca TAMAM kelimesini yaz, başka hiçbir şey yazma ve hiçbir araç kullanma.').done
    const reply = last()
    results.reply = { content: reply?.content, error: reply?.meta?.error ?? null, ms: Date.now() - t0 }
    console.log(JSON.stringify(results, null, 2))
    expect(reply?.meta?.error ?? null).toBeNull()
    expect(reply?.content ?? '').toMatch(/TAMAM/i)
    const usage = repos.usage.list({}, 100)
    results.usage = usage.map((u) => ({ backend: u.backend, costUsd: u.costUsd, costSource: u.costSource, input: u.inputTokens, output: u.outputTokens }))
    expect(usage.some((u) => u.backend === 'claude-subscription' && u.costUsd === 0)).toBe(true)

    // 3) 1.0.4: resim ekli mesaj — Claude Code'a stdin üzerinden image bloğu olarak gider ve gerçekten okunur
    const f = await findFfmpeg()
    expect(f, 'FFmpeg yok').toBeTruthy()
    const png = path.join(base, 'kart.png')
    // Yazı tipi geçici klasöre kopyalanır (drawtext yolunda sürücü harfindeki ':' kaçış sorunu olmasın)
    copyFileSync('C:/Windows/Fonts/arialbd.ttf', path.join(base, 'font.ttf'))
    await runFfmpeg(f!.ffmpeg, ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=c=red:s=640x360', '-vf', 'drawtext=fontfile=font.ttf:text=CP 42:fontsize=150:fontcolor=white:x=(w-tw)/2:y=(h-th)/2', '-frames:v', '1', 'kart.png'], { cwd: base })
    const img = await store.add('kart.png', readFileSync(png))
    await agent.send(s.id, 'Ekteki resimde hangi sayı yazıyor ve arka plan ne renk? Tek satırda, Türkçe yaz. Araç kullanma.', { attachments: [img.id] }).done
    const seen = last()
    results.image = { content: seen?.content, error: seen?.meta?.error ?? null }
    console.log(JSON.stringify(results.image))
    expect(seen?.meta?.error ?? null).toBeNull()
    expect(seen?.content ?? '').toMatch(/42/)
    expect(seen?.content ?? '').toMatch(/kırmızı/i)
  })
})
