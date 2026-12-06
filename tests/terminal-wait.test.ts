import { describe, expect, it } from 'vitest'
import net from 'node:net'
import { waitReady, NONINTERACTIVE_ENV } from '../src/main/tools/terminal-tools'

// Sahte terminal: çıktı zamanla büyür, istenirse kapanır
function fakePty(chunks: Array<[number, string]>, exitAt?: number) {
  const t0 = Date.now()
  return {
    read: () => {
      const el = Date.now() - t0
      return { text: chunks.filter(([at]) => at <= el).map(([, s]) => s).join(''), next: 0, dropped: 0, exitCode: exitAt !== undefined && el >= exitAt ? 1 : null }
    }
  }
}
const ctx = (ptys: unknown) => ({ ptys, signal: new AbortController().signal }) as never

describe('arka plan süreç: hazır olmayı bekleme', () => {
  it('çıktıda beklenen metin görülünce hazır döner (renk kodları yok sayılır)', async () => {
    const r = await waitReady(ctx(fakePty([[0, 'vite başlıyor\n'], [120, '\u001b[32m  ➜  Local:\u001b[0m http://localhost:5173/\n']])), 'x', { pattern: 'Local:|ready in', timeoutMs: 3000, pollMs: 20 })
    expect(r.ready).toBe(true)
    expect(r.ms).toBeGreaterThanOrEqual(100)
  })

  it('port açılınca hazır döner', async () => {
    const srv = net.createServer().listen(0, '127.0.0.1')
    await new Promise((r) => srv.once('listening', r))
    const port = (srv.address() as net.AddressInfo).port
    const r = await waitReady(ctx(fakePty([])), 'x', { port, timeoutMs: 3000, pollMs: 20 })
    srv.close()
    expect(r).toMatchObject({ ready: true, reason: `port ${port} açık` })
  })

  it('süreç hazır olmadan kapanırsa ya da süre dolarsa hazır sayılmaz', async () => {
    const exited = await waitReady(ctx(fakePty([[0, 'Error: EADDRINUSE\n']], 50)), 'x', { pattern: 'Local:', timeoutMs: 3000, pollMs: 20 })
    expect(exited).toMatchObject({ ready: false, exited: true, exitCode: 1 })
    const late = await waitReady(ctx(fakePty([])), 'x', { pattern: 'Local:', timeoutMs: 150, pollMs: 20 })
    expect(late).toMatchObject({ ready: false, exited: false })
  })

  it('komutun terminaldeki yansıması (satır kaydırmalı olsa da) hazır sayılmaz; gerçek çıktı sayılır', async () => {
    const cmd = `node -e "setTimeout(()=>console.log('CP-READY'),500)"`
    const wrapped = cmd.slice(0, 20) + '\r\n' + cmd.slice(20) + '\r\n'
    const early = await waitReady(ctx(fakePty([[0, `PS C:\\p> ${wrapped}`]])), 'x', { pattern: 'CP-READY', timeoutMs: 150, pollMs: 20, echo: cmd })
    expect(early.ready).toBe(false)
    const real = await waitReady(ctx(fakePty([[0, `PS C:\\p> ${wrapped}`], [60, 'CP-READY\r\n']])), 'x', { pattern: 'CP-READY', timeoutMs: 2000, pollMs: 20, echo: cmd })
    expect(real.ready).toBe(true)
  })

  it('geçersiz regex düz metin olarak aranır', async () => {
    const r = await waitReady(ctx(fakePty([[0, 'listening on (port 3000\n']])), 'x', { pattern: '(port 3000', timeoutMs: 1000, pollMs: 20 })
    expect(r.ready).toBe(true)
  })

  it('tek seferlik komut ortamı CI kipinde ve Playwright rapor sunucusu kapalı', () => {
    const env = Object.fromEntries(NONINTERACTIVE_ENV)
    expect(env).toMatchObject({ CI: '1', PLAYWRIGHT_HTML_OPEN: 'never', PW_TEST_HTML_REPORT_OPEN: 'never' })
  })
})
