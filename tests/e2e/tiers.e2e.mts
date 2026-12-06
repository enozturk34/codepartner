// 1.0.13 uçtan uca: Intelligent modda Claude dışı (yerel) modelle akıllı model seçimi.
// Çalıştırma: npm run build && npm run isolated -- node tests/e2e/tiers.e2e.mts
// Sahte Ollama: büyük (32B, güçlü) ve küçük (4B, hafif) iki yerel model. Ücretli/bulut model kullanılmaz.
import { _electron as electron, type Page } from 'playwright'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'

const root = path.resolve(import.meta.dirname, '../..')
const work = mkdtempSync(path.join(os.tmpdir(), 'cp-tiers-'))
const projectDir = path.join(work, 'tasarim-proje')
const shots = path.join(root, 'tests', 'e2e', 'screenshots')
mkdirSync(path.join(projectDir, '.codepartner', 'skills', 'ui-tasarim'), { recursive: true })
mkdirSync(shots, { recursive: true })
writeFileSync(path.join(projectDir, 'README.md'), '# Tasarım projesi')
writeFileSync(
  path.join(projectDir, '.codepartner', 'skills', 'ui-tasarim', 'SKILL.md'),
  '---\nname: ui-tasarim\ndescription: Web arayüzü ve tema tasarımı kuralları (tipografi, renk, layout)\n---\n# UI tasarım kuralları\n'
)

const BIG = 'buyuk-model:32b'
const SMALL = 'kucuk-model:4b'

// ---- Sahte Ollama ----
type Msg = { role: string; content: unknown }
type Chat = { model: string; system: string; user: string; kind: 'classify' | 'plan' | 'agent' | 'other' }
const chats: Chat[] = []
const text = (c: unknown): string => (typeof c === 'string' ? c : Array.isArray(c) ? c.map((p) => (p as { text?: string }).text ?? '').join('') : '')
function answer(c: Chat): string {
  if (c.kind === 'classify') {
    return /tema|tasarla/.test(c.user) ? '{"category":"design","difficulty":"hard"}' : '{"category":"question","difficulty":"simple"}'
  }
  if (c.kind === 'plan') return JSON.stringify({ analysis: { taskType: 'research', complexity: 'simple', requiredCapabilities: [], expectedOutput: 'Yanıt', privacy: 'local_only' }, mode: 'direct', tasks: [] })
  if (/YUKSELTME-SENARYOSU/.test(c.user) && c.model === SMALL) return 'Özet: Bu görevi tamamlayamadım.'
  return `YANIT-${c.model}`
}
const mock = await new Promise<{ url: string; close(): void }>((resolve) => {
  const srv = http.createServer(async (req, res) => {
    let raw = ''
    for await (const ch of req) raw += ch
    const body = raw ? (JSON.parse(raw) as Record<string, unknown>) : {}
    const json = (s: number, o: unknown): void => {
      res.writeHead(s, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify(o))
    }
    const model = (n: string, size: string) => ({ name: n, model: n, size: 3_000_000_000, details: { family: n.split('-')[0], parameter_size: size, quantization_level: 'Q4_K_M' } })
    switch (req.url) {
      case '/api/version':
        return json(200, { version: '0.99.0' })
      case '/api/tags':
        return json(200, { models: [model(BIG, '32B'), model(SMALL, '4B')] })
      case '/api/ps':
        return json(200, { models: [] })
      case '/api/show':
        return json(200, { capabilities: ['completion', 'tools'], model_info: { 'x.context_length': 131072 } })
      case '/api/generate':
        return json(200, { model: body.model, done: true })
      case '/api/chat':
      case '/v1/chat/completions': {
        const msgs = (body.messages as Msg[]) ?? []
        const system = text(msgs.find((m) => m.role === 'system')?.content)
        const user = text([...msgs].reverse().find((m) => m.role === 'user')?.content)
        const kind: Chat['kind'] = system.startsWith('You classify') ? 'classify' : system.includes('MERKEZİ ORCHESTRATOR') ? 'plan' : system.includes('otonom bir yazılım geliştirme ajanısın') ? 'agent' : 'other'
        const c: Chat = { model: String(body.model), system, user, kind }
        chats.push(c)
        const out = answer(c)
        if (req.url === '/api/chat') {
          // Ollama yerel uç noktası (NDJSON)
          res.writeHead(200, { 'Content-Type': 'application/x-ndjson' })
          res.write(JSON.stringify({ message: { role: 'assistant', content: out }, done: false }) + '\n')
          res.write(JSON.stringify({ message: { role: 'assistant', content: '' }, done: true, done_reason: 'stop', prompt_eval_count: 10, eval_count: 5 }) + '\n')
          return res.end()
        }
        res.writeHead(200, { 'Content-Type': 'text/event-stream' })
        res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: out } }] })}\n\n`)
        res.write(`data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }] })}\n\n`)
        res.write(`data: ${JSON.stringify({ choices: [], usage: { prompt_tokens: 10, completion_tokens: 5 } })}\n\n`)
        res.write('data: [DONE]\n\n')
        return res.end()
      }
      default:
        return json(404, { error: 'not found' })
    }
  })
  srv.listen(0, '127.0.0.1', () => resolve({ url: `http://127.0.0.1:${(srv.address() as AddressInfo).port}`, close: () => srv.close() }))
})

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

const agentChats = (from: number): Chat[] => chats.slice(from).filter((c) => c.kind === 'agent')
async function send(page: Page, msg: string): Promise<void> {
  const box = page.getByPlaceholder(/CodePartner'a bir görev verin/)
  await box.fill(msg)
  await box.press('Enter')
}
const invoke = (page: Page, ch: string, a?: unknown) => page.evaluate(([c, x]) => (window.codepartner.invoke as (c: string, x?: unknown) => Promise<unknown>)(c, x), [ch, a] as const)

const app = await electron.launch({
  args: [path.join(root, 'out/main/index.js')],
  cwd: root,
  env: { ...process.env, CODEPARTNER_USER_DATA: path.join(work, 'userdata'), ELECTRON_RENDERER_URL: '', CODEPARTNER_DISABLE_NOTIFICATIONS: '1', CODEPARTNER_GENERAL_DIR: path.join(work, 'Genel'), OLLAMA_MODELS: path.join(work, 'ollama-bos') }
})
let failed = false
try {
  const page = await app.firstWindow()
  await page.waitForLoadState('domcontentloaded')
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().forEach((w) => w.webContents.setAudioMuted(true)))

  await step('Hazırlık: proje, sahte Ollama, varsayılan model büyük model, Intelligent mod', async () => {
    await app.evaluate(({ dialog }, dir) => {
      dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [dir] })) as typeof dialog.showOpenDialog
    }, projectDir)
    await page.getByRole('button', { name: 'Proje klasörü aç' }).first().click()
    await page.getByText('tasarim-proje').first().waitFor()
    const r = await invoke(page, 'settings:update', { providers: { ollama: { baseUrl: mock.url } } })
    assert.ok((r as { ok: boolean }).ok, JSON.stringify(r))
    await page.getByRole('button', { name: 'Ayarlar', exact: true }).click()
    await page.getByRole('button', { name: 'Yerel modeller' }).click()
    await page.getByRole('button', { name: 'Yenile', exact: true }).click()
    await page.getByText(BIG).first().waitFor({ timeout: 15000 })
    await page.getByText(SMALL).first().waitFor()
    const def = await invoke(page, 'settings:update', { defaultModel: { providerId: 'ollama', modelId: BIG } })
    assert.ok((def as { ok: boolean }).ok, JSON.stringify(def))
    await page.getByRole('button', { name: 'Sohbete dön' }).click()
    await page.getByTestId('opmode-switcher').click()
    await page.getByTestId('opmode-intelligent').click()
    await page.locator('[data-testid="opmode-switcher"][data-mode="intelligent"]').waitFor({ timeout: 10000 })
  })

  await step('Basit soru küçük modele gider; yanıtın altında model adı, gerekçe ve "büyük model ile tekrar dene" görünür', async () => {
    const from = chats.length
    await send(page, 'Bu proje ne işe yarıyor, bana kısaca anlatır mısın lütfen?')
    await page.getByText(`YANIT-${SMALL}`).first().waitFor({ timeout: 30000 })
    const agents = agentChats(from)
    assert.equal(agents.at(-1)?.model, SMALL, `ajan isteği küçük modelle: ${agents.map((a) => a.model).join(',')}`)
    assert.ok(chats.slice(from).some((c) => c.kind === 'classify' && c.model === SMALL), 'belirsiz iş küçük modelle sınıflandırıldı')
    const info = page.getByTestId('tier-info').last()
    await info.waitFor({ timeout: 10000 })
    assert.equal((await info.textContent())?.trim(), SMALL)
    const title = await info.getAttribute('title')
    assert.ok(title?.includes(SMALL) && title.includes(BIG), `gerekçe: ${title}`)
    const retry = page.getByTestId('tier-retry')
    await retry.waitFor({ timeout: 10000 })
    assert.match((await retry.textContent()) ?? '', new RegExp(`${BIG.replace(/[.:]/g, '\\$&')} ile tekrar dene`))
    await page.screenshot({ path: path.join(shots, 'tiers-01-small.png') })
  })

  await step('"Tekrar dene" büyük modelle yeniden yapar ve bu iş türü için öğrenilir', async () => {
    const from = chats.length
    await page.getByTestId('tier-retry').click()
    await page.getByText(`YANIT-${BIG}`).first().waitFor({ timeout: 30000 })
    assert.equal(agentChats(from).at(-1)?.model, BIG)
    const s = (await invoke(page, 'settings:get')) as { ok: boolean; data: { routing: { claudeTiers: { learned: Record<string, string> } } } }
    const learned = Object.entries(s.data.routing.claudeTiers.learned)
    assert.equal(learned.length, 1, JSON.stringify(learned))
    assert.match(learned[0]![0], /:question$/)
    assert.equal(learned[0]![1], 'sonnet')
    assert.equal(await page.getByTestId('tier-retry').count(), 0, 'büyük modelin yanıtında tekrar dene yok')
  })

  await step('Ayarlar: "Intelligent modda model seçimi" bölümü, öğrenilenler listesi ve "Tümünü unut"', async () => {
    await page.getByRole('button', { name: 'Ayarlar', exact: true }).click()
    await page.getByRole('button', { name: 'Uzman model seçimi', exact: true }).click()
    await page.getByText('Intelligent modda model seçimi').waitFor({ timeout: 10000 })
    await page.getByTestId('tier-min-design').waitFor()
    // Öğrenilen kayıt: proje adı · iş türü, altında en düşük seviye
    await page.getByText('tasarim-proje · Soru/özet').waitFor({ timeout: 10000 })
    await page.locator('p, div, span').filter({ hasText: /^En az Sonnet \/ standart$/ }).first().waitFor()
    await page.screenshot({ path: path.join(shots, 'tiers-02-settings.png'), fullPage: true })
    await page.getByTestId('tiers-reset-all').click()
    await page.getByText('Henüz öğrenilen bir şey yok.').waitFor({ timeout: 10000 })
    await page.getByRole('button', { name: 'Sohbete dön' }).click()
  })

  await step('Küçük model işi tamamlayamazsa kendiliğinden büyük modelle yeniden denenir ve öğrenilir', async () => {
    const from = chats.length
    await send(page, 'YUKSELTME-SENARYOSU: README dosyasının içeriğini bana kısaca özetler misin?')
    await page.getByText(`YANIT-${BIG}`).nth(1).waitFor({ timeout: 40000 })
    const models = agentChats(from).map((a) => a.model)
    assert.deepEqual([models[0], models.at(-1)], [SMALL, BIG], models.join(','))
    const s = (await invoke(page, 'settings:get')) as { data: { routing: { claudeTiers: { learned: Record<string, string> } } } }
    assert.deepEqual(Object.values(s.data.routing.claudeTiers.learned), ['sonnet'])
  })

  await step('Tasarım işi doğrudan seçilen büyük modele gider; ajana tasarım skill kuralı ve proje skill\'i verilir', async () => {
    const from = chats.length
    await send(page, 'Kurumsal web sitesi için koyu renkli bir tema tasarla')
    await page.getByText(`YANIT-${BIG}`).nth(2).waitFor({ timeout: 30000 })
    const a = agentChats(from)
    assert.equal(a.at(-1)?.model, BIG)
    assert.ok(!chats.slice(from).some((c) => c.kind === 'classify'), 'güçlü sinyalde sınıflandırıcı çağrılmaz')
    assert.match(a.at(-1)!.system, /tasarım skill'i varsa/)
    assert.match(a.at(-1)!.system, /ui-tasarim/)
    await page.screenshot({ path: path.join(shots, 'tiers-03-design.png') })
  })
} catch {
  failed = true
  console.log('İSTEKLER:', JSON.stringify(chats.map((c) => ({ model: c.model, kind: c.kind, sys: c.system.slice(0, 60), user: c.user.slice(0, 60) })), null, 1))
  const pg = app.windows()[0]
  if (pg) {
    await pg.screenshot({ path: path.join(shots, 'tiers-hata.png') }).catch(() => {})
    const all = await pg.evaluate(() => document.body.innerText).catch(() => '')
    const i = all.indexOf('Intelligent modda model seçimi')
    console.log('SAYFA:', (i >= 0 ? all.slice(i, i + 1500) : all.slice(0, 1500)))
  }
} finally {
  await app.close().catch(() => {})
  mock.close()
  rmSync(work, { recursive: true, force: true })
}
const ok = results.filter((r) => r[1]).length
console.log(`\n${ok}/${results.length} adım başarılı`)
process.exit(failed ? 1 : 0)
