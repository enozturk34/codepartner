// Windows Gezgini entegrasyonu: klasöre (ve klasör içi boş alana) sağ tıklayınca "CodePartner ile aç".
// - Kayıt yalnızca geçerli kullanıcıya (HKCU\Software\Classes) yazılır; yönetici izni gerekmez, ayarla kaldırılır.
// - Komut: "<exe>" [uygulama yolu (geliştirme)] --open-folder "<klasör>". Klasör uygulamada yine validateProjectRoot ile doğrulanır.
// - Uygulama zaten açıksa tek örnek kilidi ikinci başlatmayı mevcut pencereye yönlendirir (second-instance).
import { execFile } from 'node:child_process'

export const OPEN_FOLDER_FLAG = '--open-folder'
export const MENU_LABEL = 'CodePartner ile aç'

/** Varsayılan kayıt kökleri (testler başka kök verir) */
export const DEFAULT_MENU_KEYS = ['HKCU\\Software\\Classes\\Directory\\shell\\CodePartner', 'HKCU\\Software\\Classes\\Directory\\Background\\shell\\CodePartner'] as const

/** Komut satırından açılacak klasör (yoksa null). Yalnızca açık bayrakla; rastgele konumsal argüman kabul edilmez. */
export function folderFromArgv(argv: readonly string[]): string | null {
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!
    if (a === OPEN_FOLDER_FLAG) {
      const v = argv[i + 1]
      return v && !v.startsWith('--') ? stripQuotes(v) : null
    }
    if (a.startsWith(`${OPEN_FOLDER_FLAG}=`)) return stripQuotes(a.slice(OPEN_FOLDER_FLAG.length + 1)) || null
  }
  return null
}

function stripQuotes(s: string): string {
  // Gezgin "%V" bazen sona ters bölü ekler (ör. "C:\proje\"): tırnak ve sondaki ayırıcı temizlenir (sürücü kökü hariç)
  let v = s.trim().replace(/^"+|"+$/g, '')
  if (v.length > 3) v = v.replace(/[\\/]+$/, '')
  return v
}

/**
 * Sağ tık komutu. Paketlenmiş uygulamada exe doğrudan; geliştirmede (npm start) Electron + uygulama klasörü.
 * %V: Gezgin'in verdiği klasör yolu (klasörün kendisi ya da içinde boş alana sağ tıklanan klasör).
 */
export function contextMenuCommand(o: { execPath: string; appPath: string | null }): string {
  const app = o.appPath ? ` "${o.appPath}"` : ''
  // Anahtar=değer tek parça: Chromium ikinci örneğin argümanlarını yeniden sıraladığında değer anahtardan ayrılmaz
  return `"${o.execPath}"${app} ${OPEN_FOLDER_FLAG}="%V"`
}

export type RegExec = (args: string[]) => Promise<string>

export const regExec: RegExec = (args) =>
  new Promise((resolve, reject) => {
    execFile('reg.exe', args, { windowsHide: true, timeout: 10_000 }, (err, stdout, stderr) => (err ? reject(new Error(String(stderr || err.message).trim())) : resolve(String(stdout))))
  })

/**
 * Kayıt değeri okuma (UTF-8). reg.exe çıktısı konsol kod sayfasında (Türkçe OEM) gelir ve "ç, ş, ö" gibi
 * karakterler bozulur; bu yüzden okuma PowerShell ile UTF-8 çıktıyla yapılır. Değer yoksa null.
 */
export type RegRead = (key: string, name: string) => Promise<string | null>

export const regRead: RegRead = (key, name) =>
  new Promise((resolve) => {
    const ps = `Registry::${key.replace(/^HKCU\\/, 'HKEY_CURRENT_USER\\')}`.replace(/'/g, "''")
    const script = `[Console]::OutputEncoding=[Text.Encoding]::UTF8; $k = Get-Item -LiteralPath '${ps}' -ErrorAction SilentlyContinue; if ($k) { $v = $k.GetValue('${name.replace(/'/g, "''")}'); if ($null -ne $v) { [Console]::Out.Write([string]$v) } }`
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { windowsHide: true, timeout: 10_000, encoding: 'utf8' }, (err, stdout) => resolve(err || !stdout ? null : String(stdout)))
  })

export interface ContextMenuStatus {
  supported: boolean
  enabled: boolean
  /** Kayıtlı komut bu kurulumu mu gösteriyor (taşınmış/başka sürüm değilse true) */
  current: boolean
  command: string | null
}

export async function contextMenuStatus(command: string, o: { read?: RegRead; keys?: readonly string[]; platform?: NodeJS.Platform } = {}): Promise<ContextMenuStatus> {
  if ((o.platform ?? process.platform) !== 'win32') return { supported: false, enabled: false, current: false, command: null }
  const read = o.read ?? regRead
  const keys = o.keys ?? DEFAULT_MENU_KEYS
  const found: string[] = []
  for (const k of keys) {
    const v = await read(`${k}\\command`, '')
    if (v) found.push(v)
  }
  return { supported: true, enabled: found.length === keys.length, current: found.length === keys.length && found.every((v) => v === command), command: found[0] ?? null }
}

/** Menü girdisini ekler (ya da günceller) / kaldırır */
export async function setContextMenu(enable: boolean, command: string, icon: string | null, o: { exec?: RegExec; keys?: readonly string[] } = {}): Promise<void> {
  const exec = o.exec ?? regExec
  const keys = o.keys ?? DEFAULT_MENU_KEYS
  for (const k of keys) {
    if (!enable) {
      await exec(['delete', k, '/f']).catch(() => {})
      continue
    }
    await exec(['add', k, '/ve', '/d', MENU_LABEL, '/f'])
    if (icon) await exec(['add', k, '/v', 'Icon', '/d', icon, '/f'])
    await exec(['add', `${k}\\command`, '/ve', '/d', command, '/f'])
  }
}
