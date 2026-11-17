// 1.0.6 — Uygulama içinden Claude Code girişi: denetim, gerekirse çıkış, resmi girişi açma, girişi bekleme.
import { describe, it, expect } from 'vitest'
import { loginMatches, runLoginFlow, type CliSnapshot, type LoginPhase } from '../src/shared/claude-login'

const snap = (loggedIn: boolean, authMethod: string | null = null, installed = true): CliSnapshot => ({ installed, auth: { loggedIn, authMethod } })

function fake(seq: CliSnapshot[]) {
  const calls: string[] = []
  let i = 0
  return {
    calls,
    api: {
      status: async () => (calls.push('status'), seq[Math.min(i++, seq.length - 1)]!),
      logout: async () => calls.push('logout'),
      openLogin: async (m: string) => calls.push(`open:${m}`)
    }
  }
}

const opts = (over: Partial<Parameters<typeof runLoginFlow>[3]> = {}) => {
  let t = 0
  return { alive: () => true, pollMs: 1000, timeoutMs: 10_000, sleep: async (ms: number) => void (t += ms), now: () => t, ...over }
}

describe('loginMatches', () => {
  it('abonelik yalnızca claude.ai ile, Console ise diğer yöntemlerle eşleşir', () => {
    expect(loginMatches({ loggedIn: true, authMethod: 'claude.ai' }, 'claudeai')).toBe(true)
    expect(loginMatches({ loggedIn: true, authMethod: 'api_key' }, 'claudeai')).toBe(false)
    expect(loginMatches({ loggedIn: true, authMethod: 'api_key' }, 'console')).toBe(true)
    expect(loginMatches({ loggedIn: false, authMethod: null }, 'claudeai')).toBe(false)
    expect(loginMatches(null, 'claudeai')).toBe(false)
  })
})

describe('giriş akışı', () => {
  it('giriş yoksa resmi giriş açılır, giriş algılanınca biter (komut yazdırılmaz)', async () => {
    const f = fake([snap(false), snap(false), snap(false), snap(true, 'claude.ai')])
    const phases: LoginPhase[] = []
    const r = await runLoginFlow('claudeai', f.api, (p) => phases.push(p), opts())
    expect(r).toBe('done')
    expect(phases).toEqual(['checking', 'waiting', 'done'])
    expect(f.calls).toEqual(['status', 'open:claudeai', 'status', 'status', 'status'])
  })

  it('zaten abonelikle girilmişse hiçbir pencere açılmaz', async () => {
    const f = fake([snap(true, 'claude.ai')])
    const r = await runLoginFlow('claudeai', f.api, () => {}, opts())
    expect(r).toBe('done')
    expect(f.calls).toEqual(['status'])
  })

  it('CLI API anahtarıyla girmişse önce çıkış yapılır, sonra abonelik girişi açılır', async () => {
    const f = fake([snap(true, 'api_key'), snap(true, 'claude.ai')])
    const phases: LoginPhase[] = []
    expect(await runLoginFlow('claudeai', f.api, (p) => phases.push(p), opts())).toBe('done')
    expect(phases).toEqual(['checking', 'logging-out', 'waiting', 'done'])
    expect(f.calls.slice(0, 3)).toEqual(['status', 'logout', 'open:claudeai'])
  })

  it('Claude Code kurulu değilse Kurulum ekranına yönlendirir', async () => {
    const f = fake([snap(false, null, false)])
    expect(await runLoginFlow('claudeai', f.api, () => {}, opts())).toBe('not-installed')
    expect(f.calls).toEqual(['status'])
  })

  it('süre dolarsa zaman aşımı; pencere kapatılırsa bekleme durur', async () => {
    const f = fake([snap(false)])
    expect(await runLoginFlow('claudeai', f.api, () => {}, opts({ timeoutMs: 5000 }))).toBe('timeout')
    let alive = true
    const g = fake([snap(false)])
    const r = runLoginFlow('console', g.api, (p) => p === 'waiting' && (alive = false), opts({ alive: () => alive }))
    expect(await r).toBe('stopped')
    expect(g.calls).toEqual(['status', 'open:console'])
  })
})
