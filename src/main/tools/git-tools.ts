// Git araçları: git doğrudan argv ile çalıştırılır (kabuk yok), proje kökünde.
// Güvenlik (denetim run-1): depo içeriği git aracılığıyla komut çalıştıramaz —
//  - git ikilisi PATH'teki mutlak dizinlerden çözülür; Windows'ta çalışma dizinindeki (proje kökü) git.exe aranmaz
//  - core.fsmonitor, hooks, harici diff/textconv ve sayfalayıcı her çağrıda etkisizleştirilir
//  - depo yapılandırmasında komut tanımlayan filtre sürücüsü (filter.*.clean/smudge/process) varsa git çalıştırılmaz
import { execFile } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { z } from 'zod'
import { isSensitivePath, resolveWithinRoot } from '../security/paths'
import { childEnv } from '../terminal/pty-manager'
import { wslSafeDirectories } from '../wsl'
import { defineTool, ToolError, type ToolDefinition } from './types'

const MAX = 30_000

let gitPath: string | null | undefined
/** git ikilisinin mutlak yolu: yalnızca PATH'teki mutlak dizinler ve bilinen kurulum yerleri (çalışma dizini asla) */
export function resolveGitExe(env: NodeJS.ProcessEnv = process.env, exists: (p: string) => boolean = existsSync, platform: NodeJS.Platform = process.platform): string | null {
  if (platform !== 'win32') return 'git' // POSIX execvp çalışma dizinini aramaz
  const dirs = (env.PATH ?? env.Path ?? '')
    .split(';')
    .map((d) => d.trim().replace(/^"|"$/g, ''))
    .filter((d) => /^[a-zA-Z]:[\\/]/.test(d))
  const pf = [env.ProgramFiles, env['ProgramFiles(x86)'], env.LOCALAPPDATA ? `${env.LOCALAPPDATA}\\Programs` : undefined].filter(Boolean) as string[]
  for (const d of [...dirs, ...pf.map((p) => `${p}\\Git\\cmd`)]) {
    const full = `${d.replace(/[\\/]+$/, '')}\\git.exe`
    if (exists(full)) return full
  }
  return null
}
function gitExe(): string {
  if (gitPath === undefined) gitPath = resolveGitExe()
  if (!gitPath) throw new ToolError('Git bulunamadı. Git for Windows kurulu mu?')
  return gitPath
}

let hooksDir: string | null = null
function emptyHooksDir(): string {
  if (!hooksDir) {
    hooksDir = path.join(os.tmpdir(), 'codepartner-empty-git-hooks')
    mkdirSync(hooksDir, { recursive: true })
  }
  return hooksDir
}

/** Depo yapılandırmasının komut çalıştırmasını engelleyen sabit ayarlar (her git çağrısının başına eklenir) */
export function hardenedGitArgs(): string[] {
  return ['-c', 'core.fsmonitor=false', '-c', `core.hooksPath=${emptyHooksDir()}`, '-c', 'diff.external=', '-c', 'core.pager=cat', '-c', 'protocol.ext.allow=never']
}

/** .git/config içinde komut tanımlayan filtre sürücüsü var mı (git-lfs hariç); varsa açıklama döndürür */
export function dangerousRepoConfig(cwd: string): string | null {
  let text: string
  try {
    text = readFileSync(path.join(cwd, '.git', 'config'), 'utf8')
  } catch {
    return null
  }
  let section = ''
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim()
    const sec = /^\[\s*([^\]\s"]+)/.exec(line)
    if (sec) {
      section = sec[1]!.toLowerCase()
      continue
    }
    const kv = /^([A-Za-z][\w-]*)\s*=\s*(.*)$/.exec(line)
    if (!kv || section !== 'filter') continue
    const key = kv[1]!.toLowerCase()
    const val = kv[2]!.trim().replace(/^"|"$/g, '')
    if ((key === 'clean' || key === 'smudge' || key === 'process') && val && !/^git-lfs(\s|$)/.test(val)) return `.git/config: filter.${key} = ${val.slice(0, 80)}`
  }
  return null
}

/** `out` = stdout + stderr (insan için); `stdout` = yalnızca standart çıktı (ayrıştırma için) */
export function git(cwd: string, args: string[], signal?: AbortSignal): Promise<{ code: number; out: string; stdout: string }> {
  return new Promise((resolve, reject) => {
    let file: string
    try {
      file = gitExe()
    } catch (e) {
      return reject(e)
    }
    const danger = dangerousRepoConfig(cwd)
    if (danger) return reject(new ToolError(`Depo yapılandırması komut çalıştıran bir git filtresi tanımlıyor (${danger}); güvenlik için git çalıştırılmadı.`))
    execFile(
      file,
      [...hardenedGitArgs(), ...wslSafeDirectories(cwd).flatMap((d) => ['-c', `safe.directory=${d}`]), '-c', 'core.quotepath=false', '-c', 'color.ui=false', '--no-pager', ...args],
      { cwd, windowsHide: true, maxBuffer: 20 * 1024 * 1024, env: childEnv({ GIT_TERMINAL_PROMPT: '0', LC_ALL: 'C.UTF-8' }), signal },
      (err, stdout, stderr) => {
        if (err && (err as NodeJS.ErrnoException).code === 'ENOENT') return reject(new ToolError('Git bulunamadı. Git for Windows kurulu mu?'))
        if (err && (err as { name?: string }).name === 'AbortError') return reject(err)
        const code = err ? (typeof (err as { code?: unknown }).code === 'number' ? ((err as { code: number }).code) : 1) : 0
        const out = `${stdout}${stderr ? (stdout ? '\n' : '') + stderr : ''}`
        resolve({ code, out: out.length > MAX ? out.slice(0, MAX) + '\n… (kısaltıldı)' : out, stdout })
      }
    )
  })
}

async function run(root: string, args: string[], signal: AbortSignal): Promise<{ output: string; isError?: boolean }> {
  const r = await git(root, args, signal)
  return { output: `$ git ${args.join(' ')}\n${r.out.trimEnd() || '(çıktı yok)'}${r.code ? `\n[çıkış kodu ${r.code}]` : ''}`, isError: r.code !== 0 }
}

const pathList = z.array(z.string().min(1).max(1000)).min(1).max(500)
const checkPaths = (root: string, paths: string[], allowSensitive = true): string[] =>
  paths.map((p) => (p === '.' ? root : resolveWithinRoot(root, p, { allowSensitive })))

/** `diff --git a/X b/Y` bölümlerinden X veya Y gizlenmesi gerekenleri çıkarır; çıkarılanları bir notla belirtir */
/** 2.1: `git diff --stat` çıktısından hassas/yasaklı dosya satırlarını çıkarır (yeniden adlandırmada `a => b` iki yol da denetlenir) */
export function filterStat(out: string, hide: (rel: string) => boolean): string {
  let dropped = 0
  const kept = out.split('\n').filter((line) => {
    const m = /^\s*(.+?)\s+\|\s+/.exec(line)
    if (!m) return true
    const raw = m[1]!.trim()
    const paths = raw.includes(' => ') ? raw.replace(/[{}]/g, '').split(' => ') : [raw]
    if (paths.some((p) => hide(p.trim()))) {
      dropped++
      return false
    }
    return true
  })
  return kept.join('\n') + (dropped ? `\n(${dropped} hassas/yasaklı dosya özetten çıkarıldı)` : '')
}

export function filterDiff(out: string, hide: (rel: string) => boolean): string {
  let dropped = 0
  const kept = out.split(/(?=^diff --git )/m).filter((sec) => {
    const m = /^diff --git a\/(.+?) b\/(.+)$/m.exec(sec)
    if (m && (hide(m[1]!) || hide(m[2]!))) {
      dropped++
      return false
    }
    return true
  })
  return kept.join('') + (dropped ? `\n(${dropped} hassas veya yasaklı dosyanın değişikliği gösterilmedi)` : '')
}
// Seçenek enjeksiyonunu önlemek için '-' ile başlayan değerler reddedilir.
const safeRef = z.string().min(1).max(250).regex(/^[^-\s][^\s~^:?*[\\]*$/, 'Geçersiz dal/ref adı')

const read = { kind: 'read', scope: 'project' } as const
const write = { kind: 'write', scope: 'project' } as const

export const GIT_TOOLS: ToolDefinition[] = [
  defineTool({
    name: 'git_status',
    description: 'Çalışma ağacının durumunu kısa biçimde gösterir (dal + değişen dosyalar).',
    category: 'git',
    schema: z.object({}),
    risk: () => read,
    summarize: () => 'git status',
    execute: (_a, ctx) => run(ctx.projectRoot, ['status', '--short', '--branch'], ctx.signal)
  }),
  defineTool({
    name: 'git_diff',
    description:
      'Değişikliklerin diff çıktısını gösterir. staged=true ise index ile HEAD farkı. Önce summary=true ile hangi dosyaların ne kadar değiştiğine bak (az token), sonra gerekirse path ile tek dosyanın diff çıktısını al. context: değişiklik çevresindeki satır sayısı (varsayılan 3).',
    category: 'git',
    schema: z.object({
      staged: z.boolean().default(false),
      path: z.string().max(1000).optional(),
      summary: z.boolean().default(false).describe('Yalnızca dosya başına değişiklik özeti (--stat)'),
      context: z.number().int().min(0).max(10).optional().describe('Değişiklik çevresindeki satır sayısı')
    }),
    // Denetim run-1: yol Permission Engine'e verilir (yasaklı dizin/yol kuralları uygulanır); hassas ve yasaklı dosyaların
    // diff bölümleri çıktıdan çıkarılır (read_file ile aynı politika)
    risk: (a, c) => ({ ...read, paths: a.path ? checkPaths(c.projectRoot, [a.path], false) : [c.projectRoot] }),
    summarize: (a) => `git diff${a.staged ? ' --staged' : ''}${a.summary ? ' --stat' : ''}${a.path ? ` ${a.path}` : ''}`,
    execute: async (a, ctx) => {
      // 2.1: --stat ile token tasarrufu; -U<n> ile bağlam satırı ayarı
      const args = ['diff', '--no-ext-diff', '--no-textconv', ...(a.staged ? ['--staged'] : []), ...(a.summary ? ['--stat=200'] : []), ...(a.context !== undefined && !a.summary ? [`-U${a.context}`] : []), '--', ...(a.path ? [a.path] : [])]
      const r = await git(ctx.projectRoot, args, ctx.signal)
      const hidden = (rel: string): boolean => isSensitivePath(rel) || !!ctx.isDenied?.(path.join(ctx.projectRoot, rel))
      const out = a.summary ? filterStat(r.out, hidden) : filterDiff(r.out, hidden)
      return { output: `$ git ${args.join(' ')}\n${out.trimEnd() || '(çıktı yok)'}${r.code ? `\n[çıkış kodu ${r.code}]` : ''}`, isError: r.code !== 0 }
    }
  }),
  defineTool({
    name: 'git_log',
    description: 'Son commitleri listeler.',
    category: 'git',
    schema: z.object({ limit: z.number().int().min(1).max(200).default(20), path: z.string().max(1000).optional() }),
    risk: (a, c) => {
      if (a.path) checkPaths(c.projectRoot, [a.path])
      return read
    },
    summarize: (a) => `git log -${a.limit}`,
    execute: (a, ctx) =>
      run(ctx.projectRoot, ['log', '--no-ext-diff', '--no-textconv', `-${a.limit}`, '--date=short', '--pretty=format:%h %ad %an  %s', '--', ...(a.path ? [a.path] : [])], ctx.signal)
  }),
  defineTool({
    name: 'git_branch',
    description: 'Dalları listeler; name verilirse yeni dal oluşturur (geçiş yapmaz).',
    category: 'git',
    schema: z.object({ name: safeRef.optional() }),
    risk: (a) => (a.name ? write : read),
    summarize: (a) => (a.name ? `git branch ${a.name}` : 'git branch'),
    execute: (a, ctx) => run(ctx.projectRoot, a.name ? ['branch', a.name] : ['branch', '--all', '-vv'], ctx.signal)
  }),
  defineTool({
    name: 'git_checkout',
    description: 'Başka bir dala geçer; create=true ise yeni dal oluşturup geçer.',
    category: 'git',
    schema: z.object({ target: safeRef, create: z.boolean().default(false) }),
    risk: () => write,
    summarize: (a) => `git switch ${a.create ? '-c ' : ''}${a.target}`,
    execute: (a, ctx) => run(ctx.projectRoot, ['switch', ...(a.create ? ['-c'] : []), a.target], ctx.signal)
  }),
  defineTool({
    name: 'git_add',
    description: 'Dosyaları index\'e ekler ("." tüm değişiklikler).',
    category: 'git',
    schema: z.object({ paths: pathList }),
    risk: (a, c) => {
      return { ...write, paths: checkPaths(c.projectRoot, a.paths) }
    },
    summarize: (a) => `git add ${a.paths.join(' ')}`,
    execute: (a, ctx) => run(ctx.projectRoot, ['add', '--', ...a.paths], ctx.signal)
  }),
  defineTool({
    name: 'git_commit',
    description: 'Index\'teki değişiklikleri verilen mesajla commit eder.',
    category: 'git',
    schema: z.object({ message: z.string().trim().min(1).max(5000) }),
    risk: () => write,
    summarize: (a) => `git commit -m "${a.message.split('\n')[0]!.slice(0, 80)}"`,
    execute: (a, ctx) => run(ctx.projectRoot, ['commit', '-m', a.message], ctx.signal)
  }),
  defineTool({
    name: 'git_restore',
    description: 'Dosyalardaki commitlenmemiş değişiklikleri geri alır (geri alınamaz). staged=true ise yalnızca index\'ten çıkarır.',
    category: 'git',
    schema: z.object({ paths: pathList, staged: z.boolean().default(false) }),
    risk: (a, c) => {
      const paths = checkPaths(c.projectRoot, a.paths)
      return a.staged ? { ...write, paths } : { kind: 'delete', scope: 'project', paths }
    },
    summarize: (a) => `git restore ${a.staged ? '--staged ' : ''}${a.paths.join(' ')}`,
    execute: (a, ctx) => run(ctx.projectRoot, ['restore', ...(a.staged ? ['--staged'] : []), '--', ...a.paths], ctx.signal)
  })
] as ToolDefinition[]
