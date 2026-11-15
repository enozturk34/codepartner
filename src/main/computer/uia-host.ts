// Windows UI Automation host süreci yöneticisi.
// Kalıcı bir PowerShell süreci başlatır; UIA betiği stdin üzerinden scriptblock olarak yüklenir
// (dosya çalıştırılmadığı için çalıştırma ilkesine dokunulmaz). İstekler satır başına JSON.
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { createInterface } from 'node:readline'
import HOST_PS from './uia-host.ps1?raw'
import NATIVE_CS from './uia-native.cs?raw'
import { getShell } from '../terminal/shells'
import { childEnv } from '../terminal/pty-manager'
import { createLogger } from '../logger'

const log = createLogger('uia')
const PREFIX = '@@CP@@'
const BOOTSTRAP =
  "$ErrorActionPreference='Stop';[Console]::InputEncoding=[Text.Encoding]::UTF8;$sb=New-Object Text.StringBuilder;" +
  "while(($l=[Console]::In.ReadLine()) -ne '__CP_END__'){ if($l -eq $null){ exit 1 }; [void]$sb.AppendLine($l) };" +
  '. ([ScriptBlock]::Create($sb.ToString()))'

export class UiaError extends Error {
  constructor(
    message: string,
    readonly code: string
  ) {
    super(message)
  }
}

interface Pending {
  resolve(v: unknown): void
  reject(e: Error): void
  timer: NodeJS.Timeout
}

export class UiaHost {
  private proc: ChildProcessWithoutNullStreams | null = null
  private ready: Promise<void> | null = null
  private seq = 0
  private readonly pending = new Map<number, Pending>()

  private start(): Promise<void> {
    if (process.platform !== 'win32') return Promise.reject(new UiaError('Windows UI Automation yalnızca Windows\'ta kullanılabilir.', 'UNSUPPORTED'))
    const ps = getShell('powershell').file
    const encoded = Buffer.from(BOOTSTRAP, 'utf16le').toString('base64')
    const proc = spawn(ps, ['-NoLogo', '-NoProfile', '-NonInteractive', '-STA', '-EncodedCommand', encoded], {
      windowsHide: true,
      env: childEnv(),
      stdio: ['pipe', 'pipe', 'pipe']
    })
    this.proc = proc
    let stderr = ''
    proc.stderr.on('data', (d: Buffer) => {
      stderr = (stderr + d.toString('utf8')).slice(-4000)
    })
    const ready = new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new UiaError(`UIA host başlatılamadı (zaman aşımı). ${stderr.trim()}`, 'START_TIMEOUT')), 60_000)
      this.pending.set(0, {
        resolve: () => {
          clearTimeout(timer)
          resolve()
        },
        reject: (e) => {
          clearTimeout(timer)
          reject(e)
        },
        timer
      })
    })
    const rl = createInterface({ input: proc.stdout })
    rl.on('line', (line) => {
      const i = line.indexOf(PREFIX)
      if (i < 0) return
      let msg: { id: number; ok: boolean; result?: unknown; error?: string; code?: string }
      try {
        msg = JSON.parse(line.slice(i + PREFIX.length))
      } catch {
        return
      }
      const p = this.pending.get(msg.id)
      if (!p) return
      this.pending.delete(msg.id)
      clearTimeout(p.timer)
      if (msg.ok) p.resolve(msg.result)
      else {
        let code = msg.code ?? 'ERROR'
        let text = (msg.error ?? 'UIA hatası').trim()
        // "KOD|mesaj" biçimi PowerShell tarafında ayrıştırılamadıysa burada ayrıştır
        const m = /^([A-Z_]{3,})\|([\s\S]*)$/.exec(text)
        if (m) {
          code = m[1]!
          text = m[2]!.trim()
        }
        p.reject(new UiaError(text, code))
      }
    })
    proc.on('exit', (code) => {
      log.warn(`UIA host kapandı (kod ${code}) ${stderr.trim().slice(-500)}`)
      for (const [, p] of this.pending) {
        clearTimeout(p.timer)
        p.reject(new UiaError(`UIA host beklenmedik şekilde kapandı. ${stderr.trim().slice(-300)}`, 'HOST_EXIT'))
      }
      this.pending.clear()
      this.proc = null
      this.ready = null
    })
    // C# kaynağı tek tırnaklı here-string olarak gömülür (PowerShell genişletmesi yapılmaz)
    const script = `$CP_NATIVE_SRC = @'\n${NATIVE_CS}\n'@\n${HOST_PS}`.replace(/\r\n/g, '\n')
    if (script.split('\n').some((l) => l === '__CP_END__')) throw new UiaError('Geçersiz host betiği', 'BAD_SCRIPT')
    proc.stdin.write(script + '\n__CP_END__\n', 'utf8')
    return ready
  }

  async call<T = unknown>(cmd: string, args: Record<string, unknown> = {}, timeoutMs = 45_000): Promise<T> {
    this.ready ??= this.start()
    await this.ready
    const proc = this.proc
    if (!proc) throw new UiaError('UIA host çalışmıyor', 'HOST_EXIT')
    const id = ++this.seq
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id)
        reject(new UiaError(`UIA komutu zaman aşımına uğradı: ${cmd}`, 'TIMEOUT'))
        // Takılan host yeniden başlatılır
        this.dispose()
      }, timeoutMs)
      this.pending.set(id, { resolve: resolve as (v: unknown) => void, reject, timer })
      proc.stdin.write(JSON.stringify({ id, cmd, args }) + '\n', 'utf8')
    })
  }

  dispose(): void {
    if (this.proc) {
      try {
        this.proc.kill()
      } catch {
        /* zaten kapalı */
      }
    }
    this.proc = null
    this.ready = null
  }
}
