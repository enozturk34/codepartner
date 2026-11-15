// Claude Agent arka ucu (Aşama 9.2) — resmi Claude Code CLI'ını headless modda çalıştırır.
// Yalnızca güncel resmi dokümanda (code.claude.com/docs/en/headless, /cli-reference, /agent-sdk/cost-tracking)
// bulunan parametreler kullanılır:
//   claude --bare -p "<görev>" --output-format stream-json --verbose --include-partial-messages
//          --no-session-persistence --permission-mode <mod> --tools "<liste>" [--allowedTools ...]
//          [--max-turns N] [--model <alias|ad>] [--append-system-prompt ...] [--max-budget-usd X] [--permission-prompts none]
// Kimlik doğrulama: YALNIZCA Anthropic API anahtarı (ANTHROPIC_API_KEY). `--bare` modu OAuth kimlik bilgilerini ve
// sistem anahtar zincirini hiç okumaz; claude.ai aboneliği/oturumu kullanılmaz (Anthropic, üçüncü taraf ürünlerde
// claude.ai girişine önceden onay olmadan izin vermez). CodePartner OAuth token'larını okumaz, kopyalamaz, saklamaz.
import { execFile, spawn, type ChildProcess } from 'node:child_process'
import { existsSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createInterface } from 'node:readline'

export const CLAUDE_INSTALL_URL = 'https://code.claude.com/docs/en/setup'
export const SUBSCRIPTION_DISABLED_REASON =
  "Abonelik (claude.ai girişi) modu devre dışı: Anthropic'in Agent SDK dokümanına göre önceden onay almamış üçüncü taraf ürünler claude.ai girişini veya abonelik limitlerini sunamaz; API anahtarı kimlik doğrulaması kullanılmalıdır. CodePartner bu nedenle Claude görevlerini yalnızca Anthropic API anahtarınızla (Windows DPAPI ile şifreli) çalıştırır."

export type ExecFn = (file: string, args: string[], opts: { timeoutMs: number }) => Promise<{ stdout: string; stderr: string; code: number }>

export const defaultExec: ExecFn = (file, args, opts) =>
  new Promise((resolve) => {
    execFile(file, args, { timeout: opts.timeoutMs, windowsHide: true, maxBuffer: 1024 * 1024 }, (err, stdout, stderr) => {
      const code = err ? (typeof (err as { code?: unknown }).code === 'number' ? ((err as { code: number }).code as number) : 1) : 0
      resolve({ stdout: String(stdout ?? ''), stderr: String(stderr ?? ''), code })
    })
  })

export interface ClaudeCliStatus {
  installed: boolean
  path: string | null
  version: string | null
  /** `claude auth status` çıktısındaki genel bilgi (token değeri yoktur) */
  auth: { loggedIn: boolean; authMethod: string | null; apiProvider: string | null } | null
  error?: string
}

/** CLI'ı bulur: önce yapılandırılmış yol, sonra PATH (where.exe), sonra resmi yerel kurulum yolu */
export async function findClaudeCli(exec: ExecFn = defaultExec, configured?: string | null): Promise<string | null> {
  if (configured && existsSync(configured)) return configured
  if (process.platform === 'win32') {
    const r = await exec('where.exe', ['claude'], { timeoutMs: 5000 }).catch(() => null)
    const first = r?.code === 0 ? r.stdout.split(/\r?\n/).map((l) => l.trim()).find((l) => /\.(exe|cmd)$/i.test(l)) : undefined
    if (first) return first
    const local = path.join(os.homedir(), '.local', 'bin', 'claude.exe')
    if (existsSync(local)) return local
    return null
  }
  const r = await exec('which', ['claude'], { timeoutMs: 5000 }).catch(() => null)
  return r?.code === 0 ? r.stdout.trim() || null : null
}

export function parseVersion(out: string): string | null {
  return /(\d+\.\d+\.\d+)/.exec(out)?.[1] ?? null
}

export function versionAtLeast(v: string | null, min: string): boolean {
  if (!v) return false
  const a = v.split('.').map(Number)
  const b = min.split('.').map(Number)
  for (let i = 0; i < 3; i++) {
    if ((a[i] ?? 0) !== (b[i] ?? 0)) return (a[i] ?? 0) > (b[i] ?? 0)
  }
  return true
}

/** Kurulum, sürüm ve giriş durumu. `claude auth status` yalnızca JSON durum bilgisi verir; token içermez. */
export async function claudeCliStatus(exec: ExecFn = defaultExec, configured?: string | null): Promise<ClaudeCliStatus> {
  const p = await findClaudeCli(exec, configured)
  if (!p) return { installed: false, path: null, version: null, auth: null }
  const v = await exec(p, ['--version'], { timeoutMs: 15000 }).catch((e: unknown) => ({ stdout: '', stderr: String(e), code: 1 }))
  const version = parseVersion(v.stdout)
  let auth: ClaudeCliStatus['auth'] = null
  const a = await exec(p, ['auth', 'status'], { timeoutMs: 15000 }).catch(() => null)
  if (a) {
    try {
      const j = JSON.parse(a.stdout) as { loggedIn?: unknown; authMethod?: unknown; apiProvider?: unknown }
      auth = { loggedIn: j.loggedIn === true, authMethod: typeof j.authMethod === 'string' ? j.authMethod : null, apiProvider: typeof j.apiProvider === 'string' ? j.apiProvider : null }
    } catch {
      auth = null
    }
  }
  return { installed: true, path: p, version, auth, ...(version ? {} : { error: 'Sürüm okunamadı' }) }
}

/**
 * Resmi giriş akışını kullanıcının göreceği ayrı bir konsol penceresinde açar (`claude auth login --console`:
 * Anthropic Console / API faturalandırması). CodePartner bu akışın çıktısını okumaz ve kimlik bilgisi saklamaz.
 */
export function openOfficialLogin(cliPath: string, spawner: typeof spawn = spawn): { command: string; args: string[] } {
  const args = ['/c', 'start', '"Claude giriş"', `"${cliPath}"`, 'auth', 'login', '--console']
  const child = spawner('cmd.exe', args, { detached: true, stdio: 'ignore', windowsVerbatimArguments: true })
  child.unref?.()
  return { command: 'cmd.exe', args }
}

export type ClaudeRole = 'research' | 'code' | 'test' | 'review'

export interface ClaudeRunOptions {
  prompt: string
  role: ClaudeRole
  /** CodePartner izin modu → CLI izin ayarı (aşağıdaki permissionArgs) */
  mode: 'ask' | 'auto' | 'bypass'
  model?: string | null
  maxTurns?: number | null
  appendSystemPrompt?: string | null
  maxBudgetUsd?: number | null
  /** CLI sürümü (sürüme bağlı bayraklar için) */
  version?: string | null
}

/**
 * İzin eşlemesi. Claude CLI araçları CodePartner'ın izin motorundan geçmez; bu nedenle muhafazakâr davranılır:
 * - Bash hiçbir modda verilmez (CodePartner'ın komut risk sınıflandırıcısı ve korunan işlem listesi atlanamaz).
 * - Ask modu ve dosya yazmayan roller: yalnızca okuma araçları (Read, Grep, Glob), onay gerektiren her şey reddedilir (dontAsk).
 * - Auto/Bypass + kod rolü: okuma + Edit/Write, `acceptEdits` (dosya düzenlemeleri çalışma dizininde onaysız).
 * `bypassPermissions` asla kullanılmaz.
 */
export function permissionArgs(role: ClaudeRole, mode: 'ask' | 'auto' | 'bypass'): { args: string[]; canWrite: boolean } {
  const write = role === 'code' && mode !== 'ask'
  return write
    ? { args: ['--permission-mode', 'acceptEdits', '--tools', 'Read,Grep,Glob,Edit,Write'], canWrite: true }
    : { args: ['--permission-mode', 'dontAsk', '--tools', 'Read,Grep,Glob'], canWrite: false }
}

export function buildClaudeArgs(o: ClaudeRunOptions): string[] {
  const args = ['--bare', '-p', o.prompt.slice(0, 30_000), '--output-format', 'stream-json', '--verbose', '--include-partial-messages', '--no-session-persistence']
  args.push(...permissionArgs(o.role, o.mode).args)
  if (versionAtLeast(o.version ?? null, '2.1.259')) args.push('--permission-prompts', 'none')
  if (o.maxTurns) args.push('--max-turns', String(o.maxTurns))
  if (o.model) args.push('--model', o.model)
  if (o.appendSystemPrompt) args.push('--append-system-prompt', o.appendSystemPrompt.slice(0, 8000))
  if (o.maxBudgetUsd && o.maxBudgetUsd > 0) args.push('--max-budget-usd', o.maxBudgetUsd.toFixed(4))
  return args
}

/** Alt süreç ortamı: API anahtarı dışında Anthropic kimlik bilgisi taşıyabilecek değişkenler aktarılmaz */
export function buildClaudeEnv(base: NodeJS.ProcessEnv, apiKey: string, extra: Record<string, string> = {}): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {}
  for (const [k, v] of Object.entries(base)) {
    if (/^(ANTHROPIC_|CLAUDE_CODE_|CLAUDE_)/i.test(k)) continue
    env[k] = v
  }
  return { ...env, ...extra, ANTHROPIC_API_KEY: apiKey }
}

// ---------- stream-json olayları ----------
export type ClaudeEvent =
  | { type: 'init'; sessionId: string | null; model: string | null; tools: string[] }
  | { type: 'text'; delta: string; partial: boolean }
  | { type: 'tool_use'; id: string; name: string; input: Record<string, unknown>; parentToolUseId: string | null }
  | { type: 'tool_result'; toolUseId: string; isError: boolean; content: string }
  | { type: 'retry'; attempt: number; error: string | null }
  | { type: 'permission_denied'; tool: string | null }
  | {
      type: 'result'
      subtype: string
      isError: boolean
      result: string
      sessionId: string | null
      totalCostUsd: number | null
      numTurns: number | null
      usage: { input: number; output: number; cacheRead: number; cacheWrite: number } | null
      perModel: Array<{ model: string; input: number; output: number; cacheRead: number; cacheWrite: number; costUsd: number | null }>
      permissionDenials: number
    }

const n = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0)

/** Tek bir stream-json satırını olaylara çevirir (bilinmeyen tipler yok sayılır) */
export function parseClaudeLine(line: string): ClaudeEvent[] {
  let j: Record<string, unknown>
  try {
    j = JSON.parse(line) as Record<string, unknown>
  } catch {
    return []
  }
  const type = j.type
  if (type === 'system') {
    if (j.subtype === 'init') return [{ type: 'init', sessionId: (j.session_id as string) ?? null, model: (j.model as string) ?? null, tools: Array.isArray(j.tools) ? (j.tools as string[]) : [] }]
    if (j.subtype === 'api_retry') return [{ type: 'retry', attempt: n(j.attempt), error: (j.error as string) ?? null }]
    if (j.subtype === 'permission_denied') return [{ type: 'permission_denied', tool: (j.tool_name as string) ?? null }]
    return []
  }
  if (type === 'stream_event') {
    const ev = j.event as { delta?: { type?: string; text?: string } } | undefined
    if (ev?.delta?.type === 'text_delta' && typeof ev.delta.text === 'string' && !j.parent_tool_use_id) return [{ type: 'text', delta: ev.delta.text, partial: true }]
    return []
  }
  if (type === 'assistant') {
    const msg = j.message as { content?: Array<Record<string, unknown>> } | undefined
    const parent = (j.parent_tool_use_id as string | null) ?? null
    const out: ClaudeEvent[] = []
    for (const c of msg?.content ?? []) {
      if (c.type === 'text' && typeof c.text === 'string' && !parent) out.push({ type: 'text', delta: c.text, partial: false })
      if (c.type === 'tool_use') out.push({ type: 'tool_use', id: String(c.id ?? ''), name: String(c.name ?? ''), input: (c.input as Record<string, unknown>) ?? {}, parentToolUseId: parent })
    }
    return out
  }
  if (type === 'user') {
    const msg = j.message as { content?: unknown } | undefined
    const out: ClaudeEvent[] = []
    if (Array.isArray(msg?.content)) {
      for (const c of msg.content as Array<Record<string, unknown>>) {
        if (c.type !== 'tool_result') continue
        const content = typeof c.content === 'string' ? c.content : Array.isArray(c.content) ? (c.content as Array<{ text?: string }>).map((x) => x.text ?? '').join('') : ''
        out.push({ type: 'tool_result', toolUseId: String(c.tool_use_id ?? ''), isError: c.is_error === true, content })
      }
    }
    return out
  }
  if (type === 'result') {
    const u = j.usage as Record<string, unknown> | undefined
    const mu = (j.modelUsage as Record<string, Record<string, unknown>> | undefined) ?? {}
    return [
      {
        type: 'result',
        subtype: String(j.subtype ?? ''),
        isError: j.is_error === true,
        result: typeof j.result === 'string' ? j.result : '',
        sessionId: (j.session_id as string) ?? null,
        totalCostUsd: typeof j.total_cost_usd === 'number' ? j.total_cost_usd : null,
        numTurns: typeof j.num_turns === 'number' ? j.num_turns : null,
        usage: u ? { input: n(u.input_tokens), output: n(u.output_tokens), cacheRead: n(u.cache_read_input_tokens), cacheWrite: n(u.cache_creation_input_tokens) } : null,
        perModel: Object.entries(mu).map(([model, m]) => ({
          model,
          input: n(m.inputTokens),
          output: n(m.outputTokens),
          cacheRead: n(m.cacheReadInputTokens),
          cacheWrite: n(m.cacheCreationInputTokens),
          costUsd: typeof m.costUSD === 'number' ? m.costUSD : null
        })),
        permissionDenials: Array.isArray(j.permission_denials) ? j.permission_denials.length : 0
      }
    ]
  }
  return []
}

export interface ClaudeProcessHandle {
  events: AsyncIterable<ClaudeEvent>
  /** Süreç ağacını sonlandırır (iptal) */
  kill(): void
  exit: Promise<{ code: number | null; stderr: string }>
}

/** CLI'ı başlatır. `command`/`prefixArgs` testlerde sahte CLI (node betiği) için kullanılır. */
export function startClaudeProcess(p: { command: string; prefixArgs?: string[]; args: string[]; cwd: string; env: NodeJS.ProcessEnv; signal: AbortSignal }): ClaudeProcessHandle {
  const child: ChildProcess = spawn(p.command, [...(p.prefixArgs ?? []), ...p.args], { cwd: p.cwd, env: p.env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
  let stderr = ''
  child.stderr?.on('data', (d: Buffer) => {
    stderr = (stderr + d.toString('utf8')).slice(-8000)
  })
  const kill = (): void => {
    if (child.exitCode !== null || child.killed) return
    if (process.platform === 'win32' && child.pid) {
      // Alt süreç ağacıyla birlikte (Claude'un başlattığı araçlar dahil)
      execFile('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true }, () => {})
    } else child.kill('SIGTERM')
  }
  const onAbort = (): void => kill()
  p.signal.addEventListener('abort', onAbort, { once: true })
  const exit = new Promise<{ code: number | null; stderr: string }>((resolve) => {
    child.on('close', (code) => {
      p.signal.removeEventListener('abort', onAbort)
      resolve({ code, stderr })
    })
    child.on('error', (err) => {
      stderr += `\n${err.message}`
      resolve({ code: -1, stderr })
    })
  })
  async function* events(): AsyncGenerator<ClaudeEvent> {
    if (!child.stdout) return
    const rl = createInterface({ input: child.stdout })
    for await (const line of rl) {
      const t = line.trim()
      if (t) yield* parseClaudeLine(t)
    }
  }
  return { events: events(), kill, exit }
}
