// Yol doğrulama: normalize → cihaz/UNC reddi → realpath (symlink çözümü) → kök kapsamı kontrolü.
// Araçlar (Aşama 3) ve proje işlemleri yalnızca bu modülden geçen yolları kullanır.
import { realpathSync, existsSync, statSync } from 'node:fs'
import path from 'node:path'

export class PathSecurityError extends Error {
  readonly code = 'PATH_DENIED'
}

const isWin = process.platform === 'win32'

/** Windows'ta büyük/küçük harf duyarsız karşılaştırma için anahtar */
function key(p: string): string {
  return isWin ? p.toLowerCase() : p
}

const DEVICE_PREFIX = /^(\\\\[.?]\\|\/\/[.?]\/)/ // \\.\  \\?\
const UNC_PREFIX = /^(\\\\|\/\/)[^\\/]/

export const SENSITIVE_FILE_PATTERNS: readonly RegExp[] = [
  /(^|[\\/])\.env(\..*)?$/i,
  /\.(pem|key|p12|pfx|keystore|jks)$/i,
  /(^|[\\/])id_(rsa|dsa|ecdsa|ed25519)(\.pub)?$/i,
  /(^|[\\/])\.ssh([\\/]|$)/i,
  /(^|[\\/])credentials(\.[a-z]+)?$/i,
  /(^|[\\/])\.npmrc$/i,
  /(^|[\\/])\.git-credentials$/i
]

export function isSensitivePath(p: string): boolean {
  return SENSITIVE_FILE_PATTERNS.some((re) => re.test(p))
}

/** Var olmayan hedefler için: en yakın var olan üst dizinin realpath'i + kalan segmentler */
export function realpathLoose(abs: string): string {
  let current = abs
  const rest: string[] = []
  while (!existsSync(current)) {
    const parent = path.dirname(current)
    if (parent === current) break
    rest.unshift(path.basename(current))
    current = parent
  }
  const base = existsSync(current) ? realpathSync.native(current) : current
  return path.join(base, ...rest)
}

export function isWithin(root: string, target: string): boolean {
  const r = key(path.resolve(root))
  const t = key(path.resolve(target))
  if (t === r) return true
  const withSep = r.endsWith(path.sep) ? r : r + path.sep
  return t.startsWith(withSep)
}

export interface ResolveOptions {
  /** Hassas dosyalara (.env, anahtarlar) erişime izin ver — varsayılan: hayır */
  allowSensitive?: boolean
}

/**
 * `input` yolunu `root` altında güvenle çözer. Kök dışına çıkan (.., mutlak yol,
 * symlink/junction ile kaçış) her yol reddedilir.
 */
export function resolveWithinRoot(root: string, input: string, opts: ResolveOptions = {}): string {
  if (typeof input !== 'string' || input.length === 0) throw new PathSecurityError('Boş yol')
  if (input.includes('\0')) throw new PathSecurityError('Geçersiz karakter')
  if (DEVICE_PREFIX.test(input) || UNC_PREFIX.test(input)) {
    throw new PathSecurityError('Cihaz ve ağ (UNC) yolları desteklenmiyor')
  }
  if (isWin && input.replace(/^[a-zA-Z]:/, '').includes(':')) {
    throw new PathSecurityError('Alternatif veri akışları (ADS) reddedildi')
  }

  const realRoot = realpathSync.native(root)
  const abs = path.resolve(realRoot, input)
  if (!isWithin(realRoot, abs)) throw new PathSecurityError(`Proje dışı yol: ${input}`)

  const real = realpathLoose(abs)
  if (!isWithin(realRoot, real)) throw new PathSecurityError(`Sembolik bağlantı proje dışına çıkıyor: ${input}`)
  if (!opts.allowSensitive && isSensitivePath(path.relative(realRoot, real))) {
    throw new PathSecurityError(`Hassas dosya varsayılan olarak erişime kapalı: ${input}`)
  }
  return real
}

/** Proje kökü olarak eklenecek klasörü doğrular ve gerçek yolunu döndürür. */
export function validateProjectRoot(dir: string): string {
  if (DEVICE_PREFIX.test(dir)) throw new PathSecurityError('Cihaz yolları desteklenmiyor')
  if (!existsSync(dir) || !statSync(dir).isDirectory()) throw new PathSecurityError('Klasör bulunamadı')
  const real = realpathSync.native(dir)
  const parsed = path.parse(real)
  if (key(parsed.root) === key(real)) throw new PathSecurityError('Sürücü kökü proje olarak açılamaz')
  if (isWin) {
    const sys = [process.env.SystemRoot, process.env.ProgramFiles, process.env['ProgramFiles(x86)'], process.env.ProgramData]
      .filter((v): v is string => !!v)
    if (sys.some((s) => isWithin(s, real))) throw new PathSecurityError('Sistem klasörleri proje olarak açılamaz')
  }
  return real
}
