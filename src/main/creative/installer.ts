// Creative Studio: eksik bağımlılıkları (npm paketleri, Playwright headless Chrome) tek tıkla kurar.
// Komutlar sabittir (kullanıcı girdisi komuta karışmaz); yalnızca çalışma klasörü kütüphane konumudur.
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import path from 'node:path'
import { CreativeError } from './adapter'

export interface InstallStep {
  label: string
  command: string
  args: string[]
  /** Bu adım zaten gerekli değilse true döner */
  skip?(dir: string): boolean
}

const NPM = process.platform === 'win32' ? 'npm.cmd' : 'npm'
const NPX = process.platform === 'win32' ? 'npx.cmd' : 'npx'

const npmInstall = (pkg: string): InstallStep => ({
  label: 'npm install',
  command: NPM,
  args: ['install', '--no-audit', '--no-fund'],
  skip: (dir) => existsSync(path.join(dir, 'node_modules', pkg, 'package.json'))
})

/** Yetenek kimliği → kurulum adımları */
export const INSTALL_PLANS: Record<string, InstallStep[]> = {
  'lemo-opuscar': [
    npmInstall('playwright-core'),
    { label: 'Playwright headless Chrome indiriliyor', command: NPX, args: ['--yes', 'playwright', 'install', 'chromium-headless-shell'] }
  ],
  'mg-styles': [npmInstall('puppeteer-core')]
}

function runStep(step: InstallStep, cwd: string, signal: AbortSignal, timeoutMs: number): Promise<string> {
  return new Promise((resolve, reject) => {
    // Windows'ta .cmd dosyaları shell olmadan çalışmaz; argümanlar sabit olduğundan shell güvenlidir
    const child = spawn(step.command, step.args, { cwd, shell: process.platform === 'win32', windowsHide: true, env: process.env })
    let out = ''
    const add = (b: Buffer): void => {
      out = (out + b.toString()).slice(-4000)
    }
    child.stdout?.on('data', add)
    child.stderr?.on('data', add)
    const kill = (): void => {
      if (process.platform === 'win32' && child.pid) spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true })
      else child.kill('SIGKILL')
    }
    const timer = setTimeout(() => {
      kill()
      reject(new CreativeError(`${step.label}: zaman aşımı (${Math.round(timeoutMs / 60000)} dk)`, 'failed'))
    }, timeoutMs)
    const onAbort = (): void => {
      kill()
      reject(new CreativeError(`${step.label}: iptal edildi`, 'cancelled'))
    }
    if (signal.aborted) onAbort()
    else signal.addEventListener('abort', onAbort, { once: true })
    child.on('error', (e) => {
      clearTimeout(timer)
      reject(new CreativeError(`${step.label}: başlatılamadı (${e.message}). Node.js/npm kurulu ve PATH'te olmalı.`, 'unavailable'))
    })
    child.on('close', (code) => {
      clearTimeout(timer)
      signal.removeEventListener('abort', onAbort)
      if (code === 0) resolve(out)
      else reject(new CreativeError(`${step.label} başarısız (çıkış kodu ${code}): ${out.trim().split(/\r?\n/).slice(-6).join(' | ')}`.slice(0, 600), 'failed'))
    })
  })
}

/** Kurulum adımlarını sırayla çalıştırır; yapılan adımların özetini döndürür */
export async function runInstall(id: string, dir: string, signal: AbortSignal, timeoutMs = 10 * 60_000): Promise<string> {
  const plan = INSTALL_PLANS[id]
  if (!plan) throw new CreativeError('Bu yetenek için otomatik kurulum yok', 'unavailable')
  const done: string[] = []
  for (const step of plan) {
    if (step.skip?.(dir)) continue
    await runStep(step, dir, signal, timeoutMs)
    done.push(step.label)
  }
  return done.length ? `Kuruldu: ${done.join(', ')}` : 'Kurulacak bir şey yoktu'
}
