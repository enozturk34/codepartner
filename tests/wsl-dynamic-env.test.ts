// Proje WSL yolundaysa ayar "windows" olsa da komutlar WSL'de çalışır (PowerShell Linux symlink'lerini okuyamıyordu)
import { describe, it, expect } from 'vitest'
import { getWslConfig, setWslConfig } from '../src/main/wsl'

describe.runIf(process.platform === 'win32')('dinamik çalışma ortamı', () => {
  it('\\wsl$ yolu → WSL ve yoldaki dağıtım; Windows yolu → ayar', () => {
    setWslConfig({ environment: 'windows', wslDistro: '' })
    expect(getWslConfig('//wsl$/Ubuntu/home/u/p')).toEqual({ enabled: true, distro: 'Ubuntu' })
    expect(getWslConfig('//wsl.localhost/Debian/x').distro).toBe('Debian')
    expect(getWslConfig('C:\proj').enabled).toBe(false)
    expect(getWslConfig().enabled).toBe(false)
  })
})
