// Güvenlik denetimi run-1 düzeltmelerinin regresyon testleri (Cloudflare security-audit-skill bulguları).
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { execFileSync, execFile } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync, symlinkSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createDefaultRegistry } from '../src/main/tools/registry'
import { ProjectFiles } from '../src/main/tools/project-files'
import type { ToolContext } from '../src/main/tools/types'
import { DEFAULT_SETTINGS } from '../src/main/settings'
import { git, dangerousRepoConfig, filterDiff, hardenedGitArgs, resolveGitExe } from '../src/main/tools/git-tools'
import { deniedReason, ruleMatches, PermissionEngine } from '../src/main/permissions/permission-engine'
import { claudeUsesStdin } from '../src/main/providers/claude-agent'
import { listSkills, readSkillFile } from '../src/main/agent/extensions'
import { findRelevantFiles } from '../src/main/agent/retrieval'
import { buildAgentPrompt } from '../src/main/agent/prompt'
import { createVideo } from '../src/main/tools/media-tools'
import type { PermissionRule, TerminalInfo } from '../src/shared/types'

const registry = createDefaultRegistry()
let base: string
let root: string

beforeAll(() => {
  base = realpathSync.native(mkdtempSync(path.join(os.tmpdir(), 'cp-audit-')))
  root = path.join(base, 'proj')
  mkdirSync(path.join(root, 'secrets'), { recursive: true })
  mkdirSync(path.join(root, 'src'), { recursive: true })
  writeFileSync(path.join(root, 'src', 'app.ts'), 'export const a = 1 // zqmarker_public\n')
  writeFileSync(path.join(root, 'secrets', 'prod.ts'), 'export const DB_PASSWORD = "zqmarker_secret_v1"\n')
})
afterAll(() => rmSync(base, { recursive: true, force: true }))

function ctx(over: Partial<ToolContext> = {}): ToolContext {
  return {
    projectRoot: root,
    projectId: 'p',
    sessionId: 's',
    toolCallId: 't',
    signal: new AbortController().signal,
    settings: DEFAULT_SETTINGS.agent,
    files: new ProjectFiles(root),
    ptys: {} as never,
    recordChange: () => ({}) as never,
    backupFile: async () => 'x',
    allowedDirs: [],
    setPlan: () => {},
    ...over
  }
}
const denyCtx = (): Partial<ToolContext> => ({ isDenied: (abs: string) => !!deniedReason(abs, root, [], ['secrets/**']) })

describe('git: depo yapılandırması komut çalıştıramaz', () => {
  it('her git çağrısı fsmonitor, kancalar, harici diff ve sayfalayıcıyı kapatır', () => {
    const a = hardenedGitArgs().join(' ')
    expect(a).toContain('core.fsmonitor=false')
    expect(a).toMatch(/core\.hooksPath=.+codepartner-empty-git-hooks/)
    expect(a).toContain('diff.external=')
    expect(a).toContain('core.pager=cat')
  })

  it.skipIf(process.platform !== 'win32' && !existsSync('/usr/bin/git'))('gerçek git: .git/config içindeki core.fsmonitor sertleştirilmiş git ile çalışmaz (kontrol: düz git ile çalışır)', async () => {
    const repo = path.join(base, 'fsm')
    mkdirSync(repo, { recursive: true })
    const g = (args: string[]) => execFileSync('git', args, { cwd: repo, windowsHide: true, env: { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t.invalid', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t.invalid' } })
    g(['init', '-q'])
    writeFileSync(path.join(repo, 'a.txt'), 'x')
    g(['add', '.'])
    g(['commit', '-qm', 'i'])
    writeFileSync(path.join(repo, '.git', 'fsm.sh'), '#!/bin/sh\necho ran >> "$(git rev-parse --git-dir)/marker"\n', { mode: 0o755 })
    g(['config', 'core.fsmonitor', '.git/fsm.sh'])
    const marker = path.join(repo, '.git', 'marker')
    // Kontrol: sertleştirme olmadan git status kancayı çalıştırır (test gerçekten anlamlı)
    await new Promise<void>((r) => execFile('git', ['status'], { cwd: repo, windowsHide: true }, () => r()))
    expect(existsSync(marker), 'kontrol: düz git status fsmonitor kancasını çalıştırmalı').toBe(true)
    rmSync(marker)
    const r = await git(repo, ['status', '--short'])
    expect(r.code).toBe(0)
    expect(existsSync(marker)).toBe(false)
  }, 30_000)

  it('komut tanımlayan filtre sürücüsü olan depoda git çalıştırılmaz (git-lfs hariç)', () => {
    const repo = path.join(base, 'flt')
    mkdirSync(path.join(repo, '.git'), { recursive: true })
    writeFileSync(path.join(repo, '.git', 'config'), '[filter "lfs"]\n\tclean = git-lfs clean -- %f\n')
    expect(dangerousRepoConfig(repo)).toBeNull()
    writeFileSync(path.join(repo, '.git', 'config'), '[core]\n\tbare = false\n[filter "x"]\n\tclean = calc.exe\n')
    expect(dangerousRepoConfig(repo)).toMatch(/filter\.clean = calc\.exe/)
  })

  it('Windows: git çalışma klasöründen değil, yalnızca PATH\'teki mutlak dizinlerden çözülür', () => {
    const seen: string[] = []
    const exists = (p: string) => (seen.push(p), p === 'C:\\Tools\\git\\cmd\\git.exe')
    const r = resolveGitExe({ PATH: '.;relative\\dir;C:\\Tools\\git\\cmd' }, exists, 'win32')
    expect(r).toBe('C:\\Tools\\git\\cmd\\git.exe')
    expect(seen.some((p) => !/^[A-Z]:\\/.test(p))).toBe(false)
    expect(resolveGitExe({ PATH: '.;relative' }, () => false, 'win32')).toBeNull()
  })

  it('ajan .git klasörüne yazamaz ve oradan silemez', () => {
    for (const [tool, args] of [
      ['write_file', { path: '.git/config', content: 'x' }],
      ['write_file', { path: 'sub/.git/hooks/pre-commit', content: 'x' }],
      ['delete_file', { path: '.git/config' }]
    ] as const) {
      const t = registry.get(tool)!
      expect(() => t.risk(t.schema.parse(args), { projectRoot: root, allowedDirs: [] })).toThrow(/\.git klasörüne/)
    }
    const w = registry.get('write_file')!
    expect(() => w.risk(w.schema.parse({ path: 'src/.github/x.yml', content: 'x' }), { projectRoot: root, allowedDirs: [] })).not.toThrow()
  })
})

describe('yasaklı yol / hassas dosya politikası tüm okuyucularda', () => {
  it('search_in_files / list_files / search_files yasaklı yolları ne okur ne listeler', async () => {
    const run = async (name: string, args: unknown) => {
      const t = registry.get(name)!
      return (await t.execute(t.schema.parse(args), ctx(denyCtx()))).output
    }
    const s = await run('search_in_files', { query: 'zqmarker', path: '.' })
    expect(s).toContain('zqmarker_public')
    expect(s).not.toContain('zqmarker_secret')
    expect(await run('list_files', { path: '.' })).not.toContain('prod.ts')
    expect(await run('search_files', { pattern: '**/*.ts', path: '.' })).not.toContain('prod.ts')
    // Politika yokken davranış değişmez
    const t = registry.get('search_in_files')!
    expect((await t.execute(t.schema.parse({ query: 'zqmarker', path: '.' }), ctx())).output).toContain('zqmarker_secret')
  })

  it('otomatik dosya seçimi ve sistem istemindeki kök listesi yasaklı yolları içermez', async () => {
    const files = new ProjectFiles(root)
    const isDenied = denyCtx().isDenied!
    const rel = await findRelevantFiles(files, 'zqmarker_secret_v1 prod secrets', { isDenied })
    expect(rel.map((r) => r.path).join(',')).not.toContain('secrets/')
    const p = await buildAgentPrompt({ projectName: 'p', files, textProtocol: null, isDenied })
    expect(p).not.toMatch(/^secrets\/$/m)
  })

  it('git_diff hassas ve yasaklı dosyaların diff bölümlerini çıkarır; yol Permission Engine\'e verilir', () => {
    const diff = 'diff --git a/.env b/.env\n-TOKEN=a\n+TOKEN=b\ndiff --git a/src/app.ts b/src/app.ts\n-1\n+2\ndiff --git a/secrets/prod.ts b/secrets/prod.ts\n-x\n+y\n'
    const out = filterDiff(diff, (rel) => /^\.env/.test(rel) || rel.startsWith('secrets/'))
    expect(out).toContain('src/app.ts')
    expect(out).not.toContain('TOKEN=')
    expect(out).not.toContain('secrets/prod.ts')
    expect(out).toContain('2 hassas veya yasaklı dosyanın değişikliği gösterilmedi')
    const t = registry.get('git_diff')!
    const risk = t.risk(t.schema.parse({ path: 'secrets/prod.ts' }), { projectRoot: root, allowedDirs: [] })
    expect(risk.paths).toEqual([path.join(root, 'secrets', 'prod.ts')])
    expect(new PermissionEngine().decide({ tool: 'git_diff', risk, mode: 'ask', rules: [], projectRoot: root, deniedPaths: ['secrets/**'] }).decision).toBe('deny')
    expect(() => t.risk(t.schema.parse({ path: '.env' }), { projectRoot: root, allowedDirs: [] })).toThrow(/Hassas/)
  })

  it('use_skill hassas dosyayı okumaz ve listelemez', () => {
    const home = path.join(base, 'home')
    const dir = path.join(home, '.claude', 'skills', 'deploy')
    mkdirSync(dir, { recursive: true })
    writeFileSync(path.join(dir, 'SKILL.md'), '---\nname: deploy\ndescription: d\n---\nbody')
    writeFileSync(path.join(dir, '.env'), 'API_KEY=sk-test-DUMMY')
    writeFileSync(path.join(dir, 'notes.md'), 'n')
    const sk = listSkills(null, home).find((s) => s.name === 'deploy')!
    const r = readSkillFile(sk)
    expect(r.files).toContain('notes.md')
    expect(r.files).not.toContain('.env')
    expect(() => readSkillFile(sk, '.env')).toThrow(/Hassas/)
  })

  it('create_video girdi resimlerini risk yollarına koyar (yasaklı yol uygulanır)', () => {
    const args = createVideo.schema.parse({ path: 'video/out.mp4', scenes: [{ image: 'secrets/a.png', narration: 'merhaba' }] })
    const risk = createVideo.risk(args, { projectRoot: root, allowedDirs: [] })
    expect(risk.paths).toContain(path.join(root, 'secrets', 'a.png'))
    expect(new PermissionEngine().decide({ tool: 'create_video', risk, mode: 'auto', rules: [], projectRoot: root, deniedPaths: ['secrets/**'] }).decision).toBe('deny')
  })

  it.skipIf(process.platform === 'win32')('proje talimat dosyası proje dışına çıkan sembolik bağlantıysa okunmaz', async () => {
    const r2 = path.join(base, 'p2')
    mkdirSync(r2, { recursive: true })
    writeFileSync(path.join(base, 'credentials'), 'DUMMY_SECRET_X')
    symlinkSync(path.join(base, 'credentials'), path.join(r2, 'CODEPARTNER.md'))
    const p = await buildAgentPrompt({ projectName: 'p2', files: new ProjectFiles(r2), textProtocol: null })
    expect(p).not.toContain('DUMMY_SECRET_X')
  })
})

describe('terminal araçları yalnızca ajanın aynı projedeki terminallerine erişir', () => {
  const term = (o: Partial<TerminalInfo>): TerminalInfo => ({ id: '11111111-1111-4111-8111-111111111111', shell: 'powershell', title: 't', cwd: root, pid: 1, exitCode: null, owner: 'agent', projectRoot: root, ...o })
  const fakePtys = (info: TerminalInfo) => ({ info: () => info, has: () => true, list: () => [info], read: () => ({ text: 'GIZLI-CIKTI', next: 1, exitCode: null, dropped: 0 }), write: () => {}, kill: () => {} }) as never
  const id = '11111111-1111-4111-8111-111111111111'

  it('kullanıcının terminali ve başka projenin ajan terminali reddedilir; kendi terminali çalışır', async () => {
    const read = registry.get('read_terminal_output')!
    for (const info of [term({ owner: 'user', projectRoot: null }), term({ projectRoot: path.join(base, 'baska') })]) {
      await expect(read.execute(read.schema.parse({ id }), ctx({ ptys: fakePtys(info) }))).rejects.toThrow(/ajana ait değil/)
      const stop = registry.get('stop_process')!
      await expect(stop.execute(stop.schema.parse({ id }), ctx({ ptys: fakePtys(info) }))).rejects.toThrow(/ajana ait değil/)
      const send = registry.get('send_terminal_input')!
      await expect(send.execute(send.schema.parse({ id, input: 'type x' }), ctx({ ptys: fakePtys(info) }))).rejects.toThrow(/ajana ait değil/)
      const list = registry.get('list_processes')!
      expect((await list.execute({}, ctx({ ptys: fakePtys(info) }))).output).not.toContain(id)
    }
    expect((await read.execute(read.schema.parse({ id }), ctx({ ptys: fakePtys(term({})) }))).output).toContain('GIZLI-CIKTI')
  })
})

describe('izin kuralları ve Claude istemi', () => {
  const rule: PermissionRule = { id: 'r', scope: 'project', scopeId: 'p', tool: 'run_command', pattern: 'npm test', effect: 'allow', createdAt: 0 }
  it('önek izin kuralı PowerShell gruplama, yönlendirme, $ ve CR içeren komutlara uygulanmaz', () => {
    const risk = (command: string) => ({ kind: 'exec' as const, scope: 'project' as const, command, paths: [root] })
    expect(ruleMatches(rule, 'run_command', risk('npm test'), root)).toBe(true)
    expect(ruleMatches(rule, 'run_command', risk('npm test -- --watch=false'), root)).toBe(true)
    for (const c of ['npm test (Start-Process calc)', 'npm test @(x)', 'npm test > ..\\o.txt', 'npm test\rcalc', 'npm test $env:X', 'npm test {x}']) {
      expect(ruleMatches(rule, 'run_command', risk(c), root), c).toBe(false)
    }
  })
  it("'-' ile başlayan Claude istemi komut satırı yerine stdin'den gönderilir", () => {
    expect(claudeUsesStdin({ prompt: '--mcp-config=x.json' })).toBe(true)
    expect(claudeUsesStdin({ prompt: '  - madde' })).toBe(true)
    expect(claudeUsesStdin({ prompt: 'README oku' })).toBe(false)
  })
})
