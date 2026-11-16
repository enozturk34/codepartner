// Sürüm (1.0.0) kurulum dosyası yaşam döngüsü testi — görünmeyen masaüstünde çalıştırın:
//   npm run isolated -- node tests/e2e/release.e2e.mts [--setup release/CodePartner-Setup-<sürüm>.exe] [--old <eski setup.exe>] [--skip-e2e]
// Adımlar: kurulum dosyası bilgisi (boyut, SHA-256, imza) → temiz kurulum → paketin SON kaynak kodunu içerdiği (asar içindeki
// out/ dosyaları yerel derlemeyle birebir) → çalışma zamanı bağımlılıkları (node-pty yerel modülleri asar dışında) → kurulu exe
// ile tam E2E → kurulu sürümde gerçek veri → aynı sürüm üzerine kurulum (sağ tık menüsü korunur) → kaldırma (menü, exe, kayıt
// silinir; kullanıcı verisi kalır) → yeniden kurulum ve ilk açılış (veri korunur) → son kaldırma → eski sürümden yükseltme
// (`upgrade.e2e.mts`). Kullanıcı verisi geçici klasördedir (CODEPARTNER_USER_DATA); gerçek %APPDATA%\CodePartner kullanılmaz.
// Kullanıcının "CodePartner ile aç" kaydı (HKCU) başta `reg export` ile yedeklenir, sonunda (hata olsa da) `reg import` ile geri
// yüklenip karşılaştırılır. Bilgisayarda kurulu bir CodePartner varsa test ona dokunmamak için çalışmaz.
import { _electron as electron, type ElectronApplication, type Page } from 'playwright'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'

const root = path.resolve(import.meta.dirname, '../..')
const require = createRequire(import.meta.url)
const asar = require('@electron/asar') as { extractFile: (archive: string, file: string) => Buffer; listPackage: (archive: string) => string[] }
const arg = (n: string): string | undefined => {
  const i = process.argv.indexOf(`--${n}`)
  return i >= 0 ? process.argv[i + 1] : undefined
}
const VERSION = (JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8')) as { version: string }).version
const SETUP = path.resolve(arg('setup') ?? path.join(root, 'release', `CodePartner-Setup-${VERSION}.exe`))
const OLD = arg('old') ? path.resolve(arg('old')!) : null
const SKIP_E2E = process.argv.includes('--skip-e2e')
if (!existsSync(SETUP)) {
  console.error(`Kurulum dosyası yok: ${SETUP}`)
  process.exit(2)
}

const work = mkdtempSync(path.join(os.tmpdir(), 'cp-rel-'))
const installDir = path.join(work, 'app')
const exe = path.join(installDir, 'CodePartner.exe')
const userData = path.join(work, 'userdata')
const projectDir = path.join(work, 'proje')
mkdirSync(projectDir, { recursive: true })
writeFileSync(path.join(projectDir, 'README.md'), '# sürüm testi\n')

const MENU_KEYS = ['HKCU\\Software\\Classes\\Directory\\shell\\CodePartner', 'HKCU\\Software\\Classes\\Directory\\Background\\shell\\CodePartner']
const UNINSTALL = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall'
const reg = (...a: string[]) => spawnSync('reg.exe', a, { encoding: 'utf8', windowsHide: true })
const keyExists = (k: string): boolean => reg('query', k).status === 0
const menuCmd = (k: string): string | null => (reg('query', `${k}\\command`, '/ve').stdout ?? '').match(/REG_SZ\s+(.*)/)?.[1]?.trim() ?? null
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const sha = (b: Buffer): string => createHash('sha256').update(b).digest('hex').toUpperCase()

/** Kaldırma kaydı: Uninstall alt anahtarları tek tek okunur, DisplayName "CodePartner …" olan aranır */
function uninstallEntry(): { key: string; name: string; version: string | null } | null {
  const list = (reg('query', UNINSTALL).stdout ?? '').split(/\r?\n/).filter((l) => l.startsWith('HKEY_'))
  for (const k of list) {
    const out = reg('query', k).stdout ?? ''
    const name = out.match(/DisplayName\s+REG_SZ\s+(.*)/)?.[1]?.trim()
    if (name && /^CodePartner\b/.test(name)) return { key: k, name, version: out.match(/DisplayVersion\s+REG_SZ\s+(\S+)/)?.[1] ?? null }
  }
  return null
}

const results: Array<{ name: string; ok: boolean; detail: string }> = []
async function step(name: string, fn: () => Promise<string | void> | string | void): Promise<boolean> {
  try {
    const detail = (await fn()) ?? ''
    results.push({ name, ok: true, detail })
    console.log(`  ✓ ${name}${detail ? ' — ' + detail : ''}`)
    return true
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err)
    results.push({ name, ok: false, detail })
    console.log(`  ✗ ${name} — ${detail}`)
    return false
  }
}

function install(setup: string): { code: number | null; sec: number } {
  const t0 = Date.now()
  const r = spawnSync(setup, ['/S', `/D=${installDir}`], { windowsHide: true, timeout: 5 * 60_000 })
  return { code: r.status, sec: Math.round((Date.now() - t0) / 1000) }
}
async function uninstall(): Promise<number | null> {
  const u = path.join(installDir, 'Uninstall CodePartner.exe')
  const r = spawnSync(u, ['/S'], { windowsHide: true, timeout: 5 * 60_000 })
  // NSIS kaldırıcısı kendini geçici klasöre kopyalayıp asıl işi orada yapar: sonucu beklemek için yokla
  for (let i = 0; i < 30; i++) {
    if (!existsSync(exe) && !uninstallEntry()) break
    await sleep(1000)
  }
  return r.status
}
async function launch(): Promise<{ app: ElectronApplication; page: Page }> {
  const app = await electron.launch({ executablePath: exe, args: [], cwd: work, env: { ...process.env, CODEPARTNER_USER_DATA: userData, ELECTRON_RENDERER_URL: '', CODEPARTNER_DISABLE_NOTIFICATIONS: '1' } })
  const page = await app.firstWindow()
  await page.waitForLoadState('domcontentloaded')
  return { app, page }
}
const inv = async <T,>(page: Page, channel: string, input?: unknown): Promise<T> => {
  const r = (await page.evaluate(async ({ c, i }) => (window.codepartner.invoke as unknown as (ch: string, inp?: unknown) => Promise<unknown>)(c, i), { c: channel, i: input })) as { ok: boolean; data?: T; error?: string }
  if (!r.ok) throw new Error(`${channel}: ${r.error}`)
  return r.data as T
}

if (uninstallEntry()) {
  console.log('DUR: Bilgisayarda kurulu bir CodePartner var; test ona dokunmamak için çalıştırılmadı.')
  process.exit(2)
}

// Kullanıcının sağ tık menüsü kaydını yedekle
const backups: Array<{ k: string; f: string; cmd: string | null }> = []
MENU_KEYS.forEach((k, i) => {
  if (!keyExists(k)) return
  const f = path.join(work, `menu-backup-${i}.reg`)
  const r = reg('export', k, f, '/y')
  if (r.status !== 0) {
    console.log(`DUR: Kayıt yedeklenemedi (${k}): ${r.stderr}`)
    process.exit(2)
  }
  backups.push({ k, f, cmd: menuCmd(k) })
})
console.log(`CodePartner ${VERSION} kurulum testi · çalışma klasörü ${work} · kullanıcı kaydı yedeği: ${backups.length} anahtar`)

let projectId = ''
let sessionId = ''
try {
  await step('Kurulum dosyası: boyut, SHA-256, imza durumu', () => {
    const buf = readFileSync(SETUP)
    const sig = spawnSync('powershell.exe', ['-NoProfile', '-Command', `(Get-AuthenticodeSignature -LiteralPath '${SETUP}').Status`], { encoding: 'utf8', windowsHide: true }).stdout.trim()
    return `${path.basename(SETUP)} · ${statSync(SETUP).size} bayt · SHA-256 ${sha(buf)} · imza: ${sig}`
  })

  const installed = await step('Temiz kurulum: çıkış 0, exe, kaldırma kaydında doğru sürüm', () => {
    const r = install(SETUP)
    const e = uninstallEntry()
    assert.equal(r.code, 0, `çıkış kodu ${r.code}`)
    assert.ok(existsSync(exe), 'CodePartner.exe yok')
    assert.ok(e, 'kaldırma kaydı yok')
    assert.equal(e!.version, VERSION, `DisplayVersion ${e!.version}`)
    return `${r.sec} sn · ${e!.name} (${e!.version})`
  })
  if (!installed) throw new Error('kurulum başarısız; sonraki adımlar anlamsız')

  await step('Paket son kaynak kodunu içerir: asar içindeki out/ dosyaları yerel derlemeyle birebir', () => {
    const archive = path.join(installDir, 'resources', 'app.asar')
    const files = asar.listPackage(archive).map((f) => f.replace(/^[\\/]/, '').replace(/\\/g, '/'))
    const outFiles = files.filter((f) => f.startsWith('out/') && /\.(js|html|css|mjs|cjs)$/.test(f))
    assert.ok(outFiles.length > 3, `asar'da out/ dosyası az: ${outFiles.length}`)
    const diff: string[] = []
    for (const f of outFiles) {
      const local = path.join(root, f)
      if (!existsSync(local)) diff.push(`${f} (yerelde yok)`)
      // @electron/asar arşiv içi yolu işletim sisteminin ayırıcısıyla bekler (Windows: ters eğik çizgi)
      else if (sha(asar.extractFile(archive, f.split('/').join(path.sep))) !== sha(readFileSync(local))) diff.push(f)
    }
    assert.deepEqual(diff, [], `farklı dosyalar: ${diff.join(', ')}`)
    const pkg = JSON.parse(asar.extractFile(archive, 'package.json').toString('utf8')) as { version: string }
    assert.equal(pkg.version, VERSION)
    return `${outFiles.length} dosya birebir (main, preload, renderer) · package.json ${pkg.version}`
  })

  await step('Çalışma zamanı bağımlılıkları: node-pty yerel modülleri ve konsol yardımcıları asar dışında', () => {
    const base = path.join(installDir, 'resources', 'app.asar.unpacked', 'node_modules', 'node-pty')
    const found: string[] = []
    const walk = (d: string): void => {
      for (const n of readdirSync(d, { withFileTypes: true })) {
        const p = path.join(d, n.name)
        if (n.isDirectory()) walk(p)
        else if (/\.(node|exe)$/i.test(n.name)) found.push(path.relative(base, p))
      }
    }
    assert.ok(existsSync(base), 'app.asar.unpacked/node_modules/node-pty yok')
    walk(base)
    assert.ok(found.some((f) => /conpty\.node$/i.test(f)), `conpty.node yok: ${found.join(', ')}`)
    assert.ok(found.some((f) => /OpenConsole\.exe$/i.test(f) || /winpty-agent\.exe$/i.test(f)), 'konsol yardımcısı yok')
    return found.filter((f) => /win32-x64|build/i.test(f)).slice(0, 6).join(', ')
  })

  if (!SKIP_E2E) {
    await step('Kurulu exe ile tam E2E (smoke.e2e.mts)', () => {
      const r = spawnSync(process.execPath, [path.join(root, 'tests', 'e2e', 'smoke.e2e.mts')], { cwd: root, env: { ...process.env, CP_E2E_EXE: exe }, encoding: 'utf8', timeout: 40 * 60_000 })
      writeFileSync(path.join(work, 'installed-e2e.log'), (r.stdout ?? '') + (r.stderr ?? ''))
      const summary = (r.stdout ?? '').split(/\r?\n/).filter((l) => /adım başarılı|✗/.test(l))
      assert.equal(r.status, 0, summary.join(' | ') || (r.stderr ?? '').slice(-400))
      return summary.join(' | ')
    })
  }

  await step('İlk açılış ve gerçek veri: sürüm, proje, oturum, ayar, hafıza', async () => {
    const { app, page } = await launch()
    try {
      const info = await inv<{ version: string }>(page, 'app:info')
      assert.equal(info.version, VERSION)
      await inv(page, 'settings:update', { ui: { fontSize: 15 } })
      await app.evaluate(({ dialog }, dir) => {
        dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [dir] })) as typeof dialog.showOpenDialog
      }, projectDir)
      projectId = (await inv<{ id: string }>(page, 'projects:pickAndAdd')).id
      sessionId = (await inv<{ id: string }>(page, 'sessions:create', { projectId, model: { providerId: 'ollama', modelId: 'gemma4:12b' } })).id
      await inv(page, 'memory:add', { projectId, kind: 'fact', content: 'Sürüm testi hafıza kaydı' })
      return `app:info ${info.version}`
    } finally {
      await app.close()
    }
  })

  await step('Aynı sürüm üzerine kurulum: uygulama ve sağ tık menüsü korunur', async () => {
    const cmd = `"${exe}" --open-folder="%V"`
    for (const k of MENU_KEYS) {
      reg('add', k, '/ve', '/d', 'CodePartner ile aç', '/f')
      reg('add', `${k}\\command`, '/ve', '/d', cmd, '/f')
    }
    const r = install(SETUP)
    await sleep(3000)
    assert.equal(r.code, 0)
    assert.ok(existsSync(exe))
    assert.ok(MENU_KEYS.every(keyExists), 'menü kaydı silindi')
    return `${r.sec} sn`
  })

  const appData = path.join(process.env.APPDATA ?? '', 'CodePartner')
  const hadAppData = existsSync(appData)
  await step('Kaldırma: exe, sağ tık menüsü ve kaldırma kaydı silinir; kullanıcı verisi kalır', async () => {
    const code = await uninstall()
    assert.ok(!existsSync(exe), 'exe kaldı')
    assert.ok(!uninstallEntry(), 'kaldırma kaydı kaldı')
    assert.ok(!MENU_KEYS.some(keyExists), 'menü kaydı kaldı')
    assert.ok(existsSync(path.join(userData, 'codepartner.db')), 'test kullanıcı verisi silindi')
    if (hadAppData) assert.ok(existsSync(appData), '%APPDATA%\\CodePartner silindi')
    return `çıkış ${code}`
  })

  await step('Yeniden kurulum ve ilk açılış: veriler korunur', async () => {
    const r = install(SETUP)
    assert.equal(r.code, 0)
    assert.equal(uninstallEntry()?.version, VERSION)
    const { app, page } = await launch()
    try {
      const st = await inv<{ ui: { fontSize: number } }>(page, 'settings:get')
      assert.equal(st.ui.fontSize, 15)
      const projects = await inv<Array<{ id: string }>>(page, 'projects:list')
      assert.ok(projects.some((p) => p.id === projectId), 'proje kayboldu')
      const sessions = await inv<Array<{ id: string }>>(page, 'sessions:list', { projectId })
      assert.ok(sessions.some((s) => s.id === sessionId), 'oturum kayboldu')
      const mem = await inv<Array<{ content: string }>>(page, 'memory:list', { projectId })
      assert.ok(mem.some((m) => m.content.includes('Sürüm testi')), 'hafıza kayboldu')
      return `${r.sec} sn · ayar, proje, oturum, hafıza korundu`
    } finally {
      await app.close()
    }
  })

  await step('Son kaldırma: temiz', async () => {
    await uninstall()
    assert.ok(!existsSync(exe) && !uninstallEntry())
  })

  if (OLD) {
    await step(`Yükseltme: ${path.basename(OLD)} → ${VERSION} (upgrade.e2e.mts)`, () => {
      const r = spawnSync(process.execPath, [path.join(root, 'tests', 'e2e', 'upgrade.e2e.mts'), '--old', OLD, '--new', SETUP], { cwd: root, encoding: 'utf8', timeout: 30 * 60_000 })
      writeFileSync(path.join(work, 'upgrade.log'), (r.stdout ?? '') + (r.stderr ?? ''))
      const lines = (r.stdout ?? '').split(/\r?\n/).filter((l) => /başarılı|✗|şema/.test(l))
      assert.equal(r.status, 0, lines.join(' | ') || (r.stderr ?? '').slice(-400))
      return lines.join(' | ')
    })
  }
} finally {
  if (uninstallEntry() && existsSync(path.join(installDir, 'Uninstall CodePartner.exe'))) await uninstall()
  for (const k of MENU_KEYS) reg('delete', k, '/f')
  for (const b of backups) {
    const r = reg('import', b.f)
    if (r.status !== 0) console.log(`Geri yükleme HATASI ${b.k}: ${r.stderr}`)
  }
  const restored = backups.every((b) => menuCmd(b.k) === b.cmd)
  console.log(`Kullanıcının sağ tık menüsü kaydı geri yüklendi ve doğrulandı: ${restored ? 'EVET' : 'HAYIR'} (${backups.length} anahtar)`)
  if (!restored) results.push({ name: 'Kullanıcı kaydının geri yüklenmesi', ok: false, detail: 'karşılaştırma tutmadı' })
}

const failed = results.filter((r) => !r.ok)
writeFileSync(path.join(root, 'tests', 'e2e', 'last-release.json'), JSON.stringify({ at: new Date().toISOString(), version: VERSION, setup: SETUP, results }, null, 2))
console.log(`\n${results.length - failed.length}/${results.length} kurulum adımı başarılı`)
// Başarısızlıkta günlükler (installed-e2e.log, upgrade.log) incelenmek üzere bırakılır
if (!failed.length) {
  try {
    rmSync(work, { recursive: true, force: true })
  } catch {
    /* kurulu süreç kilidi */
  }
} else console.log(`Günlükler: ${work}`)
process.exit(failed.length ? 1 : 0)
