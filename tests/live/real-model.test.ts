// Gerçek yerel modelle canlı test (kabul testleri 2 ve 3). `npm run test:live`
// Ollama (11434) veya LM Studio (1234) çalışıyor ve en az bir model yüklüyse çalışır; yoksa atlanır.
// Adres: CP_LIVE_OLLAMA_URL / CP_LIVE_LMSTUDIO_URL. Model seçimi: CP_LIVE_MODEL (ör. "gemma4:12b"), yoksa adında "gemma" geçen ilk model, yoksa ilk model.
// Sahte veri yok: sağlayıcı algılama, model listesi ve akış uygulamanın kendi kodudur.
import { describe, it, expect, afterAll } from 'vitest'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync, realpathSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { openDatabase } from '../../src/main/persistence/db'
import { createRepos } from '../../src/main/persistence/repositories'
import { SettingsService } from '../../src/main/settings'
import { AgentRuntime } from '../../src/main/agent/runtime'
import { createDefaultRegistry } from '../../src/main/tools/registry'
import { PermissionEngine } from '../../src/main/permissions/permission-engine'
import { PtyManager } from '../../src/main/terminal/pty-manager'
import { BackupStore } from '../../src/main/changes/revert'
import { ProviderRegistry } from '../../src/main/providers/registry'
import { ModelCatalog } from '../../src/main/providers/catalog'
import { SecretStore, type Cipher } from '../../src/main/security/secrets'

const noCipher: Cipher = {
  isEncryptionAvailable: () => false,
  encryptString: () => Buffer.alloc(0),
  decryptString: () => ''
}

const base = realpathSync.native(mkdtempSync(path.join(os.tmpdir(), 'cp-live-')))
const { db } = openDatabase(':memory:')
const repos = createRepos(db)
const settings = new SettingsService(repos.kv)
// Varsayılan adresler dışındaki sunucular için (ör. başka port): CP_LIVE_OLLAMA_URL, CP_LIVE_LMSTUDIO_URL
if (process.env.CP_LIVE_OLLAMA_URL) settings.update({ providers: { ollama: { baseUrl: process.env.CP_LIVE_OLLAMA_URL } } })
if (process.env.CP_LIVE_LMSTUDIO_URL) settings.update({ providers: { lmstudio: { baseUrl: process.env.CP_LIVE_LMSTUDIO_URL } } })
const providers = new ProviderRegistry(settings, new SecretStore(db, noCipher), repos.customProviders)
const catalog = new ModelCatalog(settings, providers, repos.customProviders, repos.kv)

const local = (await catalog.status(true)).filter((p) => p.locality === 'local' && p.connected && p.models.length)
const all = local.flatMap((p) => p.models)
const wanted = process.env.CP_LIVE_MODEL
const target = (wanted ? all.find((m) => m.id === wanted) : undefined) ?? all.find((m) => /gemma/i.test(m.id)) ?? all[0]

if (!target) console.log('[canlı test] Çalışan Ollama/LM Studio veya yüklü model bulunamadı — atlanıyor.', JSON.stringify((await catalog.status()).filter((p) => p.locality === 'local').map((p) => [p.baseUrl, p.connected, p.error, p.models.length])))
else console.log(`[canlı test] ${target.providerId} / ${target.id} (araç desteği: ${target.capabilities.tools})`)

const ptys = new PtyManager({ onData: () => {}, onExit: () => {} })
afterAll(() => {
  ptys.disposeAll()
  rmSync(base, { recursive: true, force: true })
})

function agentFor(mode: 'ask' | 'auto' | 'bypass'): AgentRuntime {
  settings.update({ permissions: { defaultMode: mode } })
  const agent: AgentRuntime = new AgentRuntime({
    repos,
    settings,
    catalog,
    registry: createDefaultRegistry(),
    permissions: new PermissionEngine(),
    ptys,
    backups: new BackupStore(path.join(base, 'backups')),
    providers,
    // Onay isteyen bir araç olursa reddedilir: okuma işlemleri Otomatik modda zaten onaysızdır
    emit: (e) => {
      if (e.type === 'tool' && e.toolCall.status === 'pending_approval') setTimeout(() => agent.approve(e.toolCall.id, 'deny'), 5)
    }
  })
  return agent
}

describe.skipIf(!target)('Gerçek yerel model', () => {
  it('kabul testi 2: model bağlanır ve cevap verir', { timeout: 600_000 }, async () => {
    const root = path.join(base, 'p2')
    mkdirSync(root, { recursive: true })
    const p = repos.projects.upsert('p2', root)
    const s = repos.sessions.create(p.id, 'canlı', target!.providerId, target!.id)
    const agent = agentFor('auto')
    await agent.send(s.id, 'Yalnızca "Merhaba" kelimesiyle cevap ver.').done
    const msgs = repos.messages.list(s.id)
    const answer = msgs.filter((m) => m.role === 'assistant').at(-1)
    expect(msgs.find((m) => m.role === 'assistant' && m.meta?.error), JSON.stringify(msgs.at(-1))).toBeUndefined()
    expect(answer?.content.trim().length ?? 0).toBeGreaterThan(0)
    console.log(`[canlı test] yanıt: ${answer!.content.slice(0, 200)}`)
  })

  it('kabul testi 3: model read_file aracıyla proje dosyasını okur', { timeout: 900_000 }, async () => {
    const root = path.join(base, 'p3')
    mkdirSync(root, { recursive: true })
    writeFileSync(path.join(root, 'gizli-not.txt'), 'Proje kodu: KOD-4729\n')
    const p = repos.projects.upsert('p3', root)
    const s = repos.sessions.create(p.id, 'canlı araç', target!.providerId, target!.id)
    const agent = agentFor('auto')
    await agent.send(s.id, 'gizli-not.txt dosyasını read_file aracıyla oku ve içindeki proje kodunu bana yaz.').done
    const calls = repos.toolCalls.listBySession(s.id)
    const answer = repos.messages.list(s.id).filter((m) => m.role === 'assistant').at(-1)
    console.log(`[canlı test] araçlar: ${calls.map((c) => `${c.tool}:${c.status}`).join(', ')} — yanıt: ${answer?.content.slice(0, 200)}`)
    expect(calls.some((c) => c.tool === 'read_file' && c.status === 'done')).toBe(true)
    expect(answer?.content ?? '').toMatch(/4729/)
  })
})
