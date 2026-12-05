// Claude Agent arka ucu (Aşama 9.2, 9.7) — resmi, değiştirilmemiş Claude Code CLI'ını headless modda çalıştırır.
// Yalnızca güncel resmi dokümanda (code.claude.com/docs/en/headless, /cli-reference, /permissions, /mcp,
// /legal-and-compliance, /agent-sdk/cost-tracking) bulunan parametreler kullanılır:
//   claude [--bare] -p "<görev>" --output-format stream-json --verbose --include-partial-messages --no-session-persistence
//          --setting-sources user --settings '{"disableAllHooks":true}' --strict-mcp-config --mcp-config <dosya>
//          --tools "" --allowedTools "mcp__codepartner__*" --permission-mode dontAsk [--permission-prompts none]
//          [--max-turns N] [--model ad] [--append-system-prompt ...] [--max-budget-usd X]
// 9.7 İzin köprüsü: yerleşik araçlar (Read/Edit/Write/Bash…) `--tools ""` ile kapatılır; Claude yalnızca CodePartner
// MCP köprüsündeki araçları kullanabilir ve her çağrı CodePartner Permission Engine'den geçer.
// `--setting-sources user`: projenin .claude/settings.json dosyası (ör. `env` bloğuyla ANTHROPIC_BASE_URL yönlendirmesi)
// okunmaz. `disableAllHooks`: kanca çalıştırılmaz. `--strict-mcp-config`: yalnızca köprü sunucusu yüklenir.
// Kimlik doğrulama iki ayrı seçenektir:
//   - API anahtarı (varsayılan): `--bare` + ANTHROPIC_API_KEY (DPAPI). `--bare` OAuth kimlik bilgilerini okumaz.
//   - Abonelik: yalnızca uygunluk kontrolü geçerse; kullanıcının resmi `claude auth login` akışıyla yaptığı kendi
//     girişi CLI tarafından kullanılır. CodePartner OAuth token'larını okumaz, kopyalamaz, saklamaz.
import { execFile, spawn, type ChildProcess } from 'node:child_process'
import { existsSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createInterface } from 'node:readline'
import type { ClaudeRateLimit, ClaudeRateWindow } from '@shared/types'
import { distroOfUncPath, getWslConfig, prepareWslCwd, WSL_PATH_PRELUDE, toWslPath, wslBaseArgs } from '../wsl'
import { mt } from '../agent/orchestrator/i18n'

export const CLAUDE_INSTALL_URL = 'https://code.claude.com/docs/en/setup'
/** Abonelik modu kapalıyken gösterilen gerekçe (9.7: abonelik uygunluk kontrolüyle açılabilir) */
export function subscriptionDisabledReason(): string {
  return mt('mm5.prov.subDisabled')
}
/** Türkçe (varsayılan) gerekçe; arayüze giden metin için subscriptionDisabledReason() kullanılır */
export const SUBSCRIPTION_DISABLED_REASON =
  "Abonelik modu kapalı: Claude görevleri Anthropic API anahtarınızla (Windows DPAPI ile şifreli) çalışır. Claude aboneliğinizi kullanmak için Ayarlar → Claude Agent'ta abonelik modunu seçin; yalnızca uygunluk kontrolü geçerse açılır (Anthropic imzalı resmi Claude Code, kendi aboneliğinizle resmi giriş, Ticari Koşullar ve bireysel kullanım beyanı). CodePartner Claude giriş bilgilerinizi (OAuth token) okumaz veya saklamaz."

export type ExecFn = (file: string, args: string[], opts: { timeoutMs: number; env?: NodeJS.ProcessEnv }) => Promise<{ stdout: string; stderr: string; code: number }>

export const defaultExec: ExecFn = (file, args, opts) =>
  new Promise((resolve) => {
    execFile(file, args, { timeout: opts.timeoutMs, windowsHide: true, maxBuffer: 1024 * 1024, ...(opts.env ? { env: opts.env } : {}) }, (err, stdout, stderr) => {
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
  /** 1.0.7: CLI `--effort` bayrağını destekliyor mu (`--help` çıktısından) */
  supportsEffort?: boolean
  error?: string
}

/** CLI'ı bulur: önce yapılandırılmış yol, sonra PATH (where.exe), sonra resmi yerel kurulum yolu */
export async function findClaudeCli(exec: ExecFn = defaultExec, configured?: string | null): Promise<string | null> {
  if (configured && existsSync(configured)) return configured
  if (process.platform === 'win32') {
    const r = await exec('where.exe', ['claude'], { timeoutMs: 5000 }).catch(() => null)
    const first = r?.code === 0 ? r.stdout.split(/\r?\n/).map((l) => l.trim()).find((l) => /\.(exe|cmd)$/i.test(l)) : undefined
    if (first) return first
    // Uygulama açıkken kurulduysa süreç PATH'i eskidir: resmî betiğin ve winget'in kurduğu yerlere de bakılır
    const local = path.join(os.homedir(), '.local', 'bin', 'claude.exe')
    if (existsSync(local)) return local
    const winget = process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, 'Microsoft', 'WinGet', 'Links', 'claude.exe') : null
    if (winget && existsSync(winget)) return winget
    return null
  }
  const r = await exec('which', ['claude'], { timeoutMs: 5000 }).catch(() => null)
  return r?.code === 0 ? r.stdout.trim() || null : null
}

// ---------- WSL: Claude Code'u Linux tarafında (seçili dağıtımda) çalıştırma ----------
export interface ClaudeWslTarget {
  /** Boş = WSL'nin varsayılan dağıtımı */
  distro: string
}

/** Ortam WSL seçiliyse hedef dağıtım, değilse null */
export function currentClaudeWsl(): ClaudeWslTarget | null {
  const c = getWslConfig()
  return c.enabled ? { distro: c.distro } : null
}

const distroArgs = (distro: string): string[] => (distro ? ['-d', distro] : [])

/** Komutu wsl.exe -d X -e <komut> ... üzerinden çalıştıran ExecFn (stdout Linux programının UTF-8 çıktısıdır) */
export function wslExecFn(distro: string, base: ExecFn = defaultExec): ExecFn {
  return (file, args, opts) => base('wsl.exe', [...distroArgs(distro), '-e', file, ...args], opts)
}

/** Dağıtımda `claude` yolunu bulur (Windows'tan gelen claude.exe / /mnt/... sayılmaz). Bulunamazsa null. */
export async function findClaudeCliWsl(distro: string, exec: ExecFn = defaultExec): Promise<string | null> {
  const script = 'command -v claude || { [ -x ~/.local/bin/claude ] && echo ~/.local/bin/claude; }'
  const r = await exec('wsl.exe', [...distroArgs(distro), '-e', 'bash', '-lc', WSL_PATH_PRELUDE + script], { timeoutMs: 20_000 }).catch(() => null)
  if (!r || r.code !== 0) return null
  const lines = r.stdout.split(/\r?\n/).map((l) => l.trim()).filter((l) => l.startsWith('/') && !l.startsWith('/mnt/') && !/\.exe$/i.test(l))
  return lines[lines.length - 1] ?? null
}

/**
 * WSL'de Claude Code başlatma düzeni. wsl.exe komut satırı tırnak/boş argümanları güvenilir taşımadığından argümanlar
 * (boş `--tools ""` dahil) NUL ayraçlı bir dosyaya yazılır ve küçük bir bash betiği okuyup `exec` eder; dosyalar Windows
 * geçici klasöründedir ve /mnt/<sürücü>/... yoluyla görünür. Gizli değerler (API anahtarı) komut satırına değil WSLENV ile
 * ortam değişkeni olarak aktarılır. Süreç kendi cwd'sini `--cd` ile alır (UNC cwd Windows'ta başlatılamaz).
 */
export async function prepareClaudeWslLaunch(p: {
  distro: string
  cliPath: string
  args: string[]
  cwd: string
  env: NodeJS.ProcessEnv
  /** Windows'tan WSL'ye aktarılacak ortam değişkeni adları */
  forwardEnv: string[]
  /** Betik/argüman dosyalarının yazılacağı Windows klasörü */
  dir: string
}): Promise<{ command: string; args: string[]; env: NodeJS.ProcessEnv; cwd: string }> {
  const distro = distroOfUncPath(p.cwd) ?? p.distro
  await prepareWslCwd(p.cwd, distro)
  const argsFile = path.join(p.dir, 'claude-args.bin')
  const script = path.join(p.dir, 'claude-launch.sh')
  writeFileSync(argsFile, p.args.map((a) => a + '\0').join(''), { encoding: 'utf8' })
  writeFileSync(script, '#!/bin/bash\n' + WSL_PATH_PRELUDE + '\nmapfile -d "" -t A < "$2"\nexec "$1" "${A[@]}"\n', { encoding: 'utf8' })
  const [argsLinux, scriptLinux] = [await toWslPath(argsFile, distro), await toWslPath(script, distro)]
  const names = p.forwardEnv.filter((n) => /^[A-Za-z_][A-Za-z0-9_]*$/.test(n))
  const wslenv = [...(p.env.WSLENV ? [p.env.WSLENV] : []), ...names].join(':')
  return {
    command: 'wsl.exe',
    args: [...wslBaseArgs(p.cwd, distro), '-e', 'bash', scriptLinux, p.cliPath, argsLinux],
    env: wslenv ? { ...p.env, WSLENV: wslenv } : p.env,
    // Betik klasörü kilitlenmesin (süreç bitince temizlenebilsin): Windows tarafı cwd'si geçici klasörün kendisidir
    cwd: os.tmpdir()
  }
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
export async function claudeCliStatus(baseExec: ExecFn = defaultExec, configured?: string | null, wsl: ClaudeWslTarget | null = null): Promise<ClaudeCliStatus> {
  // WSL: CLI Linux tarafında (seçili dağıtımda) aranır ve her komut wsl.exe üzerinden çalışır
  const exec: ExecFn = wsl ? wslExecFn(wsl.distro, baseExec) : baseExec
  const p = wsl ? await findClaudeCliWsl(wsl.distro, baseExec) : await findClaudeCli(baseExec, configured)
  if (!p) return { installed: false, path: null, version: null, auth: null }
  const v = await exec(p, ['--version'], { timeoutMs: 15000 }).catch((e: unknown) => ({ stdout: '', stderr: String(e), code: 1 }))
  const version = parseVersion(v.stdout)
  const help = await exec(p, ['--help'], { timeoutMs: 15000 }).catch(() => null)
  const supportsEffort = !!help && /--effort\b/.test(help.stdout)
  let auth: ClaudeCliStatus['auth'] = null
  // Ortamdaki ANTHROPIC_*/CLAUDE_* değişkenleri (ör. ANTHROPIC_API_KEY) CLI'ın bildirdiği giriş yöntemini değiştirir;
  // abonelik görevi bunları temizleyerek çalıştığı için kontrol de aynı temiz ortamla yapılır (kayıtlı resmi giriş okunur).
  const a = await exec(p, ['auth', 'status'], { timeoutMs: 15000, env: buildClaudeEnv(process.env, null) }).catch(() => null)
  if (a) {
    try {
      const j = JSON.parse(a.stdout) as { loggedIn?: unknown; authMethod?: unknown; apiProvider?: unknown }
      auth = { loggedIn: j.loggedIn === true, authMethod: typeof j.authMethod === 'string' ? j.authMethod : null, apiProvider: typeof j.apiProvider === 'string' ? j.apiProvider : null }
    } catch {
      auth = null
    }
  }
  return { installed: true, path: p, version, auth, supportsEffort, ...(version ? {} : { error: mt('mm5.prov.cliVersionUnread') }) }
}

export type ClaudeLoginMode = 'claudeai' | 'console'

/**
 * Resmi giriş akışını (`claude auth login --claudeai` abonelik / `--console` API faturalandırması) kullanıcının
 * göreceği ayrı bir pencerede açar; CLI tarayıcıda Claude'un giriş sayfasını açar, kullanıcı orada izin verir.
 * CodePartner bu akışın çıktısını okumaz ve kimlik bilgisi saklamaz; girişi yalnızca `claude auth status` ile denetler.
 * Ortam temizlenir: ANTHROPIC_ ve CLAUDE_ ile başlayan değişkenler CLI'ın giriş yöntemini değiştirmesin.
 */
export function openOfficialLogin(cliPath: string, mode: ClaudeLoginMode = 'claudeai', spawner: typeof spawn = spawn, wsl: ClaudeWslTarget | null = null): { command: string; args: string[] } {
  const flag = mode === 'console' ? '--console' : '--claudeai'
  // WSL: giriş Linux tarafındaki claude ile yapılır (Windows girişinden ayrı saklanır)
  const args = wsl
    ? ['/c', 'start', '"Claude giriş (WSL)"', 'wsl.exe', ...distroArgs(wsl.distro), '-e', cliPath, 'auth', 'login', flag]
    : ['/c', 'start', '"Claude giriş"', `"${cliPath}"`, 'auth', 'login', flag]
  const child = spawner('cmd.exe', args, { detached: true, stdio: 'ignore', windowsVerbatimArguments: true, env: buildClaudeEnv(process.env, null) })
  child.unref?.()
  return { command: 'cmd.exe', args }
}

/** Resmi çıkış (`claude auth logout`): hesap değiştirmek ya da API anahtarı girişinden aboneliğe geçmek için */
export async function claudeLogout(cliPath: string, baseExec: ExecFn = defaultExec, wsl: ClaudeWslTarget | null = null): Promise<boolean> {
  const exec = wsl ? wslExecFn(wsl.distro, baseExec) : baseExec
  const r = await exec(cliPath, ['auth', 'logout'], { timeoutMs: 20000, env: buildClaudeEnv(process.env, null) }).catch(() => null)
  return r?.code === 0
}

export type ClaudeRole = 'research' | 'code' | 'test' | 'review'
export type ClaudeAuthMode = 'api_key' | 'subscription'

export interface ClaudeRunOptions {
  prompt: string
  /** CodePartner MCP köprüsünün yapılandırma dosyası (`--mcp-config`) */
  mcpConfigPath: string
  /** Kimlik doğrulama yolu: API anahtarı (--bare) veya uygunluk kontrolünden geçmiş abonelik */
  auth: ClaudeAuthMode
  model?: string | null
  maxTurns?: number | null
  appendSystemPrompt?: string | null
  maxBudgetUsd?: number | null
  /** CLI sürümü (sürüme bağlı bayraklar için) */
  version?: string | null
  /** 1.0.7: `--effort` (yalnızca CLI destekliyorsa ve 'default' değilse eklenir) */
  effort?: string | null
  supportsEffort?: boolean
  /** 1.0.4: kullanıcının eklediği resimler (stream-json girdisiyle image bloğu olarak gönderilir) */
  images?: ClaudeImage[]
}

export interface ClaudeImage {
  mime: string
  b64: string
}

/**
 * Komut satırı argümanı olarak verilebilecek en uzun istem. Windows'ta komut satırı ≈32 bin karakterle sınırlı olduğundan
 * daha uzun istemler (ör. ekli belge) ve resimli istemler CLI'a standart girdiden stream-json mesajı olarak verilir.
 */
export const CLAUDE_PROMPT_ARG_MAX = 28_000

export function claudeUsesStdin(o: Pick<ClaudeRunOptions, 'prompt' | 'images'>): boolean {
  // Denetim run-1: '-' ile başlayan istem komut satırında seçenek gibi ayrıştırılmasın diye stdin'den gönderilir
  return (o.images?.length ?? 0) > 0 || o.prompt.length > CLAUDE_PROMPT_ARG_MAX || /^\s*-/.test(o.prompt)
}

/** `--input-format stream-json` için tek kullanıcı mesajı satırı (Claude Code SDK biçimi: metin + base64 resim blokları) */
export function claudeStdinMessage(o: Pick<ClaudeRunOptions, 'prompt' | 'images'>): string {
  const content: Array<Record<string, unknown>> = [{ type: 'text', text: o.prompt }]
  for (const i of o.images ?? []) content.push({ type: 'image', source: { type: 'base64', media_type: i.mime, data: i.b64 } })
  return JSON.stringify({ type: 'user', message: { role: 'user', content } }) + '\n'
}

/** Köprü sunucusunun MCP araç öneki (izin kuralı `mcp__<sunucu>__*`) */
export const BRIDGE_ALLOW_RULE = 'mcp__codepartner__*'

/**
 * Araç ve izin bayrakları. Yerleşik araçların tamamı kapalı (`--tools ""`), yalnızca köprü araçları önceden izinli,
 * geri kalan her şey reddedilir (`dontAsk`). Ask/Auto/Bypass kararları CodePartner tarafında verilir.
 * `bypassPermissions` ve `--dangerously-skip-permissions` asla kullanılmaz.
 */
export function toolArgs(mcpConfigPath: string): string[] {
  return ['--strict-mcp-config', '--mcp-config', mcpConfigPath, '--tools', '', '--allowedTools', BRIDGE_ALLOW_RULE, '--permission-mode', 'dontAsk']
}

export function buildClaudeArgs(o: ClaudeRunOptions): string[] {
  const args = [
    ...(o.auth === 'api_key' ? ['--bare'] : []),
    '-p',
    // Resimli/uzun istem standart girdiden (claudeStdinMessage); kısa metin argüman olarak
    ...(claudeUsesStdin(o) ? ['--input-format', 'stream-json'] : [o.prompt]),
    '--output-format',
    'stream-json',
    '--verbose',
    '--include-partial-messages',
    '--no-session-persistence',
    // Projenin ayar dosyaları (env bloğu, kancalar, izin kuralları) okunmaz; kancalar kapalı
    '--setting-sources',
    'user',
    '--settings',
    '{"disableAllHooks":true}',
    ...toolArgs(o.mcpConfigPath)
  ]
  if (versionAtLeast(o.version ?? null, '2.1.259')) args.push('--permission-prompts', 'none')
  if (o.maxTurns) args.push('--max-turns', String(o.maxTurns))
  if (o.model) args.push('--model', o.model)
  if (o.effort && o.effort !== 'default' && o.supportsEffort && /^(low|medium|high|xhigh|max)$/.test(o.effort)) args.push('--effort', o.effort)
  if (o.appendSystemPrompt) args.push('--append-system-prompt', o.appendSystemPrompt.slice(0, 8000))
  if (o.maxBudgetUsd && o.maxBudgetUsd > 0) args.push('--max-budget-usd', o.maxBudgetUsd.toFixed(4))
  return args
}

/**
 * Alt süreç ortamı: CodePartner sürecindeki Anthropic/Claude değişkenleri (OAuth token, auth token, base URL…) aktarılmaz.
 * API anahtarı modunda yalnızca ANTHROPIC_API_KEY verilir; abonelik modunda hiçbir kimlik bilgisi verilmez — CLI,
 * kullanıcının resmi akışla yaptığı kendi girişini kendisi kullanır.
 */
export function buildClaudeEnv(base: NodeJS.ProcessEnv, apiKey: string | null, extra: Record<string, string> = {}): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {}
  for (const [k, v] of Object.entries(base)) {
    if (/^(ANTHROPIC_|CLAUDE_CODE_|CLAUDE_)/i.test(k)) continue
    env[k] = v
  }
  return { ...env, ...extra, ...(apiKey ? { ANTHROPIC_API_KEY: apiKey } : {}) }
}

/** Köprü için `--mcp-config` içeriği (yalnızca kullanıcı profilindeki geçici dosyaya yazılır; komut satırında belirteç yok) */
export function bridgeMcpConfig(url: string, token: string): string {
  // Sunucu başına `timeout` (ms) aynı zamanda boşta kalma süresinin tabanıdır: Ask modunda kullanıcı onayı beklerken çağrı kesilmez
  return JSON.stringify({ mcpServers: { codepartner: { type: 'http', url, headers: { Authorization: `Bearer ${token}` }, timeout: 86_400_000 } } })
}

// ---------- Abonelik uygunluk kontrolü (Aşama 9.7) ----------
/**
 * code.claude.com/docs/en/legal-and-compliance özeti:
 * - Claude Code'u bir ürün içinde çalıştırmak Ticari Koşulların kabulünü ve şu koşulları gerektirir: ikili dosya
 *   değiştirilmemeli; yerleşik kimlik doğrulama yöntemleri kaldırılmamalı/kısıtlanmamalı; Claude kullanımı son kullanıcı
 *   adına ödenmemeli, satılmamalı veya aracılık edilmemeli (her kullanıcı kendi API anahtarı/abonelik kimliği).
 * - Üçüncü taraf geliştiriciler claude.ai girişini kendi uygulamalarında sunamaz, Claude.ai kimlik bilgilerini/oturum
 *   token'larını toplayamaz/saklayamaz; giriş Anthropic'in kendi akışıyla tamamlanmalıdır.
 * - Bu, son kullanıcının değiştirilmemiş Claude Code ikili dosyasına kendi aboneliğiyle giriş yapmasını engellemez.
 * Bu nedenle abonelik modu varsayılan olarak KAPALIDIR ve yalnızca aşağıdaki kontrollerin hepsi geçerse etkinleşir.
 */
export interface ComplianceCheck {
  id: 'binary' | 'login' | 'commercial' | 'own_account' | 'no_tokens'
  label: string
  pass: boolean
  detail: string
}

export interface SubscriptionAttestation {
  /** CodePartner'ı dağıtan taraf Anthropic Ticari Koşullarını kabul etti ve ürün içinde çalıştırma koşullarına uyuyor */
  commercialTerms: boolean
  /** Kullanıcı kendi aboneliğiyle, kendi bilgisayarında kullanıyor; kullanım başkası adına ödenmiyor/satılmıyor */
  ownAccount: boolean
}

export interface SignatureInfo {
  status: string
  subject: string | null
}

/** Windows Authenticode imzası (değiştirilmemiş resmi ikili dosya göstergesi) */
export async function readSignature(path: string, exec: ExecFn = defaultExec): Promise<SignatureInfo> {
  // Linux (WSL) yolu: Authenticode yok
  if (process.platform !== 'win32' || path.startsWith('/')) return { status: 'Unsupported', subject: null }
  const ps = `$s = Get-AuthenticodeSignature -LiteralPath '${path.replace(/'/g, "''")}'; [pscustomobject]@{ status = "$($s.Status)"; subject = $s.SignerCertificate.Subject } | ConvertTo-Json -Compress`
  const r = await exec('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], { timeoutMs: 20_000 })
  try {
    const j = JSON.parse(r.stdout.trim()) as { status?: string; subject?: string | null }
    return { status: j.status ?? 'Unknown', subject: j.subject ?? null }
  } catch {
    return { status: 'Unknown', subject: null }
  }
}

export function subscriptionCompliance(p: { cli: ClaudeCliStatus; signature: SignatureInfo | null; attest: SubscriptionAttestation }): { allowed: boolean; checks: ComplianceCheck[] } {
  const sigOk = !!p.signature && p.signature.status === 'Valid' && /O="?Anthropic, PBC"?/.test(p.signature.subject ?? '')
  const loginOk = !!p.cli.auth?.loggedIn && p.cli.auth.authMethod === 'claude.ai'
  const checks: ComplianceCheck[] = [
    {
      id: 'binary',
      label: mt('mm5.prov.cmp.binaryLabel'),
      pass: p.cli.installed && sigOk,
      detail: !p.cli.installed ? mt('mm5.prov.cmp.cliMissing') : p.signature?.status === 'Unsupported' ? mt('mm5.prov.cmp.wslSig') : p.signature ? `${mt('mm5.prov.cmp.sigPrefix')}: ${p.signature.status}${p.signature.subject ? ` — ${/CN="?([^",]+)/.exec(p.signature.subject)?.[1] ?? ''}` : ''}` : mt('mm5.prov.cmp.sigUnread')
    },
    {
      id: 'login',
      label: mt('mm5.prov.cmp.loginLabel'),
      pass: loginOk,
      detail: p.cli.auth ? (p.cli.auth.loggedIn ? `authMethod: ${p.cli.auth.authMethod ?? '?'}` : mt('mm5.prov.cmp.notLoggedIn')) : mt('mm5.prov.cmp.loginUnread')
    },
    {
      id: 'commercial',
      label: mt('mm5.prov.cmp.commercialLabel'),
      pass: p.attest.commercialTerms,
      detail: p.attest.commercialTerms ? mt('mm5.prov.cmp.userDistDecl') : mt('mm5.prov.cmp.noDeclCannotVerify')
    },
    {
      id: 'own_account',
      label: mt('mm5.prov.cmp.ownLabel'),
      pass: p.attest.ownAccount,
      detail: p.attest.ownAccount ? mt('mm5.prov.cmp.userDecl') : mt('mm5.prov.cmp.noDecl')
    },
    { id: 'no_tokens', label: mt('mm5.prov.cmp.noTokensLabel'), pass: true, detail: mt('mm5.prov.cmp.byDesign') }
  ]
  return { allowed: checks.every((c) => c.pass), checks }
}

// ---------- stream-json olayları ----------
export type ClaudeEvent =
  | { type: 'init'; sessionId: string | null; model: string | null; tools: string[] }
  | { type: 'text'; delta: string; partial: boolean }
  | { type: 'tool_use'; id: string; name: string; input: Record<string, unknown>; parentToolUseId: string | null }
  | { type: 'tool_result'; toolUseId: string; isError: boolean; content: string }
  | { type: 'retry'; attempt: number; error: string | null }
  | { type: 'permission_denied'; tool: string | null }
  | ({ type: 'rate_limit' } & Omit<ClaudeRateLimit, 'observedAt'>)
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
/** Saniye cinsinden unix zamanını ms'ye çevirir (CLI `resetsAt` değerleri saniyedir) */
const secToMs = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? (v < 1e12 ? v * 1000 : v) : null)
const frac = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null)

/**
 * Claude Code'un `rate_limit_event` mesajındaki `rate_limit_info` (abonelik kotası; CLI'ın kendi çıktısı, token
 * içermez). `unifiedWindows` CLI şemasında @internal işaretli olduğundan varsa kullanılır, yoksa yalnızca üst düzey
 * alanlar (o an sınırlayan pencere) alınır. API anahtarı oturumlarında pencereler gelmez.
 */
export function parseRateLimitInfo(raw: unknown): Omit<ClaudeRateLimit, 'observedAt'> | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  const status = r.status === 'allowed' || r.status === 'allowed_warning' || r.status === 'rejected' ? r.status : null
  if (!status) return null
  const win = (w: unknown): ClaudeRateWindow | null => {
    if (!w || typeof w !== 'object') return null
    const o = w as Record<string, unknown>
    const utilization = frac(o.utilization)
    return utilization === null ? null : { utilization, resetsAt: secToMs(o.resetsAt) }
  }
  const uw = (r.unifiedWindows ?? {}) as Record<string, unknown>
  const type = typeof r.rateLimitType === 'string' ? r.rateLimitType : null
  const top = frac(r.utilization)
  const topWin: ClaudeRateWindow | null = top === null ? null : { utilization: top, resetsAt: secToMs(r.resetsAt) }
  return {
    status,
    rateLimitType: type,
    utilization: top,
    resetsAt: secToMs(r.resetsAt),
    fiveHour: win(uw.five_hour) ?? (type === 'five_hour' ? topWin : null),
    sevenDay: win(uw.seven_day) ?? (type === 'seven_day' ? topWin : null)
  }
}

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
  if (type === 'rate_limit_event') {
    const rl = parseRateLimitInfo(j.rate_limit_info)
    return rl ? [{ type: 'rate_limit', ...rl }] : []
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
export function startClaudeProcess(p: { command: string; prefixArgs?: string[]; args: string[]; cwd: string; env: NodeJS.ProcessEnv; signal: AbortSignal; stdin?: string }): ClaudeProcessHandle {
  const child: ChildProcess = spawn(p.command, [...(p.prefixArgs ?? []), ...p.args], { cwd: p.cwd, env: p.env, windowsHide: true, stdio: [p.stdin ? 'pipe' : 'ignore', 'pipe', 'pipe'] })
  if (p.stdin && child.stdin) {
    child.stdin.on('error', () => {}) // süreç erken çıkarsa yazma hatası yutulur (çıkış kodu ve stderr raporlanır)
    child.stdin.end(p.stdin, 'utf8')
  }
  let stderr = ''
  child.stderr?.on('data', (d: Buffer) => {
    stderr = (stderr + d.toString('utf8')).slice(-8000)
  })
  let killRequested = false
  const kill = (): void => {
    if (child.exitCode !== null || killRequested) return
    killRequested = true
    if (process.platform === 'win32' && child.pid) {
      // Alt süreç ağacıyla birlikte (Claude'un başlattığı araçlar dahil)
      execFile('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true }, () => {})
    } else child.kill('SIGTERM')
    // Takılan süreç SIGTERM'i yok sayabilir: 4 sn sonra SIGKILL; 2 sn sonra hâlâ kapanmadıysa akışlar
    // zorla kapatılır, böylece olay döngüsü ve `exit` sonsuza dek beklemez (donmuş "yanıt bekleniyor" durumu).
    const hard = setTimeout(() => {
      if (child.exitCode !== null || child.signalCode !== null) return
      try {
        child.kill('SIGKILL')
      } catch {
        /* süreç zaten yok */
      }
      const drop = setTimeout(() => {
        if (child.exitCode !== null || child.signalCode !== null) return
        child.stdout?.destroy()
        child.stderr?.destroy()
        stderr += '\n[süreç sonlandırılamadı; akışlar zorla kapatıldı]'
        forceResolve?.()
      }, 2000)
      drop.unref?.()
    }, 4000)
    hard.unref?.()
  }
  let forceResolve: (() => void) | undefined
  const onAbort = (): void => kill()
  p.signal.addEventListener('abort', onAbort, { once: true })
  if (p.signal.aborted) onAbort() // sinyal süreç başlamadan önce iptal edildiyse
  const exit = new Promise<{ code: number | null; stderr: string }>((resolve) => {
    forceResolve = () => {
      p.signal.removeEventListener('abort', onAbort)
      resolve({ code: null, stderr })
    }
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
