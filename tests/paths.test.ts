import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { mkdtempSync, mkdirSync, writeFileSync, symlinkSync, rmSync, realpathSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { resolveWithinRoot, validateProjectRoot, PathSecurityError, isWithin } from '../src/main/security/paths'

let base: string
let root: string
let outside: string

beforeAll(() => {
  base = realpathSync.native(mkdtempSync(path.join(os.tmpdir(), 'cp-paths-')))
  root = path.join(base, 'project')
  outside = path.join(base, 'outside')
  mkdirSync(path.join(root, 'src'), { recursive: true })
  mkdirSync(outside)
  writeFileSync(path.join(root, 'src', 'a.ts'), 'x')
  writeFileSync(path.join(root, '.env'), 'SECRET=1')
  writeFileSync(path.join(outside, 'secret.txt'), 'nope')
  // Windows'ta yönetici gerektirmeyen junction; proje dışına işaret eder.
  symlinkSync(outside, path.join(root, 'escape'), 'junction')
})

afterAll(() => rmSync(base, { recursive: true, force: true }))

describe('resolveWithinRoot', () => {
  it('proje içindeki göreli yolları çözer', () => {
    expect(resolveWithinRoot(root, 'src/a.ts')).toBe(path.join(root, 'src', 'a.ts'))
  })

  it('henüz var olmayan dosyalar için de çalışır', () => {
    expect(resolveWithinRoot(root, 'src/new/file.ts')).toBe(path.join(root, 'src', 'new', 'file.ts'))
  })

  it('.. ile kök dışına çıkışı reddeder', () => {
    expect(() => resolveWithinRoot(root, '../outside/secret.txt')).toThrow(PathSecurityError)
    expect(() => resolveWithinRoot(root, 'src/../../outside')).toThrow(PathSecurityError)
  })

  it('kök dışındaki mutlak yolları reddeder', () => {
    expect(() => resolveWithinRoot(root, path.join(outside, 'secret.txt'))).toThrow(PathSecurityError)
    expect(() => resolveWithinRoot(root, 'C:\\Windows\\System32\\drivers\\etc\\hosts')).toThrow(PathSecurityError)
  })

  it('junction/symlink ile kaçışı gerçek yol üzerinden yakalar', () => {
    expect(() => resolveWithinRoot(root, 'escape/secret.txt')).toThrow(/Sembolik bağlantı/)
    expect(() => resolveWithinRoot(root, 'escape/yeni.txt')).toThrow(PathSecurityError)
  })

  it('benzer önekli kardeş klasörü kök saymaz', () => {
    mkdirSync(root + '-evil', { recursive: true })
    expect(() => resolveWithinRoot(root, root + '-evil\\x.txt')).toThrow(PathSecurityError)
  })

  it('hassas dosyaları varsayılan olarak reddeder', () => {
    expect(() => resolveWithinRoot(root, '.env')).toThrow(/Hassas/)
    expect(() => resolveWithinRoot(root, 'keys/server.pem')).toThrow(/Hassas/)
    expect(resolveWithinRoot(root, '.env', { allowSensitive: true })).toBe(path.join(root, '.env'))
  })

  it('UNC, cihaz yolları, ADS ve NUL karakterini reddeder', () => {
    expect(() => resolveWithinRoot(root, '\\\\server\\share\\x')).toThrow(/UNC/)
    expect(() => resolveWithinRoot(root, '\\\\.\\PhysicalDrive0')).toThrow(PathSecurityError)
    expect(() => resolveWithinRoot(root, '\\\\?\\C:\\Windows')).toThrow(PathSecurityError)
    expect(() => resolveWithinRoot(root, 'src/a.ts:hidden')).toThrow(/ADS/)
    expect(() => resolveWithinRoot(root, 'src/a\0.ts')).toThrow(PathSecurityError)
  })

  it('Windows yollarını büyük/küçük harf duyarsız karşılaştırır', () => {
    expect(isWithin(root.toUpperCase(), path.join(root, 'src'))).toBe(true)
  })
})

describe('validateProjectRoot', () => {
  it('geçerli klasörün gerçek yolunu döndürür', () => {
    expect(validateProjectRoot(root)).toBe(root)
  })
  it('sürücü kökünü ve sistem klasörlerini reddeder', () => {
    expect(() => validateProjectRoot('C:\\')).toThrow(/Sürücü kökü/)
    expect(() => validateProjectRoot(process.env.SystemRoot ?? 'C:\\Windows')).toThrow(/Sistem/)
  })
  it('var olmayan klasörü reddeder', () => {
    expect(() => validateProjectRoot(path.join(base, 'yok'))).toThrow(/bulunamadı/)
  })
})
