// WSL yardımcı modülü: WSL tespiti, dağıtım listesi, yol çevirimi ve çalışma ortamı seçimi.
import { execFile } from 'node:child_process'

export interface WslDistro {
  name: string
  default: boolean
  version: number
  state: string
}

export interface WslInfo {
  available: boolean
  version: number | null
  defaultDistro: string | null
  distros: WslDistro[]
}

// ---------- Çalışma ortamı (Windows / WSL) ----------
// SettingsService her değişiklikte günceller; terminal ve ajan araçları buradan okur.
export interface WslConfig {
  enabled: boolean
  /** Boş = WSL'nin varsayılan dağıtımı */
  distro: string
}

let config: WslConfig = { enabled: false, distro: '' }

export function setWslConfig(c: { environment: 'windows' | 'wsl'; wslDistro: string }): void {
  config = { enabled: process.platform === 'win32' && c.environment === 'wsl', distro: c.wslDistro }
  // wsl.exe kendi hata/uyarı metinlerini varsayılan olarak UTF-16 yazar; komut çıktısıyla karışınca okunamaz hale gelir.
  // WSL_UTF8=1 ile wsl.exe de UTF-8 yazar (Linux programlarının çıktısı zaten UTF-8). Linux ortamına aktarılmaz.
  if (process.platform === 'win32' && !process.env.WSL_UTF8) process.env.WSL_UTF8 = '1'
}

/**
 * Etkileşimsiz `bash -lc` ~/.bashrc'yi yüklemez (çoğu .bashrc etkileşimsiz kabukta hemen döner): nvm ile kurulan node,
 * ~/.npm-global/bin altındaki claude gibi araçlar kullanıcının terminalinde görünüp ajanın komutlarında görünmez.
 * Bu ön ek kullanıcı araç klasörlerini PATH'e ekler ve varsa nvm'i sessizce yükler.
 */
// 1.0.14: her klasör PATH'te zaten olsa bile en öne taşınır; sondaki en öncelikli olur. Sıra: ~/bin < ~/.npm-global/bin < ~/.local/bin
// (resmi Claude Code kurucusu ~/.local/bin'e kurar; önceden eski npm kurulumu ~/.npm-global/bin öne geçiyordu)
export const WSL_PATH_PRELUDE =
  'for d in "$HOME/bin" "$HOME/.npm-global/bin" "$HOME/.local/bin"; do [ -d "$d" ] && { P=":$PATH:"; P="${P//:$d:/:}"; P="${P#:}"; P="${P%:}"; PATH="$d${P:+:$P}"; }; done; ' +
  'export NVM_DIR="${NVM_DIR:-$HOME/.nvm}"; [ -s "$NVM_DIR/nvm.sh" ] && . "$NVM_DIR/nvm.sh" >/dev/null 2>&1; export PATH; '

/** Kaydedilen dağıtım artık yoksa (silinmiş/yeniden adlandırılmış) varsayılan dağıtım kullanılır */
export function effectiveDistro(saved: string, info: Pick<WslInfo, 'distros'>): string {
  return !saved || info.distros.some((d) => d.name === saved) ? saved : ''
}

/**
 * Etkin çalışma ortamı. cwd verilirse dinamik: proje \wsl$ / \wsl.localhost yolundaysa ayardan bağımsız WSL (o dağıtım);
 * Windows'tan PowerShell, Linux symlink'lerini (pnpm node_modules) okuyamıyor ve model döngüye giriyordu.
 */
export function getWslConfig(cwd?: string | null): WslConfig {
  if (cwd && process.platform === 'win32' && UNC_WSL.test(cwd)) return { enabled: true, distro: cwd.match(UNC_WSL)?.[1] ?? config.distro }
  return config
}

// ---------- Tespit ----------
function decodeWslOutput(buf: Buffer): string {
  // wsl.exe çoğu sürümde UTF-16LE yazar (araya NUL baytları girer)
  const hasNul = buf.includes(0)
  return (hasNul ? buf.toString('utf16le') : buf.toString('utf8')).replace(/^\uFEFF/, '').replace(/\u0000/g, '')
}

function runWsl(args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile('wsl.exe', args, { windowsHide: true, timeout: 8000, encoding: 'buffer' }, (err, stdout) => {
      if (err) return reject(err)
      resolve(decodeWslOutput(stdout as unknown as Buffer))
    })
  })
}

let cached: { at: number; info: WslInfo } | null = null

/** WSL yüklü mü ve hangi dağıtımlar var. Sonuç 30 sn önbelleğe alınır (refresh ile atlanır). */
export async function detectWsl(refresh = false): Promise<WslInfo> {
  const none: WslInfo = { available: false, version: null, defaultDistro: null, distros: [] }
  if (process.platform !== 'win32') return none
  if (!refresh && cached && Date.now() - cached.at < 30_000) return cached.info
  let info = none
  try {
    const out = await runWsl(['-l', '-v']).catch(() => '')
    const distros: WslDistro[] = []
    for (const line of out.split(/\r?\n/)) {
      // "  * Ubuntu-22.04    Running         2" (başlık satırı sürüm sütunu sayı olmadığı için elenir)
      const m = line.match(/^\s*(\*)?\s*(\S+)\s+(\S+)\s+(\d+)\s*$/)
      if (!m) continue
      distros.push({ name: m[2] ?? '', default: !!m[1], version: parseInt(m[4] ?? '0', 10), state: m[3] ?? '' })
    }
    if (distros.length === 0) {
      // Eski wsl.exe sürümlerinde -v yoktur: yalnızca adları listele (wsl -l -q)
      const names = (await runWsl(['-l', '-q'])).split(/\r?\n/).map((s) => s.trim()).filter(Boolean)
      names.forEach((name, i) => distros.push({ name, default: i === 0, version: 0, state: '' }))
    }
    // docker-desktop gibi sistem dağıtımları kabuk için uygun değil
    const usable = distros.filter((d) => !/^docker-desktop/i.test(d.name))
    const def = usable.find((d) => d.default) ?? usable[0] ?? null
    info = {
      available: usable.length > 0,
      version: def?.version ?? null,
      defaultDistro: def?.name ?? null,
      distros: usable
    }
    // Kaydedilen dağıtım artık yoksa komutlar okunamaz hatayla düşmesin: varsayılan dağıtıma dönülür
    if (info.available) config = { ...config, distro: effectiveDistro(config.distro, info) }
  } catch {
    info = none
  }
  cached = { at: Date.now(), info }
  return info
}

// ---------- Yol çevirimi ----------
const UNC_WSL = /^[\\/]{2}wsl(?:\$|\.localhost)[\\/]([^\\/]+)(?:[\\/](.*))?$/i

/** Windows yolunu WSL yoluna çevirir: C:\Users\... → /mnt/c/Users/..., \\wsl$\Ubuntu\home\u → /home/u */
export function windowsToWslPath(winPath: string): string {
  if (!winPath) return winPath
  const unc = winPath.match(UNC_WSL)
  if (unc) return '/' + (unc[2] ?? '').replace(/\\/g, '/')
  const drive = winPath.match(/^([a-zA-Z]):(?:[\\/](.*))?$/)
  if (drive) return `/mnt/${(drive[1] ?? '').toLowerCase()}/${(drive[2] ?? '').replace(/\\/g, '/')}`.replace(/\/$/, '')
  return winPath.replace(/\\/g, '/')
}

/** WSL yolunu Windows yoluna çevirir: /mnt/c/Users/... → C:\Users\..., /home/u → \\wsl$\Distro\home\u */
export function wslToWindowsPath(wslPath: string, distro?: string | null): string {
  if (!wslPath) return wslPath
  const mnt = wslPath.match(/^\/mnt\/([a-zA-Z])(?:\/(.*))?$/)
  if (mnt) return `${(mnt[1] ?? '').toUpperCase()}:\\${(mnt[2] ?? '').replace(/\//g, '\\')}`
  if (distro && wslPath.startsWith('/')) return `\\\\wsl$\\${distro}\\${wslPath.slice(1).replace(/\//g, '\\')}`
  return wslPath
}

/** Windows'taki bir yol WSL'den (\\wsl$ ...) mı geliyor? */
export function isWslUncPath(p: string): boolean {
  return UNC_WSL.test(p)
}

/** \\wsl$\Dağıtım\... yolundaki dağıtım adı (UNC değilse null) */
export function distroOfUncPath(p: string): string | null {
  return p.match(UNC_WSL)?.[1] ?? null
}

/**
 * WSL (\\wsl$\X\...) deposu için Windows git'inin "dubious ownership" engelini aşan safe.directory değerleri.
 * Dosyalar Linux kullanıcısına ait olduğundan Windows git depoyu reddeder; değer yalnızca bu çağrıya komut satırından
 * (-c) verilir. Proje bir alt klasör olabileceğinden kökten dağıtım köküne kadar tüm üst dizinler eklenir.
 * Biçim git'in önerdiğiyle aynıdır: %(prefix)///wsl$/Ubuntu/home/u/proje
 */
export function wslSafeDirectories(p: string): string[] {
  const m = p.match(UNC_WSL)
  if (!m) return []
  const host = /^[\\/]{2}wsl\.localhost/i.test(p) ? 'wsl.localhost' : 'wsl$'
  const parts = (m[2] ?? '').split(/[\\/]+/).filter(Boolean)
  const out: string[] = []
  for (let i = parts.length; i >= 0; i--) {
    out.push(`%(prefix)///${host}/${m[1]}${i ? '/' + parts.slice(0, i).join('/') : ''}`)
  }
  return out
}

/** WSL seçiliyse ajan istemine eklenecek ortam notu (Windows ortamında boş) */
export function wslPromptNote(projectRoot: string | null): string {
  if (!config.enabled) return ''
  const where = projectRoot ? ` Proje Linux tarafında ${windowsToWslPath(projectRoot)} yolunda görünür.` : ''
  return `Çalışma ortamı WSL (Linux${config.distro ? `, ${config.distro}` : ''}): run_command ve terminal oturumları bash ile Linux tarafında çalışır; komutlarda Linux sözdizimi ve / yol ayracı kullan (PowerShell/CMD değil).${where}`
}

/** Dağıtımın Windows'taki kök yolu: \\wsl$\Ubuntu */
export function wslUncRoot(distro: string): string {
  return `\\\\wsl$\\${distro}`
}

/** Yol seçme penceresinin açılacağı yer: WSL seçiliyse dağıtımın ev dizini, değilse undefined */
export function wslPickerDefaultPath(): string | undefined {
  if (!config.enabled) return undefined
  const d = config.distro || cached?.info.defaultDistro
  return d ? `${wslUncRoot(d)}\\home` : undefined
}

// wslpath çıktıları (yol → yol). wslpath, /mnt öneki özelleştirilmiş kurulumlarda da doğru sonuç verir.
const wslpathCache = new Map<string, string>()

async function viaWslpath(flag: '-u' | '-w', input: string, distro?: string | null): Promise<string | null> {
  const key = `${flag}|${distro ?? ''}|${input}`
  const hit = wslpathCache.get(key)
  if (hit) return hit
  try {
    const out = (await runWsl([...(distro ? ['-d', distro] : []), '-e', 'wslpath', flag, input])).trim()
    if (!out || out.includes('\n')) return null
    if (wslpathCache.size > 500) wslpathCache.clear()
    wslpathCache.set(key, out)
    return out
  } catch {
    return null
  }
}

/** Windows yolu → WSL yolu. wslpath kullanılabiliyorsa onu, değilse saf çevirimi kullanır. */
export async function toWslPath(winPath: string, distro?: string | null): Promise<string> {
  if (process.platform !== 'win32' || !winPath) return windowsToWslPath(winPath)
  if (isWslUncPath(winPath)) return windowsToWslPath(winPath) // UNC için wslpath gerekmez (dağıtım yolu zaten Linux yolu)
  return (await viaWslpath('-u', winPath, distro)) ?? windowsToWslPath(winPath)
}

/** WSL yolu → Windows yolu. wslpath kullanılabiliyorsa onu, değilse saf çevirimi kullanır. */
export async function toWindowsPath(wslPath: string, distro?: string | null): Promise<string> {
  if (process.platform !== 'win32' || !wslPath) return wslToWindowsPath(wslPath, distro)
  return (await viaWslpath('-w', wslPath, distro)) ?? wslToWindowsPath(wslPath, distro)
}

/** Komut çalışmadan önce çağrılır: cwd için wslpath sonucunu önbelleğe alır (wslBaseArgs eşzamanlı kalır). */
export async function prepareWslCwd(cwd: string, distro?: string | null): Promise<void> {
  if (!cwd || isWslUncPath(cwd) || !/^[a-zA-Z]:/.test(cwd)) return
  await viaWslpath('-u', cwd, distro)
}

function cachedWslPath(winPath: string, distro?: string | null): string {
  if (!isWslUncPath(winPath)) {
    const hit = wslpathCache.get(`-u|${distro ?? ''}|${winPath}`)
    if (hit) return hit
  }
  return windowsToWslPath(winPath)
}

// ---------- Ağ: WSL → Windows ----------
/**
 * WSL içinden Windows'a ulaşılacak adres. Mirrored ağ modunda 127.0.0.1 Windows'u gösterir; varsayılan NAT modunda
 * Windows, WSL'nin varsayılan ağ geçidi adresindedir (vEthernet (WSL) bağdaştırıcısı). Belirlenemezse 127.0.0.1.
 */
export async function wslHostAddress(distro?: string | null): Promise<string> {
  try {
    const out = await runWsl([...(distro ? ['-d', distro] : []), '-e', 'sh', '-c', 'wslinfo --networking-mode 2>/dev/null; ip route show default 2>/dev/null'])
    if (/^mirrored\s*$/im.test(out)) return '127.0.0.1'
    return out.match(/default via (\d{1,3}(?:\.\d{1,3}){3})/)?.[1] ?? '127.0.0.1'
  } catch {
    return '127.0.0.1'
  }
}

/** WSL içinden host:port'a TCP bağlantısı kurulabiliyor mu (bash /dev/tcp ile; yalnızca sayısal adres/port kabul edilir) */
export async function wslCanReach(host: string, port: number, distro?: string | null): Promise<boolean> {
  if (!/^\d{1,3}(?:\.\d{1,3}){3}$/.test(host) || !Number.isInteger(port) || port < 1 || port > 65535) return false
  try {
    await runWsl([...(distro ? ['-d', distro] : []), '-e', 'bash', '-c', `exec 3<>/dev/tcp/${host}/${port}`])
    return true
  } catch {
    return false
  }
}

// ---------- Komut hazırlama ----------
/** wsl.exe için ortak başlık argümanları: dağıtım + çalışma dizini. cwd bir \\wsl$\X yoluysa X dağıtımı kullanılır. */
export function wslBaseArgs(cwd: string | null, distro?: string | null): string[] {
  const args: string[] = []
  const d = (cwd ? distroOfUncPath(cwd) : null) ?? distro
  if (d) args.push('-d', d)
  if (cwd) args.push('--cd', cachedWslPath(cwd, d))
  return args
}

/** Etkileşimsiz komut: wsl.exe -d X --cd dir -e bash -lc "komut" */
export function buildWslCommandArgs(command: string, cwd: string, distro?: string | null): string[] {
  return [...wslBaseArgs(cwd, distro), '-e', 'bash', '-lc', WSL_PATH_PRELUDE + command]
}
