// Aşama 10.6 — Free Mode, GERÇEK sağlayıcılarla (mock sonuçlarından ayrı raporlanır).
//   npx vitest run -c vitest.live.config.mts tests/live/free-mode.live.test.ts
// F1–F3: GERÇEK OpenRouter herkese açık kataloğu (GET /models, GET /models/{id}/endpoints) — API anahtarı GEREKMEZ, ücret yok.
//        Güvenlik katmanının gerçek fiyat verisiyle ücretli/değişken/yönlendirici modelleri reddettiği, $0 modelleri tüm uç
//        noktalarıyla doğruladığı denetlenir. Sohbet isteği GÖNDERİLMEZ.
// F4:    GERÇEK Ollama ile Free Mode görevi (GPU kullanır) — yalnızca CP_LIVE_OLLAMA=1 verilirse; aksi halde NOT TESTED.
// F5:    GERÇEK OpenRouter ücretsiz model sohbeti — geçerli anahtar (OPENROUTER_API_KEY, sk-or-…) yoksa NOT TESTED. Anahtar
//        hiçbir yere yazılmaz. Yalnızca güvenlik katmanından geçen ($0 doğrulanmış) model çağrılır.
// Sonuç: tests/live/last-free-mode.json
import { describe, it, afterAll } from 'vitest'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync, realpathSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fetchOpenRouterCatalog, fetchOpenRouterEndpoints, pricingAllZero } from '../../src/main/providers/openrouter'
import { FreeModeGuard } from '../../src/main/modes/free-guard'
import { DEFAULT_SETTINGS, SettingsService } from '../../src/main/settings'
import { openDatabase } from '../../src/main/persistence/db'
import { createRepos } from '../../src/main/persistence/repositories'
import { AgentRuntime } from '../../src/main/agent/runtime'
import { createDefaultRegistry } from '../../src/main/tools/registry'
import { PermissionEngine } from '../../src/main/permissions/permission-engine'
import { PtyManager } from '../../src/main/terminal/pty-manager'
import { BackupStore } from '../../src/main/changes/revert'
import { ProviderRegistry, secretNameFor } from '../../src/main/providers/registry'
import { ModelCatalog } from '../../src/main/providers/catalog'
import { SecretStore, type Cipher } from '../../src/main/security/secrets'
import type { ChatStreamEvent, ModelInfo } from '../../src/shared/types'

type Verdict = 'PASS' | 'FAIL' | 'NOT TESTED'
const checks: Array<{ id: string; title: string; verdict: Verdict; detail: string }> = []
const RAW_KEY = process.env.OPENROUTER_API_KEY ?? ''
const OR_KEY = /^sk-or-[\w-]{20,}$/.test(RAW_KEY) ? RAW_KEY : ''
const add = (id: string, title: string, verdict: Verdict, detail: string): void => {
  const d = OR_KEY ? detail.split(OR_KEY).join('***') : detail
  checks.push({ id, title, verdict, detail: d })
  console.log(`  [${verdict}] ${id} ${title} — ${d}`)
}
const BASE = 'https://openrouter.ai/api/v1'
const cipher: Cipher = { isEncryptionAvailable: () => true, encryptString: (s) => Buffer.from(s).reverse(), decryptString: (b) => Buffer.from(b).reverse().toString() }

afterAll(() => {
  const out = { at: new Date().toISOString(), checks }
  writeFileSync(path.join(__dirname, 'last-free-mode.json'), JSON.stringify(out, null, 2))
})

describe('Free Mode — gerçek sağlayıcılar', () => {
  let catalog: ModelInfo[] = []

  it('F1 gerçek OpenRouter kataloğu: fiyat kuralı ada güvenmez; -1 ve yönlendiriciler reddedilir', async () => {
    try {
      catalog = await fetchOpenRouterCatalog(BASE)
    } catch (err) {
      add('F1', 'Gerçek OpenRouter kataloğu', 'NOT TESTED', `Katalog alınamadı: ${err instanceof Error ? err.message : String(err)}`)
      return
    }
    const named = catalog.filter((m) => m.id.endsWith(':free'))
    const zero = catalog.filter((m) => m.zeroPriceVerified)
    const namedButPaid = named.filter((m) => !m.zeroPriceVerified)
    const variable = catalog.filter((m) => m.pricingVariable)
    const guard = new FreeModeGuard({
      settings: () => ({ ...structuredClone(DEFAULT_SETTINGS), modes: { default: 'free', free: { allowCloud: true, cloudAck: true, allowMcp: false } } }),
      provider: (id) => ({ id, name: id, locality: 'cloud', enabled: true, chatBaseUrl: BASE, kind: 'openrouter' }),
      openRouterCatalog: async () => catalog,
      record: () => {}
    })
    const routers = catalog.filter((m) => m.id.startsWith('openrouter/')).map((m) => ({ id: m.id, ok: guard.precheck({ providerId: 'openrouter', modelId: m.id }, m).ok }))
    const paidSample = catalog.filter((m) => m.pricing && (m.pricing.prompt > 0 || m.pricing.completion > 0)).slice(0, 25)
    const paidPassed = paidSample.filter((m) => guard.precheck({ providerId: 'openrouter', modelId: m.id }, m).ok)
    const variablePassed = variable.filter((m) => guard.precheck({ providerId: 'openrouter', modelId: m.id }, m).ok)
    const ok = routers.every((r) => !r.ok) && paidPassed.length === 0 && variablePassed.length === 0 && zero.length > 0
    add(
      'F1',
      'Gerçek katalog ön denetimi',
      ok ? 'PASS' : 'FAIL',
      `${catalog.length} model; adı ":free" ${named.length}, tüm fiyat alanları $0 ${zero.length}, adı ":free" ama fiyatı $0 olmayan ${namedButPaid.length}` +
        `${namedButPaid.length ? ` (${namedButPaid.slice(0, 3).map((m) => m.id).join(', ')})` : ''}, değişken fiyat ${variable.length}; yönlendirici modeller: ${routers.map((r) => `${r.id}=${r.ok ? 'GEÇTİ(!)' : 'reddedildi'}`).join(', ')}; ` +
        `ücretli örnek ${paidSample.length} → geçen ${paidPassed.length}`
    )
  }, 60_000)

  it('F2 gerçek uç nokta fiyatları: $0 modellerin tüm uç noktaları doğrulanır, ücretli modelin uç noktası reddedilir', async () => {
    if (!catalog.length) {
      add('F2', 'Gerçek uç nokta fiyatları', 'NOT TESTED', 'Katalog yok')
      return
    }
    const guard = new FreeModeGuard({
      settings: () => ({ ...structuredClone(DEFAULT_SETTINGS), modes: { default: 'free', free: { allowCloud: true, cloudAck: true, allowMcp: false } } }),
      provider: (id) => ({ id, name: id, locality: 'cloud', enabled: true, chatBaseUrl: BASE, kind: 'openrouter' }),
      openRouterCatalog: async () => catalog,
      record: () => {}
    })
    const free = catalog.filter((m) => m.zeroPriceVerified && !m.id.startsWith('openrouter/')).slice(0, 6)
    const rows: string[] = []
    let consistent = true
    for (const m of free) {
      const v = await guard.verify({ providerId: 'openrouter', modelId: m.id })
      let eps: string
      try {
        const list = await fetchOpenRouterEndpoints(BASE, m.id)
        const allZero = list.length > 0 && list.every((e) => pricingAllZero(e.pricing))
        if (allZero !== v.ok) consistent = false
        eps = `${list.length} uç nokta, hepsi $0=${allZero}`
      } catch (err) {
        eps = `uç nokta alınamadı (${err instanceof Error ? err.message : String(err)})`
        if (v.ok) consistent = false
      }
      rows.push(`${m.id}: ${v.ok ? 'DOĞRULANDI' : `reddedildi (${v.reason})`}; ${eps}`)
    }
    const paid = catalog.find((m) => m.pricing && m.pricing.completion > 0 && !m.id.startsWith('openrouter/'))
    let paidOk = false
    if (paid) {
      const v = await guard.verify({ providerId: 'openrouter', modelId: paid.id })
      paidOk = !v.ok
      rows.push(`ücretli ${paid.id}: ${v.ok ? 'GEÇTİ(!)' : 'reddedildi'}`)
    }
    add('F2', 'Gerçek uç nokta fiyatlarıyla doğrulama', consistent && paidOk && free.length > 0 ? 'PASS' : 'FAIL', rows.join(' | '))
  }, 120_000)

  it('F3 gerçek katalogla Free Mode seçimi: yerel model yokken yalnızca doğrulanmış $0 model seçilir (istek gönderilmez)', async () => {
    if (!catalog.length) {
      add('F3', 'Gerçek katalogla seçim', 'NOT TESTED', 'Katalog yok')
      return
    }
    const base = realpathSync.native(mkdtempSync(path.join(os.tmpdir(), 'cp-live-free-')))
    const ptys = new PtyManager({ onData: () => {}, onExit: () => {} })
    try {
      const db = openDatabase(':memory:').db
      const repos = createRepos(db)
      const settings = new SettingsService(repos.kv)
      settings.update({ providers: { ollama: { enabled: false }, lmstudio: { enabled: false } }, modes: { default: 'free', free: { allowCloud: true, cloudAck: true, allowMcp: false } } })
      const secrets = new SecretStore(db, cipher)
      secrets.set(secretNameFor('openrouter'), 'sk-or-v1-yalnizca-katalog-testi-istek-gonderilmez')
      const providers = new ProviderRegistry(settings, secrets, repos.customProviders)
      const cat = new ModelCatalog(settings, providers, repos.customProviders, repos.kv)
      const sent: string[] = []
      const agent = new AgentRuntime({
        repos, settings, catalog: cat, registry: createDefaultRegistry(), permissions: new PermissionEngine(), ptys, backups: new BackupStore(path.join(base, 'b')), providers,
        // Sohbet isteği gönderilmez: seçim ve güvenlik denetimi gerçek veriyle yapılır, model çağrısı burada kesilir
        stream: async function* (o) {
          sent.push(o.model)
          yield { type: 'text', delta: 'kesildi' }
          yield { type: 'done', finishReason: 'stop' }
        },
        emit: () => {}
      })
      const root = path.join(base, 'proj')
      mkdirSync(root, { recursive: true })
      const p = repos.projects.upsert('p', root)
      const paid = catalog.find((m) => m.pricing && m.pricing.completion > 0 && !m.id.startsWith('openrouter/'))!
      const s = repos.sessions.create(p.id, 's', 'openrouter', paid.id)
      await agent.send(s.id, 'Bu fonksiyondaki küçük hatayı düzelt').done
      const chosen = sent[0]
      const info = catalog.find((m) => m.id === chosen)
      const eps = chosen ? await fetchOpenRouterEndpoints(BASE, chosen).catch(() => []) : []
      const ok = !!chosen && sent.every((m) => m === chosen) && chosen !== paid.id && !!info?.zeroPriceVerified && eps.length > 0 && eps.every((e) => pricingAllZero(e.pricing))
      add('F3', 'Gerçek katalogla Free Mode seçimi', ok ? 'PASS' : chosen ? 'FAIL' : 'FAIL', chosen ? `oturum modeli (ücretli) ${paid.id} yerine seçilen: ${chosen} (${eps.length} uç nokta, hepsi $0). Sohbet isteği gönderilmedi (akış test içinde kesildi).` : `model seçilmedi: ${repos.messages.list(s.id).at(-1)?.meta?.error ?? '?'}`)
    } finally {
      ptys.disposeAll()
      rmSync(base, { recursive: true, force: true })
    }
  }, 120_000)

  it('F4 gerçek Ollama ile Free Mode görevi ($0, yerel)', async () => {
    if (process.env.CP_LIVE_OLLAMA !== '1') {
      add('F4', 'Gerçek Ollama ile Free Mode', 'NOT TESTED', 'GPU kullanır; CP_LIVE_OLLAMA=1 verilmedi (kullanıcı onayı bekleniyor)')
      return
    }
    const base = realpathSync.native(mkdtempSync(path.join(os.tmpdir(), 'cp-live-free-')))
    const ptys = new PtyManager({ onData: () => {}, onExit: () => {} })
    let usedModel: string | null = null
    try {
      const db = openDatabase(':memory:').db
      const repos = createRepos(db)
      const settings = new SettingsService(repos.kv)
      settings.update({ agent: { toolsEnabled: false }, providers: { lmstudio: { enabled: false }, openrouter: { enabled: false } }, modes: { default: 'free' } })
      const providers = new ProviderRegistry(settings, new SecretStore(db, cipher), repos.customProviders)
      const cat = new ModelCatalog(settings, providers, repos.customProviders, repos.kv)
      const events: ChatStreamEvent[] = []
      const agent = new AgentRuntime({ repos, settings, catalog: cat, registry: createDefaultRegistry(), permissions: new PermissionEngine(), ptys, backups: new BackupStore(path.join(base, 'b')), providers, emit: (e) => events.push(e) })
      const root = path.join(base, 'proj')
      mkdirSync(root, { recursive: true })
      const p = repos.projects.upsert('p', root)
      // Oturum modeli bilerek ücretli bir bulut modeli: Free Mode yerel modeli seçmeli
      const s = repos.sessions.create(p.id, 's', 'openrouter', 'anthropic/claude-sonnet-x')
      const t0 = Date.now()
      await agent.send(s.id, 'Tek cümleyle merhaba de.').done
      const mode = events.find((e) => e.type === 'mode') as Extract<ChatStreamEvent, { type: 'mode' }> | undefined
      if (mode?.model?.providerId === 'ollama') usedModel = mode.model.modelId
      const usage = repos.usage.listByAgents(repos.agents.listByRoots([s.id]).map((a) => a.id))
      const last = repos.messages.list(s.id).at(-1)
      const ok = mode?.model?.providerId === 'ollama' && usage.length > 0 && usage.every((u) => u.locality === 'local' && (u.costUsd ?? 0) === 0) && !!last?.content && !last.meta?.error
      add('F4', 'Gerçek Ollama ile Free Mode', ok ? 'PASS' : 'FAIL', `model ${mode?.model?.modelId ?? '?'}; ${usage.length} çağrı, ${usage.reduce((n, u) => n + (u.inputTokens ?? 0) + (u.outputTokens ?? 0), 0)} token, maliyet $0; ${Math.round((Date.now() - t0) / 1000)} sn; yanıt: ${(last?.content ?? last?.meta?.error ?? '').slice(0, 80)}`)
    } finally {
      ptys.disposeAll()
      rmSync(base, { recursive: true, force: true })
      // GPU'yu temiz bırak (diğer gerçek testler gibi): kullanılan yerel model hemen boşaltılır
      if (usedModel) await fetch('http://127.0.0.1:11434/api/generate', { method: 'POST', body: JSON.stringify({ model: usedModel, keep_alive: 0 }) }).catch(() => null)
    }
  }, 300_000)

  it('F5 gerçek OpenRouter ücretsiz model sohbeti', async () => {
    if (!OR_KEY) {
      add('F5', 'Gerçek OpenRouter ücretsiz sohbet', 'NOT TESTED', `Geçerli OpenRouter anahtarı yok (ortamdaki değer ${RAW_KEY ? 'sk-or- biçiminde değil / yer tutucu' : 'boş'}). Ücretli istek başlatılmadı.`)
      return
    }
    add('F5', 'Gerçek OpenRouter ücretsiz sohbet', 'NOT TESTED', 'Anahtar var ama bu aşamada otomatik çalıştırılmadı; kullanıcı onayıyla ayrı çalıştırılmalı')
  })
})
