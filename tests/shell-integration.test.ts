// Gezgin "CodePartner ile aç": argüman ayrıştırma, komut, kayıt (gerçek reg.exe, yalnızca test için ayrılmış HKCU anahtarı).
import { describe, it, expect, afterAll } from 'vitest'
import { execFileSync } from 'node:child_process'
import { contextMenuCommand, contextMenuStatus, folderFromArgv, regRead, setContextMenu, MENU_LABEL, OPEN_FOLDER_FLAG } from '../src/main/shell-integration'

const TEST_ROOT = 'HKCU\\Software\\CodePartnerTest'
const KEYS = [`${TEST_ROOT}\\Directory\\shell\\CodePartner`, `${TEST_ROOT}\\Directory\\Background\\shell\\CodePartner`]

afterAll(() => {
  if (process.platform === 'win32') {
    try {
      execFileSync('reg.exe', ['delete', TEST_ROOT, '/f'], { stdio: 'ignore', windowsHide: true })
    } catch {
      /* yoksa */
    }
  }
})

describe('CodePartner ile aç — argüman', () => {
  it('yalnızca açık --open-folder bayrağı; tırnak ve Gezgin\'in sona eklediği ters bölü temizlenir', () => {
    expect(folderFromArgv(['C:\\app\\CodePartner.exe', OPEN_FOLDER_FLAG, 'C:\\Users\\ad\\Desktop\\Yeni klasör'])).toBe('C:\\Users\\ad\\Desktop\\Yeni klasör')
    expect(folderFromArgv(['electron.exe', 'C:\\proje', OPEN_FOLDER_FLAG, '"D:\\iş\\"'])).toBe('D:\\iş')
    expect(folderFromArgv(['x.exe', `${OPEN_FOLDER_FLAG}=E:\\a b`])).toBe('E:\\a b')
    // Sürücü kökü ayırıcısı korunur (proje olarak açılması ayrıca validateProjectRoot ile reddedilir)
    expect(folderFromArgv(['x.exe', OPEN_FOLDER_FLAG, 'C:\\'])).toBe('C:\\')
    // Konumsal argüman ya da değer yoksa açılmaz
    expect(folderFromArgv(['x.exe', 'C:\\proje'])).toBeNull()
    expect(folderFromArgv(['x.exe', OPEN_FOLDER_FLAG])).toBeNull()
    expect(folderFromArgv(['x.exe', OPEN_FOLDER_FLAG, '--inspect'])).toBeNull()
  })

  it('komut: paketlenmiş uygulamada exe, geliştirmede Electron + uygulama klasörü; klasör %V ile', () => {
    expect(contextMenuCommand({ execPath: 'C:\\Program Files\\CodePartner\\CodePartner.exe', appPath: null })).toBe('"C:\\Program Files\\CodePartner\\CodePartner.exe" --open-folder="%V"')
    expect(contextMenuCommand({ execPath: 'C:\\d\\electron.exe', appPath: 'C:\\d\\codepartner' })).toBe('"C:\\d\\electron.exe" "C:\\d\\codepartner" --open-folder="%V"')
  })
})

describe.skipIf(process.platform !== 'win32')('CodePartner ile aç — kayıt (gerçek reg.exe, test anahtarı)', () => {
  const cmd = contextMenuCommand({ execPath: 'C:\\Program Files\\CodePartner\\CodePartner.exe', appPath: null })

  it('ekle → durum etkin ve bu kurulumu gösteriyor; tırnaklı komut birebir saklanır; kaldır → kapalı', async () => {
    expect(await contextMenuStatus(cmd, { keys: KEYS })).toMatchObject({ supported: true, enabled: false, current: false })
    await setContextMenu(true, cmd, '"C:\\Program Files\\CodePartner\\CodePartner.exe",0', { keys: KEYS })
    const st = await contextMenuStatus(cmd, { keys: KEYS })
    expect(st).toEqual({ supported: true, enabled: true, current: true, command: cmd })
    // Etiket (Türkçe karakter bozulmadan) ve simge
    expect(await regRead(KEYS[0]!, '')).toBe(MENU_LABEL)
    expect(await regRead(KEYS[1]!, 'Icon')).toBe('"C:\\Program Files\\CodePartner\\CodePartner.exe",0')
    // Türkçe karakterli yol birebir korunur (durum karşılaştırması bozulmaz)
    const tr = contextMenuCommand({ execPath: 'C:\\Users\\öztürk\\Masaüstü\\CodePartner.exe', appPath: null })
    await setContextMenu(true, tr, null, { keys: KEYS })
    expect(await contextMenuStatus(tr, { keys: KEYS })).toMatchObject({ enabled: true, current: true, command: tr })
    await setContextMenu(true, cmd, null, { keys: KEYS })
    // Başka bir kurulum (taşınmış exe) için kayıtlıysa "current" false
    expect((await contextMenuStatus(contextMenuCommand({ execPath: 'D:\\baska\\CodePartner.exe', appPath: null }), { keys: KEYS })).current).toBe(false)
    await setContextMenu(false, cmd, null, { keys: KEYS })
    expect(await contextMenuStatus(cmd, { keys: KEYS })).toMatchObject({ enabled: false, current: false })
  })

  it('platform Windows değilse desteklenmez (kayda dokunulmaz)', async () => {
    let called = 0
    expect(await contextMenuStatus(cmd, { platform: 'linux', read: async () => (called++, '') })).toEqual({ supported: false, enabled: false, current: false, command: null })
    expect(called).toBe(0)
  })
})
