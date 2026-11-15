// Kontrollü test uygulamasını başlatır/durdurur (birim ve e2e testleri ortak kullanır).
import { spawn, type ChildProcess } from 'node:child_process'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

export const TEST_APP_TITLE = 'CodePartner Test Uygulaması'

export interface TestApp {
  proc: ChildProcess
  title: string
  saved: string[]
  stop(): void
}

/** suffix verilirse başlık benzersiz olur (paralel testlerde pencereler karışmasın) */
export async function startTestApp(suffix?: string): Promise<TestApp> {
  const title = suffix ? `${TEST_APP_TITLE} ${suffix}` : TEST_APP_TITLE
  const dir = path.dirname(fileURLToPath(import.meta.url))
  const script = readFileSync(path.join(dir, 'test-app.ps1'), 'utf8')
  const prefix = `[Console]::OutputEncoding=[Text.Encoding]::UTF8\n$CP_TITLE = '${title.replace(/'/g, "''")}'\n`
  const encoded = Buffer.from(prefix + script, 'utf16le').toString('base64')
  const proc = spawn('powershell.exe', ['-NoLogo', '-NoProfile', '-STA', '-EncodedCommand', encoded], { stdio: ['ignore', 'pipe', 'pipe'] })
  const saved: string[] = []
  await new Promise<void>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('test uygulaması açılmadı')), 30_000)
    proc.stdout!.on('data', (d: Buffer) => {
      for (const line of d.toString('utf8').split(/\r?\n/)) {
        if (line === 'READY') {
          clearTimeout(t)
          resolve()
        } else if (line.startsWith('SAVED:')) saved.push(line.slice(6))
      }
    })
    proc.on('exit', () => reject(new Error('test uygulaması kapandı')))
  })
  return {
    proc,
    title,
    saved,
    stop: () => {
      try {
        proc.kill()
      } catch {
        /* zaten kapalı */
      }
    }
  }
}
