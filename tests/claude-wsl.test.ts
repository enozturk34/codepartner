import { describe, it, expect, afterEach } from 'vitest'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import os from 'node:os'
import path from 'node:path'
import { claudeCliStatus, currentClaudeWsl, openOfficialLogin, prepareClaudeWslLaunch, wslExecFn, type ExecFn } from '../src/main/providers/claude-agent'
import { ClaudeToolBridge } from '../src/main/agent/claude-bridge'
import { setWslConfig, wslCanReach, wslHostAddress } from '../src/main/wsl'

afterEach(() => setWslConfig({ environment: 'windows', wslDistro: '' }))

describe('Claude Agent — WSL', () => {
  it('currentClaudeWsl yalnızca WSL seçiliyken hedef verir', () => {
    expect(currentClaudeWsl()).toBeNull()
    if (process.platform === 'win32') {
      setWslConfig({ environment: 'wsl', wslDistro: 'Ubuntu' })
      expect(currentClaudeWsl()).toEqual({ distro: 'Ubuntu' })
    }
  })

  it('wslExecFn komutu wsl.exe -d X -e ile sarar', async () => {
    const calls: Array<{ file: string; args: string[] }> = []
    const base: ExecFn = async (file, args) => {
      calls.push({ file, args })
      return { stdout: '', stderr: '', code: 0 }
    }
    await wslExecFn('Ubuntu', base)('/home/u/.local/bin/claude', ['--version'], { timeoutMs: 1000 })
    await wslExecFn('', base)('claude', ['x'], { timeoutMs: 1000 })
    expect(calls[0]).toEqual({ file: 'wsl.exe', args: ['-d', 'Ubuntu', '-e', '/home/u/.local/bin/claude', '--version'] })
    expect(calls[1]).toEqual({ file: 'wsl.exe', args: ['-e', 'claude', 'x'] })
  })

  it('claudeCliStatus WSL modunda Linux yolunu bulur ve komutları wsl.exe ile çalıştırır', async () => {
    const calls: string[][] = []
    const base: ExecFn = async (file, args) => {
      calls.push([file, ...args])
      if (args.includes('bash')) return { stdout: 'profil gürültüsü\n/home/u/.local/bin/claude\n', stderr: '', code: 0 }
      if (args.includes('--version')) return { stdout: '2.1.300 (Claude Code)', stderr: '', code: 0 }
      if (args.includes('--help')) return { stdout: '--effort', stderr: '', code: 0 }
      return { stdout: '{"loggedIn":true,"authMethod":"claude.ai"}', stderr: '', code: 0 }
    }
    const st = await claudeCliStatus(base, null, { distro: 'Ubuntu' })
    expect(st).toMatchObject({ installed: true, path: '/home/u/.local/bin/claude', version: '2.1.300', supportsEffort: true })
    expect(calls.every((c) => c[0] === 'wsl.exe' && c[1] === '-d')).toBe(true)
  })

  it('claudeCliStatus: Windows claude.exe (/mnt/...) WSL içinde claude sayılmaz', async () => {
    const base: ExecFn = async () => ({ stdout: '/mnt/c/Users/u/.local/bin/claude.exe\n', stderr: '', code: 0 })
    expect((await claudeCliStatus(base, null, { distro: 'Ubuntu' })).installed).toBe(false)
  })

  it('openOfficialLogin WSL modunda wsl.exe üzerinden Linux claude ile giriş açar', () => {
    const spawned: string[][] = []
    const fake = ((cmd: string, args: string[]) => {
      spawned.push([cmd, ...args])
      return { unref() {} }
    }) as never
    openOfficialLogin('/home/u/.local/bin/claude', 'claudeai', fake, { distro: 'Ubuntu' })
    expect(spawned[0]).toEqual(['cmd.exe', '/c', 'start', '"Claude giriş (WSL)"', 'wsl.exe', '-d', 'Ubuntu', '-e', '/home/u/.local/bin/claude', 'auth', 'login', '--claudeai'])
  })

  it('prepareClaudeWslLaunch argümanları NUL ayraçlı dosyaya yazar, anahtarı komut satırına koymaz', async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'cp-wsl-'))
    try {
      const l = await prepareClaudeWslLaunch({
        distro: 'Ubuntu',
        cliPath: '/home/u/.local/bin/claude',
        args: ['-p', 'merhaba "dünya"', '--tools', '', '--settings', '{"a":true}'],
        cwd: 'C:\\proje',
        env: { PATH: 'x', WSLENV: 'FOO/p' },
        forwardEnv: ['ANTHROPIC_API_KEY', 'kötü ad;rm'],
        dir
      })
      expect(l.command).toBe('wsl.exe')
      expect(l.args.slice(0, 2)).toEqual(['-d', 'Ubuntu'])
      expect(l.args).toContain('--cd')
      expect(l.args.join(' ')).not.toMatch(/sk-ant/)
      expect(l.env.WSLENV).toBe('FOO/p:ANTHROPIC_API_KEY')
      expect(l.cwd).toBe(os.tmpdir())
      expect(readFileSync(path.join(dir, 'claude-args.bin'), 'utf8').split('\0').slice(0, -1)).toEqual(['-p', 'merhaba "dünya"', '--tools', '', '--settings', '{"a":true}'])
      expect(readFileSync(path.join(dir, 'claude-launch.sh'), 'utf8')).toContain('exec "$1"')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('köprü ek adreste dinler, Host denetimi o adrese göre yapılır', async () => {
    const bridge = new ClaudeToolBridge()
    try {
      const reg = await bridge.register({ tools: [], call: async () => ({ output: '', isError: false }) }, { host: '127.0.0.2' })
      expect(reg.url).toMatch(/^http:\/\/127\.0\.0\.2:\d+\/mcp$/)
      const body = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' })
      const ok = await fetch(reg.url, { method: 'POST', headers: { Authorization: `Bearer ${reg.token}`, 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' }, body })
      expect(ok.status).toBe(200)
      const noAuth = await fetch(reg.url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body })
      expect(noAuth.status).toBe(401)
    } finally {
      await bridge.stop()
    }
  })

  // Gerçek WSL: başlatıcı betik boş/tırnaklı argümanları bozmadan iletir (sahte "claude" olarak printf kullanılır)
  const hasWsl = process.platform === 'win32' && (() => {
    try {
      execFileSync('wsl.exe', ['-e', 'true'], { timeout: 15000 })
      return true
    } catch {
      return false
    }
  })()
  it.skipIf(!hasWsl)('gerçek WSL: köprü, WSL içinden bulunan Windows adresinden erişilebilir', async () => {
    const host = await wslHostAddress('')
    expect(host).toMatch(/^\d+\.\d+\.\d+\.\d+$/)
    const bridge = new ClaudeToolBridge()
    try {
      const reg = await bridge.register({ tools: [], call: async () => ({ output: '', isError: false }) }, { host })
      expect(await wslCanReach(reg.host, reg.port, '')).toBe(true)
    } finally {
      await bridge.stop()
    }
  }, 60000)

  it.skipIf(!hasWsl)('gerçek WSL: argümanlar (boş ve tırnaklı dahil) birebir ulaşır, WSLENV ile ortam geçer', async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'cp-wsl-live-'))
    try {
      const args = ['a b', '', '{"x":"y z"}', "tek'tırnak", 'ğüş']
      const l = await prepareClaudeWslLaunch({ distro: '', cliPath: '/usr/bin/printf', args: ['[%s]\\n', ...args], cwd: dir, env: { ...process.env, CP_TEST_SECRET: 'gizli-değer' }, forwardEnv: ['CP_TEST_SECRET'], dir })
      const out = execFileSync(l.command, l.args, { env: l.env, cwd: l.cwd, timeout: 30000, encoding: 'utf8' })
      expect(out.split(/\r?\n/).filter(Boolean)).toEqual(args.map((a) => `[${a}]`))
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
