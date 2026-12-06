import { describe, it, expect, afterEach } from 'vitest'
import {
  windowsToWslPath,
  wslToWindowsPath,
  isWslUncPath,
  distroOfUncPath,
  wslBaseArgs,
  buildWslCommandArgs,
  WSL_PATH_PRELUDE,
  effectiveDistro,
  wslSafeDirectories,
  wslPromptNote,
  setWslConfig,
  getWslConfig
} from '../src/main/wsl'

afterEach(() => setWslConfig({ environment: 'windows', wslDistro: '' }))

describe('WSL yol çevirimi', () => {
  it('sürücü yolunu /mnt altına çevirir', () => {
    expect(windowsToWslPath('C:\\Users\\ali\\proje')).toBe('/mnt/c/Users/ali/proje')
    expect(windowsToWslPath('D:\\')).toBe('/mnt/d')
    expect(windowsToWslPath('e:/a/b')).toBe('/mnt/e/a/b')
  })

  it('\\\\wsl$ ve \\\\wsl.localhost UNC yollarını Linux yoluna çevirir', () => {
    expect(windowsToWslPath('\\\\wsl$\\Ubuntu\\home\\u\\p')).toBe('/home/u/p')
    expect(windowsToWslPath('\\\\wsl.localhost\\Ubuntu-22.04\\srv')).toBe('/srv')
    expect(windowsToWslPath('\\\\wsl$\\Ubuntu')).toBe('/')
  })

  it('Linux yolunu Windows yoluna çevirir', () => {
    expect(wslToWindowsPath('/mnt/c/Users/ali')).toBe('C:\\Users\\ali')
    expect(wslToWindowsPath('/home/u/p', 'Ubuntu')).toBe('\\\\wsl$\\Ubuntu\\home\\u\\p')
    expect(wslToWindowsPath('/home/u/p')).toBe('/home/u/p')
  })

  it('UNC tespiti ve dağıtım adı', () => {
    expect(isWslUncPath('\\\\wsl$\\Ubuntu\\home')).toBe(true)
    expect(isWslUncPath('C:\\wsl$\\x')).toBe(false)
    expect(distroOfUncPath('\\\\wsl.localhost\\Debian\\x')).toBe('Debian')
    expect(distroOfUncPath('C:\\x')).toBeNull()
  })
})

describe('wsl.exe argümanları', () => {
  it('dağıtım ve çalışma dizini eklenir', () => {
    expect(wslBaseArgs('C:\\p', 'Ubuntu')).toEqual(['-d', 'Ubuntu', '--cd', '/mnt/c/p'])
    expect(wslBaseArgs('C:\\p', null)).toEqual(['--cd', '/mnt/c/p'])
  })

  it('UNC yolundaki dağıtım ayardaki dağıtımın önüne geçer', () => {
    expect(wslBaseArgs('\\\\wsl$\\Debian\\home\\u', 'Ubuntu')).toEqual(['-d', 'Debian', '--cd', '/home/u'])
  })

  it('komut tek argüman olarak bash -lc ile verilir', () => {
    expect(buildWslCommandArgs('ls -la && echo "x y"', 'C:\\p', 'Ubuntu')).toEqual(['-d', 'Ubuntu', '--cd', '/mnt/c/p', '-e', 'bash', '-lc', WSL_PATH_PRELUDE + 'ls -la && echo "x y"'])
    // nvm ve ~/.npm-global/bin, ~/.local/bin kullanıcının terminalindeki gibi görünür
    expect(WSL_PATH_PRELUDE).toContain('nvm.sh')
    expect(WSL_PATH_PRELUDE).toContain('.npm-global/bin')
    // Son eklenen en öncelikli: resmi kurulum (~/.local/bin) eski npm kurulumunun (~/.npm-global/bin) önüne geçer
    expect(WSL_PATH_PRELUDE.indexOf('.local/bin')).toBeGreaterThan(WSL_PATH_PRELUDE.indexOf('.npm-global/bin'))
  })

  it('kayıtlı dağıtım silinmişse varsayılana döner', () => {
    const info = { distros: [{ name: 'Ubuntu', default: true, version: 2, state: 'Running' }] }
    expect(effectiveDistro('Ubuntu', info)).toBe('Ubuntu')
    expect(effectiveDistro('Debian', info)).toBe('')
    expect(effectiveDistro('', info)).toBe('')
  })
})

describe('git safe.directory (WSL deposu)', () => {
  it('Windows yolları için boş', () => {
    expect(wslSafeDirectories('C:\\p')).toEqual([])
  })

  it('projeden dağıtım köküne kadar tüm üst dizinler', () => {
    expect(wslSafeDirectories('\\\\wsl$\\Ubuntu\\home\\u\\p')).toEqual([
      '%(prefix)///wsl$/Ubuntu/home/u/p',
      '%(prefix)///wsl$/Ubuntu/home/u',
      '%(prefix)///wsl$/Ubuntu/home',
      '%(prefix)///wsl$/Ubuntu'
    ])
    expect(wslSafeDirectories('\\\\wsl.localhost\\Ubuntu\\srv')).toEqual(['%(prefix)///wsl.localhost/Ubuntu/srv', '%(prefix)///wsl.localhost/Ubuntu'])
  })
})

describe('ortam seçimi', () => {
  it('Windows ortamında istem notu boş', () => {
    setWslConfig({ environment: 'windows', wslDistro: 'Ubuntu' })
    expect(getWslConfig().enabled).toBe(false)
    expect(wslPromptNote('C:\\p')).toBe('')
  })

  it.runIf(process.platform === 'win32')('WSL ortamında not Linux yolunu ve dağıtımı içerir', () => {
    setWslConfig({ environment: 'wsl', wslDistro: 'Ubuntu' })
    expect(getWslConfig()).toEqual({ enabled: true, distro: 'Ubuntu' })
    const note = wslPromptNote('C:\\Users\\ali\\proje')
    expect(note).toContain('Ubuntu')
    expect(note).toContain('/mnt/c/Users/ali/proje')
  })
})
