// Aşama 9.4: yerel bağlam önbelleği (dosya hash/mtime/boyut) ve güvenli yanıt önbelleği.
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, realpathSync, utimesSync, statSync } from 'node:fs'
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
import { ProjectFiles } from '../src/main/tools/project-files'
import { findRelevantFiles } from '../src/main/agent/retrieval'
import { extractTerms } from '../src/main/agent/context-cache'
import { projectSnapshot, responseCacheEligible } from '../src/main/agent/response-cache'
import { cacheAnalytics } from '../src/main/usage/cache-analytics'
import type { ModelCatalog } from '../src/main/providers/catalog'
import type { ProviderChatEvent } from '../src/main/providers/openai-compatible'
import type { ModelInfo, SubagentRole } from '../src/shared/types'

const cipher: Cipher = { isEncryptionAvailable: () => true, encryptString: (s) => Buffer.from(s).reverse(), decryptString: (b) => Buffer.from(b).reverse().toString() }

let dir: string
let ptys: PtyManager
beforeEach(() => {
  dir = realpathSync.native(mkdtempSync(path.join(os.tmpdir(), 'cp-lcache-')))
  ptys = new PtyManager({ onData: () => {}, onExit: () => {} })
})
afterEach(() => {
  ptys.disposeAll()
  rmSync(dir, { recursive: true, force: true })
})

function project(): { root: string; repos: Repos; projectId: string } {
  const root = path.join(dir, 'proj')
  mkdirSync(path.join(root, 'src'), { recursive: true })
  writeFileSync(path.join(root, 'src', 'payment-service.ts'), 'export function charge(amount: number) { return amount }\n')
  writeFileSync(path.join(root, 'src', 'other.ts'), 'export const z = 1\n')
  const { db } = openDatabase(':memory:')
  const repos = createRepos(db)
  return { root, repos, projectId: repos.projects.upsert('p', root).id }
}

describe('Yerel bağlam önbelleği', () => {
  it('değişmemiş dosya yeniden okunmaz; içerik değişince geçersiz kılınır; yalnız mtime değişince yeniden dizinlenmez', async () => {
    const { root, repos, projectId } = project()
    const files = new ProjectFiles(root)
    const cache = repos.contextCache
    const q = 'charge fonksiyonu payment'
    const r1 = await findRelevantFiles(files, q, { cache, projectId })
    const uncached = await findRelevantFiles(files, q)
    expect(r1).toEqual(uncached)
    expect(r1[0]!.path).toBe('src/payment-service.ts')
    expect(cache.stats).toMatchObject({ misses: 2, hits: 0 })
    await findRelevantFiles(files, q, { cache, projectId })
    expect(cache.stats).toMatchObject({ misses: 2, hits: 2, invalidated: 0 })
    // Yalnızca zaman damgası değişti (içerik aynı) → SHA-256 eşleşir, yeniden dizinlenmez
    const f = path.join(root, 'src', 'other.ts')
    const t = statSync(f).mtime
    utimesSync(f, t, new Date(t.getTime() + 5000))
    await findRelevantFiles(files, q, { cache, projectId })
    expect(cache.stats).toMatchObject({ revalidated: 1, invalidated: 0 })
    // İçerik değişti → geçersiz kılınır ve yeni içerik kullanılır
    writeFileSync(f, 'export function charge2() { /* charge charge charge payment */ }\n')
    const r2 = await findRelevantFiles(files, q, { cache, projectId })
    expect(cache.stats.invalidated).toBe(1)
    expect(r2.some((x) => x.path === 'src/other.ts' && x.why.includes('içerik'))).toBe(true)
    expect(cache.entries()).toBe(2)
    // Silinen dosya kaydı temizlenir
    expect(cache.prune(projectId, new Set(['src/payment-service.ts']))).toBe(1)
  })

  it('terim dizini sınırlıdır ve küçük harfe çevrilir', () => {
    const t = extractTerms('Charge CHARGE charge_fn ab')
    expect(t.get('charge')).toBe(2)
    expect(t.has('charge_fn')).toBe(true)
    expect(t.has('ab')).toBe(false)
  })
})

describe('Yanıt önbelleği güvenliği', () => {
  it('uygunluk: yalnızca açıkken, sıcaklık 0, salt okunur rol veya araçsız sohbet, yerleşik arka uç', () => {
    const ok = { enabled: true, temperature: 0, protocol: 'native' as const, backend: 'native' as const }
    expect(responseCacheEligible({ ...ok, role: 'research' })).toBe(true)
    expect(responseCacheEligible({ ...ok, role: 'review' })).toBe(true)
    for (const role of ['code', 'test'] as SubagentRole[]) expect(responseCacheEligible({ ...ok, role })).toBe(false)
    // Ana ajan (dosya/terminal/tarayıcı/bilgisayar araçları) asla
    expect(responseCacheEligible({ ...ok, role: null })).toBe(false)
    expect(responseCacheEligible({ ...ok, role: null, protocol: 'none' })).toBe(true)
    expect(responseCacheEligible({ ...ok, role: 'research', temperature: 0.2 })).toBe(false)
    expect(responseCacheEligible({ ...ok, role: 'research', enabled: false })).toBe(false)
    expect(responseCacheEligible({ ...ok, role: 'research', backend: 'claude-agent' })).toBe(false)
  })

  function setup(o: { temperature?: number; enabled?: boolean; modelId?: string } = {}) {
    const p = project()
    const settings = new SettingsService(p.repos.kv)
    settings.update({ permissions: { defaultMode: 'auto' }, agent: { temperature: o.temperature ?? 0 }, caching: { responseCache: o.enabled ?? true } })
    const calls: Array<{ who: string }> = []
    const stream: StreamFn = async function* (opts) {
      const sys = String(opts.messages[0]!.content)
      const who = sys.startsWith("Sen CodePartner'ın araştırma") ? 'research' : 'main'
      calls.push({ who })
      const hasTool = opts.messages.some((m) => m.role === 'tool')
      let evs: ProviderChatEvent[]
      if (who === 'research') {
        evs = !hasTool
          ? [{ type: 'tool_call', id: `r${calls.length}`, name: 'read_file', args: '{"path":"src/payment-service.ts"}' }, { type: 'usage', promptTokens: 300, completionTokens: 10, costUsd: 0.002 }, { type: 'done', finishReason: 'tool_calls' }]
          : [{ type: 'text', delta: 'charge tutarı döndürüyor.' }, { type: 'usage', promptTokens: 400, completionTokens: 20 }, { type: 'done', finishReason: 'stop' }]
      } else {
        const spawned = opts.messages.some((m) => m.role === 'tool')
        evs = !spawned
          ? [{ type: 'tool_call', id: `m${calls.length}`, name: 'spawn_subagent', args: JSON.stringify({ role: 'research', task: 'charge fonksiyonunu incele ve açıkla' }) }, { type: 'done', finishReason: 'tool_calls' }]
          : [{ type: 'text', delta: 'tamam' }, { type: 'done', finishReason: 'stop' }]
      }
      for (const e of evs) yield e
    }
    const model: ModelInfo = { providerId: 'ollama', id: o.modelId ?? 'm', displayName: 'm', capabilities: { text: true, tools: 'yes', streaming: 'yes', vision: 'no', reasoning: 'no', contextLength: 32000 } }
    const { db } = { db: undefined }
    void db
    const agent = new AgentRuntime({
      repos: p.repos,
      settings,
      catalog: { find: async () => model, status: async () => [] } as unknown as ModelCatalog,
      registry: createDefaultRegistry(),
      permissions: new PermissionEngine(),
      ptys,
      backups: new BackupStore(path.join(dir, 'b')),
      providers: new ProviderRegistry(settings, new SecretStore(openDatabase(':memory:').db, cipher), p.repos.customProviders),
      stream,
      emit: () => {}
    })
    const s1 = p.repos.sessions.create(p.projectId, 's1', 'ollama', o.modelId ?? 'm')
    return { ...p, settings, agent, calls, s1: s1.id }
  }

  it('aynı salt okunur alt ajan isteği aynı proje durumunda önbellekten yanıtlanır; ana ajan asla', async () => {
    const e = setup()
    await e.agent.send(e.s1, 'charge araştırması').done
    const first = e.calls.filter((c) => c.who === 'research').length
    expect(first).toBe(2)
    const s2 = e.repos.sessions.create(e.projectId, 's2', 'ollama', 'm')
    await e.agent.send(s2.id, 'charge araştırması').done
    // Araştırma ajanının iki çağrısı da önbellekten; ana ajan yine sağlayıcıya gitti
    expect(e.calls.filter((c) => c.who === 'research').length).toBe(first)
    expect(e.calls.filter((c) => c.who === 'main').length).toBe(4)
    const recs = e.repos.usage.list({ sessionId: s2.id })
    const cached = recs.filter((r) => r.usageSource === 'cache')
    expect(cached).toHaveLength(2)
    expect(cached.every((r) => r.costUsd === 0 && r.costSource === 'cache' && r.inputTokens === null && r.cacheStrategy === 'response-cache')).toBe(true)
    expect(recs.filter((r) => r.usageSource !== 'cache').every((r) => r.agentId && e.repos.agents.get(r.agentId).role === 'main')).toBe(true)
    // Araç yine gerçekten çalıştı (önbellekten gelen read_file çağrısı yürütüldü)
    const sub = e.repos.agents.list({ rootSessionId: s2.id, role: 'research' })[0]!
    expect(sub).toMatchObject({ status: 'completed', toolCalls: 1 })
    const st = e.repos.responseCache.stats()
    expect(st).toMatchObject({ entries: 2, hits: 2, savedInputTokens: 700, savedOutputTokens: 30 })
    expect(st.savedCostUsd).toBeCloseTo(0.002)
    // Raporlarda prompt cache'ten ayrı: yanıt önbelleği kayıtları prompt cache analitiğine girmez
    expect(cacheAnalytics(e.repos, { sessionId: s2.id }).calls).toBe(recs.filter((r) => r.usageSource === 'provider').length)
  })

  it('proje durumu değişince (dosya değişikliği) eşleşmez', async () => {
    const e = setup()
    await e.agent.send(e.s1, 'charge araştırması').done
    const before = e.calls.filter((c) => c.who === 'research').length
    writeFileSync(path.join(e.root, 'src', 'payment-service.ts'), 'export function charge(a: number) { return a * 2 }\n')
    const s2 = e.repos.sessions.create(e.projectId, 's2', 'ollama', 'm')
    await e.agent.send(s2.id, 'charge araştırması').done
    expect(e.calls.filter((c) => c.who === 'research').length).toBe(before + 2)
  })

  it('sıcaklık 0 değilse veya ayar kapalıysa hiçbir şey saklanmaz', async () => {
    for (const o of [{ temperature: 0.2 }, { enabled: false }]) {
      const e = setup(o)
      await e.agent.send(e.s1, 'charge araştırması').done
      expect(e.repos.responseCache.stats().entries).toBe(0)
    }
  })

  it('proje anlık görüntüsü dosya içeriği/boyutu değişince değişir (git olmayan klasör)', async () => {
    const { root } = project()
    const files = new ProjectFiles(root)
    const a = await projectSnapshot(files)
    expect(await projectSnapshot(files)).toBe(a)
    writeFileSync(path.join(root, 'src', 'other.ts'), 'export const z = 22\n')
    expect(await projectSnapshot(files)).not.toBe(a)
  })
})
