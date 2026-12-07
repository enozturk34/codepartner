// Uçtan uca smoke testi: derlenmiş uygulamayı gerçek Electron ile açar.
// Çalıştırma: npm run build && npm run test:e2e
// Kapsam: kabul testleri 1 (açılış + proje seçimi), 12 (uzun terminal sürecini durdurma),
// 14 (yeniden başlatmada oturum koruma) ve sahte OpenAI uyumlu sunucuyla streaming sohbet.
import { _electron as electron, type ElectronApplication, type Page } from 'playwright'
import { existsSync, mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'
import { startMockServer, type ScriptedTurn } from '../mock-llm-server.mts'
import { startTestApp, TEST_APP_TITLE } from '../fixtures/test-app.mts'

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

/** Çalışma modu (yazma kutusundaki açılır menü): seç ve uygulandığını doğrula */
/** 2.1.1: araç çağrıları katlanmış özet satırlarında (tool-run); kartları görmek için hepsi açılır */
async function expandRuns(page: Page): Promise<void> {
  for (let i = 0; i < 100; i++) {
    const closed = page.locator('[data-testid="tool-run-toggle"][aria-expanded="false"]')
    if (!(await closed.count())) return
    await closed.first().click()
  }
}

async function pickOpMode(page: Page, m: 'manual' | 'intelligent' | 'free'): Promise<void> {
  await page.getByTestId('opmode-switcher').click()
  await page.getByTestId(`opmode-${m}`).click()
  await page.locator(`[data-testid="opmode-switcher"][data-mode="${m}"]`).waitFor({ timeout: 10000 })
}

// Sesli okuma (10.1): kurulu Türkçe ses ortamı varsa ikinci açılışta gerçek modelle kullanılır
const TTS_RUNTIME = process.env.CP_E2E_TTS_RUNTIME ?? path.join(process.env.APPDATA ?? '', 'CodePartner', 'runtimes', 'tts')
const ttsAvailable = existsSync(path.join(TTS_RUNTIME, 'venv', 'Scripts', 'python.exe'))
// Görsel üretimi (10.2): kurulu ComfyUI + Z-Image varsa ikinci açılışta gerçek GPU üretimi denenir
const COMFY_RUNTIME = process.env.CP_E2E_COMFY_RUNTIME ?? path.join(process.env.APPDATA ?? '', 'CodePartner', 'runtimes', 'comfyui')
const comfyAvailable = existsSync(path.join(COMFY_RUNTIME, 'ComfyUI', 'models', 'diffusion_models', 'z_image_turbo_int8_convrot.safetensors')) && existsSync(path.join(COMFY_RUNTIME, 'venv', 'Scripts', 'python.exe'))

async function launch(opts: { tts?: boolean; comfy?: boolean; args?: string[] } = {}): Promise<{ app: ElectronApplication; page: Page }> {
  // --packaged veya CP_E2E_EXE verilirse paketlenmiş uygulama (release/win-unpacked/CodePartner.exe) test edilir
  const exe = process.env.CP_E2E_EXE ?? (process.argv.includes('--packaged') ? path.join(root, 'release/win-unpacked/CodePartner.exe') : undefined)
  // Sesli mesaj (1.0.2): gerçek mikrofon yerine Chromium'un sahte cihazı kayıtlı Türkçe cümleyi çalar
  const fakeMic = ['--use-fake-device-for-media-stream', `--use-file-for-fake-audio-capture=${path.join(root, 'tests', 'fixtures', 'sesli-mesaj.wav')}`]
  const app = await electron.launch({
    ...(exe ? { executablePath: path.resolve(exe), args: [...fakeMic, ...(opts.args ?? [])] } : { args: [path.join(root, 'out/main/index.js'), ...fakeMic, ...(opts.args ?? [])] }),
    cwd: root,
    env: { ...process.env, CODEPARTNER_USER_DATA: userData, ELECTRON_RENDERER_URL: '', CODEPARTNER_DISABLE_NOTIFICATIONS: '1', CODEPARTNER_UPDATE_FEED: updateFeed.url, CODEPARTNER_GENERAL_DIR: path.join(work, 'Genel sohbetler'), OLLAMA_MODELS: path.join(work, 'ollama-models-bos'), ...(opts.tts ? { CODEPARTNER_TTS_RUNTIME: TTS_RUNTIME } : {}), ...(opts.comfy ? { CODEPARTNER_COMFY_RUNTIME: COMFY_RUNTIME } : {}) }
  })
  const page = await app.firstWindow()
  await page.waitForLoadState('domcontentloaded')
  // Test sırasında hiçbir ses kullanıcının hoparlörüne gitmez (medya olayları yine çalışır)
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().forEach((w) => w.webContents.setAudioMuted(true)))
  return { app, page }
}

const OR_KEY = `sk-or-v1-e2e-${Math.random().toString(16).slice(2)}SECRET`
// Masaüstü senaryosu yardımcıları: son araç çıktısından pencere tanıtıcısı / öğe referansı çıkarır
const cu = { handle: 0 }
type Body = { messages?: Array<{ role: string; content: unknown }> }
const lastToolText = (b: Body): string => String([...(b.messages ?? [])].reverse().find((m) => m.role === 'tool')?.content ?? '')
const handleIn = (b: Body): number => Number(new RegExp(`handle=(\\d+)[^\\n]*${TEST_APP_TITLE}`).exec(lastToolText(b))?.[1] ?? 0)
const refIn = (b: Body, label: string): string => new RegExp(`\\[(e\\d+)\\] \\w+ "${label}"`).exec(lastToolText(b))?.[1] ?? 'e0'
// Playwright araçları için yerel test sayfası (paketli uygulamada playwright-core'un asar içinden çalıştığını da doğrular)
const web = await (async () => {
  const http = await import('node:http')
  const srv = http.createServer((_q, r) => {
    r.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
    r.end('<!doctype html><title>CP Web Testi</title><h1>CP-E2E-WEB-OK</h1><button>Gönder</button>')
  })
  await new Promise<void>((res) => srv.listen(0, '127.0.0.1', res))
  return { url: `http://127.0.0.1:${(srv.address() as { port: number }).port}/`, close: () => srv.close() }
})()
// 1.0.8: uygulama içi güncelleme için yerel besleme (electron-updater 'generic' sağlayıcısı; gerçek GitHub'a gidilmez)
const updateFeed = await (async () => {
  const http = await import('node:http')
  const yml = [
    'version: 9.9.9',
    'files:',
    '  - url: CodePartner-Setup-9.9.9.exe',
    '    sha512: AAAA',
    '    size: 1024',
    'path: CodePartner-Setup-9.9.9.exe',
    'sha512: AAAA',
    "releaseDate: '2026-11-18T00:00:00.000Z'",
    'releaseNotes: "E2E-GUNCELLEME-NOTU: yeni özellikler"',
    ''
  ].join('\n')
  const srv = http.createServer((q, r) => {
    if (q.url?.startsWith('/update/latest.yml')) {
      r.writeHead(200, { 'content-type': 'text/yaml; charset=utf-8' })
      r.end(yml)
      return
    }
    r.writeHead(404)
    r.end()
  })
  await new Promise<void>((res) => srv.listen(0, '127.0.0.1', res))
  return { url: `http://127.0.0.1:${(srv.address() as { port: number }).port}/update`, close: () => srv.close() }
})()
// Aşama 10.4: orchestrator istemleri (planlayıcı, alt ajanlar, sentez) ana betik sırasını bozmadan yanıtlanır
const ORCH_PLAN = {
  analysis: { taskType: 'research', complexity: 'complex', requiredCapabilities: ['code_read'], expectedOutput: 'Rapor', privacy: 'cloud_allowed' },
  mode: 'delegate',
  summary: 'ORCH-E2E: önce araştırma, sonra inceleme.',
  tasks: [
    { id: 'T1', title: 'README araştırması', description: 'ORCH-E2E README dosyasını incele ve projeyi özetle', agent: 'research', dependsOn: [], expectedOutput: 'Özet', completionCriteria: 'README okunmuş' },
    { id: 'T2', title: 'Kod incelemesi', description: 'ORCH-E2E kaynak kodunu incele', agent: 'review', dependsOn: ['T1'], expectedOutput: 'Bulgular', completionCriteria: 'İnceleme raporu' },
    { id: 'T3', title: 'Arka plan müziği', description: 'ORCH-E2E tanıtım için müzik üret', agent: 'creative', capability: 'music_generation', dependsOn: [], expectedOutput: 'Müzik dosyası', completionCriteria: 'Dosya üretilmiş' }
  ]
}
// Aşama 10.5: uzman model seçimi — araştırma (orta) ve öncelikli kod görevi (karmaşık) farklı kademelere yönlendirilir
const ROUTE_PLAN = {
  analysis: { taskType: 'complex_engineering', complexity: 'complex', requiredCapabilities: ['code_read', 'code_write'], expectedOutput: 'Rapor ve kod', privacy: 'cloud_allowed' },
  mode: 'delegate',
  summary: 'ROUTE-E2E: araştırma, sonra kod.',
  tasks: [
    { id: 'T1', title: 'Proje araştırması', description: 'ROUTE-E2E README dosyasını incele ve projeyi özetle', agent: 'research', dependsOn: [], expectedOutput: 'Özet', completionCriteria: 'README okunmuş' },
    { id: 'T2', title: 'Ödeme modülü', description: 'ROUTE-E2E ödeme modülünü tasarla ve yaz', agent: 'code', priority: 'high', dependsOn: ['T1'], expectedOutput: 'Kod', completionCriteria: 'Modül yazılmış' }
  ]
}
const routeE2E = (b: Body, sys: string): ScriptedTurn | null => {
  const model = String((b as { model?: string }).model)
  if (sys.startsWith("Sen CodePartner'ın MERKEZİ ORCHESTRATOR")) return { text: JSON.stringify(ROUTE_PLAN) }
  if (sys.startsWith("Sen CodePartner'ın merkezi orchestrator modelisin")) return { text: 'ROUTE-E2E sentez: araştırma ve kod görevleri tamamlandı.' }
  if (sys.startsWith("Sen CodePartner'ın araştırma ajanısın")) return { text: 'ROUTE-E2E araştırma raporu (' + model + ').' }
  if (sys.startsWith("Sen CodePartner'ın kod ajanısın")) return { text: 'ROUTE-E2E kod raporu (' + model + ').' }
  return null
}
// Sohbet içi plan kartı + soru kartı: plan → soru → (yanıt) → plan tamam → yanıt. Betik sırasını tüketmez.
const askE2E = (b: Body): ScriptedTurn => {
  const msgs = b.messages ?? []
  const from = msgs.map((m) => m.role === 'user' && JSON.stringify(m.content).includes('ASK-E2E')).lastIndexOf(true)
  const tools = msgs.slice(from + 1).filter((m) => m.role === 'tool')
  const steps = (s: string[]) => ['Gereksinimleri incele', 'Seçilen yaklaşımı uygula', 'Sonucu raporla'].map((title, i) => ({ title, status: s[i] }))
  if (tools.length === 0) return { toolCalls: [{ name: 'update_plan', args: { steps: steps(['done', 'in_progress', 'pending']) } }] }
  if (tools.length === 1)
    return {
      toolCalls: [
        {
          name: 'ask_user',
          args: {
            header: 'Yaklaşım',
            context: 'İki yol var; biri hızlı, diğeri daha kapsamlı.',
            question: 'Hangi yaklaşımla ilerleyelim?',
            options: [
              { label: 'Kapsamlı çözüm', description: 'Testlerle birlikte, daha uzun sürer' },
              { label: 'Hızlı çözüm', description: 'Yalnızca gerekli değişiklik', recommended: true }
            ]
          }
        }
      ]
    }
  if (tools.length === 2) return { toolCalls: [{ name: 'update_plan', args: { steps: steps(['done', 'done', 'done']) } }] }
  const ans = String(tools[1]?.content ?? '')
  return { text: `ASK-E2E tamamlandı (${ans}).` }
}
let autoSummaries = 0
const orchRoute = (b: Body): ScriptedTurn | null => {
  const sys = String(b.messages?.[0]?.content ?? '')
  // 2.1: yerel modelin gerçek 16K penceresinde geçmiş bütçeyi aşınca otomatik özetleme yerel modelle çalışır (/api/chat,
  // num_ctx ile). Bu ara özet istekleri senaryodaki sıradaki yanıtı tüketmez; kalan işler başlığıyla sabit özet döner.
  if (sys.startsWith('Sen bir konuşma özetleyicisisin') && (b as { options?: { num_ctx?: number } }).options?.num_ctx) {
    autoSummaries++
    return { text: '### Kullanıcı kararları ve tercihleri\n- yok\n### Aktif görevler\n- E2E senaryosu sürüyor\n### Dosya değişiklikleri\n- yok\n### Komutlar ve test sonuçları\n- yok\n### Diğer önemli bağlam\n- yok' }
  }
  if (JSON.stringify(b.messages ?? []).includes('KLASORSUZ-E2E')) return { text: 'KLASORSUZ-E2E yanıtı: klasör seçmeden sohbet çalışıyor.' }
  // Yalnızca son kullanıcı isteği ASK-E2E ise (sonraki adımların sohbetleri betikten yürür)
  const lastUser = [...(b.messages ?? [])].reverse().find((m) => m.role === 'user')
  if (lastUser && JSON.stringify(lastUser.content).includes('ASK-E2E') && !sys.startsWith('Sen bir konuşma özetleyicisisin')) return askE2E(b)
  // Ücretsiz model günlük kotası (OpenRouter 429 gövdesi): sohbette hata yerine sıfırlanma saatli uyarı
  if (lastUser && JSON.stringify(lastUser.content).includes('KOTA-E2E') && !sys.startsWith('Sen bir konuşma özetleyicisisin')) {
    return { httpError: { status: 429, body: { error: { message: 'Rate limit exceeded: free-models-per-day. Add 10 credits to unlock 1000 free model requests per day', code: 429, metadata: { headers: { 'X-RateLimit-Limit': '50', 'X-RateLimit-Remaining': '0', 'X-RateLimit-Reset': String(Date.now() + 3 * 3600_000) } } } } } }
  }
  if (lastUser && JSON.stringify(lastUser.content).includes('OZET-E2E') && !sys.startsWith('Sen bir konuşma özetleyicisisin')) return { text: 'OZET-E2E tamam.' }
  if (lastUser && JSON.stringify(lastUser.content).includes('EK-E2E') && !sys.startsWith('Sen bir konuşma özetleyicisisin')) return { text: 'EK-E2E: belge ve görsel alındı.' }
  if (JSON.stringify(b.messages ?? []).includes('ROUTE-E2E')) return routeE2E(b, sys)
  // Aşama 10.6: Free Mode görevi (betik sırasını tüketmez)
  if (JSON.stringify(b.messages ?? []).includes('FREE-E2E')) return { text: 'FREE-E2E yanıtı (yerel model).' }
  if (!JSON.stringify(b.messages ?? []).includes('ORCH-E2E')) return null
  if (sys.startsWith("Sen CodePartner'ın MERKEZİ ORCHESTRATOR")) return { text: JSON.stringify(ORCH_PLAN) }
  if (sys.startsWith("Sen CodePartner'ın merkezi orchestrator modelisin")) return { text: 'ORCH-E2E sentez: araştırma ve inceleme tamamlandı; müzik üretimi bu kurulumda desteklenmiyor.' }
  if (sys.startsWith("Sen CodePartner'ın araştırma ajanısın")) return { text: 'ORCH-E2E araştırma raporu: README bir demo projesi.' }
  if (sys.startsWith("Sen CodePartner'ın inceleme ajanısın")) return { text: 'ORCH-E2E inceleme raporu: sorun yok.' }
  return null
}
const mock = await startMockServer({
  delayMs: 30,
  openRouterKey: OR_KEY,
  route: orchRoute,
  script: [
    { text: 'Merhaba, ben Gemma (sahte sunucu).' },
    { text: 'Önce README dosyasını okuyorum.', toolCalls: [{ name: 'read_file', args: { path: 'README.md' } }] },
    { toolCalls: [{ name: 'create_file', args: { path: 'notlar/hello.txt', content: 'Merhaba dünya\n' } }] },
    { toolCalls: [{ name: 'edit_file', args: { path: 'notlar/hello.txt', old_string: 'dünya', new_string: 'CodePartner' } }] },
    { toolCalls: [{ name: 'run_command', args: { command: 'node -e "console.log(\'cp-agent-ok\')"' } }] },
    { text: 'Görev tamamlandı: notlar/hello.txt oluşturuldu ve düzenlendi.' },
    { toolCalls: [{ name: 'create_file', args: { path: 'bypass/oto.txt', content: 'onaysız\n' } }] },
    { toolCalls: [{ name: 'run_command', args: { command: 'Remove-Item -Recurse -Force C:\\Windows\\Temp\\cp-e2e-yok' } }] },
    { text: 'Bypass görevi bitti.' },
    { text: 'OpenRouter üzerinden yanıt geldi.' },
    // Kabul testi 13: kontrollü test uygulamasında masaüstü otomasyonu (tanıtıcı/referanslar önceki araç çıktısından)
    { toolCalls: [{ name: 'desktop_list_windows', args: {} }] },
    (b) => ({ toolCalls: [{ name: 'desktop_find', args: { handle: (cu.handle = handleIn(b)), name: 'Ad alanı' } }] }),
    (b) => ({ toolCalls: [{ name: 'desktop_set_value', args: { ref: refIn(b, 'Ad alanı'), text: 'E2E ajanı' } }] }),
    () => ({ toolCalls: [{ name: 'desktop_find', args: { handle: cu.handle, name: 'Kaydet', control_type: 'Button' } }] }),
    (b) => ({ toolCalls: [{ name: 'desktop_invoke', args: { ref: refIn(b, 'Kaydet') } }] }),
    () => ({ toolCalls: [{ name: 'desktop_screenshot', args: { handle: cu.handle } }] }),
    { toolCalls: [{ name: 'open_url', args: { url: web.url } }] },
    { toolCalls: [{ name: 'browser_read_page', args: {} }] },
    { toolCalls: [{ name: 'browser_close', args: {} }] },
    { text: 'Test uygulamasında ad kaydedildi.' },
    // Aşama 7: araştırma alt ajanı → MCP aracı → nihai yanıt; ardından elle sıkıştırma özeti
    { toolCalls: [{ name: 'spawn_subagent', args: { role: 'research', task: 'README dosyasını incele ve projenin ne olduğunu özetle', files: ['README.md'] } }] },
    { toolCalls: [{ name: 'read_file', args: { path: 'README.md' } }] },
    { text: 'Özet: README bir demo projesini tanımlıyor.' },
    { toolCalls: [{ name: 'mcp__e2e_mcp__echo', args: { text: 'merhaba MCP' } }] },
    { text: 'Alt ajan ve MCP görevi tamamlandı.' },
    { text: 'ÖZET: Bu oturumda dosyalar düzenlendi, terminal ve masaüstü işlemleri yapıldı.' }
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
    await page.getByRole('button', { name: 'Yenile', exact: true }).click()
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
    // Ücretsiz model kotası dolarsa kırmızı hata yerine sıfırlanma saatli uyarı görünür; ham yanıt katlanmış ayrıntıda
    await box.fill('KOTA-E2E dene')
    await box.press('Enter')
    const notice = page.getByTestId('limit-notice').last()
    await notice.waitFor({ timeout: 30000 })
    const txt = await notice.innerText()
    assert.match(txt, /günlük kullanım kotası doldu/)
    assert.match(txt, /Kota .+ sıfırlanacak\./)
    await page.screenshot({ path: path.join(shots, '03b-limit-notice.png') })
  })

  await step('Ajan: dosya okur (onaysız), oluşturur ve düzenler (onaylı) — kabul testleri 3, 4, 5', async () => {
    const box = page.getByPlaceholder(/CodePartner'a bir görev verin/)
    await box.fill('notlar/hello.txt oluştur, düzenle ve doğrula')
    await box.press('Enter')
    await page.getByText('Önce README dosyasını okuyorum.').waitFor({ timeout: 10000 })
    for (const tool of ['Oluştur: notlar/hello.txt', 'Düzenle: notlar/hello.txt']) {
      const card = page.locator('[data-testid="tool-card"][data-status="pending_approval"]')
      await card.getByText(tool).waitFor({ timeout: 10000 })
      if (tool.startsWith('Oluştur')) {
        await page.screenshot({ path: path.join(shots, '06-approval.png') })
        // Ajan çalışırken yazma kutusu boştaki düzeni korur: denetimler tek satırda, ek düğmeler satırı bölmez
        // ⚡ şimdi-gönder düğmesi kaldırıldı: çalışırken gönderilen mesaj sıraya eklenir
        await page.getByPlaceholder(/Ajan çalışıyor/).waitFor()
        assert.equal(await page.getByTestId('send-now').count(), 0, 'şimdi-gönder düğmesi olmamalı')
        const tops = await page.getByTestId('composer-controls').evaluate((el) => [...el.children].map((c) => Math.round(c.getBoundingClientRect().top)))
        // Düğme yükseklikleri (h-7/h-8) birkaç piksellik fark yaratır; ikinci satır ≥ 28 px aşağıda olurdu
        assert.ok(Math.max(...tops) - Math.min(...tops) < 12, `çalışırken denetimler tek satırda olmalı: ${tops.join(',')}`)
        await page.getByTestId('composer-controls').locator('xpath=../..').screenshot({ path: path.join(shots, '06b-composer-running.png') })
        // Dar sohbet kutusunda (≈ yan panel açıkken) da hiçbir denetim ezilip kırpılmaz ve satır dışına taşmaz
        for (const w of [860, 700]) {
          const bad = await page.getByTestId('composer-controls').evaluate(async (el, width) => {
            const box = el.parentElement!.parentElement as HTMLElement
            const prev = box.style.maxWidth
            box.style.maxWidth = `${width}px`
            await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
            const row = el.parentElement!.getBoundingClientRect()
            const out = [...el.querySelectorAll('button')]
              .filter((b) => b.offsetParent)
              .filter((b) => b.scrollWidth > b.clientWidth + 1 || b.getBoundingClientRect().right > row.right + 1)
              .map((b) => b.getAttribute('data-testid') || b.textContent?.trim() || b.getAttribute('aria-label'))
            const tops = [...el.children].map((c) => Math.round(c.getBoundingClientRect().top))
            box.style.maxWidth = prev
            return { out, spread: Math.max(...tops) - Math.min(...tops) }
          }, w)
          assert.deepEqual(bad.out, [], `${w}px: kırpılan/taşan denetim: ${bad.out.join(', ')}`)
        }
      }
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
    const last = mock.requests.filter((r) => r.url === '/v1/chat/completions' || r.url === '/api/chat').at(-1)!.body as { messages: Array<{ role: string; content: string }> }
    assert.ok(last.messages.some((m) => m.role === 'tool' && m.content.includes('cp-agent-ok') && m.content.includes('çıkış kodu 0')), 'komut çıktısı modele iletilmedi')
    // Araç kartları Claude'daki gibi tek özet satırında: "… komut çalıştırdı, … dosyayı değiştirdi"
    const runText = (await page.getByTestId('tool-run').allInnerTexts()).join(' | ')
    assert.match(runText, /komut çalıştırdı/, `özet satırı: ${runText}`)
    assert.match(runText, /dosyayı değiştirdi/, `özet satırı: ${runText}`)
    assert.equal(await page.locator('[data-testid="tool-card"][data-status="done"]').count(), 0, 'tamamlanan kartlar katlanmış olmalı')
    await expandRuns(page)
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

  await step('Yazma kutusunda çalışma modu ve izin modu; Shift+Tab Onay iste ↔ Otomatik (İzinleri atla kısayolla seçilmez); üst çubukta seçici yok', async () => {
    const controls = page.getByTestId('composer-controls')
    await controls.getByTestId('opmode-switcher').waitFor({ timeout: 10000 })
    await controls.getByTestId('mode-picker').waitFor()
    assert.equal(await page.locator('header [data-testid="mode-picker"], header [data-testid="opmode-switcher"]').count(), 0, 'üst çubukta mod seçicisi kalmamalı')
    const label = async () => (await controls.getByTestId('mode-picker').innerText()).trim()
    const before = await label()
    const box = page.getByPlaceholder(/CodePartner'a bir görev verin/)
    await box.focus()
    await box.press('Shift+Tab')
    const want = before.includes('Onay iste') ? /Otomatik/ : /Onay iste/
    const t0 = Date.now()
    while (!want.test(await label()) && Date.now() - t0 < 5000) await page.waitForTimeout(100)
    assert.match(await label(), want)
    await box.press('Shift+Tab')
    const t1 = Date.now()
    while ((await label()) !== before && !/Onay iste/.test(await label()) && Date.now() - t1 < 5000) await page.waitForTimeout(100)
    assert.doesNotMatch(await label(), /İzinleri atla/)
    // Testin geri kalanı için oturum başlangıçtaki moduna döner
    if ((await label()) !== before) {
      await box.press('Shift+Tab')
      await page.waitForTimeout(300)
    }
    await page.screenshot({ path: path.join(shots, '07b-composer-modes.png') })
  })

  await step('Ekler (1.0.2): ataşla PDF + resim, sürükle-bırakla metin dosyası; mesajda kartlar; modele belge metni ve resim (image_url) gider', async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'cp-e2e-ek-'))
    // Tek sayfalık gerçek PDF (xref ofsetleri hesaplanır) ve PNG imzalı küçük resim
    const pdfStream = 'BT /F1 12 Tf 72 720 Td (EK-E2E ceyrek gelir 4.2 milyon) Tj ET'
    const objs = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>', '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>', `<< /Length ${pdfStream.length} >>\nstream\n${pdfStream}\nendstream`, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>']
    let pdf = '%PDF-1.4\n'
    const offs: number[] = []
    objs.forEach((o, i) => {
      offs.push(pdf.length)
      pdf += `${i + 1} 0 obj\n${o}\nendobj\n`
    })
    const xref = pdf.length
    pdf += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offs.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`
    writeFileSync(path.join(dir, 'rapor.pdf'), Buffer.from(pdf, 'latin1'))
    const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64, 7)])
    writeFileSync(path.join(dir, 'grafik.png'), png)
    // Ataş: yerel dosya diyaloğu taklit edilir
    await app!.evaluate(({ dialog }, files) => {
      dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: files })) as typeof dialog.showOpenDialog
    }, [path.join(dir, 'rapor.pdf'), path.join(dir, 'grafik.png')])
    await page.getByTestId('attach-button').click()
    const tray = page.getByTestId('composer-attachments')
    await tray.getByTestId('attachment-chip').nth(1).waitFor({ timeout: 15000 })
    assert.match(await tray.innerText(), /rapor\.pdf[\s\S]*PDF · 1 sayfa[\s\S]*grafik\.png/)
    // Sürükle-bırak: tarayıcı DataTransfer ile gerçek drop olayı
    await page.getByTestId('composer').evaluate((el) => {
      const dt = new DataTransfer()
      dt.items.add(new File(['EK-E2E notu: teslim tarihi cuma'], 'notlar.md', { type: 'text/markdown' }))
      el.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }))
    })
    await tray.getByTestId('attachment-chip').nth(2).waitFor({ timeout: 15000 })
    // 1.0.4: büyük fotoğraf (3000×2000 gürültülü PNG, tarayıcıda üretilir) Electron nativeImage ile küçültülür
    await page.getByTestId('composer').evaluate(async (el) => {
      const c = document.createElement('canvas')
      c.width = 3000
      c.height = 2000
      const ctx = c.getContext('2d')!
      const im = ctx.createImageData(3000, 2000)
      for (let i = 0; i < im.data.length; i += 4) {
        im.data[i] = (i * 7) % 251
        im.data[i + 1] = (i * 13) % 241
        im.data[i + 2] = (i * 31) % 239
        im.data[i + 3] = 255
      }
      ctx.putImageData(im, 0, 0)
      const blob: Blob = await new Promise((r) => c.toBlob((b) => r(b!), 'image/png'))
      const dt = new DataTransfer()
      dt.items.add(new File([blob], 'buyuk-foto.png', { type: 'image/png' }))
      el.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }))
    })
    await tray.getByTestId('attachment-chip').nth(3).waitFor({ timeout: 30000 })
    const bigChip = tray.getByTestId('attachment-chip').filter({ hasText: 'buyuk-foto.png' })
    assert.match(await bigChip.innerText(), /küçültüldü/, `büyük fotoğraf küçültülmeli: ${await bigChip.innerText()}`)
    const bigMeta = await page.evaluate(async () => {
      // Önizleme verisinden boyut: uzun kenar 2000 pikseli aşmamalı
      const img = [...document.querySelectorAll('[data-testid="composer-attachments"] img')].find((i) => (i as HTMLImageElement).alt === 'buyuk-foto.png') as HTMLImageElement | undefined
      if (!img) return null
      await img.decode().catch(() => {})
      return { w: img.naturalWidth, h: img.naturalHeight }
    })
    assert.ok(bigMeta && Math.max(bigMeta.w, bigMeta.h) <= 2000 && bigMeta.w > 0, `küçültülmüş boyut: ${JSON.stringify(bigMeta)}`)
    // Desteklenmeyen tür reddedilir (kart eklenmez, hata bildirimi)
    await page.getByTestId('composer').evaluate((el) => {
      const dt = new DataTransfer()
      dt.items.add(new File([new Uint8Array([0x4d, 0x5a, 0x90, 0x00])], 'program.exe'))
      el.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }))
    })
    await page.getByText(/program\.exe: desteklenmeyen dosya türü/).first().waitFor({ timeout: 10000 })
    assert.equal(await tray.getByTestId('attachment-chip').count(), 4)
    // Kart kaldırma (×): eklenen dosya gönderilmeden çıkarılır
    await page.getByTestId('composer').evaluate((el) => {
      const dt = new DataTransfer()
      dt.items.add(new File(['GONDERILMEMELI-E2E'], 'kaldirilacak.txt', { type: 'text/plain' }))
      el.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }))
    })
    await tray.getByTestId('attachment-chip').nth(4).waitFor({ timeout: 15000 })
    const extra = tray.getByTestId('attachment-chip').filter({ hasText: 'kaldirilacak.txt' })
    await extra.hover()
    await extra.getByTestId('attachment-remove').click()
    await page.waitForTimeout(200)
    assert.equal(await tray.getByTestId('attachment-chip').count(), 4)
    await page.screenshot({ path: path.join(shots, '07c-attachments.png') })
    const before = mock.requests.length
    const box = page.getByPlaceholder(/CodePartner'a bir görev verin/)
    await box.fill('EK-E2E belgeleri ve grafiği yorumla')
    await box.press('Enter')
    await page.getByText('EK-E2E: belge ve görsel alındı.').waitFor({ timeout: 20000 })
    // Modele giden istek (Ollama yerel /api/chat): belge metinleri içerikte, resimler `images` dizisinde base64
    // (gemma4:12b görsel okuyabilir)
    const req = mock.requests.slice(before).find((r) => r.url === '/api/chat' && JSON.stringify(r.body).includes('EK-E2E belgeleri'))!
    const userMsg = [...((req.body as { messages?: Array<{ role: string; content: string; images?: string[] }> }).messages ?? [])].reverse().find((m) => m.role === 'user')!
    const images = userMsg.images ?? []
    assert.match(userMsg.content, /<ek_belge ad="rapor\.pdf" tür="PDF" sayfa="1">[\s\S]*EK-E2E ceyrek gelir 4\.2 milyon/)
    assert.match(userMsg.content, /<ek_belge ad="notlar\.md" tür="Metin">[\s\S]*teslim tarihi cuma/)
    assert.doesNotMatch(userMsg.content, /GONDERILMEMELI-E2E/, 'kaldırılan ek gönderilmemeli')
    assert.equal(images[0], png.toString('base64'))
    // Sohbette yalnızca yazılan metin + ek kartları (belge metni gösterilmez); yazma kutusu boşalır
    const sent = page.getByTestId('message-attachments').last()
    assert.equal(await sent.getByTestId('attachment-chip').count(), 4)
    // Küçültülmüş fotoğraf modele JPEG olarak (≤ 1,5 MB) gider
    const big = images[1]
    assert.ok(big && /^(\/9j\/|iVBORw0KGgo)/.test(big) && big.length < 2_100_000, 'küçültülmüş fotoğraf (JPEG/PNG) modele gitmeli')
    assert.equal(await page.getByText('teslim tarihi cuma').count(), 0)
    assert.equal(await page.getByTestId('composer-attachments').count(), 0)
    rmSync(dir, { recursive: true, force: true })
  })

  await step('Sesli mesaj (1.0.2): mikrofon kaydı yerel Whisper ile yazıya çevrilip yazma kutusuna eklenir (sahte mikrofon: kayıtlı Türkçe cümle)', async () => {
    const btn = page.getByTestId('voice-button')
    await page.locator('[data-testid="voice-button"]:not([data-available=""])').waitFor({ timeout: 60000 })
    if ((await btn.getAttribute('data-available')) !== 'true') {
      // Bu bilgisayarda faster-whisper/model yoksa düğme gerekçesiyle kapalı olmalı
      assert.equal(await btn.isDisabled(), true)
      assert.match((await btn.getAttribute('title')) ?? '', /kullanılamıyor/)
      console.log('    (sesli mesaj ortamı yok: yalnızca kapalı durum doğrulandı)')
      return
    }
    const box = page.getByPlaceholder(/CodePartner'a bir görev verin/)
    await box.fill('')
    await btn.click()
    await page.locator('[data-testid="voice-button"][data-state="recording"]').waitFor({ timeout: 10000 })
    await page.waitForTimeout(4500)
    await btn.click()
    await page.locator('[data-testid="voice-button"][data-state="idle"]').waitFor({ timeout: 120000 })
    const text = (await box.inputValue()).toLocaleLowerCase('tr-TR')
    assert.match(text, /rapor/, `yazıya çevrilen metin: ${text}`)
    assert.match(text, /özet/, `yazıya çevrilen metin: ${text}`)
    await page.screenshot({ path: path.join(shots, '07d-voice.png') })
    await box.fill('')
  })

  await step('Ayarlar → Agent ayarları → "Bulut modeli çıktı sınırı" (1.0.1): varsayılan 16K, seçim kaydedilir', async () => {
    await page.getByRole('button', { name: 'Ayarlar', exact: true }).click()
    await page.getByRole('button', { name: 'Agent ayarları', exact: true }).click()
    const seg = page.getByTestId('cloud-max-output')
    await seg.waitFor({ timeout: 10000 })
    const cap = async () =>
      page.evaluate(async () => {
        const r = await window.codepartner.invoke('settings:get')
        return r.ok ? r.data.agent.cloudMaxOutputTokens : null
      })
    assert.equal(await cap(), 16384)
    await seg.getByRole('button', { name: '8K', exact: true }).click()
    const t0 = Date.now()
    while ((await cap()) !== 8192 && Date.now() - t0 < 5000) await page.waitForTimeout(100)
    assert.equal(await cap(), 8192)
    await seg.getByRole('button', { name: 'Sınırsız', exact: true }).click()
    while ((await cap()) !== 0 && Date.now() - t0 < 10000) await page.waitForTimeout(100)
    assert.equal(await cap(), 0)
    await seg.getByRole('button', { name: '16K', exact: true }).click()
    while ((await cap()) !== 16384 && Date.now() - t0 < 15000) await page.waitForTimeout(100)
    assert.equal(await cap(), 16384)
    await page.getByRole('button', { name: 'Sohbete dön' }).click()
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

  await step('OpenRouter: anahtar şifreli kaydedilir, katalogdan model seçilir, gizlilik onayıyla buluta geçilir — kabul testleri 10, 11', async () => {
    await page.getByRole('button', { name: 'Ayarlar', exact: true }).click()
    await page.getByRole('button', { name: 'OpenRouter', exact: true }).click()
    await page.getByTestId('openrouter-url').fill(`${mock.url}/api/v1`)
    await page.getByTestId('openrouter-url-save').click()
    await page.waitForTimeout(500)
    await page.getByTestId('openrouter-key').fill(OR_KEY)
    await page.getByRole('button', { name: 'Kaydet ve doğrula' }).click()
    await page.getByText('Anahtar kayıtlı (şifreli)').waitFor({ timeout: 10000 })
    await page.getByTestId('key-info').waitFor()
    // Anahtar alanı temizlenir; değer arayüzde tekrar görünmez
    assert.equal(await page.getByTestId('openrouter-key').inputValue(), '')
    assert.equal((await page.content()).includes(OR_KEY), false, 'anahtar DOM içinde bulunmamalı')
    await page.getByRole('button', { name: 'Kataloğu aç' }).click()
    await page.getByTestId('model-search').fill('gemma 4 31b')
    await page.getByTestId('catalog-row').first().waitFor()
    // Açıklama alanı: üzerine gelinen model gösterilir (sahte katalogda açıklama yok → çeviri isteği de yapılmaz)
    assert.match(await page.getByTestId('catalog-description').innerText(), /üzerine gelin/)
    await page.getByTestId('catalog-row').first().hover()
    await page.getByTestId('catalog-description').getByText('Bu model için açıklama yok.').waitFor()
    assert.equal(await page.getByTestId('catalog-turkish').count(), 0)
    // 2.1: liste önbellek indirimi rozeti (cache okuma 0.02 / giriş 0.20 → %90); ölçülen veri yoksa ikinci rozet yok
    assert.equal((await page.getByTestId('catalog-cache-badge').first().innerText()).trim(), '−%90')
    assert.equal(await page.getByTestId('catalog-cache-measured').count(), 0)
    await page.screenshot({ path: path.join(shots, '11-catalog.png') })
    await page.getByTestId('catalog-row').filter({ hasText: 'google/gemma-4-31b-it' }).filter({ hasNotText: 'free' }).click()
    await page.getByText('Bulut modeline geçilsin mi?').waitFor()
    await page.screenshot({ path: path.join(shots, '12-cloud-consent.png') })
    await page.getByTestId('cloud-consent-confirm').click()
    await page.getByTitle(/Aktif model bulutta \(OpenRouter\)/).waitFor()
    await page.getByRole('button', { name: 'Sohbete dön' }).click()
    const box = page.getByPlaceholder(/CodePartner'a bir görev verin/)
    await box.fill('bulut modeliyle merhaba')
    await box.press('Enter')
    await page.getByText('OpenRouter üzerinden yanıt geldi.').waitFor({ timeout: 15000 })
    const req = mock.requests.filter((r) => r.url === '/api/v1/chat/completions').at(-1)!
    assert.equal(req.auth, `Bearer ${OR_KEY}`)
    assert.equal((req.body as { model: string }).model, 'google/gemma-4-31b-it')
    assert.equal(JSON.stringify(req.body).includes(OR_KEY), false, 'anahtar istek gövdesinde olmamalı')
    await page.getByTestId('session-cost').waitFor()
    await page.screenshot({ path: path.join(shots, '13-cloud-chat.png') })
  })

  await step('Bilgisayar kontrolü onayla etkinleşir; ajan test uygulamasında alana yazar, düğmeye basar ve tarayıcıda sayfa okur — kabul testi 13', async () => {
    const testApp = await startTestApp()
    try {
      await page.getByRole('button', { name: 'Ayarlar', exact: true }).click()
      await page.getByRole('button', { name: 'Bilgisayar kontrolü', exact: true }).click()
      await page.getByRole('switch').first().click()
      await page.getByText('Bilgisayar kontrolü etkinleştirilsin mi?').waitFor()
      assert.equal(await page.getByTestId('computer-enable-confirm').isDisabled(), true)
      await page.getByTestId('computer-enable-ack').check()
      await page.getByTestId('computer-enable-confirm').click()
      await page.getByText('Açık — araçlar ajana sunuluyor.').waitFor()
      await page.getByRole('button', { name: 'Sohbete dön' }).click()
      const box = page.getByPlaceholder(/CodePartner'a bir görev verin/)
      await box.fill('Test uygulamasında ad alanına yaz ve kaydet')
      await box.press('Enter')
      // Bulut model + ekran görüntüsü → İzinleri atla modunda bile gizlilik onayı istenir
      const card = page.locator('[data-testid="tool-card"][data-status="pending_approval"]')
      await card.getByText(/Ekran görüntüsü/).waitFor({ timeout: 30000 })
      await card.getByText(/bulut modele gönderilecek/).waitFor()
      await page.screenshot({ path: path.join(shots, '14-computer-approval.png') })
      await card.getByRole('button', { name: 'Onayla', exact: true }).click()
      await page.getByText('Test uygulamasında ad kaydedildi.').waitFor({ timeout: 30000 })
      assert.ok(testApp.saved.includes('E2E ajanı'), `test uygulaması kaydı: ${JSON.stringify(testApp.saved)}`)
      await expandRuns(page)
      await page.getByTestId('tool-screenshot').last().waitFor({ timeout: 10000 })
      // Tarayıcı (Playwright): sayfa metni modele güvenilmeyen veri olarak döndü
      const sawWeb = mock.requests.some((r) =>
        ((r.body as Body | undefined)?.messages ?? []).some((m) => m.role === 'tool' && String(m.content).includes('CP-E2E-WEB-OK'))
      )
      assert.ok(sawWeb, 'browser_read_page çıktısı modele ulaşmadı')
      await page.screenshot({ path: path.join(shots, '15-computer-done.png') })
    } finally {
      testApp.stop()
    }
  })

  await step('MCP sunucusu eklenir, bağlanır ve araçları listelenir; proje hafızasına kayıt eklenir', async () => {
    await page.getByRole('button', { name: 'Ayarlar', exact: true }).click()
    await page.getByRole('button', { name: 'MCP', exact: true }).click()
    await page.getByTestId('mcp-add').click()
    await page.getByTestId('mcp-name').fill('E2E MCP')
    await page.getByTestId('mcp-command').fill(process.execPath)
    await page.getByTestId('mcp-args').fill(path.join(root, 'tests', 'fixtures', 'mcp-server.mjs'))
    await page.getByTestId('mcp-save').click()
    await page.getByTestId('mcp-server').getByText('Bağlı').waitFor({ timeout: 30000 })
    assert.ok((await page.getByTestId('mcp-tool').allInnerTexts()).includes('echo'))
    await page.screenshot({ path: path.join(shots, '16-mcp.png') })
    await page.getByRole('button', { name: 'Hafıza', exact: true }).click()
    await page.getByTestId('memory-input').fill('E2E projesinde README ana dokümandır')
    await page.getByRole('button', { name: 'Ekle' }).click()
    await page.getByTestId('memory-row').getByText('E2E projesinde README ana dokümandır').waitFor()
    await page.getByRole('button', { name: 'Sohbete dön' }).click()
  })

  await step('Ana ajan araştırma alt ajanı başlatır, MCP aracını kullanır; hafıza istemde yer alır — Aşama 7', async () => {
    const box = page.getByPlaceholder(/CodePartner'a bir görev verin/)
    await box.fill('README dosyasını bir alt ajana incelet, sonra MCP echo aracını dene')
    await box.press('Enter')
    await page.getByText('Alt ajan ve MCP görevi tamamlandı.').waitFor({ timeout: 30000 })
    const spawn = page.locator('[data-testid="tool-card"]').filter({ hasText: 'Araştırma ajanı' }).first()
    await spawn.waitFor()
    assert.equal(await spawn.getAttribute('data-status'), 'done')
    await spawn.getByTestId('subagent-body').getByText(/1 araç çağrısı/).waitFor()
    await expandRuns(page)
    await page.locator('[data-testid="tool-card"][data-status="done"]').filter({ hasText: 'MCP E2E MCP › echo' }).waitFor()
    const chats = mock.requests.filter((r) => r.url === '/api/v1/chat/completions')
    const mainReq = chats.at(-1)!.body as { messages: Array<{ role: string; content: string }> }
    assert.ok(mainReq.messages[0]!.content.includes('E2E projesinde README ana dokümandır'), 'proje hafızası sistem isteminde olmalı')
    assert.ok(mainReq.messages.some((m) => m.role === 'tool' && m.content.includes('echo: merhaba MCP') && m.content.includes('güvenilmeyen')), 'MCP çıktısı modele etiketli dönmeli')
    const subReq = chats.find((r) => String((r.body as { messages: Array<{ content: unknown }> }).messages[0]!.content).startsWith("Sen CodePartner'ın araştırma ajanısın"))
    assert.ok(subReq, 'alt ajan isteği gönderilmeli')
    await spawn.getByText(/1 araç çağrısı/).click()
    await page.screenshot({ path: path.join(shots, '17-subagent.png') })
  })

  await step('Konuşma elle sıkıştırılır; özet ayıracı görünür', async () => {
    await page.getByTestId('compact-button').click()
    await page.getByTestId('summary-divider').waitFor({ timeout: 15000 })
    const req = mock.requests.filter((r) => r.url === '/api/v1/chat/completions').at(-1)!.body as { messages: Array<{ content: string }> }
    assert.ok(req.messages[0]!.content.startsWith('Sen bir konuşma özetleyicisisin'))
  })

  await step('Ajan Yönetim Merkezi: ana ve alt ajan, hiyerarşi, canlı olaylar ve token/maliyet görünür — Aşama 9.0', async () => {
    await page.getByTestId('nav-agents').click()
    await page.getByTestId('agents-view').waitFor()
    const research = page.locator('[data-testid="agent-row"][data-role="research"]').first()
    await research.waitFor({ timeout: 10000 })
    assert.ok((await page.locator('[data-testid="agent-row"][data-role="main"]').count()) >= 5, 'önceki görevlerin ana ajanları listelenmeli')
    assert.equal(await research.getByTestId('agent-status').getAttribute('data-status'), 'completed')
    await research.click()
    await page.getByTestId('agent-detail').waitFor()
    assert.ok((await page.getByTestId('agent-tree-node').count()) >= 2, 'hiyerarşi ana + alt ajanı göstermeli')
    await page.locator('[data-testid="agent-event"][data-type="AgentCompleted"]').first().waitFor()
    await page.locator('[data-testid="agent-event"][data-type="FileRead"]').first().waitFor()
    // Alt ajanın OpenRouter çağrıları: sağlayıcının bildirdiği maliyet (sahte sunucu çağrı başına 0.0031 → 2 çağrı)
    assert.match(await page.getByTestId('agent-usage').innerText(), /2 çağrı.*\$0\.0062/)
    await page.screenshot({ path: path.join(shots, '18-agents.png') })
    // Canlı aktarım: yeni görev başlatılır, satır sayfa yenilenmeden görünür ve tamamlanır
    const before = await page.locator('[data-testid="agent-row"][data-role="main"]').count()
    await page.evaluate(async () => {
      const projects = await window.codepartner.invoke('projects:list')
      if (!projects.ok) throw new Error('proje yok')
      const s = await window.codepartner.invoke('sessions:list', { projectId: projects.data[0]!.id })
      if (!s.ok) throw new Error('oturum yok')
      await window.codepartner.invoke('chat:send', { sessionId: s.data[0]!.id, content: 'Ajan merkezinden canlı olay testi' })
    })
    await page.waitForFunction((n) => document.querySelectorAll('[data-testid="agent-row"][data-role="main"]').length > n, before, { timeout: 15000 })
    await page.locator('[data-testid="agent-row"]').filter({ hasText: 'Ajan merkezinden canlı olay testi' }).locator('[data-status="completed"]').waitFor({ timeout: 15000 })
    // Kullanım ve maliyet panosu
    await page.getByTestId('agents-tab-usage').click()
    await page.getByTestId('usage-dashboard').waitFor()
    assert.match(await page.getByTestId('card-cost').innerText(), /\$0\.\d+/)
    assert.notEqual((await page.getByTestId('card-total').innerText()).trim().split('\n').at(-1), '0')
    await page.getByTestId('chart-model-tokens').waitFor()
    await page.getByTestId('chart-time').waitFor()
    assert.ok((await page.getByTestId('usage-row').count()) > 0)
    // Filtre: yalnızca araştırma ajanları
    await page.getByTestId('filter-role').selectOption('research')
    await page.waitForTimeout(500)
    assert.match(await page.getByTestId('card-input').innerText(), /\d/)
    await page.getByTestId('filter-role').selectOption('')
    await page.screenshot({ path: path.join(shots, '19-usage.png') })
    // Bütçe tanımı
    await page.getByTestId('agents-tab-budgets').click()
    await page.getByTestId('budget-scope').selectOption('daily')
    await page.getByTestId('budget-usd').fill('5')
    await page.getByTestId('budget-save').click()
    await page.getByTestId('budget-row').filter({ hasText: 'Günlük bütçe' }).waitFor()
    await page.getByTestId('nav-agents').click()
  })

  await step('Model Performansı: gerçek görevlerden ölçümler görünür; yerel modelle kontrollü benchmark çalışır — Aşama 9.1', async () => {
    await page.getByTestId('nav-performance').click()
    await page.getByTestId('performance-view').waitFor()
    await page.getByTestId('perf-row').first().waitFor({ timeout: 10000 })
    const rows = await page.getByTestId('perf-row').allInnerTexts()
    assert.ok(rows.some((r) => r.includes('gemma4:12b')) && rows.some((r) => r.includes('google/gemma-4-31b-it')), `modeller: ${rows.join(' | ')}`)
    await page.getByTestId('perf-categories').waitFor()
    await page.getByTestId('hl-success').waitFor()
    // Benchmark: yerel model, ücretli kullanım onayı gerekmez
    const box = page.getByTestId('bench-model').locator('xpath=..').filter({ hasText: 'gemma4:12b' }).getByTestId('bench-model')
    await box.check()
    assert.equal(await page.getByTestId('bench-ack').count(), 0, 'yerel modelde ücret onayı istenmemeli')
    await page.getByTestId('bench-start').click()
    await page.waitForFunction(() => {
      const items = [...document.querySelectorAll('[data-testid="bench-item"]')]
      return items.length === 3 && items.every((i) => i.getAttribute('data-status') === 'completed')
    }, null, { timeout: 30000 })
    await page.screenshot({ path: path.join(shots, '20-performance.png') })
    // Bulut modeli seçilince ücretli kullanım/veri paylaşımı onayı ve bütçe zorunlu
    await box.uncheck()
    const cloudBox = page.getByTestId('bench-model').locator('xpath=..').filter({ hasText: 'Gemma 4 31B' }).first().getByTestId('bench-model')
    if (await cloudBox.count()) {
      await cloudBox.check()
      await page.getByTestId('bench-ack').waitFor()
      assert.equal(await page.getByTestId('bench-start').isDisabled(), true)
      await cloudBox.uncheck()
    }
    // Ana sohbet oturumu yeniden en güncel olsun (yeniden başlatma adımı onu açar)
    await page.evaluate(async () => {
      const projects = await window.codepartner.invoke('projects:list')
      if (!projects.ok) throw new Error('proje yok')
      const s = await window.codepartner.invoke('sessions:list', { projectId: projects.data[0]!.id })
      if (!s.ok) throw new Error('oturum yok')
      const main = s.data.find((x) => !x.title.startsWith('[Benchmark]'))!
      await window.codepartner.invoke('chat:send', { sessionId: main.id, content: 'Benchmark sonrası not' })
    })
    await page.waitForTimeout(1500)
    await page.getByTestId('nav-performance').click()
  })

  await step('Claude Agent ayarları: CLI durumu, abonelik modu kapalı, arka uç seçimi veri paylaşımı onayı ister — Aşama 9.2', async () => {
    await page.getByRole('button', { name: 'Ayarlar', exact: true }).click()
    await page.getByRole('button', { name: 'Claude Agent', exact: true }).click()
    await page.getByTestId('claude-subscription').getByText('Abonelik modu devre dışı.').waitFor()
    await page.getByTestId('claude-cli').waitFor({ timeout: 20000 })
    assert.match(await page.getByTestId('claude-cli').innerText(), /Kurulu|Kurulu değil/)
    await page.getByTestId('claude-backend-code').getByRole('button', { name: 'Claude Agent' }).click()
    await page.getByText("Claude Agent'a veri gönderilsin mi?").waitFor()
    await page.getByRole('button', { name: 'Onaylıyorum' }).click()
    await page.waitForFunction(async () => {
      const r = await window.codepartner.invoke('settings:get')
      return r.ok && r.data.claudeAgent.backends.code === 'claude-agent' && r.data.claudeAgent.dataAck
    }, null, { timeout: 5000 })
    await page.screenshot({ path: path.join(shots, '21-claude-agent.png') })
    // Varsayılana dön (sonraki adımlar yerel modelle devam eder)
    await page.getByTestId('claude-backend-code').getByRole('button', { name: 'CodePartner (oturum modeli)' }).click()
    await page.getByRole('button', { name: 'Sohbete dön' }).click()
  })

  await step('Prompt önbelleği: OpenRouter isteğinde sabit session_id, desteklemeyen modelde cache_control yok; ayarlar ve analitik — Aşama 9.3', async () => {
    const chats = mock.requests.filter((r) => r.url === '/api/v1/chat/completions').map((r) => r.body as Record<string, unknown>)
    const agentReqs = chats.filter((b) => typeof b.session_id === 'string')
    assert.ok(agentReqs.length > 0, 'OpenRouter ajan isteklerinde session_id olmalı')
    assert.ok(agentReqs.every((b) => String(b.session_id).startsWith('cp-')))
    assert.ok(chats.every((b) => !('cache_control' in b)), 'gemma modeli için cache_control gönderilmemeli')
    await page.getByRole('button', { name: 'Ayarlar', exact: true }).click()
    await page.getByRole('button', { name: 'Önbellek', exact: true }).click()
    await page.getByTestId('cache-analytics').waitFor()
    await page.getByTestId('ttl-compare').waitFor()
    // 9.4: yerel bağlam önbelleği önceki görevlerde dolduruldu
    await page.waitForFunction(() => /\d+ dosya dizini/.test(document.querySelector('[data-testid="context-cache-stats"]')?.textContent ?? ''))
    assert.doesNotMatch(await page.getByTestId('context-cache-stats').innerText(), /^0 dosya dizini/)
    await page.getByTestId('cache-mode').getByRole('button', { name: 'Agresif' }).click()
    await page.waitForFunction(async () => {
      const r = await window.codepartner.invoke('settings:get')
      return r.ok && r.data.caching.mode === 'aggressive'
    })
    await page.screenshot({ path: path.join(shots, '22-caching.png') })
    await page.getByTestId('cache-mode').getByRole('button', { name: 'Otomatik' }).click()
    await page.getByRole('button', { name: 'Sohbete dön' }).click()
  })

  await step('Model yönlendirici: Öneri modunda görev yazılınca önerilen model ve gerekçe görünür; otomatik bulut geçişi yok — Aşama 9.5', async () => {
    await page.getByRole('button', { name: 'Ayarlar', exact: true }).click()
    await page.getByRole('button', { name: 'Model yönlendirici', exact: true }).click()
    await page.getByTestId('router-mode').getByRole('button', { name: 'Öneri' }).click()
    await page.getByRole('button', { name: 'Sohbete dön' }).click()
    const before = await page.evaluate(async () => {
      const p = await window.codepartner.invoke('projects:list')
      const s = p.ok ? await window.codepartner.invoke('sessions:list', { projectId: p.data[0]!.id }) : null
      const main = s && s.ok ? s.data.find((x) => !x.title.startsWith('[Benchmark]')) : null
      return main ? `${main.providerId}/${main.modelId}` : ''
    })
    const box = page.getByPlaceholder(/CodePartner'a bir görev verin/)
    await box.fill('README dosyasındaki yazım hatasını düzelt')
    await page.getByTestId('router-hint').waitFor({ timeout: 10000 })
    assert.match(await page.getByTestId('router-hint').innerText(), /Önerilen model: /)
    await page.screenshot({ path: path.join(shots, '23-router.png') })
    await box.fill('')
    // Öneri modu modeli kendiliğinden değiştirmez
    const after = await page.evaluate(async () => {
      const p = await window.codepartner.invoke('projects:list')
      const s = p.ok ? await window.codepartner.invoke('sessions:list', { projectId: p.data[0]!.id }) : null
      const main = s && s.ok ? s.data.find((x) => !x.title.startsWith('[Benchmark]')) : null
      return main ? `${main.providerId}/${main.modelId}` : ''
    })
    assert.equal(after, before)
    await page.evaluate(() => window.codepartner.invoke('settings:update', { router: { mode: 'manual' } }))
  })

  await step('Birleşik maliyet panosu: API maliyeti kaynaklarıyla, abonelik kapalı, yerel kullanım ve önbellek — Aşama 9.6', async () => {
    await page.getByTestId('nav-agents').click()
    await page.getByTestId('agents-tab-usage').click()
    await page.getByTestId('unified-cost').waitFor({ timeout: 10000 })
    assert.match(await page.getByTestId('uc-subscription').innerText(), /Kapalı[\s\S]*API anahtarıyla/)
    assert.match(await page.getByTestId('uc-api').innerText(), /\$0\.\d+[\s\S]*sağlayıcı bildirimi \$0\.\d+/)
    assert.match(await page.getByTestId('uc-local').innerText(), /[1-9]\d* çağrı/)
    await page.getByTestId('uc-tokens').waitFor()
    await page.getByTestId('uc-cheapest').waitFor()
    await page.screenshot({ path: path.join(shots, '24-unified-cost.png') })
    await page.getByTestId('nav-agents').click()
  })

  await step('Hesap kullanımı (9.7): OpenRouter GET /key kullanımı ve limiti; Claude aboneliği kapalı, kota gözlenmedi, resmi sayfa bağlantısı', async () => {
    await page.getByTestId('nav-agents').click()
    await page.getByTestId('agents-tab-usage').click()
    const card = page.getByTestId('account-usage')
    await card.waitFor({ timeout: 10000 })
    await page.locator('[data-testid="account-openrouter"][data-status="ok"]').waitFor({ timeout: 15000 })
    assert.match(await page.getByTestId('or-daily').innerText(), /\$0\.0021/)
    assert.match(await page.getByTestId('or-weekly').innerText(), /\$0\.0045/)
    assert.match(await page.getByTestId('or-total').innerText(), /\$0\.0123/)
    assert.match(await page.getByTestId('or-credits').innerText(), /\$20\.25 kaldı \(yüklenen \$25\.00\)/)
    assert.match(await page.getByTestId('or-limit').innerText(), /\$10\.00 · kalan \$9\.99/)
    const keyReq = mock.requests.filter((r) => r.url === '/api/v1/key')
    assert.ok(keyReq.length > 0, 'GET /key çağrılmadı')
    assert.equal(await page.getByTestId('account-claude').getAttribute('data-mode'), 'api_key')
    assert.match(await page.getByTestId('account-claude-mode').innerText(), /Kapalı/)
    await page.getByTestId('claude-rate-none').waitFor()
    assert.equal(await card.locator('a[href="https://claude.ai/settings/usage"]').count(), 1)
    // Anahtar arayüzde görünmez
    assert.equal((await card.innerText()).includes(OR_KEY), false)
    await page.getByTestId('account-usage-refresh').click()
    await page.locator('[data-testid="account-openrouter"][data-status="ok"]').waitFor({ timeout: 15000 })
    await page.screenshot({ path: path.join(shots, '24b-account-usage.png') })
    await page.getByTestId('nav-agents').click()

    // Kenar çubuğu → Kullanım: üç hesap tek ekranda (Claude Code aboneliği, Claude API, OpenRouter bakiye/harcama)
    await page.getByTestId('nav-usage').click()
    const view = page.getByTestId('usage-view')
    await view.waitFor({ timeout: 10000 })
    for (const id of ['usage-card-claude-code', 'usage-card-claude-api', 'usage-card-openrouter']) await page.getByTestId(id).waitFor({ timeout: 15000 })
    await view.locator('[data-testid="account-openrouter"][data-status="ok"]').waitFor({ timeout: 15000 })
    assert.match(await page.getByTestId('usage-or-credits').innerText(), /Hesap bakiyesi\s*\$20\.25/)
    assert.match(await page.getByTestId('usage-or-balance').innerText(), /Kalan \(anahtar limiti\)\s*\$9\.99[\s\S]*Limit\s*\$10\.00/)
    // OpenRouter'a bulut modeliyle bir sohbet gönderildi: CodePartner harcamasında en az bir çağrı görünür
    const orTotal = await page.getByTestId('usage-or-spend-Toplam').innerText()
    assert.ok(!/\t0\t/.test(orTotal) && /\d/.test(orTotal), `OpenRouter toplam satırı: ${orTotal}`)
    const api = page.getByTestId('usage-claude-api')
    assert.match(await api.innerText(), /Claude modelleri bununla çalışıyor/)
    assert.equal(await api.locator('a[href="https://console.anthropic.com/settings/billing"]').count(), 1)
    await page.getByTestId('usage-claude-api-spend-Toplam').waitFor()
    assert.equal((await view.innerText()).includes(OR_KEY), false, 'anahtar Kullanım ekranında görünmemeli')
    await page.screenshot({ path: path.join(shots, '24c-usage-view.png') })
    await page.getByTestId('nav-usage').click()
    await view.waitFor({ state: 'detached' })
  })

  await step("Kurulum (1.0.6): bileşenler algılanır; Ollama erişilemezse eksik görünür, uyarı şeridi ve rozet çıkar, 'Daha sonra' kalıcıdır (indirme yapılmaz)", async () => {
    const ollamaUrl = await page.evaluate(async () => {
      const r = await window.codepartner.invoke('settings:get')
      return r.ok ? r.data.providers.ollama.baseUrl : ''
    })
    // Kapalı bir porta yönlendir: Ollama "çalışmıyor" → eksik; model listesi de okunamaz
    await page.evaluate(async () => {
      await window.codepartner.invoke('settings:update', { providers: { ollama: { baseUrl: 'http://127.0.0.1:9' } }, setup: { promptDismissedAt: null } })
    })
    // Kurulum Ayarlar'dan her zaman açılabilir (kenar çubuğunda yalnızca gerekince görünür)
    await page.getByRole('button', { name: 'Ayarlar', exact: true }).click()
    await page.getByRole('button', { name: 'Kurulum', exact: true }).click()
    const view = page.getByTestId('setup-view')
    await view.waitFor({ timeout: 10000 })
    await page.getByTestId('setup-hardware').waitFor({ timeout: 30000 })
    for (const id of ['ollama', 'model', 'ffmpeg', 'stt', 'claude', 'tts', 'image']) await page.getByTestId(`setup-item-${id}`).waitFor()
    await page.locator('[data-testid="setup-state-ollama"][data-state="missing"]').waitFor({ timeout: 30000 })
    await page.locator('[data-testid="setup-state-model"][data-state="missing"]').waitFor()
    // Önerilen ve eksik olanlar varsayılan olarak seçili; kurulu olanların kutusu kapalı
    assert.equal(await page.getByTestId('setup-pick-ollama').isChecked(), true)
    assert.equal(await page.getByTestId('setup-pick-model').isChecked(), true)
    for (const id of ['ffmpeg', 'stt', 'claude', 'tts', 'image']) {
      const st = await page.getByTestId(`setup-state-${id}`).getAttribute('data-state')
      assert.ok(['installed', 'missing', 'unsupported', 'needs-login'].includes(st ?? ''), `${id}: ${st}`)
      assert.equal(await page.getByTestId(`setup-pick-${id}`).isDisabled(), st !== 'missing', `${id} kutusu`)
    }
    // Seçim değiştirilebilir; "Seçilenleri kur" etkin (tıklanmaz — gerçek indirme yapılmaz)
    await page.getByTestId('setup-pick-model').click()
    assert.equal(await page.getByTestId('setup-pick-model').isChecked(), false)
    await page.getByTestId('setup-pick-model').click()
    assert.equal(await page.getByTestId('setup-install').isEnabled(), true)
    assert.match(await view.innerText(), /Toplam indirme ≈/)
    assert.ok(Number(await page.getByTestId('nav-setup-badge').innerText()) >= 2)
    await page.screenshot({ path: path.join(shots, '24d-setup-view.png') })
    // Sohbete dönünce uyarı şeridi; "Kur" Kurulum ekranını açar
    await page.getByTestId('nav-setup').click()
    await view.waitFor({ state: 'detached' })
    const banner = page.getByTestId('setup-banner')
    await banner.waitFor({ timeout: 10000 })
    assert.match(await banner.innerText(), /Ollama/)
    await page.getByTestId('setup-banner-open').click()
    await view.waitFor()
    await page.getByTestId('nav-setup').click()
    await banner.waitFor()
    await page.getByTestId('setup-banner-dismiss').click()
    await banner.waitFor({ state: 'detached' })
    const dismissed = await page.evaluate(async () => {
      const r = await window.codepartner.invoke('settings:get')
      return r.ok ? r.data.setup.promptDismissedAt : null
    })
    assert.ok(typeof dismissed === 'number' && dismissed > 0)
    // "Daha sonra" sonrası Kurulum kenar çubuğundan kalkar
    await page.getByTestId('nav-setup').waitFor({ state: 'detached' })
    // Eski hâline getir
    await page.evaluate(async (url) => {
      await window.codepartner.invoke('settings:update', { providers: { ollama: { baseUrl: url } } })
    }, ollamaUrl)
  })

  await step('Claude girişi (1.0.6): komut yazdırılmaz; "Claude ile giriş yap" penceresi var olan girişi algılar (oturuma dokunulmaz)', async () => {
    await page.getByRole('button', { name: 'Ayarlar', exact: true }).click()
    await page.getByRole('navigation').getByRole('button', { name: 'Claude Agent', exact: true }).click()
    const auth = page.getByTestId('claude-auth')
    await page.waitForFunction(() => {
      const t = document.querySelector('[data-testid="claude-auth"]')?.textContent ?? '—'
      return t !== '—'
    }, undefined, { timeout: 30000 })
    const main = page.locator('main')
    assert.equal(/claude auth login/.test(await main.innerText()), false, 'kullanıcıdan komut yazması istenmemeli')
    const txt = await auth.innerText()
    // 1.0.7: efor seçimi (alt ajanlar ana ajanın eforunu kullanır)
    assert.equal(await page.getByTestId('claude-subagent-effort').count(), 0)
    assert.equal(await page.getByTestId('claude-effort').inputValue(), 'default')
    await page.getByTestId('claude-effort').selectOption('high')
    await page.waitForFunction(async () => {
      const r = await window.codepartner.invoke('settings:get')
      return r.ok && r.data.claudeAgent.effort === 'high'
    })
    await page.getByTestId('claude-effort').selectOption('default')
    await page.waitForFunction(async () => {
      const r = await window.codepartner.invoke('settings:get')
      return r.ok && r.data.claudeAgent.effort === 'default'
    })
    const cliInstalled = (await page.getByTestId('claude-cli').innerText()).startsWith('Kurulu ·')
    if (!cliInstalled) return
    const btn = page.getByTestId('claude-login-btn')
    await btn.waitFor()
    if (/Claude hesabı \(abonelik\)/.test(txt)) {
      // Zaten abonelikle girilmiş: pencere yeni bir giriş başlatmadan "Bağlandı" der
      assert.match(await btn.innerText(), /Hesap değiştir/)
      await page.getByTestId('claude-logout-btn').waitFor()
      await btn.click()
      const dlg = page.getByTestId('claude-login-dialog')
      await page.locator('[data-testid="claude-login-dialog"][data-phase="done"]').waitFor({ timeout: 30000 })
      assert.match(await dlg.innerText(), /Bağlandı/)
      await page.screenshot({ path: path.join(shots, '24e-claude-login.png') })
      await page.getByTestId('claude-login-close').click()
      await dlg.waitFor({ state: 'detached' })
    } else {
      // Girilmemiş: gerçek bir giriş penceresi açmamak için tıklanmaz; düğmenin varlığı doğrulanır
      assert.match(await btn.innerText(), /Claude ile giriş yap|Hesap değiştir/)
      console.log(`    (Claude girişi: ${txt} — giriş penceresi açılmadı)`)
    }
    // Sonraki adımlar Ayarlar'ın Genel bölümle açılmasını bekler
    await page.getByRole('navigation').getByRole('button', { name: 'Genel', exact: true }).click()
    await page.getByRole('button', { name: 'Sohbete dön' }).click()
  })

  await step('Uygulama içi güncelleme (1.0.8): denetle → yeni sürüm ve notları; kenar çubuğu göstergesi; otomatik indirme yok', async () => {
    await page.getByRole('button', { name: 'Ayarlar', exact: true }).click()
    await page.getByRole('navigation').getByRole('button', { name: 'Güncellemeler', exact: true }).click()
    const sec = page.getByTestId('update-section')
    await sec.waitFor({ timeout: 10000 })
    assert.match(await sec.getByTestId('update-current').innerText(), /^\d+\.\d+\.\d+/)
    await sec.getByTestId('update-check').click()
    await page.locator('[data-testid="update-section"][data-phase="available"]').waitFor({ timeout: 20000 })
    assert.match(await sec.getByTestId('update-status').innerText(), /9\.9\.9 sürümü hazır/)
    assert.match(await sec.getByTestId('update-notes').innerText(), /E2E-GUNCELLEME-NOTU/)
    // Yama notları ayrı menü değil, Güncellemeler içinde: kurulu sürümün notu görünür
    await sec.getByTestId('patch-notes').getByText(/Sürüm \d+\.\d+\.\d+/).first().waitFor()
    assert.equal(await page.getByRole('navigation').getByRole('button', { name: 'Yama notları', exact: true }).count(), 0)
    await sec.getByTestId('update-download').waitFor()
    await page.getByTestId('nav-update').waitFor()
    assert.match(await page.getByTestId('nav-update').innerText(), /9\.9\.9/)
    // Kullanıcı "İndir" demeden indirme başlamaz
    await page.waitForTimeout(500)
    assert.equal(await sec.getAttribute('data-phase'), 'available')
    await page.screenshot({ path: path.join(shots, '24f-update.png') })
    await page.getByRole('navigation').getByRole('button', { name: 'Genel', exact: true }).click()
    await page.getByRole('button', { name: 'Sohbete dön' }).click()
  })

  await step('Güvenlik (9.7): değişiklik günlüğü SHA-256 ve ajan kimliğiyle, komut günlüğü çalışma dizini ve çıkış koduyla; abonelik modu uygunluk kontrolsüz açılmaz', async () => {
    await page.getByTestId('nav-agents').click()
    await page.getByTestId('agents-tab-agents').click()
    await page.locator('[data-testid="agent-row"]').filter({ hasText: 'notlar/hello.txt' }).first().click()
    await page.getByTestId('agent-file-audit').waitFor({ timeout: 10000 })
    assert.match(await page.getByTestId('agent-file-audit').innerText(), /create notlar\/hello\.txt ∅ → [0-9a-f]{8}/)
    assert.match(await page.getByTestId('agent-file-audit').innerText(), /modify notlar\/hello\.txt [0-9a-f]{8} → [0-9a-f]{8}/)
    await page.getByTestId('agent-command-log').waitFor()
    assert.match(await page.getByTestId('agent-command-log').innerText(), /cp-agent-ok[\s\S]*|çıkış 0/)
    assert.match(await page.getByTestId('agent-command-log').innerText(), /çıkış 0/)
    await page.screenshot({ path: path.join(shots, '25-audit.png') })
    await page.getByTestId('nav-agents').click()
    await page.getByRole('button', { name: 'Ayarlar', exact: true }).click()
    await page.getByRole('button', { name: 'Claude Agent', exact: true }).click()
    await page.getByTestId('claude-compliance').waitFor({ timeout: 20000 })
    assert.equal(await page.locator('[data-testid="compliance-check"][data-pass="false"]').count() > 0, true)
    await page.getByTestId('claude-auth-mode').getByRole('button', { name: 'Claude aboneliği' }).click()
    await page.getByText(/Abonelik modu etkinleştirilemedi/).first().waitFor({ timeout: 20000 })
    const mode = await page.evaluate(async () => {
      const r = await window.codepartner.invoke('settings:get')
      return r.ok ? r.data.claudeAgent.authMode : null
    })
    assert.equal(mode, 'api_key')
    // Beyanlar yokken: yapılacaklar kutusu görünür, "Abonelik modunu etkinleştir" kapalıdır
    await page.getByTestId('claude-subscription-steps').waitFor()
    assert.equal(await page.getByTestId('claude-enable-subscription').isDisabled(), true, 'beyansız etkinleştirme düğmesi kapalı olmalı')
    // Beyan kutuları işaretlendiği anda kaydedilir (ayrı Kaydet yok) ve sayfaya dönünce işaretli gelir
    await page.getByTestId('claude-attest-commercial').check()
    await page.getByTestId('claude-attest-own').check()
    const attestSaved = async () =>
      page.evaluate(async () => {
        const r = await window.codepartner.invoke('settings:get')
        return r.ok ? r.data.claudeAgent.subscriptionAttest : null
      })
    const t0 = Date.now()
    while (!(await attestSaved())?.ownAccount && Date.now() - t0 < 5000) await page.waitForTimeout(100)
    const saved = await attestSaved()
    assert.equal(saved?.commercialTerms && saved?.ownAccount, true, 'beyanlar kaydedilmeli')
    await page.getByRole('button', { name: 'Genel', exact: true }).click()
    await page.getByRole('button', { name: 'Claude Agent', exact: true }).click()
    await page.getByTestId('claude-attest-own').waitFor()
    assert.equal(await page.getByTestId('claude-attest-commercial').isChecked(), true, 'kayıtlı beyan işaretli gelmeli (ticari koşullar)')
    assert.equal(await page.getByTestId('claude-attest-own').isChecked(), true, 'kayıtlı beyan işaretli gelmeli (kendi hesabı)')
    assert.match(await page.getByTestId('claude-active-auth').innerText(), /API anahtarınızla/)
    // Kalan engeller bu bilgisayardaki gerçek CLI'a bağlıdır (kurulu/imzalı mı, Claude hesabıyla giriş yapılmış mı):
    // düğmeler uygunluk sonucuyla tutarlı olmalı
    const allowed = await page.evaluate(async () => {
      const r = await window.codepartner.invoke('claudeAgent:status', { refresh: true })
      return r.ok ? r.data.subscription.allowed : null
    })
    assert.equal(typeof allowed, 'boolean')
    await page.getByRole('button', { name: 'Genel', exact: true }).click()
    await page.getByRole('button', { name: 'Claude Agent', exact: true }).click()
    await page.getByTestId('claude-enable-subscription').waitFor()
    assert.equal(await page.getByTestId('claude-enable-subscription').isDisabled(), !allowed, `etkinleştirme düğmesi uygunlukla tutarlı olmalı (uygun: ${allowed})`)
    assert.equal(await page.getByTestId('claude-subscription-steps').count(), allowed ? 0 : 1)
    await page.screenshot({ path: path.join(shots, '26-claude-auth.png') })
    await page.getByRole('button', { name: 'Sohbete dön' }).click()
    // Model seçicide tek tık geçiş: abonelik yalnızca uygunsa seçilebilir; varsayılan API
    const authMode = async () =>
      page.evaluate(async () => {
        const r = await window.codepartner.invoke('settings:get')
        return r.ok ? r.data.claudeAgent.authMode : null
      })
    await page.getByTestId('model-picker').first().click()
    await page.getByTestId('claude-auth-toggle').waitFor({ timeout: 10000 })
    assert.equal(await page.getByTestId('claude-auth-api_key').getAttribute('data-active'), 'true')
    assert.equal(await page.getByTestId('claude-auth-subscription').isDisabled(), !allowed, `abonelik seçeneği uygunlukla tutarlı olmalı (uygun: ${allowed})`)
    if (allowed) {
      // Tek tıkla aboneliğe geç, tek tıkla API'ye dön (menü açık kalır)
      await page.getByTestId('claude-auth-subscription').click()
      await page.locator('[data-testid="claude-auth-subscription"][data-active="true"]').waitFor({ timeout: 15000 })
      assert.equal(await authMode(), 'subscription')
      assert.match(await page.getByTestId('claude-code-section').innerText(), /Abonelik[\s\S]*aboneliğinizin kotasından düşer/)
      await page.getByTestId('claude-auth-api_key').click()
      await page.locator('[data-testid="claude-auth-api_key"][data-active="true"]').waitFor({ timeout: 15000 })
    }
    assert.equal(await authMode(), 'api_key')
    await page.keyboard.press('Escape')
    // Testin bıraktığı beyanlar geri alınır
    await page.evaluate(async () => window.codepartner.invoke('claudeAgent:setAttest', { commercialTerms: false, ownAccount: false }))
  })

  await step('Oturum dallandırma (0.2.1): mesajdan dal, uyarılı onay, kaynağın altında; sabitle, arşivle, arşivden çıkar, sil', async () => {
    const src = page.locator('[data-testid="session-row"][data-fork="false"]').filter({ hasText: 'Merhaba' }).first()
    await src.locator('button').first().click()
    const srcId = (await src.getAttribute('data-session-id'))!
    const srcCount = await page.evaluate(async (id) => {
      const r = await window.codepartner.invoke('messages:list', { sessionId: id })
      return r.ok ? r.data.length : -1
    }, srcId)
    const btn = page.getByTestId('fork-from-message').first()
    await btn.waitFor({ state: 'attached', timeout: 10000 })
    await btn.hover({ force: true })
    await btn.click({ force: true })
    await page.getByTestId('fork-dialog').waitFor()
    assert.match(await page.getByTestId('fork-dialog').innerText(), /kopyalanmaz[\s\S]*Diskteki dosyalar dallanmaz/)
    await page.getByTestId('fork-confirm').click()
    const fork = page.locator('[data-testid="session-row"][data-fork="true"]').first()
    await fork.waitFor({ timeout: 10000 })
    assert.equal(await fork.getAttribute('data-depth'), '1')
    assert.match(await fork.innerText(), /\(dal\)/)
    const forkId = (await fork.getAttribute('data-session-id'))!
    const forkInfo = await page.evaluate(async ([fid, sid]) => {
      const m = await window.codepartner.invoke('messages:list', { sessionId: fid })
      const p = await window.codepartner.invoke('projects:list')
      const l = p.ok ? await window.codepartner.invoke('sessions:list', { projectId: p.data[0]!.id }) : null
      const f = l && l.ok ? l.data.find((x) => x.id === fid) : null
      return { count: m.ok ? m.data.length : -1, from: f?.forkedFromSessionId ?? null, src: sid }
    }, [forkId, srcId] as const)
    assert.ok(forkInfo.count > 0 && forkInfo.count < srcCount, `dal mesaj sayısı ${forkInfo.count}, kaynak ${srcCount}`)
    assert.equal(forkInfo.from, srcId)
    await page.screenshot({ path: path.join(shots, '27-fork.png') })
    // Sabitle → "Sabitlenmiş sohbetler"
    await fork.hover()
    await fork.getByTestId('session-menu').click()
    await page.getByRole('menuitem', { name: 'Sabitle' }).click()
    await page.locator(`[data-testid="session-row"][data-session-id="${forkId}"][data-pinned="true"]`).waitFor()
    await page.getByText('Sabitlenmiş sohbetler').waitFor()
    // Arşivle → listeden kalkar, Arşiv bölümünde görünür
    const pinnedRow = page.locator(`[data-testid="session-row"][data-session-id="${forkId}"]`)
    await pinnedRow.hover()
    await pinnedRow.getByTestId('session-menu').click()
    await page.getByRole('menuitem', { name: 'Arşivle' }).click()
    await page.getByTestId('archive-toggle').waitFor()
    assert.equal(await pinnedRow.count(), 0)
    await page.getByTestId('archive-toggle').click()
    const archived = page.locator(`[data-testid="session-row"][data-session-id="${forkId}"][data-archived="true"][data-pinned="false"]`)
    await archived.waitFor()
    await archived.hover()
    await archived.getByTestId('session-menu').click()
    await page.getByRole('menuitem', { name: 'Arşivden çıkar' }).click()
    const back = page.locator(`[data-testid="session-row"][data-session-id="${forkId}"][data-archived="false"]`)
    await back.waitFor()
    assert.equal(await back.getAttribute('data-depth'), '1')
    // Dal silinir; kaynak etkilenmez
    await back.hover()
    await back.getByTestId('session-menu').click()
    await page.getByRole('menuitem', { name: 'Sil' }).click()
    await page.getByRole('button', { name: 'Sil', exact: true }).click()
    await back.waitFor({ state: 'detached' })
    const after = await page.evaluate(async (id) => {
      const r = await window.codepartner.invoke('messages:list', { sessionId: id })
      return r.ok ? r.data.length : -1
    }, srcId)
    assert.equal(after, srcCount)
    await src.locator('button').first().click()
  })

  await step('Yerel model yöneticisi ve Türkçe ses (10.1): GPU satırı, yükle/boşalt, indirme ilerlemesi, adı yazılarak silme; ses kapalıyken ajana araç sunulmaz', async () => {
    // Ses kapalı (varsayılan) → hiçbir model isteğinde text_to_speech aracı yok
    const toolNames = mock.requests
      .filter((r) => /chat\/completions$/.test(r.url))
      .flatMap((r) => ((r.body as { tools?: Array<{ function?: { name?: string } }> })?.tools ?? []).map((t) => t.function?.name))
    assert.ok(toolNames.length > 0, 'araç tanımı gönderilmiş istek olmalı')
    assert.ok(!toolNames.includes('text_to_speech'), 'ses kapalıyken text_to_speech sunulmamalı')

    await page.getByRole('button', { name: 'Ayarlar', exact: true }).click()
    await page.getByRole('button', { name: 'Yerel modeller' }).click()
    const mgr = page.getByTestId('local-model-manager')
    await mgr.getByText('çalışıyor').waitFor({ timeout: 10000 })
    await mgr.getByTestId('vram-bar').waitFor()
    const gemma = mgr.getByTestId('local-model-row').filter({ hasText: 'gemma4:12b' })
    // Aşama 10.7: önceki sohbet adımlarında kaynak yöneticisi modeli görevden ÖNCE yükledi (keep-alive ayardan) →
    // model bellekte görünür. Ardından boşaltılıp elle yükleme/boşaltma yine sınanır.
    await gemma.getByText('bellekte').waitFor({ timeout: 10000 })
    assert.ok(mock.requests.some((r) => r.url === '/api/generate' && (r.body as { model?: string; keep_alive?: unknown }).model === 'gemma4:12b' && (r.body as { keep_alive?: unknown }).keep_alive === '10m'), 'görev öncesi yükleme isteği gitmeli')
    await gemma.getByRole('button', { name: 'Boşalt' }).click()
    const nLoad = mock.requests.filter((r) => r.url === '/api/generate' && (r.body as { keep_alive?: unknown }).keep_alive === '10m').length
    await gemma.getByRole('button', { name: 'Yükle' }).click()
    await gemma.getByText('bellekte').waitFor({ timeout: 10000 })
    assert.equal(mock.requests.filter((r) => r.url === '/api/generate' && (r.body as { keep_alive?: unknown }).keep_alive === '10m').length, nLoad + 1)
    await gemma.getByRole('button', { name: 'Boşalt' }).click()
    await gemma.getByRole('button', { name: 'Yükle' }).waitFor({ timeout: 10000 })
    assert.ok(mock.requests.some((r) => r.url === '/api/generate' && (r.body as { keep_alive?: unknown }).keep_alive === 0))

    // İndirme: ilerleme olayları arayüze akar, bitince liste yenilenir
    await page.getByTestId('pull-name').fill('gemma4:e4b')
    await page.getByTestId('pull-start').click()
    await page.getByTestId('pull-progress').waitFor({ timeout: 5000 })
    const pulledRow = mgr.getByTestId('local-model-row').filter({ hasText: 'gemma4:e4b' })
    await pulledRow.waitFor({ timeout: 15000 })
    // Önerilen modeller: kurulu olan "Kurulu" görünür; diğeri tek tıkla indirilir ve kurulu listeye düşer
    const catalog = mgr.getByTestId('model-catalog')
    await catalog.getByTestId('catalog-model-row').filter({ hasText: 'gemma4:e4b' }).getByText('Kurulu').waitFor({ timeout: 5000 })
    await catalog.getByTestId('catalog-model-row').filter({ hasText: 'qwen3:8b' }).getByTestId('catalog-pull').click()
    await mgr.getByTestId('local-model-row').filter({ hasText: 'qwen3:8b' }).waitFor({ timeout: 15000 })
    assert.ok(mock.requests.some((r) => r.url === '/api/pull' && (r.body as { model?: string }).model === 'qwen3:8b'), 'katalogdan indirme isteği gitmeli')
    await catalog.getByTestId('catalog-model-row').filter({ hasText: 'qwen3:8b' }).getByText('Kurulu').waitFor({ timeout: 5000 })
    await page.screenshot({ path: path.join(shots, '30-local-models.png') })

    // Silme: geçersiz ad IPC'de reddedilir; arayüzde ad birebir yazılmadan düğme pasif
    const bad = await page.evaluate(async () => window.codepartner.invoke('localAi:delete', { name: 'gemma4:e4b', confirmName: 'gemma4' }))
    assert.equal(bad.ok, false)
    assert.ok(!mock.requests.some((r) => r.url === '/api/delete'), 'onaysız silme isteği gönderilmemeli')
    await pulledRow.getByRole('button', { name: 'Modeli sil' }).click()
    const delBtn = pulledRow.getByRole('button', { name: 'Sil', exact: true })
    assert.equal(await delBtn.isDisabled(), true)
    await pulledRow.getByPlaceholder('gemma4:e4b').fill('gemma4:e4')
    assert.equal(await delBtn.isDisabled(), true)
    await pulledRow.getByPlaceholder('gemma4:e4b').fill('gemma4:e4b')
    await delBtn.click()
    await pulledRow.waitFor({ state: 'detached', timeout: 10000 })
    assert.equal(mock.requests.filter((r) => r.url === '/api/delete').length, 1)

    // Ses: ayrı kullanıcı verisinde ortam kurulu değil → Kur düğmesi, anahtar pasif, önizleme anlaşılır hata
    await page.getByRole('button', { name: 'Ses (Türkçe)' }).click()
    await page.getByTestId('voice-install').waitFor()
    assert.match(await page.locator('main, body').first().innerText(), /Kurulu değil\. Kurulum ≈300 MB/)
    // Lisans/atıf satırı voice:status yanıtından gelir (eşzamansız): durum yüklenene kadar beklenir, süre loglanır (10.6)
    const tAttr = Date.now()
    await page.getByText(/CC BY 4\.0/).first().waitFor({ timeout: 15000 })
    console.log(`    (ses durumu ${Date.now() - tAttr} ms sonra yüklendi)`)
    assert.match(await page.locator('body').innerText(), /CC BY 4\.0/)
    const prev = await page.evaluate(async () => window.codepartner.invoke('voice:preview', { text: 'Merhaba' }))
    assert.equal(prev.ok, false)
    assert.match(prev.ok ? '' : prev.error, /kurulu değil/)
    await page.screenshot({ path: path.join(shots, '31-voice.png') })
    await page.getByRole('button', { name: 'Sohbete dön' }).click()
  })

  await step('Görsel üretimi (10.2): ayrı kullanıcı verisinde kurulu değil → Kur düğmesi, anahtar pasif, lisans; kapalıyken ajana generate_image sunulmaz', async () => {
    const toolNames = mock.requests
      .filter((r) => /chat\/completions$/.test(r.url))
      .flatMap((r) => ((r.body as { tools?: Array<{ function?: { name?: string } }> })?.tools ?? []).map((t) => t.function?.name))
    assert.ok(!toolNames.includes('generate_image'), 'görsel üretimi kapalıyken generate_image sunulmamalı')
    await page.getByRole('button', { name: 'Ayarlar', exact: true }).click()
    await page.getByRole('button', { name: 'Görsel üretimi' }).click()
    await page.getByTestId('image-install').waitFor()
    assert.match(await page.locator('body').innerText(), /Kurulu değil\. Kurulum ≈\d+(\.\d)? GB indirir/)
    // Lisans satırı image:status yanıtından gelir (eşzamansız): durum yüklenene kadar beklenir (10.6)
    await page.getByText(/Apache-2\.0/).first().waitFor({ timeout: 15000 })
    assert.match(await page.locator('body').innerText(), /Apache-2\.0/)
    assert.equal(await page.locator('[data-testid="image-enabled"] button').isDisabled(), true)
    const gen = await page.evaluate(async () => window.codepartner.invoke('image:generate', { prompt: 'deneme' }))
    assert.equal(gen.ok, false)
    assert.match(gen.ok ? '' : gen.error, /kurulu değil/)
    await page.getByRole('button', { name: 'Sohbete dön' }).click()
  })

  await step('Video üretimi (10.3): durum satırları, ses/görsel yokken düzenleyici gizli ve ajan anahtarı pasif; kapalıyken create_video sunulmaz', async () => {
    const toolNames = mock.requests
      .filter((r) => /chat\/completions$/.test(r.url))
      .flatMap((r) => ((r.body as { tools?: Array<{ function?: { name?: string } }> })?.tools ?? []).map((t) => t.function?.name))
    assert.ok(!toolNames.includes('create_video'), 'video kapalıyken create_video sunulmamalı')
    await page.getByRole('button', { name: 'Ayarlar', exact: true }).click()
    await page.getByRole('button', { name: 'Video üretimi' }).click()
    await page.getByText('Türkçe ses', { exact: true }).waitFor()
    const body = await page.locator('body').innerText()
    assert.match(body, /FFmpeg/)
    assert.equal(await page.getByTestId('video-editor').count(), 0)
    assert.equal(await page.locator('[data-testid="video-enabled"] button').isDisabled(), true)
    await page.screenshot({ path: path.join(shots, '35-video-settings.png') })
    await page.getByRole('button', { name: 'Sohbete dön' }).click()
  })

  await step('Merkezi Orchestrator (10.4): ayarlar, yetenekler; plan onayı, bağımlı alt ajanlar, desteklenmeyen görev, Ajan Merkezi', async () => {
    // Aşama 10.6: Orchestrator + görev başına yönlendirme Intelligent modun özellikleri. Mod seçimi Orchestrator'ı açtığından
    // bu adımın kendi ayar akışı için önceki durum (kapalı, yönlendirici elle) geri yüklenir.
    await page.evaluate(async () => {
      await window.codepartner.invoke('modes:set', { scope: 'global', mode: 'intelligent' })
      await window.codepartner.invoke('settings:update', { orchestrator: { enabled: false }, router: { mode: 'manual' } })
    })
    await page.getByRole('button', { name: 'Ayarlar', exact: true }).click()
    await page.getByRole('button', { name: 'Merkezi Orchestrator', exact: true }).click()
    await page.locator('#orch-enabled').click()
    await page.getByTestId('orch-approval').getByRole('button', { name: 'Onay bekle' }).click()
    // Yetenekler: kurulmayanlar "Yok" (müzik, ses üretimi, motion design, video modeli)
    await page.getByTestId('orch-capabilities').waitFor({ timeout: 10000 })
    for (const id of ['music_generation', 'audio_generation', 'ai_video_model']) {
      assert.equal(await page.locator(`[data-testid="orch-capabilities"] [data-cap="${id}"]`).getAttribute('data-available'), 'false', `${id} kullanılamaz görünmeli`)
    }
    // Aşama 10.8: motion design artık yaratıcı yetenek kaydına bağlı — görünen durum kayıttaki gerçek durumla aynı olmalı
    const cr = await page.evaluate(() => window.codepartner.invoke('creative:status', {}))
    assert.ok(cr.ok)
    const motionOk = cr.ok && cr.data.capabilities.some((c) => c.integration === 'adapter' && c.availability === 'available' && c.tasks.includes('motion_design'))
    assert.equal(await page.locator('[data-testid="orch-capabilities"] [data-cap="motion_design"]').getAttribute('data-available'), String(motionOk), 'motion design durumu kayıtla tutarlı olmalı')
    assert.equal(await page.locator('[data-testid="orch-capabilities"] [data-cap="image_editing"]').getAttribute('data-available'), 'false', 'görsel düzenleme entegre değil')
    assert.equal(await page.locator('[data-testid="orch-capabilities"] [data-cap="code_write"]').getAttribute('data-available'), 'true')
    // Model listesi sağlayıcılardan dinamik; seçilen modelin yetenek bilgisi görünür, sonra oturum modeline dönülür
    const sel = page.getByTestId('orch-central-model')
    const values = await sel.locator('option').evaluateAll((os) => os.map((o) => (o as HTMLOptionElement).value).filter(Boolean))
    assert.ok(values.length >= 2, 'merkezi model listesi sağlayıcılardan gelmeli')
    assert.ok(values.some((v) => v.startsWith('claude-agent|')), 'Claude Agent listede olmalı')
    const local = values.find((v) => v.startsWith('ollama|') || v.startsWith('lmstudio|'))!
    await sel.selectOption(local)
    await page.getByTestId('orch-model-info').waitFor({ timeout: 10000 })
    assert.match(await page.getByTestId('orch-model-info').innerText(), /Bağlam:[\s\S]*Tool calling:[\s\S]*Vision:[\s\S]*Streaming:[\s\S]*Maliyet: Yerel/)
    await page.screenshot({ path: path.join(shots, '36-orchestrator-settings.png') })
    await sel.selectOption('')
    await page.waitForFunction(async () => {
      const r = await window.codepartner.invoke('settings:get')
      return r.ok && r.data.orchestrator.enabled && r.data.orchestrator.centralModel === null && r.data.orchestrator.planApproval === 'ask'
    })
    await page.getByRole('button', { name: 'Sohbete dön' }).click()
    const box = page.getByPlaceholder(/CodePartner'a bir görev verin/)
    await box.fill('ORCH-E2E: Ürün tanıtım web sitesi için README ve kaynak kodu araştır ve ayrıca kod incelemesi yap, sonra tanıtım müziği de üret ve rapor hazırla.')
    await box.press('Enter')
    const card = page.locator('[data-testid="orchestration-card"][data-status="awaiting_approval"]')
    await card.waitFor({ timeout: 30000 })
    assert.equal(await card.locator('[data-testid="plan-task"]').count(), 3)
    assert.equal(await card.locator('[data-testid="plan-task"][data-task="T3"]').getAttribute('data-status'), 'unsupported')
    // 1.0.7: plan onayı sohbetin içinde, isteği yazan mesajın altında (üstte ayrı panel yok)
    assert.match(await card.getByTestId('plan-approval').innerText(), /Bu planı uygulayayım mı\?/)
    // Onay düğmeleri görünür alanda (sohbet alta kaydırılır; yazma kutusunun altında kalmaz)
    await page.waitForFunction(() => {
      const btn = document.querySelector('[data-testid="orchestration-card"][data-status="awaiting_approval"] [data-testid="plan-approve"]')
      if (!btn) return false
      let sc = btn.parentElement
      while (sc && !/(auto|scroll)/.test(getComputedStyle(sc).overflowY)) sc = sc.parentElement
      const r = btn.getBoundingClientRect()
      const c = (sc ?? document.documentElement).getBoundingClientRect()
      return r.bottom <= c.bottom + 1 && r.top >= c.top - 1
    }, undefined, { timeout: 5000 })
    assert.ok(
      await card.evaluate((el) => {
        const msg = [...document.querySelectorAll('p, div')].find((n) => n.children.length === 0 && (n.textContent ?? '').startsWith('ORCH-E2E: Ürün tanıtım'))
        return !!msg && !!(msg.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING)
      }),
      'plan kartı kullanıcının mesajından sonra gelmeli'
    )
    assert.equal(await card.getByTestId('routing-cell').count(), 0, 'sade görünümde yönlendirme tablosu yok')
    // Etkinlik satırı yalnızca "Düşünüyor" demez: plan çalışırken görülen aşamalar kaydedilir
    await page.evaluate(() => {
      const w = window as unknown as { __phases: string[] }
      w.__phases = []
      const rec = (): void => {
        for (const el of document.querySelectorAll('[data-testid="activity-line"]')) {
          const p = el.getAttribute('data-phase') ?? ''
          if (w.__phases.at(-1) !== p) w.__phases.push(p)
        }
      }
      new MutationObserver(rec).observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['data-phase'] })
    })
    // Onay verilmeden hiçbir alt ajan isteği gitmez
    const subBefore = mock.requests.filter((r) => /chat\/completions$/.test(r.url) && /^Sen CodePartner'ın (araştırma|inceleme) ajanısın/.test(String((r.body as Body | null)?.messages?.[0]?.content ?? '')) && JSON.stringify(r.body).includes('ORCH-E2E')).length
    assert.equal(subBefore, 0)
    await page.screenshot({ path: path.join(shots, '37-orchestrator-plan.png') })
    await card.getByTestId('plan-approve').click()
    await page.getByText('ORCH-E2E sentez: araştırma ve inceleme tamamlandı').first().waitFor({ timeout: 60000 })
    const phases = await page.evaluate(() => (window as unknown as { __phases: string[] }).__phases)
    assert.ok(phases.some((p) => /^orch-(running|synthesizing)$/.test(p)), `aşama etiketi görülmeli: ${phases.join(',')}`)
    // 1.0.7: plan kartında token dökümü (yeni / önbellek / çıkış) ve Kullanım paneli (bağlam dökümü, model/ajan bazında)
    await page.locator('[data-testid="orchestration-card"]').filter({ hasText: 'ORCH-E2E' }).last().getByTestId('orch-usage-total').waitFor({ timeout: 10000 })
    assert.match(await page.locator('[data-testid="orchestration-card"]').filter({ hasText: 'ORCH-E2E' }).last().getByTestId('orch-usage-total').innerText(), /yeni · .* önbellek · .* çıkış/)
    await page.getByTestId('context-meter').click()
    const usage = page.getByTestId('usage-panel')
    await usage.waitFor({ timeout: 10000 })
    await usage.getByTestId('context-part-messages').waitFor({ timeout: 10000 })
    await usage.getByTestId('context-part-system').waitFor()
    assert.match(await usage.getByTestId('context-used').innerText(), /kullanılmış|token/)
    assert.ok((await usage.getByTestId('usage-model').count()) >= 1, 'model bazında kullanım listelenmeli')
    assert.ok((await usage.getByTestId('usage-role').count()) >= 2, 'ana ajan ve alt ajanlar ayrı listelenmeli')
    await usage.getByTestId('usage-fresh').waitFor()
    await usage.getByTestId('usage-billing').waitFor()
    await page.screenshot({ path: path.join(shots, '37b-usage-panel.png') })
    await page.getByTestId('right-tab-plan').click()
    // Bağımlılık sırası: inceleme isteği araştırma raporunu içerir
    const reviewReq = mock.requests.find((r) => /^Sen CodePartner'ın inceleme ajanısın/.test(String((r.body as Body | null)?.messages?.[0]?.content ?? '')) && JSON.stringify(r.body).includes('ORCH-E2E'))
    assert.ok(reviewReq && JSON.stringify(reviewReq.body).includes('ORCH-E2E araştırma raporu'), 'bağımlı görev önceki raporu almalı')
    // Ajan Yönetim Merkezi: ana ajan + 2 alt ajan, plan kartı tamamlanmış görevlerle (müzik desteklenmiyor → kısmi)
    await page.getByTestId('nav-agents').click()
    await page.getByTestId('agents-tab-agents').click()
    await page.locator('[data-testid="agent-row"][data-role="main"]').filter({ hasText: 'ORCH-E2E' }).first().click()
    const detailCard = page.getByTestId('agent-detail').getByTestId('orchestration-card')
    await detailCard.waitFor({ timeout: 10000 })
    assert.equal(await detailCard.getAttribute('data-status'), 'failed')
    assert.equal(await detailCard.locator('[data-testid="plan-task"][data-status="completed"]').count(), 2)
    assert.match(await detailCard.getByTestId('orchestration-total').innerText(), /Toplam:/)
    await page.screenshot({ path: path.join(shots, '38-orchestrator-agents.png') })
    await page.getByTestId('nav-agents').click()
    await page.evaluate(() => window.codepartner.invoke('settings:update', { orchestrator: { enabled: false } }))
  })

  await step('Uzman model seçimi (10.5): yetenek kaydı kaynak etiketli; görev başına model, gerekçe ve alternatifler; manuel değişiklik; karar kaydı ve Ajan Merkezi', async () => {
    await page.getByRole('button', { name: 'Ayarlar', exact: true }).click()
    await page.getByRole('button', { name: 'Uzman model seçimi', exact: true }).click()
    // 1.0.11: Ağırlıklar ve Model Yetenek Kaydı arayüzden kaldırıldı; kayıt yalnızca IPC üzerinden doğrulanır
    assert.equal(await page.getByTestId('routing-registry').count(), 0)
    await page.getByTestId('routing-pin-senior_coder').waitFor({ timeout: 15000 })
    // Seçenekler routing:registry yanıtıyla asenkron dolar (önceden kayıt bölümünü beklemek bunu dolaylı sağlıyordu)
    await page.getByTestId('routing-pin-senior_coder').locator('option').nth(1).waitFor({ state: 'attached', timeout: 15000 })
    assert.ok((await page.getByTestId('routing-pin-senior_coder').locator('option').count()) >= 2, 'sabitleme listesi dinamik')
    await page.screenshot({ path: path.join(shots, '39-routing-registry.png') })
    const registry = await page.evaluate(async () => {
      const r = await window.codepartner.invoke('routing:registry', {})
      return r.ok ? r.data.map((e) => ({ id: `${e.ref.providerId}|${e.ref.modelId}`, kind: e.kind, available: e.available, locality: e.locality, tier: e.tier })) : []
    })
    const g = registry.find((e) => e.id.endsWith('|gemma4:12b'))
    assert.ok(g, 'kayıtta gemma4:12b var')
    assert.ok(!registry.some((e) => e.id.startsWith('local-media|') && e.available), 'medya motorları bu E2E kullanıcı verisinde kurulu değil')
    await page.evaluate(() => window.codepartner.invoke('settings:update', { orchestrator: { enabled: true, planApproval: 'ask', centralModel: null }, routing: { enabled: true } }))
    await page.getByRole('button', { name: 'Sohbete dön' }).click()
    const box = page.getByPlaceholder(/CodePartner'a bir görev verin/)
    await box.fill('ROUTE-E2E: Ödeme sistemi için şunları yap:\n- README ve kaynak kodu araştır\n- ödeme modülünü uçtan uca yaz\n- testlerini hazırla')
    await box.press('Enter')
    const card = page.locator('[data-testid="orchestration-card"][data-status="awaiting_approval"]').filter({ hasText: 'ROUTE-E2E' })
    await card.waitFor({ timeout: 30000 })
    // 1.0.7: plan sohbetin içinde sade kart; model/yönlendirme ayrıntıları "Ayrıntılar" ile açılır
    await card.getByTestId('plan-details-toggle').click()
    // Her görevde seçilen model + seçim kaynağı; merkezi model kararı ayrıca görünür
    assert.equal(await card.locator('[data-testid="routing-cell"]').count(), 2)
    await card.getByTestId('central-routing').waitFor()
    const t2 = card.locator('[data-testid="plan-task"][data-task="T2"]')
    assert.equal(await t2.locator('[data-testid="routing-cell"]').getAttribute('data-source'), 'automatic')
    await t2.getByRole('button', { name: 'Ödeme modülü' }).click()
    const det = card.getByTestId('routing-details')
    await det.waitFor()
    assert.match(await det.getByTestId('routing-category').innerText(), /SOFTWARE · Complex Coding/)
    assert.ok((await det.getByTestId('routing-rationale').locator('li').count()) >= 2, 'gerekçe listelenmeli')
    assert.match(await det.getByTestId('routing-estimate').innerText(), /Tahmini: .*giriş .*çıkış token/)
    assert.ok((await det.getByTestId('routing-alt').count()) >= 2, 'alternatifler maliyetleriyle listelenmeli')
    // Karmaşık kod görevi en güçlü yerel kademeye gider (kayıttaki kademelerden hesaplanır)
    const locals = registry.filter((e) => e.kind === 'llm' && e.available && e.locality === 'local')
    const order = ['light', 'standard', 'strong', 'frontier']
    const best = Math.max(...locals.map((e) => order.indexOf(e.tier ?? 'standard')))
    const t2Model = await det.getByTestId('routing-model').innerText()
    const t2Tier = registry.find((e) => e.id.endsWith(`|${t2Model}`))?.tier ?? 'standard'
    assert.equal(order.indexOf(t2Tier), best, `T2 en güçlü yerel kademeye gitmeli (${t2Model})`)
    await page.screenshot({ path: path.join(shots, '40-routing-plan.png') })
    // Manuel değişiklik: T1'i farklı bir yerel modele al
    await t2.getByRole('button', { name: 'Ödeme modülü' }).click()
    const t1 = card.locator('[data-testid="plan-task"][data-task="T1"]')
    await t1.getByRole('button', { name: 'Proje araştırması' }).click()
    const sel = card.getByTestId('routing-change')
    const t1Model = await card.getByTestId('routing-model').innerText()
    const opts = await sel.locator('option').evaluateAll((os) => os.map((o) => ({ v: (o as HTMLOptionElement).value, t: o.textContent ?? '' })).filter((o) => o.v))
    const cloudOpt = opts.find((o) => /onay gerekir/.test(o.t))
    if (cloudOpt) {
      // Bulut modeli seçimi açık onay ister (yerelden buluta izinsiz geçiş yok)
      await sel.selectOption(cloudOpt.v)
      await card.getByTestId('routing-apply').click()
      await card.getByTestId('routing-cloud-confirm').waitFor({ timeout: 10000 })
    }
    const localOpt = opts.find((o) => !/onay gerekir/.test(o.t) && !o.v.endsWith(`|${t1Model}`))
    assert.ok(localOpt, 'farklı bir yerel model seçeneği olmalı')
    await sel.selectOption(localOpt.v)
    await card.getByTestId('routing-apply').click()
    await card.locator('[data-testid="plan-task"][data-task="T1"] [data-testid="routing-cell"][data-source="manual"]').waitFor({ timeout: 10000 })
    const manualModel = localOpt.v.slice(localOpt.v.indexOf('|') + 1)
    await card.getByTestId('plan-approve').click()
    await page.getByText('ROUTE-E2E sentez: araştırma ve kod görevleri tamamlandı.').first().waitFor({ timeout: 60000 })
    // Alt ajan istekleri seçilen modellerle yapıldı
    const subReq = (re: RegExp) => mock.requests.find((r) => re.test(String((r.body as Body | null)?.messages?.[0]?.content ?? '')) && JSON.stringify(r.body).includes('ROUTE-E2E'))
    assert.equal((subReq(/^Sen CodePartner'ın araştırma ajanısın/)!.body as { model?: string }).model, manualModel)
    assert.equal((subReq(/^Sen CodePartner'ın kod ajanısın/)!.body as { model?: string }).model, t2Model)
    // Karar kaydı: merkezi + 2 görev; ajan kimlikleri, kaynaklar ve durumlar
    const recs = await page.evaluate(async () => {
      const all = await window.codepartner.invoke('routing:decisions', { limit: 20 })
      return all.ok ? all.data.map((d) => ({ task: d.taskId, source: d.source, status: d.status, agent: !!d.agentId, profile: d.profile, calls: d.actual?.calls ?? 0 })) : []
    })
    const tasks = recs.filter((r) => r.task === 'T1' || r.task === 'T2').slice(0, 2)
    assert.deepEqual(tasks.map((r) => r.source).sort(), ['automatic', 'manual'])
    assert.ok(tasks.every((r) => r.agent && r.status === 'completed' && r.calls >= 1), JSON.stringify(tasks))
    assert.ok(recs.some((r) => r.profile === 'orchestrator' && r.status === 'completed'), 'merkezi model kararı kaydedilmeli')
    // Ajan Yönetim Merkezi: alt ajanların seçim kaynağı listede ve ayrıntıda
    await page.getByTestId('nav-agents').click()
    await page.getByTestId('agents-tab-agents').click()
    await page.locator('[data-testid="agent-routing-source"]', { hasText: 'Manual' }).first().waitFor({ timeout: 10000 })
    await page.locator('[data-testid="agent-row"]').filter({ hasText: 'ROUTE-E2E ödeme' }).first().click()
    const rc = page.getByTestId('agent-detail').getByTestId('agent-routing')
    await rc.waitFor({ timeout: 10000 })
    assert.match(await rc.innerText(), /Complex Coding[\s\S]*Automatic[\s\S]*Tahmini \/ gerçek/)
    await page.screenshot({ path: path.join(shots, '41-routing-agents.png') })
    await page.evaluate(() => window.codepartner.invoke('settings:update', { orchestrator: { enabled: false } }))
  })

  await step("Çalışma modları (10.6): üst menüde Manual/Intelligent/Free; Free paneli ücretsiz katalog; Free'de ücretli oturum modeli yerine yerel model; Ajan Merkezi modu ve maliyet", async () => {
    // Önceki adım Ajan Merkezi'nde bitti: sohbete dön (nav-agents düğmesi görünümü değiştirir)
    if (await page.getByTestId('agents-view').count()) await page.getByTestId('nav-agents').click()
    await page.getByPlaceholder(/CodePartner'a bir görev verin/).waitFor({ timeout: 10000 })
    const sw = page.getByTestId('opmode-switcher')
    await sw.waitFor({ timeout: 10000 })
    // Önceki adımlar Intelligent'ı seçti; mod arayüzden değiştirilir
    await pickOpMode(page, 'manual')
    await pickOpMode(page, 'intelligent')
    const intel = await page.evaluate(() => window.codepartner.invoke('settings:get'))
    assert.ok(intel.ok && intel.data.orchestrator.enabled && intel.data.routing.enabled, 'Intelligent: Orchestrator ve yönlendirici açık')
    await page.getByTestId('opmode-switcher').click()
    await page.getByTestId('opmode-panel-open').click()
    await page.getByTestId('opmode-intelligent-info').waitFor({ timeout: 10000 })
    await page.screenshot({ path: path.join(shots, '42-mode-intelligent.png') })
    await page.keyboard.press('Escape')
    await page.evaluate(() => window.codepartner.invoke('settings:update', { orchestrator: { enabled: false }, router: { mode: 'manual' } }))
    await pickOpMode(page, 'manual')
    await pickOpMode(page, 'free')
    const eff = await page.evaluate(() => window.codepartner.invoke('modes:get', {}))
    assert.ok(eff.ok && eff.data.mode === 'free' && eff.data.source === 'global', JSON.stringify(eff))
    // Free paneli: dinamik katalog (yerel model), görev türüne göre seçenek, medya
    await page.getByTestId('opmode-switcher').click()
    await page.getByTestId('opmode-panel-open').click()
    const panel = page.getByTestId('opmode-free-panel')
    await panel.waitFor({ timeout: 10000 })
    await panel.getByTestId('opmode-free-local').getByText('gemma4:12b').first().waitFor({ timeout: 20000 })
    await panel.getByTestId('opmode-free-bytask').getByText('Günlük kodlama').waitFor()
    await panel.getByTestId('opmode-free-media').getByText('Animasyon / hareketli grafik').waitFor()
    await page.screenshot({ path: path.join(shots, '43-mode-free-panel.png') })
    // Bulut izni yalnızca açık onayla; doğrulanmış $0 model listelenir, yönlendirici model gerekçeyle reddedilir
    const denied = await page.evaluate(() => window.codepartner.invoke('modes:setFree', { allowCloud: true }))
    assert.ok(!denied.ok && denied.code === 'CLOUD_ACK_REQUIRED', 'bulut izni onaysız açılamaz')
    const cat = await page.evaluate(async () => {
      await window.codepartner.invoke('modes:setFree', { allowCloud: true, cloudAck: true })
      const c = await window.codepartner.invoke('modes:freeCatalog', { verify: true })
      await window.codepartner.invoke('modes:setFree', { allowCloud: false })
      return c.ok ? { cloud: c.data.cloud.map((x) => x.ref.modelId), rejected: c.data.rejected.map((x) => [x.ref.modelId, x.reason ?? '']) } : null
    })
    assert.ok(cat, 'katalog alınmalı')
    assert.deepEqual(cat!.cloud, ['google/gemma-4-31b-it:free'], JSON.stringify(cat))
    assert.ok(cat!.rejected.some(([id, r]) => id === 'openrouter/free' && /Yönlendirici/.test(String(r))), 'openrouter/free reddedilmeli')
    await page.keyboard.press('Escape')
    // Oturum modeli ücretli bulut modeli olsa da Free Mode görevi yerel modelle yürütür; buluta istek gitmez
    const before = await page.evaluate(async () => {
      const p = await window.codepartner.invoke('projects:list')
      const s = p.ok ? await window.codepartner.invoke('sessions:list', { projectId: p.data[0]!.id }) : null
      const main = s && s.ok ? s.data.find((x) => !x.title.startsWith('[Benchmark]')) : null
      if (main) await window.codepartner.invoke('sessions:setModel', { id: main.id, model: { providerId: 'openrouter', modelId: 'google/gemma-4-31b-it' }, cloudAck: true })
      return main ? { id: main.id, providerId: main.providerId, modelId: main.modelId } : null
    })
    assert.ok(before, 'oturum bulunmalı')
    const box = page.getByPlaceholder(/CodePartner'a bir görev verin/)
    await box.fill('FREE-E2E: merhaba de')
    await box.press('Enter')
    const t0 = Date.now()
    let freeReqs: typeof mock.requests = []
    while (Date.now() - t0 < 60000) {
      freeReqs = mock.requests.filter((r) => JSON.stringify(r.body ?? '').includes('FREE-E2E'))
      const busy = await page.evaluate(async (id) => {
        const r = await window.codepartner.invoke('modes:get', { sessionId: id })
        return r.ok ? r.data.running : null
      }, before!.id)
      if (freeReqs.length && !busy) break
      await page.waitForTimeout(300)
    }
    assert.ok(freeReqs.length >= 1, 'Free görevi model isteği yapmalı')
    assert.ok(
      freeReqs.every((r) => r.url !== '/api/v1/chat/completions' && (r.body as { model?: string }).model === 'gemma4:12b'),
      JSON.stringify(freeReqs.map((r) => [r.url, (r.body as { model?: string }).model]))
    )
    const usage = await page.evaluate(() => window.codepartner.invoke('modes:usage', {}))
    assert.ok(usage.ok && usage.data.freeApiCostUsd === 0 && (usage.data.byMode.find((r) => r.mode === 'free')?.tasks ?? 0) >= 1, JSON.stringify(usage.ok ? usage.data.byMode : usage))
    // Ajan Yönetim Merkezi: görev satırında mod rozeti, ayrıntıda gerçekten çağrılan model
    await page.getByTestId('nav-agents').click()
    await page.getByTestId('agents-tab-agents').click()
    const row = page.locator('[data-testid="agent-row"]').filter({ hasText: 'FREE-E2E' }).first()
    await row.waitFor({ timeout: 10000 })
    assert.equal(await row.getByTestId('agent-opmode').innerText(), 'Free')
    await row.click()
    await page.getByTestId('agent-used-models').filter({ hasText: 'ollama/gemma4:12b' }).waitFor({ timeout: 10000 })
    await page.screenshot({ path: path.join(shots, '44-mode-agents.png') })
    await page.getByTestId('nav-agents').click()
    await page.evaluate(async (b) => {
      if (b && b.providerId && b.modelId) await window.codepartner.invoke('sessions:setModel', { id: b.id, model: { providerId: b.providerId, modelId: b.modelId }, cloudAck: true })
    }, before)
  })


  await step('Kaynaklar (10.7): GPU/CPU/RAM paneli gerçek ölçümle; model kartı yükle → sabitle → boşalt; ComfyUI ve TTS kartları; kaynak ayarları', async () => {
    await page.getByTestId('nav-resources').click()
    await page.getByTestId('resources-view').waitFor({ timeout: 10000 })
    // Donanım değerleri gerçek (bu bilgisayarın nvidia-smi'si); okunamazsa "—" ve neden gösterilir, uydurma değer yok
    const st = await page.evaluate(() => window.codepartner.invoke('resources:status'))
    assert.ok(st.ok, JSON.stringify(st))
    const snap = st.ok ? st.data.snapshot : null
    assert.ok(snap && snap.ram.totalMB > 0 && snap.cpu.cores > 0)
    assert.ok(snap!.gpus.length > 0 || !!snap!.gpuError, 'GPU ya da okunamama nedeni olmalı')
    const vramText = await page.getByTestId('res-vram').innerText()
    if (snap!.gpus.length) assert.match(vramText, /GB \/ \d+(\.\d)? GB/)
    else assert.match(vramText, /—/)
    console.log(`    (GPU: ${snap!.gpus[0]?.name ?? snap!.gpuError} · CPU sıcaklığı: ${snap!.cpu.temperatureC ?? snap!.cpu.temperatureNote})`)
    await page.getByTestId(`res-model-${'comfyui:z-image-turbo'}`).waitFor()
    await page.getByTestId('res-model-tts:local').waitFor()

    // Model kartı: elle yükle (zamanlayıcıdan geçer) → kart "Yüklendi"
    const keyG = 'ollama:gemma4:12b'
    await page.evaluate(() => window.codepartner.invoke('localAi:load', { name: 'gemma4:12b' }))
    const card = page.getByTestId(`res-model-${keyG}`)
    await card.waitFor({ timeout: 10000 })
    await page.getByTestId(`res-state-${keyG}`).filter({ hasText: /Yüklendi|Boşta/ }).waitFor({ timeout: 10000 })
    assert.match(await card.innerText(), /32\.768|32768/)
    // Sabitle → Ollama'ya keep_alive -1; sabiti kaldır → keep-alive süresi
    await page.getByTestId(`res-pin-${keyG}`).click()
    await card.getByText('Sabiti kaldır').waitFor({ timeout: 10000 })
    assert.ok(mock.requests.some((r) => r.url === '/api/generate' && (r.body as { keep_alive?: unknown }).keep_alive === -1), 'sabitleme keep_alive=-1 göndermeli')
    const pinned = await page.evaluate(() => window.codepartner.invoke('settings:get'))
    assert.ok(pinned.ok && pinned.data.resources.pinned.includes('ollama:gemma4:12b'))
    await page.getByTestId(`res-pin-${keyG}`).click()
    await card.getByText('Sabitle', { exact: true }).waitFor({ timeout: 10000 })
    // Elle boşalt → keep_alive 0, kart "bellekte olmayanlar"a geçer
    const nUnload = mock.requests.filter((r) => r.url === '/api/generate' && (r.body as { keep_alive?: unknown }).keep_alive === 0).length
    await page.getByTestId(`res-unload-${keyG}`).click()
    await card.waitFor({ state: 'detached', timeout: 10000 })
    assert.equal(mock.requests.filter((r) => r.url === '/api/generate' && (r.body as { keep_alive?: unknown }).keep_alive === 0).length, nUnload + 1)
    // VRAM değerlendirmesi (bellekte olmayan model)
    await page.getByText(/Bellekte olmayan kurulu modeller/).click()
    await page.getByTestId(`res-advise-${keyG}`).click()
    await page.getByTestId(`res-advice-${keyG}`).waitFor({ timeout: 10000 })
    assert.match(await page.getByTestId(`res-advice-${keyG}`).innerText(), /Sığar|Sınırda|VRAM yetersiz|GPU bilgisi okunamadı/)
    // İş listesi: elle yükleme tamamlandı olarak sayıldı
    assert.match(await page.getByTestId('res-workloads').innerText(), /[1-9]\d* tamamlandı/)
    // Geçersiz anahtar IPC'de reddedilir
    const bad = await page.evaluate(() => window.codepartner.invoke('resources:unload', { key: 'rastgele' }))
    assert.equal(bad.ok, false)
    await page.screenshot({ path: path.join(shots, '50-resources.png') })

    // Ayarlar → Kaynak yönetimi: değer değişir ve kaydedilir; sınır dışı değer arayüzde kırpılır, IPC'de reddedilir
    await page.getByRole('button', { name: 'Kaynak ayarları' }).click()
    await page.getByTestId('res-set-maxGpuPercent').fill('80')
    await page.getByTestId('res-set-maxGpuPercent').press('Tab')
    await page.getByTestId('res-set-keepAliveMin').fill('5000')
    await page.getByTestId('res-set-keepAliveMin').press('Tab')
    await page.getByTestId('res-prio-up-background').click()
    await page.waitForTimeout(300)
    const cfg = await page.evaluate(() => window.codepartner.invoke('settings:get'))
    assert.ok(cfg.ok)
    const r = cfg.ok ? cfg.data.resources : null
    assert.equal(r!.maxGpuPercent, 80)
    assert.equal(r!.keepAliveMin, 1440)
    assert.deepEqual(r!.priorities, ['interactive', 'orchestrator', 'coding', 'background', 'media'])
    const over = await page.evaluate(() => window.codepartner.invoke('settings:update', { resources: { maxConcurrentModels: 9 } }))
    assert.equal(over.ok, false)
    await page.screenshot({ path: path.join(shots, '51-resource-settings.png') })
    await page.getByRole('button', { name: 'Sohbete dön' }).click()
  })

  await step('Creative Studio (10.8): gerçek skill keşfi, 6 kategori, durumlar kayıtla tutarlı, gerçek deneme, etkinleştir/kapat, yönlendirme, Manual seçim; Ajan Merkezi sekmesi', async () => {
    // Creative Studio kenar çubuğunda değil, Ayarlar menüsünden açılır
    await page.getByRole('button', { name: 'Ayarlar', exact: true }).click()
    await page.getByRole('button', { name: 'Creative Studio', exact: true }).click()
    await page.getByTestId('creative-view').waitFor({ timeout: 15000 })
    // page.waitForFunction async yüklemde Promise'i hemen doğru sayar; durum IPC ile Node tarafında yoklanır
    const until = async (what: string, fn: () => Promise<boolean>, timeout = 10000): Promise<void> => {
      const t0 = Date.now()
      while (!(await fn())) {
        if (Date.now() - t0 > timeout) throw new Error(`zaman aşımı: ${what}`)
        await page.waitForTimeout(250)
      }
    }
    const settingsNow = async () => {
      const r = await page.evaluate(() => window.codepartner.invoke('settings:get'))
      assert.ok(r.ok)
      return r.ok ? r.data : (null as never)
    }
    const capNow = async (id: string) => {
      const r = await page.evaluate(() => window.codepartner.invoke('creative:status', {}))
      return r.ok ? (r.data.capabilities.find((x) => x.id === id) ?? null) : null
    }
    const AVAIL_TEXT: Record<string, string> = { available: 'Aktif', disabled: 'Devre dışı', missing_deps: 'Bağımlılık eksik', not_integrated: 'Entegre değil', error: 'Hata' }
    const st = await page.evaluate(() => window.codepartner.invoke('creative:status', {}))
    assert.ok(st.ok, JSON.stringify(st))
    const caps = st.ok ? st.data.capabilities : []
    for (const cat of ['image_generation', 'image_editing', 'design_styling', 'marketing_creatives', 'brand_design', 'creative_analysis']) await page.getByTestId(`creative-cat-${cat}`).waitFor()
    // Arayüzdeki her kart kayıttaki gerçek durumu gösterir (uydurma "aktif" yok)
    for (const c of caps) {
      const shown = await page.getByTestId(`creative-cap-${c.id}`).first().getAttribute('data-availability')
      assert.equal(shown, c.availability, `${c.id} durumu`)
    }
    // Görsel düzenleme: entegre yetenek yok ve nedeni yazılı
    assert.match(await page.getByTestId('creative-empty-image_editing').innerText(), /img2img/)
    // Z-Image: ComfyUI kurulu değilse kartta onaylı kurulum düğmesi; Denetle kırmızı hata değil, eksik listesini açar
    const zi = caps.find((c) => c.id === 'z-image')
    if (zi && !zi.dependencies.find((d) => d.id === 'comfyui')?.ok) {
      const card = page.getByTestId('creative-cap-z-image')
      await card.getByTestId('creative-zimage-install').click()
      await card.getByTestId('creative-zimage-confirm').waitFor({ timeout: 5000 })
      await card.getByRole('button', { name: /İptal|Cancel/ }).click()
      await card.getByTestId('creative-zimage-install').waitFor({ timeout: 5000 })
      await card.getByRole('button', { name: /Denetle|Check/ }).click()
      await card.locator('[data-dep="comfyui"]').waitFor({ timeout: 10000 })
    }
    const mg = caps.find((c) => c.id === 'mg-styles')
    const lemo = caps.find((c) => c.id === 'lemo-opuscar')
    console.log(`    (mg-styles: ${mg?.availability} · lemo-opuscar: ${lemo?.availability} · z-image: ${caps.find((c) => c.id === 'z-image')?.availability} · entegre olmayan: ${caps.filter((c) => c.integration === 'discovered').map((c) => c.id).join(', ') || 'yok'})`)
    const discovered = caps.find((c) => c.integration === 'discovered')
    if (discovered) {
      assert.equal(discovered.enabled, false)
      const rej = await page.evaluate((id) => window.codepartner.invoke('creative:setEnabled', { id, enabled: true }), discovered.id)
      assert.equal(rej.ok, false, 'entegre olmayan etkinleştirilemez')
    }
    const badId = await page.evaluate(() => window.codepartner.invoke('creative:check', { id: '../x', deep: false }))
    assert.equal(badId.ok, false)

    // Gerçek deneme: kütüphanenin kendi oluşturucusu (headless Chrome) geçici klasörde 1 kare üretir
    if (mg?.availability === 'available' && process.env.CP_E2E_CREATIVE_DEEP !== '0') {
      await page.getByTestId('creative-deep-mg-styles').click()
      await until('mg-styles derin sağlık kontrolü', async () => (await capNow('mg-styles'))?.health?.level === 'deep', 120000)
      const h = (await capNow('mg-styles'))!.health
      assert.ok(h?.ok, `mg-styles gerçek deneme: ${h?.detail}`)
      console.log(`    (mg-styles gerçek deneme: ${h!.detail}, ${h!.durationMs} ms)`)
    }

    // Etkinleştir / devre dışı bırak (yalnızca entegre adaptör)
    const target = mg ?? caps.find((c) => c.integration === 'adapter')!
    await page.locator(`#creative-toggle-${target.id}`).click()
    await page.getByTestId(`creative-state-${target.id}`).filter({ hasText: 'Devre dışı' }).waitFor({ timeout: 10000 })
    assert.ok((await settingsNow()).creative.disabled.includes(target.id))
    assert.equal((await capNow(target.id))!.availability, 'disabled')
    await page.locator(`#creative-toggle-${target.id}`).click()
    await until('yeniden etkinleştirme', async () => !(await settingsNow()).creative.disabled.includes(target.id))
    await page.getByTestId(`creative-state-${target.id}`).filter({ hasText: AVAIL_TEXT[target.availability] }).waitFor({ timeout: 10000 })

    // Yönlendirme önizlemesi: görsel düzenleme için seçim yok; Free modda yalnızca ücretsiz+yerel
    await page.getByTestId('creative-route-task').selectOption('image_editing')
    await page.getByTestId('creative-route-note').filter({ hasText: /img2img/ }).waitFor({ timeout: 10000 })
    assert.equal(await page.getByTestId('creative-route-chosen').getAttribute('data-chosen'), '')
    await page.getByTestId('creative-route-mode').selectOption('free')
    await page.getByTestId('creative-route-task').selectOption('social_visual')
    await page.waitForTimeout(500)
    const chosen = await page.getByTestId('creative-route-chosen').getAttribute('data-chosen')
    if (chosen) {
      const c = caps.find((x) => x.id === chosen)!
      assert.ok(c.cost === 'free' && c.execMode === 'local', 'Free Mode yalnızca ücretsiz ve yerel yetenek seçer')
    }
    // Manual seçim: kaydedilir, yönlendirici aynısını döndürür, kaldırılır
    const adCap = caps.find((c) => c.integration === 'adapter' && c.tasks.includes('ad_creative'))
    if (adCap) {
      await page.getByTestId('creative-manual-ad_creative').selectOption(adCap.id)
      await until('Manual seçim kaydı', async () => (await settingsNow()).creative.manual.ad_creative === adCap.id)
      const d = await page.evaluate(() => window.codepartner.invoke('creative:route', { task: 'ad_creative', mode: 'manual' }))
      assert.ok(d.ok && d.data.source === 'manual_pin' && (d.data.chosen === adCap.id || (adCap.availability !== 'available' && d.data.chosen === null)))
      await page.getByTestId('creative-manual-ad_creative').selectOption('')
      await until('Manual seçimin kaldırılması', async () => !(await settingsNow()).creative.manual.ad_creative)
    }
    // Desteklemediği görev için Manual seçim IPC'de reddedilir
    const wrong = await page.evaluate(() => window.codepartner.invoke('creative:setManual', { task: 'composition_analysis', id: 'mg-styles' }))
    assert.equal(wrong.ok, false)
    await page.screenshot({ path: path.join(shots, '62-creative-studio.png'), fullPage: true })

    // Ajan Yönetim Merkezi → Yaratıcı yetenekler
    await page.getByTestId('nav-agents').click()
    await page.getByTestId('agents-tab-creative').click()
    await page.getByTestId('agents-creative').waitFor({ timeout: 10000 })
    for (const c of caps) assert.equal(await page.getByTestId(`agents-creative-${c.id}`).getAttribute('data-availability'), c.availability)
    await page.screenshot({ path: path.join(shots, '63-agents-creative.png') })
    await page.getByTestId('agents-tab-agents').click()
    await page.getByTestId('nav-agents').click()
  })

  await step('Sohbet içi ilerleme: animasyonlu plan kartı, çalışan işlem satırı; soru kartı (önerilen seçenek ilk sırada), yanıt ajana gider', async () => {
    const box = page.getByPlaceholder(/CodePartner'a bir görev verin/)
    await box.fill('ASK-E2E: küçük bir özellik ekle')
    await box.press('Enter')
    const plan = page.getByTestId('plan-card').last()
    await plan.waitFor({ timeout: 20000 })
    const q = page.locator('[data-testid="question-card"][data-status="waiting"]').last()
    await q.waitFor({ timeout: 20000 })
    // Plan: 1 tamam, 1 sürüyor, 1 bekliyor; ilerleme 1/3
    assert.deepEqual(await plan.locator('li').evaluateAll((els) => els.map((e) => e.getAttribute('data-status'))), ['done', 'in_progress', 'pending'])
    assert.match(await plan.innerText(), /1\/3/)
    // Soru beklenirken etkinlik satırı "Yanıtınızı bekliyor" ve süre gösterir
    await page.getByTestId('activity-line').filter({ hasText: 'Yanıtınızı bekliyor' }).waitFor({ timeout: 10000 })
    // Önerilen seçenek (modelde ikinci sırada) ilk düğme olur
    const opts = q.getByTestId('question-option')
    assert.equal(await opts.count(), 2)
    assert.match(await opts.first().innerText(), /Hızlı çözüm[\s\S]*Önerilen/)
    assert.match(await q.innerText(), /YAKLAŞIM[\s\S]*İki yol var[\s\S]*Hangi yaklaşımla ilerleyelim\?/)
    // Plan güncellemesi ayrı araç kartı olarak görünmez (plan kartında)
    assert.equal(await page.locator('[data-testid="tool-card"]').filter({ hasText: 'Plan:' }).count(), 0)
    // Plan kartı görevi başlatan mesajın hemen altında, soru kartının üstünde
    const order = await page.evaluate(() => {
      const p = document.querySelectorAll('[data-testid="plan-card"]')
      const q = document.querySelectorAll('[data-testid="question-card"]')
      const a = p[p.length - 1]
      const b = q[q.length - 1]
      return !!a && !!b && !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING)
    })
    assert.ok(order, 'plan kartı soru kartından önce gelmeli')
    await page.waitForTimeout(500)
    await page.screenshot({ path: path.join(shots, '52-plan-question.png') })
    await opts.first().click()
    await page.getByText(/ASK-E2E tamamlandı \(Kullanıcı seçti: Hızlı çözüm\)/).waitFor({ timeout: 20000 })
    await page.locator('[data-testid="question-card"][data-status="answered"]').last().getByTestId('question-answer').filter({ hasText: 'Hızlı çözüm' }).waitFor()
    // Görev bitince (ya da durdurulunca) yarım kalan adım artık dönen simgeyle gösterilmez
    await page.waitForFunction(() => { const p = document.querySelectorAll('[data-testid="plan-card"]'); const c = p[p.length - 1]; return !!c && !c.querySelector('.animate-spin') }, null, { timeout: 10000 })
    assert.deepEqual(await plan.locator('li').evaluateAll((els) => els.map((e) => e.getAttribute('data-status'))), ['done', 'done', 'done'])
    // Satır görev bitince eşzamansız kalkar: anlık sayım yerine kaybolması beklenir (yarış önlenir)
    await page.getByTestId('activity-line').first().waitFor({ state: 'detached', timeout: 10000 }).catch(() => {})
    assert.equal(await page.getByTestId('activity-line').count(), 0)
    // Yanıt beklemeyen soruya yanıt reddedilir
    const late = await page.evaluate(() => window.codepartner.invoke('agent:answer', { toolCallId: 'yok_1', answer: 'x' }))
    assert.ok(late.ok && late.data.ok === false)
    await page.waitForTimeout(500)
    await page.screenshot({ path: path.join(shots, '53-plan-done.png') })
  })

  await step('Model seçicide Claude Code: CLI bölümü ve takma adlar; seçince bulut onayı istenir; geçersiz takma ad reddedilir', async () => {
    await page.getByTestId('model-picker').first().click()
    const sec = page.getByTestId('claude-code-section')
    await sec.waitFor({ timeout: 10000 })
    const cli = await page.evaluate(() => window.codepartner.invoke('claudeAgent:status', {}))
    assert.ok(cli.ok)
    if (cli.ok && cli.data.cli.installed) {
      await sec.getByText(/CLI \S+ · (aboneliğinizin kotasından düşer|API anahtarınızdan ücretlendirilir)/).waitFor({ timeout: 10000 })
      assert.match(await sec.innerText(), /CLAUDE CODE\s*ÜCRETLİ|Claude Code\s*Ücretli/i)
      // Bölüm sırası: ücretsiz yerel modeller → Claude Code (ücretli) → OpenRouter (bulut)
      const order = await page.evaluate(() => ['picker-local', 'claude-code-section', 'picker-openrouter'].map((id) => document.querySelector(`[data-testid="${id}"]`)?.getBoundingClientRect().top ?? -1))
      assert.ok(order[0]! >= 0 && order[0]! < order[1]! && order[1]! < order[2]!, `sıra: ${order.join(',')}`)
      for (const id of ['default', 'fable', 'opus', 'sonnet', 'haiku']) await page.getByTestId(`claude-code-${id}`).waitFor()
      await page.screenshot({ path: path.join(shots, '54-claude-code-picker.png') })
      await page.getByTestId('claude-code-sonnet').click()
      await page.getByText('Bulut modeline geçilsin mi?').waitFor()
      assert.match(await page.getByRole('dialog').innerText(), /sonnet[\s\S]*Claude Code \(Anthropic\)/)
      await page.getByRole('button', { name: 'Vazgeç' }).click()
      console.log(`    (Claude Code CLI ${cli.data.cli.version} bulundu; onay penceresinde vazgeçildi)`)

      // 1.0.2: model seçicide Claude onayı = Claude'a veri gönderme onayı (kullanıcının "onay verilmemiş" hatası)
      const settingsNow = async () =>
        page.evaluate(async () => {
          const r = await window.codepartner.invoke('settings:get')
          return r.ok ? r.data : null
        })
      const prevAck = (await settingsNow())!.claudeAgent.dataAck
      const off = await page.evaluate(() => window.codepartner.invoke('claudeAgent:setDataAck', { enabled: false }))
      assert.ok(off.ok)
      // Açık onay olmadan açılamaz (arka uç)
      const noAck = await page.evaluate(() => window.codepartner.invoke('claudeAgent:setDataAck', { enabled: true }))
      assert.ok(!noAck.ok && noAck.code === 'CLOUD_ACK_REQUIRED')
      // Vazgeç onay vermez
      assert.equal((await settingsNow())!.claudeAgent.dataAck, false, 'vazgeçince veri onayı açılmamalı')
      const prevModel = await page.evaluate(async () => {
        const p = await window.codepartner.invoke('projects:list')
        const s = p.ok ? await window.codepartner.invoke('sessions:list', { projectId: p.data[0]!.id }) : null
        const main = s && s.ok ? s.data.find((x) => !x.title.startsWith('[Benchmark]')) : null
        return main ? { id: main.id, providerId: main.providerId, modelId: main.modelId } : null
      })
      await page.getByTestId('model-picker').first().click()
      await page.getByTestId('claude-code-haiku').click()
      await page.getByText('Bulut modeline geçilsin mi?').waitFor()
      await page.getByTestId('cloud-consent-confirm').click()
      const t0 = Date.now()
      while (!(await settingsNow())!.claudeAgent.dataAck && Date.now() - t0 < 5000) await page.waitForTimeout(100)
      assert.equal((await settingsNow())!.claudeAgent.dataAck, true, 'model seçicideki onay Claude veri onayını açmalı')
      // Üst çubuk: "Bulut: Claude Code" (önceden "Bulut: bulut")
      await page.getByText('Bulut: Claude Code').first().waitFor({ timeout: 5000 })
      // Ayarlar → Claude Agent: anahtar görünür ve açık; kapatılır, onay penceresiyle yeniden açılır
      await page.getByRole('button', { name: 'Ayarlar', exact: true }).click()
      await page.getByRole('button', { name: 'Claude Agent', exact: true }).click()
      const ackRow = page.getByTestId('claude-data-ack')
      await page.locator('[data-testid="claude-data-ack"][data-on="true"]').waitFor({ timeout: 10000 })
      await ackRow.getByRole('switch').click()
      await page.locator('[data-testid="claude-data-ack"][data-on="false"]').waitFor({ timeout: 5000 })
      await ackRow.getByRole('switch').click()
      await page.getByText("Claude'a veri gönderilsin mi?").waitFor()
      await page.getByRole('button', { name: 'Onaylıyorum' }).click()
      await page.locator('[data-testid="claude-data-ack"][data-on="true"]').waitFor({ timeout: 5000 })
      await page.screenshot({ path: path.join(shots, '54b-claude-data-ack.png') })
      await page.getByRole('button', { name: 'Sohbete dön' }).click()
      // Sonraki adımlar için önceki model ve onay durumu geri yüklenir
      // Önceki model arayüzden geri seçilir (ekran durumu da güncellenir); bulut modeline dönüşte onay penceresi onaylanır
      assert.ok(prevModel?.providerId === 'ollama' || prevModel?.providerId === 'openrouter', `beklenmeyen önceki model: ${JSON.stringify(prevModel)}`)
      const label =
        prevModel!.providerId === 'openrouter'
          ? await page.evaluate(async (id) => {
              const c = await window.codepartner.invoke('providers:catalog', { providerId: 'openrouter' })
              return c.ok ? (c.data.find((m) => m.id === id)?.displayName ?? id) : id
            }, prevModel!.modelId!)
          : prevModel!.modelId!
      await page.getByTestId('model-picker').first().click()
      await page
        .getByTestId(prevModel!.providerId === 'openrouter' ? 'picker-openrouter' : 'picker-local')
        .getByRole('menuitem', { name: new RegExp(label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')) })
        .first()
        .click()
      if (prevModel!.providerId === 'openrouter') {
        await page.getByText('Bulut modeline geçilsin mi?').waitFor()
        await page.getByTestId('cloud-consent-confirm').click()
      }
      const t1 = Date.now()
      const cur = async () =>
        page.evaluate(async (id) => {
          const p = await window.codepartner.invoke('projects:list')
          const s = p.ok ? await window.codepartner.invoke('sessions:list', { projectId: p.data[0]!.id }) : null
          const x = s && s.ok ? s.data.find((y) => y.id === id) : null
          return x ? `${x.providerId}/${x.modelId}` : null
        }, prevModel!.id)
      const want = `${prevModel!.providerId}/${prevModel!.modelId}`
      while ((await cur()) !== want && Date.now() - t1 < 5000) await page.waitForTimeout(100)
      assert.equal(await cur(), want)
      await page.evaluate((v) => (v ? window.codepartner.invoke('claudeAgent:setDataAck', { enabled: true, ack: true }) : window.codepartner.invoke('claudeAgent:setDataAck', { enabled: false })), prevAck)
    } else {
      assert.match(await sec.innerText(), /CLI kurulu değil/)
      await page.keyboard.press('Escape')
      console.log('    (Claude Code CLI bu ortamda yok: bölüm "kurulu değil" gösteriyor)')
    }
    // Onaysız geçiş ve bilinmeyen takma ad backend'de reddedilir
    const r = await page.evaluate(async () => {
      const p = await window.codepartner.invoke('projects:list')
      const s = p.ok ? await window.codepartner.invoke('sessions:list', { projectId: p.data[0]!.id }) : null
      const main = s && s.ok ? s.data.find((x) => !x.title.startsWith('[Benchmark]')) : null
      if (!main) return null
      const noAck = await window.codepartner.invoke('sessions:setModel', { id: main.id, model: { providerId: 'claude-agent', modelId: 'opus' } })
      const bad = await window.codepartner.invoke('sessions:setModel', { id: main.id, model: { providerId: 'claude-agent', modelId: 'gpt-9' }, cloudAck: true })
      return { noAck: noAck.ok, bad: bad.ok, after: (await window.codepartner.invoke('sessions:list', { projectId: p.ok ? p.data[0]!.id : '' })) }
    })
    assert.ok(r, 'oturum bulunmalı')
    assert.equal(r!.noAck, false)
    assert.equal(r!.bad, false)
  })

  await step('Yeni sohbet ekranı (1.0.10): menü/soru yok; son klasörler ve Klasör seç…; klasör seçilmezse klasörsüz; oturum ilk mesajla oluşur; Ctrl+N; sohbete sağ tık menüsü', async () => {
    const count = async (): Promise<number> =>
      page.evaluate(async () => {
        const p = await window.codepartner.invoke('projects:list')
        const s = p.ok ? await window.codepartner.invoke('sessions:list', { projectId: p.data[0]!.id }) : null
        return s && s.ok ? s.data.length : -1
      })
    const before = await count()
    // Sağ tık: üç nokta menüsüyle aynı işlemler
    await page.getByTestId('session-row').first().click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'Yeniden adlandır' }).waitFor()
    await page.getByRole('menuitem', { name: 'Sil' }).waitFor()
    await page.keyboard.press('Escape')
    await page.getByRole('menuitem', { name: 'Yeniden adlandır' }).waitFor({ state: 'detached' })
    // Yeni sohbet: doğrudan yazma ekranı, klasör seçili değil
    await page.getByTestId('new-chat').click()
    await page.getByTestId('new-chat-view').waitFor()
    await page.getByTestId('new-chat-no-folder').waitFor()
    await page.getByTestId('new-chat-pick-folder').waitFor()
    assert.equal(await count(), before, 'ekran açılınca oturum oluşturulmaz')
    const recent = page.getByTestId('new-chat-recent').filter({ hasText: 'demo-proje' })
    await recent.first().click()
    assert.match(await page.getByTestId('new-chat-chosen').innerText(), /demo-proje/)
    await page.screenshot({ path: path.join(shots, '55-new-chat.png') })
    await page.getByTestId('new-chat-clear-folder').click()
    await page.getByTestId('new-chat-no-folder').waitFor()
    // Ctrl+N aynı ekranı açar; bir sohbete tıklayınca ekran kapanır
    await page.getByTestId('session-row').first().click()
    await page.getByTestId('new-chat-view').waitFor({ state: 'detached' })
    await page.keyboard.press('Control+n')
    await page.getByTestId('new-chat-view').waitFor()
    await page.getByTestId('session-row').first().click()
    await page.getByTestId('new-chat-view').waitFor({ state: 'detached' })
    assert.equal(await count(), before)
    // Sonraki adımlar (yeniden başlatma) önceki sohbeti bekler: test için oluşturulan boş sohbet silinir
    await page.evaluate(async () => {
      const p = await window.codepartner.invoke('projects:list')
      const s = p.ok ? await window.codepartner.invoke('sessions:list', { projectId: p.data[0]!.id }) : null
      const empty = s && s.ok ? s.data.find((x) => x.title === 'Yeni sohbet') : null
      if (empty) await window.codepartner.invoke('sessions:delete', { id: empty.id })
    })
    assert.equal(await count(), before)
    await page.getByText('Merhaba! Kendini tanıt.').first().click()
  })

  await step('MCP penceresi (/mcp ve MCP düğmesi): proje .mcp.json onay ister, onayla bağlanır; Proje/Genel etiketleri, yeniden bağlan', async () => {
    writeFileSync(path.join(projectDir, '.mcp.json'), JSON.stringify({ mcpServers: { 'proje-e2e': { command: process.execPath, args: [path.join(root, 'tests', 'fixtures', 'mcp-server.mjs')] } } }))
    const box = page.getByPlaceholder(/CodePartner'a bir görev verin/)
    await box.fill('/mcp')
    await box.press('Enter')
    const dlg = page.getByTestId('mcp-dialog')
    await dlg.waitFor({ timeout: 10000 })
    // /mcp modele gönderilmez
    assert.equal(await box.inputValue(), '')
    const trust = page.getByTestId('mcp-trust')
    await trust.waitFor({ timeout: 10000 })
    assert.match(await trust.innerText(), /proje-e2e: .*mcp-server\.mjs/)
    const projRow = dlg.getByTestId('mcp-row').filter({ hasText: 'proje-e2e' })
    assert.match(await projRow.innerText(), /Proje[\s\S]*Onay bekliyor/)
    await page.screenshot({ path: path.join(shots, '57-mcp-trust.png') })
    await page.getByTestId('mcp-trust-approve').click()
    await projRow.getByText(/\d+ araç/).waitFor({ timeout: 30000 })
    const globalRow = dlg.getByTestId('mcp-row').filter({ hasText: 'E2E MCP' })
    assert.match(await globalRow.innerText(), /Genel/)
    await projRow.getByTestId('mcp-reconnect').click()
    await projRow.getByText(/\d+ araç/).waitFor({ timeout: 30000 })
    await page.screenshot({ path: path.join(shots, '58-mcp-dialog.png') })
    await page.getByTestId('mcp-done').click()
    await dlg.waitFor({ state: 'detached' })
    // Düğme bağlı/toplam sayıyı gösterir
    await page.getByTestId('mcp-button').filter({ hasText: /MCP\s*\d+\/\d+/ }).waitFor({ timeout: 15000 })
    await page.getByTestId('mcp-button').click()
    await dlg.waitFor()
    await page.keyboard.press('Escape')
  })

  await step('Komut menüsü (/): yerleşik ve proje özel komutları; argümanlı komut şablonla gönderilir; Skills sayfası ve sistem isteminde skill; Bildirimler sayfası', async () => {
    mkdirSync(path.join(projectDir, '.codepartner', 'commands'), { recursive: true })
    writeFileSync(path.join(projectDir, '.codepartner', 'commands', 'ozet.md'), '---\ndescription: Dosyayı özetle\nargument-hint: <dosya>\n---\nOZET-E2E $ARGUMENTS dosyasını tek cümlede özetle.')
    mkdirSync(path.join(projectDir, '.codepartner', 'skills', 'e2e-skill'), { recursive: true })
    writeFileSync(path.join(projectDir, '.codepartner', 'skills', 'e2e-skill', 'SKILL.md'), '---\nname: e2e-skill\ndescription: E2E testinde rapor biçimi\n---\nGİZLİ-SKILL-İÇERİĞİ')
    const box = page.getByPlaceholder(/CodePartner'a bir görev verin/)
    await box.fill('/')
    const menu = page.getByTestId('slash-menu')
    await menu.waitFor({ timeout: 10000 })
    const all = await menu.getByTestId('slash-item').allInnerTexts()
    for (const c of ['/mcp', '/compact', '/yeni', '/skills', '/ozet']) assert.ok(all.some((t) => t.includes(c)), `${c} menüde olmalı: ${all.join(' | ')}`)
    assert.ok(all.some((t) => /\/ozet[\s\S]*Dosyayı özetle[\s\S]*Proje/.test(t)))
    await box.fill('/oz')
    assert.equal(await menu.getByTestId('slash-item').count(), 1)
    await page.screenshot({ path: path.join(shots, '59-slash-menu.png') })
    // Argüman bekleyen komut: Enter "/ozet " olarak tamamlar
    await box.press('Enter')
    assert.equal(await box.inputValue(), '/ozet ')
    await box.pressSequentially('README.md')
    await box.press('Enter')
    await page.getByText('OZET-E2E tamam.').waitFor({ timeout: 20000 })
    const req = mock.requests.filter((r) => JSON.stringify(r.body ?? '').includes('OZET-E2E')).at(-1)!
    const msgs = (req.body as { messages: Array<{ role: string; content: unknown }> }).messages
    assert.match(JSON.stringify(msgs.filter((m) => m.role === 'user').at(-1)!.content), /OZET-E2E README\.md dosyasını tek cümlede özetle/)
    // Sistem isteminde skill adı + açıklaması var, içeriği yok (yalnızca use_skill ile yüklenir)
    const sys = String(msgs[0]!.content)
    assert.match(sys, /# Skills[\s\S]*- e2e-skill: E2E testinde rapor biçimi/)
    assert.ok(!sys.includes('GİZLİ-SKILL-İÇERİĞİ'))
    // Esc menüyü kapatır; /skills ayarlar sayfasını açar
    await box.fill('/sk')
    await menu.waitFor()
    await box.press('Escape')
    await menu.waitFor({ state: 'detached' })
    await box.fill('/skills')
    await box.press('Enter')
    const row = page.getByTestId('skill-row').filter({ hasText: 'e2e-skill' })
    await row.waitFor({ timeout: 10000 })
    await row.getByRole('switch').click()
    const t0 = Date.now()
    let off = false
    while (!off && Date.now() - t0 < 5000) {
      const cfg = await page.evaluate(() => window.codepartner.invoke('settings:get'))
      off = cfg.ok && cfg.data.skills.disabled.includes('project:e2e-skill')
      if (!off) await page.waitForTimeout(100)
    }
    assert.ok(off, 'skill kapatılmalı')
    await row.getByRole('switch').click()
    await page.screenshot({ path: path.join(shots, '60-skills.png') })
    // Bildirimler sayfası (testte bildirim gösterilmez: CODEPARTNER_DISABLE_NOTIFICATIONS)
    await page.getByRole('button', { name: 'Bildirimler' }).click()
    await page.getByTestId('notify-test').click()
    await page.getByText('Deneme bildirimi gönderildi.').waitFor({ timeout: 5000 })
    const n = await page.evaluate(() => window.codepartner.invoke('settings:get'))
    assert.ok(n.ok && n.data.notifications.enabled && n.data.notifications.onlyWhenUnfocused)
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
  const second = await launch({ tts: ttsAvailable, comfy: comfyAvailable })
  app = second.app
  page = second.page

  await step("Çalışma modu yeniden başlatmada korunur (10.6): Free seçili açılır, sonra Manual'e dönülür", async () => {
    await page.locator('[data-testid="opmode-switcher"][data-mode="free"]').waitFor({ timeout: 15000 })
    const eff = await page.evaluate(() => window.codepartner.invoke('modes:get', {}))
    assert.ok(eff.ok && eff.data.mode === 'free', JSON.stringify(eff))
    await pickOpMode(page, 'manual')
  })

  await step('Kaynak ayarları yeniden başlatmada korunur (10.7)', async () => {
    const cfg = await page.evaluate(() => window.codepartner.invoke('settings:get'))
    assert.ok(cfg.ok && cfg.data.resources.maxGpuPercent === 80 && cfg.data.resources.keepAliveMin === 1440, JSON.stringify(cfg.ok && cfg.data.resources))
    assert.deepEqual(cfg.ok && cfg.data.resources.priorities, ['interactive', 'orchestrator', 'coding', 'background', 'media'])
  })

  await step('Yeniden başlatmada proje, oturum ve mesajlar korunur (kabul testi 14)', async () => {
    await page.getByText('Merhaba, ben Gemma (sahte sunucu).').waitFor({ timeout: 15000 })
    await page.getByText('Merhaba! Kendini tanıt.').first().waitFor()
    const sessions = await page.evaluate(async () => {
      const projects = await window.codepartner.invoke('projects:list')
      if (!projects.ok || !projects.data[0]) return -1
      const s = await window.codepartner.invoke('sessions:list', { projectId: projects.data[0].id })
      // Benchmark (Aşama 9.1) kendi oturumlarını oluşturur; sohbet oturumu tek olmalı
      return s.ok ? s.data.filter((x) => !x.title.startsWith('[Benchmark]')).length : -1
    })
    assert.equal(sessions, 1)
    // Araç kartları denetim kaydından geri kurulur
    await page.getByTestId('tool-run').first().waitFor({ timeout: 10000 })
    await expandRuns(page)
    await page.locator('[data-testid="tool-card"][data-status="done"]').nth(3).waitFor({ timeout: 10000 })
    await page.screenshot({ path: path.join(shots, '05-restart.png') })
  })

  await step(`Sohbette sesli oku (10.1): ${ttsAvailable ? 'gerçek yerel Türkçe ses, durdurma, otomatik okuma' : 'ses ortamı yok → düğme gizli'}`, async () => {
    const msg = page.locator('.group').filter({ hasText: 'Merhaba, ben Gemma (sahte sunucu).' }).first()
    await msg.hover()
    if (!ttsAvailable) {
      assert.equal(await msg.getByTestId('speak-message').count(), 0)
      return
    }
    const muted = await app!.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().every((w) => w.webContents.isAudioMuted()))
    assert.equal(muted, true, 'test sırasında ses kapalı olmalı')
    await msg.getByTestId('speak-message').click()
    await msg.getByTestId('speak-stop').waitFor({ timeout: 10000 })
    // Gerçek TTS ile üretilen WAV çalınır ve biter; düğme geri döner
    await page.waitForFunction(() => {
      const a = document.querySelector('[data-testid="speech-audio"]') as HTMLAudioElement | null
      return !!a && a.duration > 0.5
    }, null, { timeout: 120000 })
    await msg.getByTestId('speak-message').waitFor({ timeout: 60000 })
    // Durdurma: okuma başlar başlamaz durdurulur
    await msg.hover()
    await msg.getByTestId('speak-message').click()
    await msg.getByTestId('speak-stop').click()
    await msg.getByTestId('speak-message').waitFor({ timeout: 5000 })
    assert.equal(await page.evaluate(() => (document.querySelector('[data-testid="speech-audio"]') as HTMLAudioElement).paused), true)
    // Otomatik okuma: ayardan açılır; yeni yanıt tamamlanınca kendiliğinden okunur
    await page.getByRole('button', { name: 'Ayarlar', exact: true }).click()
    await page.getByRole('button', { name: 'Ses (Türkçe)' }).click()
    await page.getByText(/Kurulu · /).waitFor({ timeout: 10000 })
    await page.getByTestId('voice-auto-read').locator('button, [role="switch"]').first().click()
    await page.locator('[data-testid="voice-auto-read"][data-checked="true"]').waitFor()
    await page.screenshot({ path: path.join(shots, '32-voice-installed.png') })
    await page.getByRole('button', { name: 'Sohbete dön' }).click()
    const box = page.getByPlaceholder(/CodePartner'a bir görev verin/)
    await box.fill('Kısaca özetle.')
    await box.press('Enter')
    await page.getByTestId('speak-stop').waitFor({ timeout: 60000 })
    await page.screenshot({ path: path.join(shots, '33-auto-read.png') })
    await page.getByTestId('speak-stop').click()
    await page.getByTestId('speak-stop').waitFor({ state: 'detached', timeout: 5000 })
  })

  await step(`Görsel üretimi (10.2): ${comfyAvailable ? 'gerçek ComfyUI + Z-Image Turbo ile arayüzden üretim' : 'ortam yok — atlandı'}`, async () => {
    if (!comfyAvailable) return
    await page.getByRole('button', { name: 'Ayarlar', exact: true }).click()
    await page.getByRole('button', { name: 'Görsel üretimi' }).click()
    await page.getByText(/Kurulu · /).waitFor({ timeout: 10000 })
    await page.getByTestId('image-prompt').fill('A tiny origami crane on a wooden desk, soft morning light, photo')
    await page.getByTestId('image-generate').click()
    await page.getByTestId('image-result').waitFor({ timeout: 300000 })
    const nat = await page.locator('[data-testid="image-result"] img').evaluate((i: HTMLImageElement) => ({ w: i.naturalWidth, h: i.naturalHeight }))
    assert.deepEqual(nat, { w: 1024, h: 1024 })
    assert.match(await page.getByTestId('image-result').innerText(), /1024×1024 · 8 adım · seed \d+ · [\d.]+ sn · Z-Image Turbo/)
    await page.screenshot({ path: path.join(shots, '34-image.png') })
    await page.getByRole('button', { name: 'Sohbete dön' }).click()
  })

  await step(`Video üretimi (10.3): ${comfyAvailable && ttsAvailable ? 'gerçek görsel + Türkçe ses + FFmpeg ile arayüzden tek sahnelik video' : 'ortam yok — atlandı'}`, async () => {
    if (!(comfyAvailable && ttsAvailable)) return
    await page.getByRole('button', { name: 'Ayarlar', exact: true }).click()
    await page.getByRole('button', { name: 'Video üretimi' }).click()
    await page.getByTestId('video-editor').waitFor({ timeout: 15000 })
    // Tek sahne bırakılır
    await page.getByTestId('video-scene').nth(1).getByRole('button', { name: 'Sahneyi sil' }).click()
    assert.equal(await page.getByTestId('video-scene').count(), 1)
    await page.getByTestId('video-create').click()
    await page.getByTestId('video-progress').waitFor({ timeout: 10000 })
    await page.getByTestId('video-result').waitFor({ timeout: 300000 })
    await page.waitForFunction(() => {
      const v = document.querySelector('[data-testid="video-result"] video') as HTMLVideoElement | null
      return !!v && v.videoWidth === 1920 && v.duration > 2
    }, null, { timeout: 30000 })
    assert.match(await page.getByTestId('video-result').innerText(), /sn · 1920×1080 · 1 sahne · [\d.]+ MB/)
    await page.screenshot({ path: path.join(shots, '36-video.png') })
    await page.getByRole('button', { name: 'Sohbete dön' }).click()
  })

  await second.app.close()
  app = null

  // "CodePartner ile aç": Gezgin'in çalıştırdığı komutla aynı argüman (--open-folder <klasör>)
  console.log('3. oturum (CodePartner ile aç)')
  const folderA = path.join(work, 'Sağ tık klasörü')
  const folderB = path.join(work, 'İkinci klasör')
  mkdirSync(folderA, { recursive: true })
  mkdirSync(folderB, { recursive: true })
  // Uygulama gerçek yolu (realpath) saklar
  const { realpathSync } = await import('node:fs')
  const realA = realpathSync.native(folderA)
  const realB = realpathSync.native(folderB)
  const third = await launch({ args: ['--open-folder', folderA + '\\'] })
  app = third.app
  page = third.page
  const active = async (): Promise<{ project: string | null; sessions: number }> =>
    page.evaluate(async () => {
      const list = await window.codepartner.invoke('projects:list')
      const header = document.querySelector('header')?.textContent ?? ''
      return { project: list.ok ? (list.data.find((p) => header.includes(p.name))?.path ?? null) : null, sessions: document.querySelectorAll('[data-testid="session-row"]').length }
    })

  await step('"CodePartner ile aç" (açılış): klasör proje olarak eklenir ve o klasörde yeni sohbet başlar', async () => {
    await page.getByText('Sağ tık klasörü').first().waitFor({ timeout: 20000 })
    const t0 = Date.now()
    let a = await active()
    while (a.project !== realA && Date.now() - t0 < 10000) {
      await page.waitForTimeout(200)
      a = await active()
    }
    assert.equal(a.project, realA)
    const s = await page.evaluate(async (dir) => {
      const list = await window.codepartner.invoke('projects:list')
      const p = list.ok ? list.data.find((x) => x.path === dir) : null
      const ss = p ? await window.codepartner.invoke('sessions:list', { projectId: p.id }) : null
      return ss && ss.ok ? ss.data.length : -1
    }, realA)
    assert.equal(s, 1, 'klasörde tek yeni sohbet olmalı')
    await page.screenshot({ path: path.join(shots, '56-open-with.png') })
  })

  await step('"CodePartner ile aç" (uygulama açıkken): ikinci başlatma yeni pencere açmaz, mevcut pencerede o klasörde sohbet başlar', async () => {
    const { spawn } = await import('node:child_process')
    const electronPath = (await import('electron')).default as unknown as string
    // Gezgin menüsünün komutuyla aynı biçim: --open-folder="<klasör>"
    const child = spawn(electronPath, [path.join(root, 'out/main/index.js'), `--open-folder=${folderB}`], { env: { ...process.env, CODEPARTNER_USER_DATA: userData, ELECTRON_RENDERER_URL: '' }, stdio: 'ignore', windowsHide: true })
    const exit = await new Promise<number | null>((r) => child.on('exit', (c) => r(c)))
    // Tek örnek kilidi: ikinci süreç hemen çıkar
    assert.equal(exit, 0)
    const t0 = Date.now()
    let a = await active()
    while (a.project !== realB && Date.now() - t0 < 15000) {
      await page.waitForTimeout(200)
      a = await active()
    }
    assert.equal(a.project, realB)
    assert.equal(app!.windows().length, 1)
    // Sistem klasörü reddedilir (proje eklenmez)
    const child2 = spawn(electronPath, [path.join(root, 'out/main/index.js'), '--open-folder', process.env.SystemRoot ?? 'C:\\Windows'], { env: { ...process.env, CODEPARTNER_USER_DATA: userData, ELECTRON_RENDERER_URL: '' }, stdio: 'ignore', windowsHide: true })
    await new Promise((r) => child2.on('exit', r))
    await page.waitForTimeout(1500)
    // Uyarı penceresi kapatılır (yerel ileti kutusu Playwright dışında; Escape)
    const sys = await page.evaluate(async () => {
      const list = await window.codepartner.invoke('projects:list')
      return list.ok ? list.data.filter((p) => /\\Windows$/i.test(p.path)).length : -1
    })
    assert.equal(sys, 0)
  })
  await step('Kenar çubuğu "Tümü": oturumlar klasör başlıkları altında; başka klasörün oturumuna tıklayınca o klasöre geçilir, görünüm Tümü kalır', async () => {
    await page.getByTestId('scope-all').first().click()
    const all = page.getByTestId('all-sessions')
    await all.waitFor({ timeout: 10000 })
    const groups = all.getByTestId('session-group')
    const t0 = Date.now()
    while ((await groups.count()) < 3 && Date.now() - t0 < 10000) await page.waitForTimeout(200)
    const names = await groups.evaluateAll((els) => els.map((e) => e.querySelector('button')?.textContent ?? ''))
    for (const n of ['demo-proje', 'Sağ tık klasörü', 'İkinci klasör']) assert.ok(names.some((x) => x.includes(n)), `${n} grubu olmalı: ${names.join(' | ')}`)
    // En son kullanılan klasör (İkinci klasör) en üstte
    assert.match(names[0]!, /İkinci klasör/)
    const demo = groups.filter({ hasText: 'demo-proje' })
    await demo.getByText('Merhaba! Kendini tanıt.').click()
    await page.getByText('Merhaba, ben Gemma (sahte sunucu).').first().waitFor({ timeout: 10000 })
    await all.waitFor()
    // Grup katlanır
    await demo.locator('button').first().click()
    assert.equal(await demo.getByTestId('session-row').count(), 0)
    await page.screenshot({ path: path.join(shots, '61-all-sessions.png') })
    // Bu klasör görünümüne dönüş
    await page.getByTestId('scope-project').first().click()
    await all.waitFor({ state: 'detached' })
  })
  await step('Sohbet işlemleri iki görünümde (1.0.4): yeniden adlandır (Enter ve kutudan çıkınca), dallandır (dal kaynağın hemen altında, girintili), sabitle, arşivle, sil — "Tümü"de başka klasörün sohbetiyle ve "Bu klasör"de', async () => {
    const backend = async (id: string) =>
      page.evaluate(async (sid) => {
        const all = await window.codepartner.invoke('sessions:listAll')
        return all.ok ? (all.data.find((x) => x.id === sid) ?? null) : null
      }, id)
    const rowsIn = (scope: ReturnType<typeof page.getByTestId>) => scope.getByTestId('session-row')
    const rowById = (id: string) => page.locator(`[data-testid="session-row"][data-session-id="${id}"]`)
    const menu = async (id: string, item: string | RegExp) => {
      await rowById(id).first().hover()
      await rowById(id).first().getByTestId('session-menu').click()
      await page.getByRole('menuitem', { name: item }).click()
    }
    const waitFor = async (cond: () => Promise<boolean>, what: string, ms = 8000) => {
      const t0 = Date.now()
      while (!(await cond()) && Date.now() - t0 < ms) await page.waitForTimeout(100)
      assert.ok(await cond(), what)
    }

    // "Tümü" görünümü: etkin klasör "Sağ tık klasörü" / "İkinci klasör" değil — demo-proje'nin sohbeti başka klasörde
    await page.getByTestId('scope-all').first().click()
    const all = page.getByTestId('all-sessions')
    await all.waitFor()
    const demo = all.getByTestId('session-group').filter({ hasText: 'demo-proje' })
    if ((await rowsIn(demo).count()) === 0) await demo.locator('button').first().click() // önceki adım grubu katlamıştı
    const src = rowsIn(demo).filter({ hasText: 'Merhaba! Kendini tanıt.' }).first()
    const srcId = (await src.getAttribute('data-session-id'))!
    // Etkin klasörü başka bir klasör yap (Tümü'de farklı klasörün sohbetiyle çalışılsın)
    const other = all.getByTestId('session-group').filter({ hasText: 'Sağ tık klasörü' })
    await rowsIn(other).first().click()
    await all.waitFor()

    // 1) Yeniden adlandır (Enter): Tümü'de hemen görünür, arka uçta kalıcı
    await menu(srcId, 'Yeniden adlandır')
    const input = page.getByTestId('session-rename-input')
    await input.fill('E2E yeni ad (Tümü)')
    await input.press('Enter')
    await waitFor(async () => (await rowById(srcId).first().innerText()).includes('E2E yeni ad (Tümü)'), 'Tümü görünümünde yeni ad görünmeli')
    assert.equal((await backend(srcId))?.title, 'E2E yeni ad (Tümü)')
    // 2) Yeniden adlandır (kutudan çıkınca kaydedilir; Esc vazgeçer)
    await menu(srcId, 'Yeniden adlandır')
    await input.fill('E2E ad blur ile')
    await page.getByTestId('all-sessions').locator('span', { hasText: 'Tüm sohbetler' }).click()
    await waitFor(async () => (await backend(srcId))?.title === 'E2E ad blur ile', 'kutudan çıkınca ad kaydedilmeli')
    await waitFor(async () => (await rowById(srcId).first().innerText()).includes('E2E ad blur ile'), 'blur sonrası satır güncellenmeli')
    await menu(srcId, 'Yeniden adlandır')
    await input.fill('VAZGEÇİLEN AD')
    await input.press('Escape')
    await page.waitForTimeout(300)
    assert.equal((await backend(srcId))?.title, 'E2E ad blur ile', 'Esc adı değiştirmemeli')

    // 3) Dallandır (Tümü, başka klasörün sohbeti): dal kaynağın HEMEN ALTINDA ve girintili; o klasöre geçilir
    const groupOrder = async () =>
      demo.getByTestId('session-row').evaluateAll((els) => els.map((e) => ({ id: e.getAttribute('data-session-id'), depth: e.getAttribute('data-depth'), fork: e.getAttribute('data-fork') })))
    // Yeni dal: önceden olmayan oturum; arayüzde kaynağın altındaki girintili dal grubunda (liste dallandırmadan ÖNCE alınır)
    const before = new Set((await groupOrder()).map((x) => x.id))
    await menu(srcId, 'Dallandır')
    await page.getByTestId('fork-confirm').click()
    let forkId = ''
    await waitFor(async () => {
      const o = await groupOrder()
      const i = o.findIndex((x) => x.id === srcId)
      const block: string[] = []
      for (let j = i + 1; j < o.length && o[j]!.depth === '1'; j++) block.push(o[j]!.id!)
      forkId = block.find((id) => !before.has(id)) ?? ''
      return i >= 0 && !!forkId
    }, `dal kaynağın altındaki girintili grupta olmalı: ${JSON.stringify(await groupOrder())}`)
    assert.equal((await backend(forkId))?.forkedFromSessionId, srcId)
    // Dal açıldı: etkin klasör demo-proje oldu
    await waitFor(async () => (await page.locator('header').innerText()).includes('demo-proje'), 'dal açılınca kaynağın klasörüne geçilmeli')
    await page.screenshot({ path: path.join(shots, '61b-all-sessions-fork.png') })

    // 4) Sabitle / kaldır (Tümü): sabitlenen grubun en üstünde; kaldırınca dal yine kaynağın altında
    await menu(forkId, 'Sabitle')
    await waitFor(async () => (await groupOrder())[0]?.id === forkId && (await rowById(forkId).first().getAttribute('data-pinned')) === 'true', 'sabitlenen en üstte olmalı')
    await menu(forkId, 'Sabitlemeyi kaldır')
    await waitFor(async () => {
      const o = await groupOrder()
      const i = o.findIndex((x) => x.id === srcId)
      const block: string[] = []
      for (let j = i + 1; j < o.length && o[j]!.depth === '1'; j++) block.push(o[j]!.id!)
      return block.includes(forkId)
    }, 'sabitleme kalkınca dal kaynağın altına dönmeli')

    // 5) Arşivle (Tümü): listeden kalkar; arka uçta arşivli; geri alınır
    await menu(forkId, 'Arşivle')
    await waitFor(async () => (await rowById(forkId).count()) === 0, 'arşivlenen Tümü görünümünden kalkmalı')
    assert.ok((await backend(forkId)) === null, 'listAll arşivlenmişi döndürmemeli')
    // Arşivden çıkarma arayüzden: "Bu klasör" → Arşiv bölümü → Arşivden çıkar; iki görünümde de geri gelir
    await page.getByTestId('scope-project').first().click()
    await page.getByRole('button', { name: /^Arşiv \(\d+\)$/ }).click()
    await waitFor(async () => (await rowById(forkId).count()) === 1 && (await rowById(forkId).first().getAttribute('data-archived')) === 'true', 'arşivlenen Arşiv bölümünde görünmeli')
    await menu(forkId, 'Arşivden çıkar')
    await waitFor(async () => (await rowById(forkId).first().getAttribute('data-archived')) === 'false', 'arşivden çıkan normal listeye dönmeli')
    await page.getByTestId('scope-all').first().click()
    await waitFor(async () => (await rowById(forkId).count()) === 1, 'arşivden çıkan Tümü görünümüne de geri gelmeli')

    // 6) "Bu klasör" görünümü: aynı ad ve dal düzeni; burada yeniden adlandırma da Tümü'ye yansır
    await page.getByTestId('scope-project').first().click()
    await waitFor(async () => (await rowById(srcId).first().innerText()).includes('E2E ad blur ile'), 'Bu klasör görünümünde de yeni ad olmalı')
    // Kaynağın hemen altındaki girintili (depth=1) dal grubunda olmalı (kaynağın daha önceki dalları da bu grupta)
    const projRows = await page.getByTestId('session-row').evaluateAll((els) => els.map((e) => ({ id: e.getAttribute('data-session-id'), depth: e.getAttribute('data-depth') })))
    const si = projRows.findIndex((x) => x.id === srcId)
    const block: string[] = []
    for (let i = si + 1; i < projRows.length && projRows[i]!.depth === '1'; i++) block.push(projRows[i]!.id!)
    assert.ok(si >= 0 && block.includes(forkId), `Bu klasör görünümünde dal kaynağın altındaki dal grubunda olmalı: ${JSON.stringify(projRows)}`)
    await menu(srcId, 'Yeniden adlandır')
    await input.fill('Merhaba! Kendini tanıt.')
    await input.press('Enter')
    await waitFor(async () => (await backend(srcId))?.title === 'Merhaba! Kendini tanıt.', 'Bu klasör görünümünde yeniden adlandırma kaydedilmeli')
    await page.getByTestId('scope-all').first().click()
    await waitFor(async () => (await rowById(srcId).first().innerText()).includes('Merhaba! Kendini tanıt.'), 'Bu klasör görünümündeki ad Tümü görünümüne yansımalı')

    // 7) Sil (Tümü): onayla; iki görünümden de ve arka uçtan kalkar
    await menu(forkId, 'Sil')
    await page.getByRole('dialog').getByRole('button', { name: 'Sil' }).click()
    await waitFor(async () => (await rowById(forkId).count()) === 0 && (await backend(forkId)) === null, 'silinen dal kalkmalı')
    await page.getByTestId('scope-project').first().click()
    assert.equal(await rowById(forkId).count(), 0)
  })

  await step('Klasörsüz sohbet (1.0.9/1.0.10): yeni sohbet ekranında klasör seçmeden yazınca sohbet açılır; uygulamanın genel çalışma klasörü kullanılır; sürüm kenar çubuğunda görünür', async () => {
    assert.match(await page.getByTestId('app-version').innerText(), /CodePartner \d+\.\d+\.\d+/)
    await page.getByTestId('new-chat').click()
    await page.getByTestId('new-chat-view').waitFor()
    const box = page.getByTestId('new-chat-view').getByPlaceholder(/CodePartner'a bir görev verin/)
    await box.fill('KLASORSUZ-E2E: merhaba')
    await box.press('Enter')
    await page.getByText('KLASORSUZ-E2E yanıtı: klasör seçmeden sohbet çalışıyor.').first().waitFor({ timeout: 20000 })
    const info = await page.evaluate(async () => {
      const list = await window.codepartner.invoke('projects:list')
      const p = list.ok ? list.data.find((x) => x.name === 'Genel sohbetler') : undefined
      const sessions = p ? await window.codepartner.invoke('sessions:list', { projectId: p.id }) : null
      return { path: p?.path ?? null, sessions: sessions && sessions.ok ? sessions.data.length : 0 }
    })
    assert.ok(info.path && existsSync(info.path), `genel klasör oluşturulmalı: ${info.path}`)
    assert.ok(info.path!.startsWith(work), 'test kullanıcının Belgeler klasörüne dokunmamalı')
    assert.ok(info.sessions >= 1, 'genel klasörde oturum açılmalı')
    await page.getByText('Genel sohbetler').first().waitFor()
    await page.screenshot({ path: path.join(shots, '50-general-chat.png') })
  })

  await step('Proje listeden kaldırma: proje seçicide çöp kutusu + onay; klasörü silinen proje "bulunamadı" görünür, açılamaz, kaldırılır; diskteki klasöre dokunulmaz', async () => {
    const projectOf = (dir: string) =>
      page.evaluate(async (d) => {
        const list = await window.codepartner.invoke('projects:list')
        const p = list.ok ? list.data.find((x) => x.path === d) : undefined
        return p ? { id: p.id, missing: !!p.missing } : null
      }, dir)
    // Kullanıcının masaüstünden bir proje klasörünü silmesi (testin geçici klasörü)
    rmSync(folderB, { recursive: true, force: true })
    const b = await projectOf(realB)
    assert.ok(b, 'İkinci klasör listede olmalı')
    assert.equal(b.missing, true, 'silinen klasör "missing" işaretlenmeli')
    const opened = await page.evaluate(async (id) => window.codepartner.invoke('projects:open', { id }), b.id)
    assert.equal(opened.ok, false, 'klasörü olmayan proje açılmamalı')
    assert.match(opened.ok ? '' : opened.error, /bulunamadı/)

    // 1) Var olan klasör: satırdaki çöp kutusu → onay → listeden kalkar, klasör diskte kalır, sohbetleri silinir
    const a = await projectOf(realA)
    assert.ok(a && !a.missing)
    await page.getByTestId('project-switcher').click()
    const rowA = page.getByTestId('recent-project-Sağ tık klasörü')
    await rowA.waitFor()
    await rowA.hover()
    await page.getByTestId('recent-project-remove-Sağ tık klasörü').click()
    const dialog = page.getByRole('dialog')
    await dialog.waitFor()
    assert.match(await dialog.innerText(), /Sağ tık klasörü[\s\S]*Diskteki dosyalarınız silinmez/)
    await page.screenshot({ path: path.join(shots, '62-remove-project.png') })
    await dialog.getByRole('button', { name: 'Kaldır' }).click()
    await dialog.waitFor({ state: 'detached' })
    const t0 = Date.now()
    while ((await projectOf(realA)) && Date.now() - t0 < 5000) await page.waitForTimeout(100)
    assert.equal(await projectOf(realA), null, 'proje listeden kalkmalı')
    assert.ok(existsSync(folderA), 'diskteki klasör silinmemeli')
    const orphan = await page.evaluate(async (id) => {
      const all = await window.codepartner.invoke('sessions:listAll')
      return all.ok ? all.data.filter((s) => s.projectId === id).length : -1
    }, a.id)
    assert.equal(orphan, 0, 'kaldırılan projenin sohbetleri kalmamalı')

    // 2) Klasörü silinmiş proje: seçicide "bulunamadı"; tıklayınca açmak yerine kaldırma onayı gelir
    await page.getByTestId('project-switcher').click()
    const rowB = page.getByTestId('recent-project-İkinci klasör')
    await rowB.waitFor()
    assert.match(await rowB.innerText(), /bulunamadı/)
    assert.equal(await page.getByTestId('recent-project-Sağ tık klasörü').count(), 0)
    await rowB.click()
    await dialog.waitFor()
    assert.match(await dialog.innerText(), /Klasör zaten diskte bulunamıyor/)
    await dialog.getByRole('button', { name: 'Kaldır' }).click()
    await dialog.waitFor({ state: 'detached' })
    const t1 = Date.now()
    while ((await projectOf(realB)) && Date.now() - t1 < 5000) await page.waitForTimeout(100)
    assert.equal(await projectOf(realB), null)
    // Etkin proje: "Projeyi listeden kaldır" doğru projeyi sorar; Vazgeç hiçbir şey silmez
    const activeName = (await page.locator('header').innerText()).split('\n')[0]!.trim()
    await page.getByTestId('project-switcher').click()
    await page.getByTestId('project-remove-active').click()
    await dialog.waitFor()
    assert.match(await dialog.innerText(), new RegExp(activeName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')))
    await dialog.getByRole('button', { name: 'Vazgeç' }).click()
    await dialog.waitFor({ state: 'detached' })
    assert.ok(await page.evaluate(async (n) => {
      const list = await window.codepartner.invoke('projects:list')
      return list.ok && list.data.some((p) => p.name === n)
    }, activeName), 'Vazgeç projeyi silmemeli')
    // Diğer projeler etkilenmez
    assert.ok(await page.evaluate(async () => {
      const list = await window.codepartner.invoke('projects:list')
      return list.ok && list.data.some((p) => p.name === 'demo-proje')
    }))
  })
  await third.app.close().catch(() => {})
  app = null

  await step('Veritabanında API anahtarı düz metin olarak bulunmaz (DPAPI şifreli) — kabul testi 11', async () => {
    const fs = await import('node:fs')
    const { DatabaseSync } = await import('node:sqlite')
    const d = new DatabaseSync(path.join(userData, 'codepartner.db'), { readOnly: true })
    const row = d.prepare("SELECT cipher FROM secrets WHERE name = 'provider:openrouter'").get() as { cipher: string } | undefined
    d.close()
    assert.ok(row, 'şifreli anahtar kaydı bulunamadı')
    assert.equal(row.cipher.includes(OR_KEY), false)
    assert.equal(Buffer.from(row.cipher, 'base64').includes(Buffer.from('SECRET')), false)
    for (const f of fs.readdirSync(userData)) {
      const full = path.join(userData, f)
      if (fs.statSync(full).isFile()) assert.equal(fs.readFileSync(full).includes(Buffer.from(OR_KEY)), false, `${f} içinde düz metin anahtar var`)
    }
  })
} catch {
  if (page!) await page.screenshot({ path: path.join(shots, 'failure.png') }).catch(() => {})
} finally {
  await app?.close().catch(() => {})
  await mock.close()
  web.close()
  try {
    rmSync(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 })
  } catch {
    console.log(`(geçici klasör silinemedi: ${work})`)
  }
  const failed = results.filter((r) => !r[1])
  console.log(`\n${results.length - failed.length}/${results.length} adım başarılı`)
  if (failed.length) process.exitCode = 1
}
