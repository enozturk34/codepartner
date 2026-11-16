// 1.0.5 — Gerçek Claude Code (abonelik), Intelligent + Orchestrator, oturum modeli Opus: basit iş Haiku ile yapılır.
// Doğrulama CLI'ın kendi bildirdiği modelden (stream-json init) yapılır. Abonelik uygun değilse atlanır.
//   npx vitest run -c vitest.live.config.mts tests/live/claude-tier.live.test.ts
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
import type { ModelCatalog } from '../../src/main/providers/catalog'

const cipher: Cipher = { isEncryptionAvailable: () => true, encryptString: (s) => Buffer.from(s).reverse(), decryptString: (b) => Buffer.from(b).reverse().toString() }
const cli = await claudeCliStatus()
const sig = cli.installed && cli.path ? await readSignature(cli.path) : null
const comp = subscriptionCompliance({ cli, signature: sig, attest: { commercialTerms: true, ownAccount: true } })
const base = realpathSync.native(mkdtempSync(path.join(os.tmpdir(), 'cp-live-tier-')))
const ptys = new PtyManager({ onData: () => {}, onExit: () => {} })
const results: Record<string, unknown> = {}
afterAll(() => {
  ptys.disposeAll()
  writeFileSync(path.join(import.meta.dirname, 'last-claude-tier.json'), JSON.stringify({ at: new Date().toISOString(), results }, null, 2))
  rmSync(base, { recursive: true, force: true })
})

describe.skipIf(!comp.allowed)('gerçek Claude kademesi (Intelligent, abonelik)', { timeout: 5 * 60_000 }, () => {
  it('Opus seçili, basit iş → CLI Haiku ile çalışır; gerekçe kaydedilir; kullanım abonelikten', async () => {
    const root = path.join(base, 'proj')
    mkdirSync(root, { recursive: true })
    writeFileSync(path.join(root, 'README.md'), '# Demo\nBu proje bir yapılacaklar listesi uygulamasıdır.\n')
    const { db } = openDatabase(':memory:')
    const repos = createRepos(db)
    const settings = new SettingsService(repos.kv)
    settings.update({
      permissions: { defaultMode: 'auto' },
      modes: { default: 'intelligent' },
      orchestrator: { enabled: true, planApproval: 'auto' },
      claudeAgent: { dataAck: true, maxTurns: 4, authMode: 'subscription', subscriptionAttest: { commercialTerms: true, ownAccount: true, at: Date.now() } }
    })
    const agent = new AgentRuntime({
      repos,
      settings,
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
    const s = repos.sessions.create(p.id, 'Yeni sohbet', 'claude-agent', 'opus')
    const t0 = Date.now()
    await agent.send(s.id, 'README dosyasını oku ve projeyi tek cümleyle özetle.').done
    const main = repos.agents.list({ rootSessionId: s.id }).find((a) => a.role === 'main')!
    const reply = [...repos.messages.list(s.id)].reverse().find((m) => m.role === 'assistant')
    const notes = repos.agentEvents.list(main.id).filter((x) => x.type === 'PlanNote').map((x) => (x.data as { note?: string }).note)
    const usage = repos.usage.list({}, 50).map((u) => ({ model: u.modelId, backend: u.backend, cost: u.costUsd, in: u.inputTokens, out: u.outputTokens }))
    results.run = { mainModel: main.modelId, status: main.status, reply: reply?.content?.slice(0, 300), error: reply?.meta?.error ?? null, notes, usage, ms: Date.now() - t0 }
    console.log(JSON.stringify(results.run, null, 2))
    expect(reply?.meta?.error ?? null).toBeNull()
    expect(main.modelId ?? '').toMatch(/haiku/i)
    expect(notes.some((n) => /Claude Haiku/.test(n ?? ''))).toBe(true)
    expect(usage.every((u) => u.backend === 'claude-subscription' && u.cost === 0)).toBe(true)
  })
})
