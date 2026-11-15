// Uçtan uca smoke testi: derlenmiş uygulamayı gerçek Electron ile açar.
// Çalıştırma: npm run build && npm run test:e2e
// Kapsam: kabul testleri 1 (açılış + proje seçimi), 12 (uzun terminal sürecini durdurma),
// 14 (yeniden başlatmada oturum koruma) ve sahte OpenAI uyumlu sunucuyla streaming sohbet.
import { _electron as electron, type ElectronApplication, type Page } from 'playwright'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'
import { startMockServer } from '../mock-llm-server.mts'

const root = path.resolve(import.meta.dirname, '../..')
const work = mkdtempSync(path.join(os.tmpdir(), 'cp-e2e-'))
const userData = path.join(work, 'userdata')
const projectDir = path.join(work, 'demo-proje')
const shots = path.join(root, 'tests', 'e2e', 'screenshots')
mkdirSync(projectDir, { recursive: true })
mkdirSync(shots, { recursive: true })
writeFileSync(path.join(projectDir, 'README.md'), '# demo')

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

async function launch(): Promise<{ app: ElectronApplication; page: Page }> {
  const app = await electron.launch({
    args: [path.join(root, 'out/main/index.js')],
    cwd: root,
    env: { ...process.env, CODEPARTNER_USER_DATA: userData, ELECTRON_RENDERER_URL: '' }
  })
  const page = await app.firstWindow()
  await page.waitForLoadState('domcontentloaded')
  return { app, page }
}

const mock = await startMockServer({
  delayMs: 30,
  script: [
    { text: 'Merhaba, ben Gemma (sahte sunucu).' },
    { text: 'Önce README dosyasını okuyorum.', toolCalls: [{ name: 'read_file', args: { path: 'README.md' } }] },
    { toolCalls: [{ name: 'create_file', args: { path: 'notlar/hello.txt', content: 'Merhaba dünya\n' } }] },
    { toolCalls: [{ name: 'edit_file', args: { path: 'notlar/hello.txt', old_string: 'dünya', new_string: 'CodePartner' } }] },
    { toolCalls: [{ name: 'run_command', args: { command: 'node -e "console.log(\'cp-agent-ok\')"' } }] },
    { text: 'Görev tamamlandı: notlar/hello.txt oluşturuldu ve düzenlendi.' },
    { toolCalls: [{ name: 'create_file', args: { path: 'bypass/oto.txt', content: 'onaysız\n' } }] },
    { toolCalls: [{ name: 'run_command', args: { command: 'Remove-Item -Recurse -Force C:\\Windows\\Temp\\cp-e2e-yok' } }] },
    { text: 'Bypass görevi bitti.' }
  ]
})
// Proje bir Git deposu olsun: ajan ilk değişiklikten önce otomatik checkpoint almalı
{
  const { execFileSync } = await import('node:child_process')
  const g = (...a: string[]): void => void execFileSync('git', a, { cwd: projectDir, stdio: 'ignore' })
  g('init', '-b', 'main')
  g('config', 'user.email', 'e2e@example.com')
  g('config', 'user.name', 'E2E')
  g('add', '.')
  g('commit', '-m', 'ilk')
}
let app: ElectronApplication | null = null
let page: Page

try {
  console.log('1. oturum')
  const first = await launch()
  app = first.app
  page = first.page
  const firstApp = first.app

  await step('Uygulama açılır ve karşılama ekranı görünür', async () => {
    await page.getByText("CodePartner'a hoş geldiniz").waitFor({ timeout: 15000 })
    await page.screenshot({ path: path.join(shots, '01-welcome.png') })
  })

  await step('Renderer\'da Node erişimi yok, yalnızca beyaz listeli IPC var', async () => {
    const r = await page.evaluate(async () => {
      const w = window as unknown as Record<string, unknown>
      let blocked = false
      try {
        await (window.codepartner.invoke as (c: string) => Promise<unknown>)('fs:readFile')
      } catch {
        blocked = true
      }
      return { require: typeof w.require, process: typeof w.process, blocked }
    })
    assert.deepEqual(r, { require: 'undefined', process: 'undefined', blocked: true })
  })

  await step('Proje klasörü seçilir (kabul testi 1)', async () => {
    // Yerel dosya diyaloğu otomasyonla tıklanamaz; main process'te diyalog yanıtı taklit edilir.
    await firstApp.evaluate(({ dialog }, dir) => {
      dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [dir] })) as typeof dialog.showOpenDialog
    }, projectDir)
    await page.getByRole('button', { name: 'Proje klasörü aç' }).first().click()
    await page.getByText('demo-proje').first().waitFor()
    await page.getByText('Bu projede yeni bir sohbet başlatın').waitFor()
  })

  await step('Yerel sağlayıcı (sahte Ollama) bağlanır ve model listelenir', async () => {
    await page.evaluate(async (url) => {
      await window.codepartner.invoke('settings:update', { providers: { ollama: { baseUrl: url } } })
    }, mock.url)
    await page.getByRole('button', { name: 'Ayarlar', exact: true }).click()
    await page.getByRole('button', { name: 'Yerel modeller' }).click()
    await page.getByRole('button', { name: 'Yenile' }).click()
    await page.getByText('gemma4:12b').first().waitFor()
    await page.getByRole('button', { name: 'Varsayılan yap' }).first().click()
    await page.getByText('Varsayılan', { exact: true }).waitFor()
    await page.screenshot({ path: path.join(shots, '02-models.png') })
    await page.getByRole('button', { name: 'Sohbete dön' }).click()
  })

  await step('Streaming sohbet: mesaj gönderilir, yanıt akarak gelir ve kaydedilir', async () => {
    const box = page.getByPlaceholder(/CodePartner'a bir görev verin/)
    await box.fill('Merhaba! Kendini tanıt.')
    await box.press('Enter')
    await page.getByText('Merhaba, ben Gemma (sahte sunucu).').waitFor({ timeout: 10000 })
    await page.getByText('Merhaba! Kendini tanıt.').first().waitFor()
    await page.screenshot({ path: path.join(shots, '03-chat.png') })
  })

  await step('Ajan: dosya okur (onaysız), oluşturur ve düzenler (onaylı) — kabul testleri 3, 4, 5', async () => {
    const box = page.getByPlaceholder(/CodePartner'a bir görev verin/)
    await box.fill('notlar/hello.txt oluştur, düzenle ve doğrula')
    await box.press('Enter')
    await page.getByText('Önce README dosyasını okuyorum.').waitFor({ timeout: 10000 })
    for (const tool of ['Oluştur: notlar/hello.txt', 'Düzenle: notlar/hello.txt']) {
      const card = page.locator('[data-testid="tool-card"][data-status="pending_approval"]')
      await card.getByText(tool).waitFor({ timeout: 10000 })
      if (tool.startsWith('Oluştur')) await page.screenshot({ path: path.join(shots, '06-approval.png') })
      await card.getByRole('button', { name: 'Onayla', exact: true }).click()
    }
    const content = await import('node:fs').then((fs) => {
      const p = path.join(projectDir, 'notlar', 'hello.txt')
      return new Promise<string>((resolve, reject) => {
        const start = Date.now()
        const tick = (): void => {
          const txt = fs.existsSync(p) ? fs.readFileSync(p, 'utf8') : ''
          if (txt.includes('CodePartner')) return resolve(txt)
          if (Date.now() - start > 10000) return reject(new Error(`dosya içeriği: "${txt}"`))
          setTimeout(tick, 100)
        }
        tick()
      })
    })
    assert.equal(content, 'Merhaba CodePartner\n')
  })

  await step('Ajan: terminal komutu çalıştırır, çıktı modele geri verilir — kabul testi 8', async () => {
    const card = page.locator('[data-testid="tool-card"][data-status="pending_approval"]')
    await card.getByText(/Komut: node -e/).waitFor({ timeout: 10000 })
    await card.getByRole('button', { name: 'Onayla', exact: true }).click()
    await page.getByText('Görev tamamlandı: notlar/hello.txt oluşturuldu ve düzenlendi.').waitFor({ timeout: 20000 })
    const last = mock.requests.filter((r) => r.url === '/v1/chat/completions').at(-1)!.body as { messages: Array<{ role: string; content: string }> }
    assert.ok(last.messages.some((m) => m.role === 'tool' && m.content.includes('cp-agent-ok') && m.content.includes('çıkış kodu 0')), 'komut çıktısı modele iletilmedi')
    const done = await page.locator('[data-testid="tool-card"][data-status="done"]').count()
    assert.equal(done, 4)
  })

  await step('Diff gösterilir: sağ panel → değişiklikler → Monaco diff editörü — kabul testi 6', async () => {
    await page.getByRole('button', { name: 'Sağ panel' }).click()
    const panel = page.getByTestId('right-panel')
    await panel.getByRole('button', { name: /Değişiklikler/ }).click()
    await panel.getByText('notlar/hello.txt').first().click()
    await page.getByTestId('editor-pane').locator('.monaco-diff-editor').waitFor({ timeout: 20000 })
    await page.waitForTimeout(800)
    await page.screenshot({ path: path.join(shots, '07-diff.png') })
    await page.getByRole('button', { name: 'Sağ panel' }).click()
  })

  await step('Otomatik Git checkpoint alındı ve Checkpoint sekmesinde listeleniyor', async () => {
    await page.getByRole('button', { name: 'Sağ panel' }).click()
    const panel = page.getByTestId('right-panel')
    await panel.getByRole('button', { name: 'Checkpoint', exact: true }).click()
    await panel.getByText(/Görev öncesi:/).first().waitFor({ timeout: 10000 })
    await page.getByRole('button', { name: 'Sağ panel' }).click()
  })

  await step('"İzinleri atla" açık onay diyaloğuyla etkinleşir — kabul testi 7', async () => {
    await page.getByTestId('mode-picker').click()
    await page.getByRole('menuitem', { name: /İzinleri atla/ }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByText('Her modda engelli kalanlar').waitFor()
    const confirm = dialog.getByRole('button', { name: 'Etkinleştir' })
    assert.equal(await confirm.isDisabled(), true, 'onay kutusu işaretlenmeden etkinleştirilememeli')
    await dialog.getByRole('checkbox').check()
    await page.screenshot({ path: path.join(shots, '08-bypass-dialog.png') })
    await confirm.click()
    await page.getByTestId('mode-picker').getByText('İzinleri atla').waitFor()
  })

  await step('Bypass: normal işlem onaysız yapılır, korunan işlem yine engellenir — kabul testleri 7, 15', async () => {
    const box = page.getByPlaceholder(/CodePartner'a bir görev verin/)
    await box.fill('bypass modunda dosya oluştur')
    await box.press('Enter')
    await page.getByText('Bypass görevi bitti.').waitFor({ timeout: 20000 })
    assert.equal(await page.locator('[data-testid="tool-card"][data-status="pending_approval"]').count(), 0, 'onay kartı çıkmamalı')
    const fs = await import('node:fs')
    assert.equal(fs.readFileSync(path.join(projectDir, 'bypass', 'oto.txt'), 'utf8'), 'onaysız\n')
    await page.locator('[data-testid="tool-card"][data-status="denied"]').getByText(/Komut: Remove-Item/).waitFor()
    await page.screenshot({ path: path.join(shots, '09-bypass-run.png') })
  })

  await step('Değişiklik sağ panelden geri alınır (undo)', async () => {
    await page.getByRole('button', { name: 'Sağ panel' }).click()
    const panel = page.getByTestId('right-panel')
    await panel.getByRole('button', { name: /Değişiklikler/ }).click()
    await panel.getByRole('button', { name: 'Geri al: bypass/oto.txt' }).click()
    await panel.getByText('geri alındı').first().waitFor({ timeout: 10000 })
    const fs = await import('node:fs')
    assert.equal(fs.existsSync(path.join(projectDir, 'bypass', 'oto.txt')), false)
    await page.getByRole('button', { name: 'Sağ panel' }).click()
  })

  await step('Monaco editörde dosya açılır, düzenlenir ve Ctrl+S ile kaydedilir', async () => {
    const pane = page.getByTestId('editor-pane')
    await pane.getByPlaceholder(/Dosya aç/).fill('README.md')
    await pane.getByPlaceholder(/Dosya aç/).press('Enter')
    const editor = pane.locator('.monaco-editor').first()
    await editor.waitFor({ timeout: 15000 })
    await editor.click()
    await page.keyboard.press('Control+End')
    await page.keyboard.type('\nEditörden eklendi.')
    await page.keyboard.press('Control+s')
    const fs = await import('node:fs')
    const readme = path.join(projectDir, 'README.md')
    const start = Date.now()
    while (!fs.readFileSync(readme, 'utf8').includes('Editörden eklendi.')) {
      if (Date.now() - start > 8000) throw new Error('README kaydedilmedi')
      await new Promise((r) => setTimeout(r, 100))
    }
    await page.getByTitle('Editörü kapat').click()
  })

  await step('Ayarlar → İzinler: geçmiş görünür, kural eklenir/silinir; Proje ayarları açılır', async () => {
    await page.getByRole('button', { name: 'Ayarlar', exact: true }).click()
    await page.getByRole('button', { name: 'İzinler', exact: true }).click()
    await page.getByText('Varsayılan izin modu').waitFor()
    await page.getByText('Reddedildi').first().waitFor({ timeout: 5000 })
    await page.getByPlaceholder(/komut öneki/).fill('npm test')
    await page.getByRole('button', { name: 'Kural ekle' }).click()
    const row = page.getByTestId('rule-row').filter({ hasText: 'npm test' })
    await row.waitFor()
    await page.screenshot({ path: path.join(shots, '10-permissions.png') })
    await row.getByTitle('Kuralı sil').click()
    await row.waitFor({ state: 'detached' })
    await page.getByRole('button', { name: 'Proje ayarları', exact: true }).click()
    await page.getByText('Otomatik Git checkpoint').waitFor()
    await page.getByRole('button', { name: 'Sohbete dön' }).click()
  })

  await step('Terminal paneli açılır, komut çıktısı görünür', async () => {
    await page.keyboard.press('Control+Backquote')
    const rows = page.locator('.xterm-rows')
    await rows.first().waitFor({ timeout: 10000 })
    await page.waitForTimeout(1500)
    await page.locator('.xterm-host').first().click()
    await page.keyboard.type('echo cp-terminal-ok')
    await page.keyboard.press('Enter')
    await page.waitForFunction(() => document.querySelector('.xterm-rows')?.textContent?.includes('cp-terminal-ok') ?? false, null, { timeout: 15000 })
  })

  await step('Uzun çalışan terminal süreci durdurulur (kabul testi 12)', async () => {
    await page.keyboard.type('ping -t 127.0.0.1')
    await page.keyboard.press('Enter')
    await page.waitForFunction(() => /127\.0\.0\.1/.test(document.querySelector('.xterm-rows')?.textContent?.split('ping -t')[1] ?? ''), null, { timeout: 15000 })
    await page.screenshot({ path: path.join(shots, '04-terminal.png') })
    await page.getByTitle('Süreci sonlandır (alt süreçlerle birlikte)').click()
    await page.getByText(/\(çıkış -?\d+\)/).waitFor({ timeout: 10000 })
  })

  await firstApp.close()

  console.log('2. oturum (yeniden başlatma)')
  const second = await launch()
  app = second.app
  page = second.page

  await step('Yeniden başlatmada proje, oturum ve mesajlar korunur (kabul testi 14)', async () => {
    await page.getByText('Merhaba, ben Gemma (sahte sunucu).').waitFor({ timeout: 15000 })
    await page.getByText('Merhaba! Kendini tanıt.').first().waitFor()
    const sessions = await page.evaluate(async () => {
      const projects = await window.codepartner.invoke('projects:list')
      if (!projects.ok || !projects.data[0]) return -1
      const s = await window.codepartner.invoke('sessions:list', { projectId: projects.data[0].id })
      return s.ok ? s.data.length : -1
    })
    assert.equal(sessions, 1)
    // Araç kartları denetim kaydından geri kurulur
    await page.locator('[data-testid="tool-card"][data-status="done"]').nth(3).waitFor({ timeout: 10000 })
    await page.screenshot({ path: path.join(shots, '05-restart.png') })
  })

  await second.app.close()
  app = null
} catch {
  if (page!) await page.screenshot({ path: path.join(shots, 'failure.png') }).catch(() => {})
} finally {
  await app?.close().catch(() => {})
  await mock.close()
  try {
    rmSync(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 })
  } catch {
    console.log(`(geçici klasör silinemedi: ${work})`)
  }
  const failed = results.filter((r) => !r[1])
  console.log(`\n${results.length - failed.length}/${results.length} adım başarılı`)
  if (failed.length) process.exitCode = 1
}
