// Git araçları: git doğrudan argv ile çalıştırılır (kabuk yok), proje kökünde.
import { execFile } from 'node:child_process'
import { z } from 'zod'
import { resolveWithinRoot } from '../security/paths'
import { childEnv } from '../terminal/pty-manager'
import { defineTool, ToolError, type ToolDefinition } from './types'

const MAX = 30_000

/** `out` = stdout + stderr (insan için); `stdout` = yalnızca standart çıktı (ayrıştırma için) */
export function git(cwd: string, args: string[], signal?: AbortSignal): Promise<{ code: number; out: string; stdout: string }> {
  return new Promise((resolve, reject) => {
    execFile(
      'git',
      ['-c', 'core.quotepath=false', '-c', 'color.ui=false', '--no-pager', ...args],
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
const checkPaths = (root: string, paths: string[]): string[] =>
  paths.map((p) => (p === '.' ? root : resolveWithinRoot(root, p, { allowSensitive: true })))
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
    description: 'Değişikliklerin diff çıktısını gösterir. staged=true ise index ile HEAD farkı.',
    category: 'git',
    schema: z.object({ staged: z.boolean().default(false), path: z.string().max(1000).optional() }),
    risk: (a, c) => {
      if (a.path) checkPaths(c.projectRoot, [a.path])
      return read
    },
    summarize: (a) => `git diff${a.staged ? ' --staged' : ''}${a.path ? ` ${a.path}` : ''}`,
    execute: (a, ctx) => run(ctx.projectRoot, ['diff', ...(a.staged ? ['--staged'] : []), '--', ...(a.path ? [a.path] : [])], ctx.signal)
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
      run(ctx.projectRoot, ['log', `-${a.limit}`, '--date=short', '--pretty=format:%h %ad %an  %s', '--', ...(a.path ? [a.path] : [])], ctx.signal)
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
