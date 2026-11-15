// Aşama 9.7 — Kurulum / yükseltme / kaldırma testi (paketlenmiş Windows installer'ları ile).
//   npm run isolated -- node tests/e2e/upgrade.e2e.mts --old <eski-setup.exe> [--new release/CodePartner-Setup-<sürüm>.exe]
// Beklenen yeni sürüm package.json'dan, beklenen şema sürümü migration sayısından alınır; eski sürüm herhangi biri olabilir.
// Akış: eski sürüm sessiz kurulur → eski sürümde gerçek veri oluşturulur (proje, oturum, sohbet, ayarlar, şifreli
// anahtar, hafıza) → yeni sürüm aynı klasöre sessiz kurulur → ilk açılış: SQLite migration, eski ayarların ve verilerin
// korunması, sağlayıcı bağlantısı, Ajan Yönetim Merkezi, Model Performansı, önbellek ayarları, Claude Agent yapılandırması
// → kapatıp yeniden açma → sessiz kaldırma (dosyalar ve kayıt defteri girdisi). Kullanıcı verisi ayrı geçici klasördedir
// (CODEPARTNER_USER_DATA); gerçek %APPDATA%\CodePartner kullanılmaz. Geliştirme ortamından bağımsızdır.
import { _electron as electron, type ElectronApplication, type Page } from 'playwright'
import { spawnSync, execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { startMockServer } from '../mock-llm-server.mts'
import { MIGRATIONS } from '../../src/main/persistence/migrations.ts'

const root = path.resolve(import.meta.dirname, '../..')
const arg = (n: string): string | undefined => {
  const i = process.argv.indexOf(`--${n}`)
  return i >= 0 ? process.argv[i + 1] : undefined
}
const OLD = path.resolve(arg('old') ?? '')
const NEW_VERSION = (JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8')) as { version: string }).version
const NEW = path.resolve(arg('new') ?? path.join(root, 'release', `CodePartner-Setup-${NEW_VERSION}.exe`))
const SCHEMA = MIGRATIONS.length
let oldVersion = ''
let oldSchema = 0
if (!existsSync(OLD) || !existsSync(NEW)) {
  console.error(`Installer bulunamadı: --old ${OLD} / --new ${NEW}`)
  process.exit(2)
}
const work = mkdtempSync(path.join(os.tmpdir(), 'cpup-'))
const installDir = path.join(work, 'app')
const userData = path.join(work, 'userdata')
const projectDir = path.join(work, 'proje')
const shots = path.join(root, 'tests', 'e2e', 'screenshots')
mkdirSync(projectDir, { recursive: true })
mkdirSync(shots, { recursive: true })
writeFileSync(path.join(projectDir, 'README.md'), '# yükseltme testi\n')
const exe = path.join(installDir, 'CodePartner.exe')
const OR_KEY = `sk-or-v1-upgrade-${Math.random().toString(16).slice(2)}SECRET`

const results: Array<[string, boolean, string?]> = []
async function step(name: string, fn: () => Promise<void>): Promise<void> {
  try {
    await fn()
    results.push([name, true])
    console.log(`  ✓ ${name}`)
  } catch (err) {
    results.push([name, false, err instanceof Error ? err.message : String(err)])
    console.log(`  ✗ ${name}\n    ${err instanceof Error ? err.message : err}`)
    throw err
  }
}

function install(setup: string): void {
  // NSIS: /S sessiz, /D= hedef klasör (son argüman, tırnaksız)
  const r = spawnSync(setup, ['/S', `/D=${installDir}`], { stdio: 'ignore', windowsHide: true, timeout: 300_000 })
  assert.equal(r.status, 0, `kurulum çıkış kodu ${r.status}`)
  assert.ok(existsSync(exe), 'CodePartner.exe kurulmadı')
}

async function launch(): Promise<{ app: ElectronApplication; page: Page }> {
  const app = await electron.launch({ executablePath: exe, args: [], cwd: work, env: { ...process.env, CODEPARTNER_USER_DATA: userData, ELECTRON_RENDERER_URL: '' } })
  const page = await app.firstWindow()
  await page.waitForLoadState('domcontentloaded')
  return { app, page }
}

const inv = async <T,>(page: Page, channel: string, input?: unknown): Promise<T> => {
  const r = (await page.evaluate(
    async ({ c, i }) => (window.codepartner.invoke as unknown as (ch: string, inp?: unknown) => Promise<unknown>)(c, i),
    { c: channel, i: input }
  )) as { ok: boolean; data?: T; error?: string }
  if (!r.ok) throw new Error(`${channel}: ${r.error}`)
  return r.data as T
}

function dbVersion(): number {
  const d = new DatabaseSync(path.join(userData, 'codepartner.db'), { readOnly: true })
  try {
    return (d.prepare('PRAGMA user_version').get() as { user_version: number }).user_version
  } finally {
    d.close()
  }
}

function uninstallEntry(): string | null {
  try {
    const out = execFileSync('reg', ['query', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall', '/s', '/f', 'CodePartner', '/d'], { encoding: 'utf8', windowsHide: true })
    return out.includes('CodePartner') ? out : null
  } catch {
    return null
  }
}

const mock = await startMockServer({ openRouterKey: OR_KEY, chunks: ['Yükseltme ', 'testi yanıtı.'] })
let app: ElectronApplication | null = null
let sessionId = ''
try {
  console.log(`Eski: ${path.basename(OLD)} → Yeni: ${path.basename(NEW)} · klasör: ${installDir}`)

  await step('Eski sürüm sessiz kurulur ve açılır', async () => {
    install(OLD)
    const r = await launch()
    app = r.app
    const info = await inv<{ version: string }>(r.page, 'app:info')
    oldVersion = info.version
    assert.notEqual(oldVersion, NEW_VERSION, 'eski ve yeni installer aynı sürüm')
  })

  await step('Eski sürümde gerçek veri: ayarlar, şifreli anahtar, proje, oturum, sohbet, hafıza', async () => {
    const page = (await app!.firstWindow())!
    await inv(page, 'settings:update', { ui: { fontSize: 16 }, providers: { ollama: { baseUrl: mock.url }, openrouter: { baseUrl: `${mock.url}/api/v1` } } })
    await inv(page, 'permissions:setDefaultMode', { mode: 'auto' })
    await inv(page, 'providers:setKey', { providerId: 'openrouter', key: OR_KEY })
    await app!.evaluate(({ dialog }, dir) => {
      dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [dir] })) as typeof dialog.showOpenDialog
    }, projectDir)
    const project = await inv<{ id: string }>(page, 'projects:pickAndAdd')
    const s = await inv<{ id: string }>(page, 'sessions:create', { projectId: project.id, model: { providerId: 'ollama', modelId: 'gemma4:12b' } })
    sessionId = s.id
    await inv(page, 'chat:send', { sessionId, content: 'eski sürümde merhaba' })
    for (let i = 0; i < 100; i++) {
      const msgs = await inv<Array<{ role: string }>>(page, 'messages:list', { sessionId })
      if (msgs.some((m) => m.role === 'assistant')) break
      await page.waitForTimeout(200)
    }
    await inv(page, 'memory:add', { projectId: project.id, kind: 'fact', content: 'Eski sürümde eklenen hafıza kaydı' })
    await app!.close()
    app = null
    oldSchema = dbVersion()
    // Yeni sürüm şema değişikliği getirmeyebilir (ör. 0.2.1 → 0.3.0'da migration yok); eski şema yeniden büyük olamaz
    assert.ok(oldSchema > 0 && oldSchema <= SCHEMA, `eski şema ${oldSchema}, yeni ${SCHEMA}`)
  })

  await step('Yeni sürüm aynı klasöre sessiz kurulur (yükseltme)', async () => {
    install(NEW)
  })

  await step('İlk açılış: yeni sürüm, SQLite migration eski → güncel, eski ayarlar ve veriler korunur', async () => {
    const r = await launch()
    app = r.app
    const page = r.page
    const info = await inv<{ version: string }>(page, 'app:info')
    assert.equal(info.version, NEW_VERSION)
    console.log(`    ${oldVersion} (şema ${oldSchema}) → ${info.version} (şema ${SCHEMA})`)
    const st = await inv<{ ui: { fontSize: number }; permissions: { defaultMode: string }; providers: { ollama: { baseUrl: string } }; caching: { mode: string }; claudeAgent: { authMode: string } }>(page, 'settings:get')
    assert.equal(st.ui.fontSize, 16)
    assert.equal(st.permissions.defaultMode, 'auto')
    assert.equal(st.providers.ollama.baseUrl, mock.url)
    // Yeni ayarlar varsayılanlarla eklenir
    assert.equal(st.caching.mode, 'automatic')
    assert.equal(st.claudeAgent.authMode, 'api_key')
    const projects = await inv<Array<{ id: string; path: string }>>(page, 'projects:list')
    assert.equal(projects.length, 1)
    const msgs = await inv<Array<{ content: string }>>(page, 'messages:list', { sessionId })
    assert.ok(msgs.some((m) => m.content === 'eski sürümde merhaba'), 'eski mesaj kayboldu')
    const mem = await inv<Array<{ content: string }>>(page, 'memory:list', { projectId: projects[0]!.id })
    assert.ok(mem.some((m) => m.content.includes('Eski sürümde')))
    await page.screenshot({ path: path.join(shots, 'upgrade-01-first-open.png') })
  })

  await step('Sağlayıcı bağlantıları: şifreli OpenRouter anahtarı yükseltmeden sonra çözülür, yerel sağlayıcı bağlanır', async () => {
    const page = (await app!.firstWindow())!
    const statuses = await inv<Array<{ providerId: string; connected: boolean; hasKey?: boolean }>>(page, 'providers:status', { refresh: true })
    assert.equal(statuses.find((s) => s.providerId === 'openrouter')!.hasKey, true)
    assert.equal(statuses.find((s) => s.providerId === 'ollama')!.connected, true)
    const t = await inv<{ connected: boolean; error?: string }>(page, 'providers:test', { providerId: 'openrouter' })
    assert.equal(t.connected, true, `OpenRouter anahtar doğrulaması: ${t.error ?? ''}`)
  })

  await step('Yeni sürümde sohbet → Ajan Yönetim Merkezi kaydı ve kullanım; panel açılır', async () => {
    const page = (await app!.firstWindow())!
    await inv(page, 'chat:send', { sessionId, content: 'yeni sürümde merhaba' })
    let agents: Array<{ status: string; role: string }> = []
    for (let i = 0; i < 100; i++) {
      agents = await inv(page, 'agents:list', { filters: { sessionId } })
      if (agents.some((a) => a.status === 'completed')) break
      await page.waitForTimeout(200)
    }
    assert.ok(agents.some((a) => a.role === 'main' && a.status === 'completed'), 'ana ajan kaydı yok')
    const summary = await inv<{ cards: { calls: number } }>(page, 'usage:summary', { filters: { sessionId } })
    assert.ok(summary.cards.calls >= 1)
    await page.getByTestId('nav-agents').click()
    await page.getByTestId('agent-row').first().waitFor({ timeout: 15000 })
    await page.screenshot({ path: path.join(shots, 'upgrade-02-agents.png') })
  })

  await step('Model Performansı paneli, önbellek ayarları ve Claude Agent yapılandırması açılır', async () => {
    const page = (await app!.firstWindow())!
    await page.getByTestId('nav-performance').click()
    await page.getByTestId('performance-view').waitFor()
    await page.getByRole('button', { name: 'Ayarlar', exact: true }).click()
    await page.getByRole('button', { name: 'Önbellek', exact: true }).click()
    await page.getByTestId('cache-analytics').waitFor()
    await page.getByRole('button', { name: 'Claude Agent', exact: true }).click()
    await page.getByTestId('claude-compliance').waitFor({ timeout: 30000 })
    await page.getByTestId('claude-cli').waitFor()
    await page.screenshot({ path: path.join(shots, 'upgrade-03-claude.png') })
  })

  await step('Kapatıp yeniden açma: veriler ve ajan kayıtları korunur', async () => {
    await app!.close()
    app = null
    assert.equal(dbVersion(), SCHEMA, `migration sonrası şema sürümü ${SCHEMA} olmalı`)
    const r = await launch()
    app = r.app
    // 0.2.1: eski sürümde oluşturulan oturum dallandırılır, sabitlenir ve arşivlenir (migration 10 alanları)
    const fork = await inv<{ session: { id: string; forkedFromSessionId: string | null }; copied: number }>(r.page, 'sessions:fork', { id: sessionId })
    assert.equal(fork.session.forkedFromSessionId, sessionId)
    assert.ok(fork.copied >= 4, `kopyalanan mesaj ${fork.copied}`)
    assert.ok((await inv<{ pinnedAt: number | null }>(r.page, 'sessions:setPinned', { id: fork.session.id, pinned: true })).pinnedAt)
    assert.ok((await inv<{ archivedAt: number | null }>(r.page, 'sessions:setArchived', { id: fork.session.id, archived: true })).archivedAt)
    await inv(r.page, 'sessions:delete', { id: fork.session.id })
    const agents = await inv<unknown[]>(r.page, 'agents:list', { filters: { sessionId } })
    assert.ok(agents.length >= 1)
    const msgs = await inv<Array<{ content: string }>>(r.page, 'messages:list', { sessionId })
    assert.ok(msgs.some((m) => m.content === 'yeni sürümde merhaba'))
    await app!.close()
    app = null
  })

  await step('Sessiz kaldırma: program dosyaları ve kayıt defteri girdisi temizlenir, kullanıcı verisi korunur', async () => {
    assert.ok(uninstallEntry(), 'kurulu iken kayıt defteri girdisi olmalı')
    const un = path.join(installDir, 'Uninstall CodePartner.exe')
    assert.ok(existsSync(un), 'kaldırıcı yok')
    spawnSync(un, ['/S'], { stdio: 'ignore', windowsHide: true, timeout: 120_000 })
    for (let i = 0; i < 120 && existsSync(exe); i++) await new Promise((r) => setTimeout(r, 500))
    assert.equal(existsSync(exe), false, 'CodePartner.exe kaldırılmadı')
    for (let i = 0; i < 20 && uninstallEntry(); i++) await new Promise((r) => setTimeout(r, 500))
    assert.equal(uninstallEntry(), null, 'kayıt defteri girdisi kaldı')
    assert.equal(existsSync(path.join(os.homedir(), 'Desktop', 'CodePartner.lnk')), false, 'masaüstü kısayolu kaldı')
    assert.ok(existsSync(path.join(userData, 'codepartner.db')), 'kullanıcı verisi korunmalı (deleteAppDataOnUninstall: false)')
  })
} catch {
  /* adım hatası yukarıda yazdırıldı */
} finally {
  await (app as ElectronApplication | null)?.close().catch(() => {})
  await mock.close()
  // Yarıda kalırsa kurulumu temizle
  const un = path.join(installDir, 'Uninstall CodePartner.exe')
  if (existsSync(un)) spawnSync(un, ['/S'], { stdio: 'ignore', windowsHide: true, timeout: 120_000 })
  for (let i = 0; i < 60 && existsSync(exe); i++) await new Promise((r) => setTimeout(r, 500))
  try {
    rmSync(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 })
  } catch {
    console.log(`(geçici klasör silinemedi: ${work})`)
  }
  const failed = results.filter((r) => !r[1])
  console.log(`\n${results.length - failed.length}/${results.length} adım başarılı`)
  if (failed.length || results.length < 9) process.exitCode = 1
}
