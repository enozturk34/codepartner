// Fiyat/performans (F/P) testi: aynı tek sayfalık web sitesi görevi, gerçek CodePartner ajan döngüsünde (Manual mod,
// varsayılan efor) sırayla her modele verilir. Bütçe kilidi: toplam CP_MAX_USD (varsayılan $1) ve model başına eşit pay;
// her istekten ÖNCE en kötü maliyet ayrılır, aşılacaksa istek gönderilmez.
//   npm run test:real -- site --max-usd 1
// Çıktılar: tests/live/phase97/results/site-fp/<model>/ (site dosyaları) ve site-fp.json (maliyet, süre, adım).
import { describe, it, afterAll } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { streamChat } from '../../src/main/providers/openai-compatible'
import { fetchOpenRouterCatalog } from '../../src/main/providers/openrouter'
import type { ProviderUsage } from '../../src/main/usage/usage-engine'
import { LiveReport, SpendGuard, env, num } from './phase97/common'

const KEY = env('OPENROUTER_API_KEY')
const BASE = 'https://openrouter.ai/api/v1'
const MODELS = (env('CP_SITE_MODELS') ?? 'meta/muse-ember,particle-ai/particle-1,deepseek/deepseek-v4-pro,z-ai/glm-5.3-flash,meta/muse-spark-1.3-contributor').split(',').map((s) => s.trim()).filter(Boolean)
const total = new SpendGuard(num('CP_MAX_USD', 1))
const PER_MODEL = total.maxUsd / MODELS.length
const LIMIT_MIN = num('CP_SITE_MINUTES', 12)
const OUT = path.resolve(import.meta.dirname, 'phase97', 'results', 'site-fp')
const report = new LiveReport('site-fp', [KEY ?? ''])

const TASK = `Bu klasörde tek sayfalık, modern görünen bir web sitesi yap: "Nova" adlı hayali bir yapay zekâ destekli kişisel finans uygulamasının tanıtım (landing) sayfası.
Gereksinimler:
- Tek dosya: index.html (CSS ve gerekirse JS aynı dosyada; harici kütüphane, CDN veya resim dosyası kullanma; görseller için CSS/SVG kullan).
- 2026 standartlarında kalite: güçlü tipografi, tutarlı renk sistemi, iyi boşluk kullanımı, ince animasyonlar, koyu/açık uyumlu ya da bilinçli tek tema.
- Bölümler: üst menü, etkileyici hero (başlık, alt başlık, iki çağrı düğmesi, ürün görseli yerine CSS/SVG ile çizilmiş bir arayüz mockup'ı), özellikler, nasıl çalışır, fiyatlandırma (3 paket), kullanıcı yorumları, SSS, alt bilgi.
- Tam duyarlı (mobil uyumlu) ve erişilebilir (anlamlı HTML, kontrast, odak durumları).
- Metinler Türkçe.
Bitirince dosyayı oluşturduğunu kısaca bildir.`

const rows: Array<Record<string, unknown>> = []
afterAll(() => {
  report.meta.models = rows
  report.meta.budget = { totalUsd: total.maxUsd, perModelUsd: PER_MODEL, spentUsd: total.spent }
  report.write()
})

describe.skipIf(!KEY)('F/P: tek sayfalık web sitesi (gerçek ajan, Manual mod)', () => {
  it('modeller sırayla görevlendirilir; site, maliyet ve süre kaydedilir', async () => {
    const { openDatabase } = await import('../../src/main/persistence/db')
    const { createRepos } = await import('../../src/main/persistence/repositories')
    const { SettingsService } = await import('../../src/main/settings')
    const { SecretStore } = await import('../../src/main/security/secrets')
    const { ProviderRegistry, secretNameFor } = await import('../../src/main/providers/registry')
    const { AgentRuntime } = await import('../../src/main/agent/runtime')
    const { createDefaultRegistry } = await import('../../src/main/tools/registry')
    const { PermissionEngine } = await import('../../src/main/permissions/permission-engine')
    const { PtyManager } = await import('../../src/main/terminal/pty-manager')
    const { BackupStore } = await import('../../src/main/changes/revert')

    const catalog = await fetchOpenRouterCatalog(BASE)
    fs.mkdirSync(OUT, { recursive: true })
    for (const id of MODELS) {
      const model = catalog.find((m) => m.id === id)
      const slug = id.replace(/[/:]/g, '_')
      const row: Record<string, unknown> = { id, name: model?.displayName ?? id }
      rows.push(row)
      if (!model?.pricing) {
        row.status = 'katalogda yok veya fiyatı yok'
        report.add({ id: slug, title: id, verdict: 'FAIL', detail: String(row.status) })
        continue
      }
      const p = model.pricing
      const mine = new SpendGuard(PER_MODEL)
      const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'cp-site-')))
      const root = path.join(dir, 'site')
      fs.mkdirSync(root)
      const ptys = new PtyManager({ onData: () => {}, onExit: () => {} })
      const calls: Array<ProviderUsage | null> = []
      const trace: Array<Record<string, unknown>> = []
      const callTimes: number[] = []
      const t0 = Date.now()
      try {
        const { db } = openDatabase(':memory:')
        const repos = createRepos(db)
        const settings = new SettingsService(repos.kv)
        // Kullanıcının kurulumu: Manual mod, varsayılan efor, izinleri atla (onay penceresi olmadan dosya yazımı)
        settings.update({ modes: { default: 'manual' }, agent: { reasoningEffort: 'default' }, permissions: { defaultMode: 'bypass' } } as never)
        const cipher = { isEncryptionAvailable: () => true, encryptString: (x: string) => Buffer.from(x), decryptString: (b: Buffer) => b.toString() }
        const secrets = new SecretStore(db, cipher)
        secrets.set(secretNameFor('openrouter'), KEY!)
        const stream: typeof streamChat = async function* (o) {
          const chars = JSON.stringify(o.messages).length + JSON.stringify(o.tools ?? []).length
          const outCap = o.maxTokens ?? 16_384
          const worst = (chars / 3) * Math.max(p.prompt, p.cacheWrite ?? p.prompt * 2) + outCap * p.completion
          mine.reserve(worst, `${id} isteği ${calls.length + 1} (model payı $${PER_MODEL.toFixed(2)})`)
          total.reserve(worst, `${id} isteği ${calls.length + 1} (toplam bütçe)`)
          let usage: ProviderUsage | null = null
          calls.push(null)
          callTimes.push(Date.now() - t0)
          const k = calls.length - 1
          try {
            for await (const e of streamChat(o)) {
              if (e.type === 'usage') {
                const { type: _t, ...u } = e
                usage = u
                calls[k] = u
              }
              yield e
            }
          } finally {
            mine.add(usage?.costUsd, worst)
            total.add(usage?.costUsd, worst)
          }
        }
        const agent = new AgentRuntime({
          repos,
          settings,
          catalog: { find: async () => model, status: async () => [] } as never,
          registry: createDefaultRegistry(),
          permissions: new PermissionEngine(),
          ptys,
          backups: new BackupStore(path.join(dir, 'b')),
          providers: new ProviderRegistry(settings, secrets, repos.customProviders),
          stream,
          emit: (ev: { type: string }) => {
            const e = ev as Record<string, unknown>
            trace.push({ t: Date.now() - t0, type: e.type, ...(e.type === 'delta' || e.type === 'reasoning' ? {} : { d: JSON.stringify(e).slice(0, 400) }) })
          }
        })
        const proj = repos.projects.upsert('site', root)
        const sess = repos.sessions.create(proj.id, 'F/P site', 'openrouter', id)
        // Model başına süre sınırı: takılan akış diğer modelleri bekletmesin; o ana kadar yazılan dosyalar korunur
        const r = agent.send(sess.id, TASK)
        let timedOut = false
        const timer = setTimeout(() => {
          timedOut = true
          agent.cancel(r.requestId)
        }, LIMIT_MIN * 60_000)
        await r.done.catch(() => {})
        clearTimeout(timer)
        row.timedOut = timedOut
        // Teşhis: olay zaman çizelgesi (art arda gelen akış parçaları tek satır) ve oturumdaki mesajlar
        row.trace = trace.filter((x, i) => !(x.d === undefined && trace[i - 1]?.type === x.type))
        row.messages = repos.messages.list(sess.id).map((m) => ({ role: m.role, content: m.content.slice(0, 300), meta: JSON.stringify(m.meta ?? {}).slice(0, 600) }))
        row.callTimes = callTimes
        const msgs = repos.messages.list(sess.id)
        const last = [...msgs].reverse().find((m) => m.role === 'assistant')
        const tot = repos.usage.totalsForSession(sess.id)
        const html = fs.existsSync(path.join(root, 'index.html')) ? fs.readFileSync(path.join(root, 'index.html'), 'utf8') : null
        const dest = path.join(OUT, slug)
        fs.rmSync(dest, { recursive: true, force: true })
        fs.cpSync(root, dest, { recursive: true })
        Object.assign(row, {
          status: (html ? 'site üretildi' : 'index.html yok') + (timedOut ? ` (${LIMIT_MIN} dk sınırında durduruldu)` : ''),
          error: last?.meta?.error ?? null,
          seconds: Math.round((Date.now() - t0) / 1000),
          requests: calls.length,
          inputTokens: tot.input,
          cachedTokens: tot.cached,
          outputTokens: tot.output,
          costUsd: tot.costUsd ?? mine.spent,
          htmlBytes: html?.length ?? 0,
          files: fs.readdirSync(root),
          reply: (last?.content ?? '').slice(0, 400)
        })
        report.add({ id: slug, title: id, verdict: html ? 'PASS' : 'FAIL', detail: `${row.status}; ${row.seconds} sn, ${row.requests} istek, $${Number(row.costUsd).toFixed(4)}, ${row.htmlBytes} bayt${row.error ? `; hata: ${String(row.error).slice(0, 200)}` : ''}` })
      } catch (e) {
        Object.assign(row, { status: 'hata', error: e instanceof Error ? e.message : String(e), seconds: Math.round((Date.now() - t0) / 1000), requests: calls.length, costUsd: mine.spent })
        report.add({ id: slug, title: id, verdict: 'FAIL', detail: String(row.error).slice(0, 300) })
      } finally {
        ptys.disposeAll()
        fs.rmSync(dir, { recursive: true, force: true })
      }
    }
    report.add({ id: 'budget', title: 'Toplam harcama', verdict: total.spent <= total.maxUsd ? 'PASS' : 'FAIL', detail: `$${total.spent.toFixed(4)} / $${total.maxUsd}` })
  }, 3_600_000)
})
