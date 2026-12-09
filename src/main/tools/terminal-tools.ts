// Terminal araçları: tek seferlik komut (run_command) ve etkileşimli oturumlar (node-pty).
import { spawn, execFile } from 'node:child_process'
import { existsSync, statSync } from 'node:fs'
import net from 'node:net'
import { z } from 'zod'
import type { TerminalInfo, ToolRisk } from '@shared/types'
import { resolveWithinRoot } from '../security/paths'
import { classifyCommand } from '../permissions/command-risk'
import os from 'node:os'
import { getShell } from '../terminal/shells'
import { buildWslCommandArgs, getWslConfig, isWslUncPath, prepareWslCwd } from '../wsl'
import { childEnv, stripAnsi } from '../terminal/pty-manager'
import { autoTimeoutSec, commandKind } from './command-timeout'
import { defineTool, ToolError, type ToolContext, type ToolDefinition } from './types'

const MAX_OUTPUT = 30_000
const HEAD = 6_000

function clip(s: string): string {
  if (s.length <= MAX_OUTPUT) return s
  return `${s.slice(0, HEAD)}\n… (${s.length - MAX_OUTPUT} karakter atlandı) …\n${s.slice(-(MAX_OUTPUT - HEAD))}`
}

/**
 * 2.1: modele giden komut çıktısını sadeleştirir (kullanıcının gördüğü canlı çıktı değişmez):
 * - satır içi \r ile yenilenen ilerleme göstergelerinde (npm, pip, git) yalnızca satırın son hâli kalır,
 * - art arda aynı satır 3'ten fazla tekrarlanırsa tek satır + tekrar sayısı yazılır.
 * Hata ve test özetleri silinmez; yalnızca birebir tekrarlar ve üzerine yazılan ara durumlar atılır.
 */
export function squeezeOutput(s: string): string {
  const lines = s.split('\n').map((l) => {
    const t = l.replace(/\r+$/, '')
    const i = t.lastIndexOf('\r')
    return i >= 0 ? t.slice(i + 1) : t
  })
  const out: string[] = []
  for (let i = 0; i < lines.length; ) {
    let j = i + 1
    while (j < lines.length && lines[j] === lines[i]) j++
    const n = j - i
    if (n > 3) out.push(lines[i]!, `… (bu satır ${n - 1} kez daha tekrarlandı)`)
    else for (let k = i; k < j; k++) out.push(lines[k]!)
    i = j
  }
  return out.join('\n')
}

function execRisk(root: string, command: string, cwd?: string): ToolRisk {
  const dir = cwd ? resolveWithinRoot(root, cwd) : root
  const c = classifyCommand(command)
  return { kind: 'exec', scope: 'project', protectedReason: c.protectedReason, command, safe: c.safe, paths: [dir] }
}

/** Süreç ağacını sonlandırır (Windows: taskkill /T /F). */
export function killTree(pid: number): Promise<void> {
  return new Promise((resolve) => {
    if (process.platform !== 'win32') {
      try {
        process.kill(-pid, 'SIGKILL')
      } catch {
        try {
          process.kill(pid, 'SIGKILL')
        } catch {
          /* zaten bitti */
        }
      }
      return resolve()
    }
    execFile('taskkill', ['/pid', String(pid), '/T', '/F'], { windowsHide: true }, () => resolve())
  })
}

/**
 * Tek seferlik komutların ortamı: renk kapalı, CI kipi. CI kipinde test araçları etkileşim beklemez; özellikle Playwright
 * başarısız testten sonra HTML rapor sunucusu açıp "Ctrl+C ile kapatın" diyerek sonsuza dek beklemez (zaman aşımı sebebi).
 */
export const NONINTERACTIVE_ENV: Array<[string, string]> = [
  ['CI', '1'],
  ['NO_COLOR', '1'],
  ['FORCE_COLOR', '0'],
  ['PLAYWRIGHT_HTML_OPEN', 'never'],
  ['PW_TEST_HTML_REPORT_OPEN', 'never']
]

export interface CommandResult {
  exitCode: number | null
  output: string
  timedOut: boolean
  cancelled: boolean
  durationMs: number
}

/**
 * Komutu PowerShell veya CMD ile çalıştırır. Komut metni tek bir argüman olarak geçirilir;
 * kabuk komutları string birleştirme ile oluşturulmaz.
 */
export function runShellCommand(opts: { command: string; cwd: string; shell: 'powershell' | 'cmd'; timeoutMs: number; signal: AbortSignal; onData?: (chunk: string) => void }): Promise<CommandResult> {
  const started = Date.now()
  const wslCfg = getWslConfig(opts.cwd)
  // WSL: cwd'nin wslpath çevirisini önceden hazırla (başarısızsa saf çeviri kullanılır)
  const ready = wslCfg.enabled ? prepareWslCwd(opts.cwd, wslCfg.distro || null).catch(() => {}) : Promise.resolve()
  return ready.then(() => runShellCommandNow(opts, started))
}

function runShellCommandNow(opts: { command: string; cwd: string; shell: 'powershell' | 'cmd'; timeoutMs: number; signal: AbortSignal; onData?: (chunk: string) => void }, started: number): Promise<CommandResult> {
  return new Promise((resolve, reject) => {
    let file: string
    let args: string[]
    let verbatim = false
    const wsl = getWslConfig(opts.cwd)
    if (wsl.enabled) {
      // WSL ortamı: komut bash -lc ile Linux tarafında çalışır; cwd --cd ile çevrilir
      file = getShell('wsl').file
      // Windows ortam değişkenleri wsl.exe ile Linux tarafına geçmez: etkileşimsiz/CI ortamı burada açıkça kurulur
      args = buildWslCommandArgs(`export ${NONINTERACTIVE_ENV.map(([k, v]) => `${k}=${v}`).join(' ')}; ${opts.command}`, opts.cwd, wsl.distro || null)
    } else if (opts.shell === 'cmd') {
      file = getShell('cmd').file
      // cmd /s /c "…" : dış tırnaklar cmd tarafından kaldırılır (Node'un shell:true davranışıyla aynı)
      args = ['/d', '/s', '/c', `"${opts.command}"`]
      verbatim = true
    } else {
      file = getShell('powershell').file
      const script = [
        '[Console]::OutputEncoding = [System.Text.Encoding]::UTF8',
        "$ProgressPreference = 'SilentlyContinue'",
        opts.command,
        '$__cpOk = $?',
        'if (-not $__cpOk) { if ($LASTEXITCODE) { exit $LASTEXITCODE } else { exit 1 } }',
        'exit 0'
      ].join('\n')
      args = ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', script]
    }
    const child = spawn(file, args, {
      cwd: wsl.enabled && isWslUncPath(opts.cwd) ? os.homedir() : opts.cwd,
      env: childEnv(Object.fromEntries(NONINTERACTIVE_ENV)),
      windowsHide: true,
      windowsVerbatimArguments: verbatim,
      stdio: ['ignore', 'pipe', 'pipe']
    })
    let out = ''
    const onData = (d: Buffer): void => {
      const s = d.toString('utf8')
      out += s
      opts.onData?.(s)
      if (out.length > MAX_OUTPUT * 4) out = out.slice(0, HEAD) + out.slice(-(MAX_OUTPUT * 3))
    }
    child.stdout.on('data', onData)
    child.stderr.on('data', onData)

    let timedOut = false
    let cancelled = false
    const timer = setTimeout(() => {
      timedOut = true
      if (child.pid) void killTree(child.pid)
    }, opts.timeoutMs)
    const onAbort = (): void => {
      cancelled = true
      if (child.pid) void killTree(child.pid)
    }
    opts.signal.addEventListener('abort', onAbort, { once: true })

    child.on('error', (err) => {
      clearTimeout(timer)
      opts.signal.removeEventListener('abort', onAbort)
      reject(err)
    })
    child.on('close', (code) => {
      clearTimeout(timer)
      opts.signal.removeEventListener('abort', onAbort)
      resolve({ exitCode: code, output: clip(squeezeOutput(stripAnsi(out).replace(/\r\n/g, '\n'))), timedOut, cancelled, durationMs: Date.now() - started })
    })
  })
}

function resolveCwd(root: string, cwd?: string): string {
  if (!cwd) return root
  const abs = resolveWithinRoot(root, cwd)
  if (!existsSync(abs) || !statSync(abs).isDirectory()) throw new ToolError(`Çalışma klasörü bulunamadı: ${cwd}`)
  return abs
}

const runCommand = defineTool({
  name: 'run_command',
  description:
    'Proje klasöründe tek seferlik bir kabuk komutu çalıştırır, bitmesini bekler ve çıktı + çıkış kodunu döndürür (varsayılan PowerShell; ayarlarda WSL ortamı seçiliyse bash ile Linux tarafında çalışır ve "shell" yok sayılır). Sunucu gibi sürekli çalışan işlemler (npm run dev, vite, serve…) run_command ile ÇALIŞTIRILMAZ; start_terminal_session + wait_for kullanın. Uzun sürecek komutlarda (test, build, kurulum) timeout_sec verin. Etkileşimli girdi bekleyen komutlar çalıştırmayın.',
  category: 'terminal',
  schema: z.object({
    command: z.string().min(1).max(20_000),
    cwd: z.string().max(1000).optional().describe('Proje köküne göre göreli çalışma klasörü'),
    shell: z.enum(['powershell', 'cmd']).default('powershell'),
    timeout_sec: z.number().int().min(1).max(3600).optional()
  }),
  risk: (a, c) => execRisk(c.projectRoot, a.command, a.cwd),
  summarize: (a) => `Komut: ${a.command.length > 120 ? a.command.slice(0, 120) + '…' : a.command}`,
  async execute(a, ctx) {
    const cwd = resolveCwd(ctx.projectRoot, a.cwd)
    // Bitmeyen sunucu/izleme komutu run_command ile çalıştırılmaz (zaman aşımına kadar kilitlenirdi)
    if (!a.timeout_sec && commandKind(a.command) === 'server') {
      throw new ToolError(
        'Bu komut sürekli çalışan bir sunucu/izleme süreci gibi görünüyor; run_command bitmesini bekler ve zaman aşımına uğrar. ' +
          'Bunun yerine start_terminal_session kullanın (command + wait_for, ör. wait_for: "Local:|ready|listening" veya wait_for_port), ' +
          'testleri ardından run_command ile çalıştırın ve en sonda stop_process ile kapatın. Gerçekten tek seferlik ise timeout_sec vererek tekrar deneyin.'
      )
    }
    const timeoutSec = a.timeout_sec ?? autoTimeoutSec(a.command, ctx.settings.commandTimeoutSec)
    const startedAt = Date.now()
    const r = await runShellCommand({
      command: a.command,
      cwd,
      shell: a.shell,
      timeoutMs: timeoutSec * 1000,
      signal: ctx.signal,
      onData: ctx.progress
    })
    ctx.recordCommand?.({ tool: 'run_command', command: a.command, cwd, exitCode: r.exitCode ?? null, timedOut: !!r.timedOut, cancelled: !!r.cancelled, output: r.output, startedAt, finishedAt: Date.now() })
    const status = r.cancelled
      ? 'iptal edildi'
      : r.timedOut
        ? `zaman aşımı (${timeoutSec} sn) — süreç sonlandırıldı. Uzun sürmesi normalse timeout_sec ile daha uzun süre verin; bir sunucuyu bekliyorsa start_terminal_session + wait_for kullanın`
        : `çıkış kodu ${r.exitCode}`
    return {
      output: `$ ${a.command}\n${r.output.trimEnd() || '(çıktı yok)'}\n[${status}, ${(r.durationMs / 1000).toFixed(1)} sn]`,
      isError: r.cancelled || r.timedOut || r.exitCode !== 0
    }
  }
})

/**
 * Denetim run-1: ajan terminal araçları yalnızca ajanın aynı projede açtığı terminallere erişir. Kullanıcının kendi
 * terminalleri (ev klasörü, başka projeler) ajan tarafından okunamaz, yazılamaz, kapatılamaz.
 */
function ownedTerminal(ctx: ToolContext, id: string): TerminalInfo {
  const info = ctx.ptys.info(id)
  if (!info || info.owner !== 'agent' || info.projectRoot !== ctx.projectRoot) {
    throw new ToolError(info ? 'Bu terminal ajana ait değil; kullanıcının terminallerine ajan erişemez.' : `Terminal bulunamadı: ${id}`)
  }
  return info
}

/** Yerel port bağlantı kabul ediyor mu (WSL2 sunucuları localhost üzerinden de görünür) */
function portOpen(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const sock = net.connect({ host: '127.0.0.1', port })
    const done = (ok: boolean): void => {
      sock.destroy()
      resolve(ok)
    }
    sock.setTimeout(800, () => done(false))
    sock.once('connect', () => done(true))
    sock.once('error', () => done(false))
  })
}

const escapeRe = (t: string): string => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** Terminal çıktısında metin görülene ya da port açılana kadar bekler; süreç kapanırsa veya süre dolarsa döner */
export async function waitReady(
  ctx: Pick<ToolContext, 'ptys' | 'signal'>,
  id: string,
  o: { pattern?: string; port?: number; timeoutMs: number; pollMs?: number; echo?: string }
): Promise<{ ready: boolean; reason: string; ms: number; exited: boolean; exitCode: number | null }> {
  let re: RegExp | null = null
  if (o.pattern) {
    try {
      re = new RegExp(o.pattern, 'i')
    } catch {
      re = new RegExp(escapeRe(o.pattern), 'i')
    }
  }
  // Terminal yazılan komutu ekrana geri yansıtır; komut beklenen metni içeriyorsa (ör. console.log('READY')) yansıma
  // "hazır" sayılmamalı. Yansıma satır kaydırmasıyla bölünebileceği için boşluk duyarsız eşleşmeyle bir kez çıkarılır.
  const echoRe = o.echo?.trim() ? new RegExp(o.echo.trim().split(/\s+/).map((w) => [...w].map(escapeRe).join('\\s*')).join('\\s+')) : null
  const start = Date.now()
  for (;;) {
    const r = ctx.ptys.read(id, 0)
    const text = echoRe ? stripAnsi(r.text).replace(echoRe, '') : stripAnsi(r.text)
    if (re && re.test(text)) return { ready: true, reason: `çıktıda "${o.pattern}" görüldü`, ms: Date.now() - start, exited: false, exitCode: null }
    if (o.port && (await portOpen(o.port))) return { ready: true, reason: `port ${o.port} açık`, ms: Date.now() - start, exited: false, exitCode: null }
    if (r.exitCode !== null) return { ready: false, reason: '', ms: Date.now() - start, exited: true, exitCode: r.exitCode }
    if (ctx.signal.aborted || Date.now() - start > o.timeoutMs) return { ready: false, reason: '', ms: Date.now() - start, exited: false, exitCode: null }
    await new Promise((res) => setTimeout(res, o.pollMs ?? 500))
  }
}

const startTerminal = defineTool({
  name: 'start_terminal_session',
  description:
    'Uzun süre çalışacak işlemler (geliştirme sunucusu, izleme modu) için arka planda kalıcı bir terminal açar. Sunucuya karşı test/istek çalıştıracaksanız wait_for (çıktı metni) veya wait_for_port ile hazır olmasını bekleyin, sonra run_command ile testi çalıştırın, en sonda stop_process ile kapatın. Kullanıcı bu terminali alt panelde görür. Komut göndermek için send_terminal_input, çıktı için read_terminal_output kullanın.',
  category: 'terminal',
  schema: z.object({
    shell: z.enum(['powershell', 'pwsh', 'cmd']).default('powershell'),
    cwd: z.string().max(1000).optional(),
    command: z.string().max(20_000).optional().describe('Açılışta çalıştırılacak komut'),
    wait_for: z.string().max(500).optional().describe('Hazır sayılmak için çıktıda beklenecek metin/regex (ör. "Local:|ready in|listening")'),
    wait_for_port: z.number().int().min(1).max(65535).optional().describe('Hazır sayılmak için açılması beklenecek yerel port (ör. 5173)'),
    wait_timeout_sec: z.number().int().min(1).max(600).default(120).describe('Hazır olmayı en fazla bu kadar bekle')
  }),
  risk: (a, c) => execRisk(c.projectRoot, a.command ?? '', a.cwd),
  summarize: (a) => `Terminal aç${a.command ? `: ${a.command}` : ''}`,
  async execute(a, ctx) {
    const cwd = resolveCwd(ctx.projectRoot, a.cwd)
    const info = ctx.ptys.create(a.shell, cwd, 120, 30, 'agent', ctx.projectRoot)
    if (a.command) ctx.ptys.write(info.id, `${a.command}\r`)
    ctx.recordCommand?.({ tool: 'start_terminal_session', command: a.command ?? `(${a.shell} oturumu)`, cwd, exitCode: null, timedOut: false, cancelled: false, output: null, startedAt: Date.now(), finishedAt: null })
    if (!a.wait_for && !a.wait_for_port) {
      await new Promise((r) => setTimeout(r, 1500))
      const out = ctx.ptys.read(info.id, 0)
      return { output: `Terminal açıldı: id=${info.id} (pid ${info.pid})\n--- çıktı ---\n${clip(out.text).trimEnd()}\n[sonraki okuma konumu: ${out.next}]` }
    }
    // 2.1.1: sunucunun hazır olması beklenir (çıktıda metin ya da port açılması); testler ancak bundan sonra çalıştırılmalı
    const w = await waitReady(ctx, info.id, { pattern: a.wait_for, port: a.wait_for_port, timeoutMs: a.wait_timeout_sec * 1000, echo: a.command })
    const out = ctx.ptys.read(info.id, 0)
    const missing = [a.wait_for ? `"${a.wait_for}" görülmedi` : '', a.wait_for_port ? `port ${a.wait_for_port} açılmadı` : ''].filter(Boolean).join(', ')
    const head = w.ready
      ? `Hazır (${w.reason}, ${(w.ms / 1000).toFixed(1)} sn). Süreç arka planda çalışmaya devam ediyor; işiniz bitince stop_process ile kapatın.`
      : w.exited
        ? `Süreç hazır olmadan kapandı (çıkış kodu ${w.exitCode}).`
        : `${a.wait_timeout_sec} sn içinde hazır olmadı (${missing}). Süreç hâlâ çalışıyor; çıktıyı inceleyin.`
    return { output: `Terminal açıldı: id=${info.id} (pid ${info.pid})\n${head}\n--- çıktı ---\n${clip(out.text).trimEnd()}\n[sonraki okuma konumu: ${out.next}]`, isError: !w.ready }
  }
})

const readTerminal = defineTool({
  name: 'read_terminal_output',
  description: 'Bir terminal oturumunun çıktısını okur. "since" verilirse yalnızca o konumdan sonraki yeni çıktı döner.',
  category: 'terminal',
  schema: z.object({
    id: z.string().uuid(),
    since: z.number().int().min(0).default(0),
    wait_ms: z.number().int().min(0).max(30_000).default(0).describe('Okumadan önce bekleme süresi')
  }),
  risk: () => ({ kind: 'read', scope: 'project' }),
  summarize: (a) => `Terminal çıktısını oku (${a.id.slice(0, 8)})`,
  async execute(a, ctx) {
    ownedTerminal(ctx, a.id)
    if (a.wait_ms) await new Promise((r) => setTimeout(r, a.wait_ms))
    const r = ctx.ptys.read(a.id, a.since)
    const state = r.exitCode === null ? 'çalışıyor' : `kapandı (çıkış kodu ${r.exitCode})`
    return { output: `${r.dropped ? `(${r.dropped} karakter tampondan taştı)\n` : ''}${clip(r.text).trimEnd() || '(yeni çıktı yok)'}\n[durum: ${state}; sonraki okuma konumu: ${r.next}]` }
  }
})

const sendInput = defineTool({
  name: 'send_terminal_input',
  description: 'Etkileşimli terminale girdi gönderir (varsayılan olarak Enter ile). Ctrl+C için input="\\u0003", press_enter=false.',
  category: 'terminal',
  schema: z.object({ id: z.string().uuid(), input: z.string().max(20_000), press_enter: z.boolean().default(true) }),
  risk: (a, c) => execRisk(c.projectRoot, a.input),
  summarize: (a) => `Terminale gönder: ${a.input === '\u0003' ? 'Ctrl+C' : a.input.slice(0, 100)}`,
  async execute(a, ctx) {
    const info = ownedTerminal(ctx, a.id)
    if (info.exitCode !== null) throw new ToolError('Terminal kapanmış')
    const before = ctx.ptys.read(a.id, 0).next
    ctx.ptys.write(a.id, a.input + (a.press_enter ? '\r' : ''))
    ctx.recordCommand?.({ tool: 'send_terminal_input', command: a.input === '\u0003' ? 'Ctrl+C' : a.input, cwd: info.cwd, exitCode: null, timedOut: false, cancelled: false, output: null, startedAt: Date.now(), finishedAt: null })
    await new Promise((r) => setTimeout(r, 1000))
    const r = ctx.ptys.read(a.id, before)
    return { output: `${clip(r.text).trimEnd() || '(henüz çıktı yok)'}\n[sonraki okuma konumu: ${r.next}]` }
  }
})

const stopProcess = defineTool({
  name: 'stop_process',
  description: 'Bir terminal oturumunu ve içinde çalışan süreç ağacını sonlandırır.',
  category: 'terminal',
  schema: z.object({ id: z.string().uuid() }),
  // Ajanın kendi terminalini kapatmak proje içi, geri döndürülebilir bir işlem: yazma sınıfı
  risk: () => ({ kind: 'write', scope: 'project' }),
  summarize: (a) => `Süreci durdur (${a.id.slice(0, 8)})`,
  async execute(a, ctx) {
    const info = ownedTerminal(ctx, a.id)
    if (info.exitCode !== null) return { output: `Terminal zaten kapalı (çıkış kodu ${info.exitCode}).` }
    ctx.ptys.kill(a.id)
    const start = Date.now()
    while (ctx.ptys.info(a.id)?.exitCode === null && Date.now() - start < 5000) await new Promise((r) => setTimeout(r, 100))
    const after = ctx.ptys.info(a.id)
    return { output: after?.exitCode !== null ? `Durduruldu (çıkış kodu ${after?.exitCode}).` : 'Durdurma sinyali gönderildi.' }
  }
})

const listProcesses = defineTool({
  name: 'list_processes',
  description: 'Ajanın bu projede açtığı terminal oturumlarını listeler.',
  category: 'terminal',
  schema: z.object({}),
  risk: () => ({ kind: 'read', scope: 'project' }),
  summarize: () => 'Terminalleri listele',
  async execute(_a, ctx) {
    const list = ctx.ptys.list().filter((t) => t.owner === 'agent' && t.projectRoot === ctx.projectRoot)
    if (!list.length) return { output: 'Ajanın açık terminali yok.' }
    return {
      output: list
        .map((t) => `${t.id}  ${t.owner === 'agent' ? 'ajan' : 'kullanıcı'}  ${t.shell}  pid=${t.pid}  ${t.exitCode === null ? 'çalışıyor' : `kapandı(${t.exitCode})`}  ${t.cwd}`)
        .join('\n')
    }
  }
})

export const TERMINAL_TOOLS: ToolDefinition[] = [runCommand, startTerminal, readTerminal, sendInput, stopProcess, listProcesses] as ToolDefinition[]
