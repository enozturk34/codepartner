// node-pty tabanlı gerçek, etkileşimli terminal oturumları.
// Hem kullanıcının paneli hem ajanın terminal araçları bu yöneticiyi kullanır.
import { randomUUID } from 'node:crypto'
import * as pty from 'node-pty'
import type { ShellId, TerminalInfo } from '@shared/types'
import os from 'node:os'
import { getShell } from './shells'
import { getWslConfig, isWslUncPath, wslBaseArgs } from '../wsl'
import { createLogger } from '../logger'

const log = createLogger('pty')

export interface PtyEvents {
  onData(id: string, data: string): void
  onExit(id: string, exitCode: number): void
  onCreated?(info: TerminalInfo): void
}

interface Entry {
  info: TerminalInfo
  proc: pty.IPty | null
  pending: string
  timer: NodeJS.Timeout | null
  /** Ajanın okuyabilmesi için son çıktı (halka tampon) */
  history: string
  /** history başlangıcının toplam çıktıdaki konumu */
  historyStart: number
  total: number
}

const FLUSH_MS = 12
const MAX_PENDING = 256 * 1024
const MAX_HISTORY = 512 * 1024
const KEEP_EXITED = 20

/** Alt süreçlere aktarılmayacak ortam değişkenleri */
const STRIP_ENV = ['ELECTRON_RUN_AS_NODE', 'ELECTRON_RENDERER_URL', 'ELECTRON_ENABLE_LOGGING', 'NODE_OPTIONS', 'CODEPARTNER_USER_DATA']

export function childEnv(extra: Record<string, string> = {}): Record<string, string> {
  const env: Record<string, string> = {}
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !STRIP_ENV.includes(k)) env[k] = v
  env.TERM_PROGRAM = 'CodePartner'
  return { ...env, ...extra }
}

// eslint-disable-next-line no-control-regex
const ANSI = /\x1b\[[0-?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b[@-Z\\-_]/g
export function stripAnsi(s: string): string {
  return s.replace(ANSI, '')
}

export class PtyManager {
  private readonly terms = new Map<string, Entry>()

  constructor(private readonly events: PtyEvents) {}

  create(shellId: ShellId, cwd: string, cols: number, rows: number, owner: 'user' | 'agent' = 'user', projectRoot: string | null = null): TerminalInfo {
    // Ortam WSL ise (ya da kabuk açıkça WSL ise) wsl.exe başlatılır; çalışma dizini --cd ile Linux yoluna çevrilir.
    const wsl = getWslConfig(cwd)
    const useWsl = process.platform === 'win32' && (wsl.enabled || shellId === 'wsl')
    const shell = getShell(useWsl ? 'wsl' : shellId)
    const args = useWsl ? wslBaseArgs(cwd, wsl.distro || null) : shell.args
    // wsl.exe'nin kendisi UNC (\\wsl$) çalışma dizininde başlatılamaz
    const spawnCwd = useWsl && isWslUncPath(cwd) ? os.homedir() : cwd
    const proc = pty.spawn(shell.file, args, {
      name: 'xterm-256color',
      cols,
      rows,
      cwd: spawnCwd,
      env: childEnv(),
      useConpty: true
    })
    const id = randomUUID()
    const info: TerminalInfo = {
      id,
      shell: useWsl ? 'wsl' : shellId,
      title: owner === 'agent' ? `Ajan · ${shell.label}` : shell.label,
      cwd,
      pid: proc.pid,
      exitCode: null,
      owner,
      projectRoot
    }
    const entry: Entry = { info, proc, pending: '', timer: null, history: '', historyStart: 0, total: 0 }
    this.terms.set(id, entry)

    proc.onData((data) => {
      entry.history += data
      entry.total += data.length
      if (entry.history.length > MAX_HISTORY) {
        const cut = entry.history.length - MAX_HISTORY
        entry.history = entry.history.slice(cut)
        entry.historyStart += cut
      }
      entry.pending += data
      if (entry.pending.length > MAX_PENDING) this.flush(entry)
      else entry.timer ??= setTimeout(() => this.flush(entry), FLUSH_MS)
    })
    proc.onExit(({ exitCode }) => {
      this.flush(entry)
      entry.info.exitCode = exitCode
      entry.proc = null
      log.info(`terminal kapandı id=${id} exit=${exitCode}`)
      this.events.onExit(id, exitCode)
      this.pruneExited()
    })
    log.info(`terminal açıldı id=${id} shell=${shellId} pid=${proc.pid} owner=${owner}`)
    this.events.onCreated?.({ ...info })
    return { ...info }
  }

  private pruneExited(): void {
    const exited = [...this.terms.values()].filter((e) => e.proc === null)
    for (const e of exited.slice(0, Math.max(0, exited.length - KEEP_EXITED))) this.terms.delete(e.info.id)
  }

  private flush(entry: Entry): void {
    if (entry.timer) {
      clearTimeout(entry.timer)
      entry.timer = null
    }
    if (!entry.pending) return
    const data = entry.pending
    entry.pending = ''
    this.events.onData(entry.info.id, data)
  }

  has(id: string): boolean {
    return this.terms.has(id)
  }

  info(id: string): TerminalInfo | null {
    const t = this.terms.get(id)
    return t ? { ...t.info } : null
  }

  write(id: string, data: string): void {
    this.terms.get(id)?.proc?.write(data)
  }

  resize(id: string, cols: number, rows: number): void {
    const t = this.terms.get(id)
    if (!t?.proc) return
    try {
      t.proc.resize(cols, rows)
    } catch (err) {
      log.warn('resize başarısız', err)
    }
  }

  /**
   * `since` konumundan itibaren çıktıyı (ANSI kodları temizlenmiş) döndürür.
   * Tampondan taşan kısım varsa `dropped` > 0 olur.
   */
  read(id: string, since = 0): { text: string; next: number; dropped: number; exitCode: number | null } {
    const t = this.terms.get(id)
    if (!t) throw new Error(`Terminal bulunamadı: ${id}`)
    this.flush(t)
    const from = Math.max(since, t.historyStart)
    const text = t.history.slice(from - t.historyStart)
    return { text: stripAnsi(text), next: t.total, dropped: Math.max(0, t.historyStart - since), exitCode: t.info.exitCode }
  }

  /** Süreci ve (ConPTY üzerinden) alt süreç ağacını sonlandırır. */
  kill(id: string): void {
    const t = this.terms.get(id)
    if (!t?.proc) return
    try {
      t.proc.kill()
    } catch (err) {
      log.warn('kill başarısız', err)
    }
  }

  /** Kapanmış terminali listeden kaldırır; çalışıyorsa önce sonlandırır. */
  remove(id: string): void {
    this.kill(id)
    const t = this.terms.get(id)
    if (t && t.proc === null) this.terms.delete(id)
  }

  list(): TerminalInfo[] {
    return [...this.terms.values()].map((t) => ({ ...t.info }))
  }

  disposeAll(): void {
    for (const id of [...this.terms.keys()]) this.kill(id)
  }
}
