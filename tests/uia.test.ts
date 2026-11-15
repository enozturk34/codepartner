// Windows UI Automation host testleri — kontrollü test uygulaması üzerinde (kabul testi 13).
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { inflateSync } from 'node:zlib'
import { UiaHost, UiaError } from '../src/main/computer/uia-host'
import { startTestApp, type TestApp } from './fixtures/test-app.mts'

interface Win {
  handle: number
  title: string
  process: string
}
interface Found {
  ref: string
  name: string
  type: string
  password: boolean
  value?: string
}

// Her test ayrı bir PowerShell/UIA sürecine birkaç sıralı çağrı yapar; paralel Edge/MCP testleri yanında
// Vitest'in varsayılan 5 sn bütçesi yetmeyebiliyor (beklentiler değişmedi, yalnızca süre bütçesi açık)
describe.runIf(process.platform === 'win32')('UIA host', { timeout: 30_000 }, () => {
  const host = new UiaHost()
  let app: TestApp
  let win: Win

  beforeAll(async () => {
    app = await startTestApp('uia')
    const wins = await host.call<Win[]>('list_windows')
    win = wins.find((w) => w.title === app.title)!
  }, 60_000)
  afterAll(() => {
    app?.stop()
    host.dispose()
  })

  it('pencereleri listeler ve test uygulamasını bulur', () => {
    expect(win).toBeTruthy()
    expect(win.process).toBe('powershell')
  })

  it('erişilebilirlik ağacını referanslarla döker', async () => {
    const r = await host.call<{ tree: string }>('inspect', { handle: win.handle, depth: 4 })
    expect(r.tree).toMatch(/\[e\d+\] Edit "Ad alanı"/)
    expect(r.tree).toMatch(/Button "Kaydet"/)
    expect(r.tree).toContain('[parola alanı]')
  })

  it('UIA desenleriyle değer yazar ve düğmeye basar (koordinat kullanmadan)', async () => {
    const [field] = await host.call<Found[]>('find', { handle: win.handle, name: 'Ad alanı' })
    expect(field!.type).toBe('Edit')
    await host.call('set_value', { ref: field!.ref, text: 'Merhaba UIA ğüş' })
    const [btn] = await host.call<Found[]>('find', { handle: win.handle, name: 'Kaydet', controlType: 'Button' })
    const inv = await host.call<{ action: string }>('invoke', { ref: btn!.ref })
    expect(inv.action).toBe('Invoke')
    await new Promise((r) => setTimeout(r, 300))
    expect(app.saved).toContain('Merhaba UIA ğüş')
    const [status] = await host.call<Found[]>('find', { handle: win.handle, automationId: 'durum' })
    expect((await host.call<{ name: string }>('describe', { ref: status!.ref })).name).toBe('Durum')
  })

  it('parola alanına yazmayı reddeder', async () => {
    const [pass] = await host.call<Found[]>('find', { handle: win.handle, name: 'Parola' })
    expect(pass!.password).toBe(true)
    await expect(host.call('set_value', { ref: pass!.ref, text: 'gizli' })).rejects.toMatchObject({ code: 'PASSWORD_FIELD' })
    const t = await host.call<{ password: boolean; process: string }>('target', { ref: pass!.ref })
    expect(t).toMatchObject({ password: true, process: 'powershell' })
  })

  it('pencere ekran görüntüsü alır (PNG)', async () => {
    const s = await host.call<{ png: string; width: number }>('screenshot', { handle: win.handle })
    expect(s.width).toBeGreaterThan(100)
    expect(Buffer.from(s.png, 'base64').subarray(1, 4).toString()).toBe('PNG')
  })

  it('ekran görüntüsü pencere içeriğini taşır (boş/siyah değil; görünmeyen masaüstünde de)', async () => {
    // PrintWindow pencereyi kendi içeriğinden çizer; CopyFromScreen görünmeyen masaüstünde hata verir veya siyah döner
    const s = await host.call<{ png: string; width: number; height: number }>('screenshot', { handle: win.handle })
    const png = Buffer.from(s.png, 'base64')
    // IDAT parçalarını birleştir, aç; ham satır verisindeki farklı bayt değerleri sayılır (düz renk/siyah ≈ birkaç değer)
    const idat: Buffer[] = []
    for (let o = 8; o < png.length; ) {
      const len = png.readUInt32BE(o)
      if (png.toString('latin1', o + 4, o + 8) === 'IDAT') idat.push(png.subarray(o + 8, o + 8 + len))
      o += 12 + len
    }
    const raw = inflateSync(Buffer.concat(idat))
    expect(new Set(raw).size).toBeGreaterThan(30)
    expect(s.height).toBeGreaterThan(100)
  })

  it('geçersiz referansta anlaşılır hata', async () => {
    const err = await host.call('invoke', { ref: 'e999999' }).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(UiaError)
    expect((err as UiaError).code).toBe('STALE_REF')
  })
})
