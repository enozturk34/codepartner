// Hesap kullanımı (Aşama 9.7): Claude Code rate_limit_event ayrıştırma ve saklama, CodePartner'ın abonelik payı,
// OpenRouter GET /key ayrıştırma (gerçek HTTP sunucusu, anahtar sızmaz).
import { describe, it, expect, afterEach } from 'vitest'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { openDatabase } from '../src/main/persistence/db'
import { createRepos } from '../src/main/persistence/repositories'
import { parseClaudeLine, parseRateLimitInfo } from '../src/main/providers/claude-agent'
import { fetchOpenRouterAccount } from '../src/main/providers/openrouter'
import { CLAUDE_RATE_LIMIT_KEY, claudeSubscriptionUsage, codepartnerSpend, lastClaudeRateLimit, saveClaudeRateLimit } from '../src/main/usage/accounts'

const HOUR = 3_600_000

describe('Claude Code rate_limit_event', () => {
  it('pencereler (unifiedWindows) ayrıştırılır; resetsAt saniyeden ms\'ye çevrilir', () => {
    const sec = 1_800_000_000
    const ev = parseClaudeLine(
      JSON.stringify({
        type: 'rate_limit_event',
        uuid: 'u',
        session_id: 's',
        rate_limit_info: { status: 'allowed_warning', rateLimitType: 'seven_day', utilization: 0.81, resetsAt: sec, unifiedWindows: { five_hour: { utilization: 0.36, resetsAt: sec - 3600 }, seven_day: { utilization: 0.81, resetsAt: sec } } }
      })
    )
    expect(ev).toEqual([{ type: 'rate_limit', status: 'allowed_warning', rateLimitType: 'seven_day', utilization: 0.81, resetsAt: sec * 1000, fiveHour: { utilization: 0.36, resetsAt: (sec - 3600) * 1000 }, sevenDay: { utilization: 0.81, resetsAt: sec * 1000 } }])
  })

  it('pencere yoksa yalnızca sınırlayan pencere üst düzey alanlardan alınır; geçersiz durum yok sayılır', () => {
    expect(parseRateLimitInfo({ status: 'allowed', rateLimitType: 'five_hour', utilization: 0.5, resetsAt: 100 })).toMatchObject({ fiveHour: { utilization: 0.5, resetsAt: 100_000 }, sevenDay: null })
    expect(parseRateLimitInfo({ status: 'rejected' })).toMatchObject({ status: 'rejected', fiveHour: null, sevenDay: null, utilization: null })
    expect(parseRateLimitInfo({ status: 'bilinmeyen' })).toBeNull()
    expect(parseRateLimitInfo(null)).toBeNull()
    expect(parseClaudeLine(JSON.stringify({ type: 'rate_limit_event', rate_limit_info: { status: 'x' } }))).toEqual([])
  })

  it('saklama: süresi geçmiş pencere gösterilmez; pencere bildirmeyen olay öncekini silmez', () => {
    const { db } = openDatabase(':memory:')
    const repos = createRepos(db)
    const now = Date.now()
    expect(lastClaudeRateLimit(repos)).toBeNull()
    saveClaudeRateLimit(repos, { status: 'allowed', rateLimitType: 'five_hour', utilization: 0.2, resetsAt: now + HOUR, fiveHour: { utilization: 0.2, resetsAt: now + HOUR }, sevenDay: { utilization: 0.1, resetsAt: now + 48 * HOUR } }, now)
    saveClaudeRateLimit(repos, { status: 'allowed_warning', rateLimitType: null, utilization: null, resetsAt: null, fiveHour: null, sevenDay: null }, now + 1000)
    const rl = lastClaudeRateLimit(repos, now + 2000)!
    expect(rl).toMatchObject({ status: 'allowed_warning', fiveHour: { utilization: 0.2 }, sevenDay: { utilization: 0.1 }, observedAt: now + 1000 })
    // 5 saatlik pencere sıfırlandıktan sonra eski oran gösterilmez
    expect(lastClaudeRateLimit(repos, now + 2 * HOUR)).toMatchObject({ fiveHour: null, sevenDay: { utilization: 0.1 } })
    // Kayıtta token/kimlik bilgisi yok
    expect(JSON.stringify(repos.kv.get(CLAUDE_RATE_LIMIT_KEY))).not.toMatch(/token|oauth|key/i)
  })

  it('CodePartner payı: yalnızca claude-subscription kayıtları, 5 saat / 7 gün / toplam pencereleri', () => {
    const { db } = openDatabase(':memory:')
    const repos = createRepos(db)
    const now = Date.now()
    const base = { agentId: null, parentAgentId: null, sessionId: null, agentSessionId: null, projectId: null, providerId: 'anthropic', modelId: 'claude-opus-5-5', locality: 'cloud' as const, providerRequestId: null, runId: null, purpose: 'agent' as const, outputTokens: 10, cachedTokens: 5, cacheWriteTokens: 1, reasoningTokens: null, totalTokens: null, usageSource: 'provider' as const, costUsd: 0, costSource: 'subscription' as const, pricingId: null, status: 'ok' as const, errorCode: null, finishReason: null }
    const add = (at: number, backend: string, input: number) => repos.usage.add({ ...base, backend, inputTokens: input, requestedAt: at, respondedAt: at + 1 } as Parameters<typeof repos.usage.add>[0])
    add(now - HOUR, 'claude-subscription', 100)
    add(now - 10 * HOUR, 'claude-subscription', 200)
    add(now - 10 * 24 * HOUR, 'claude-subscription', 400)
    add(now - HOUR, 'claude-agent', 9999)
    const u = claudeSubscriptionUsage(repos, now)
    expect(u.lastFiveHours).toEqual({ runs: 1, inputTokens: 100, outputTokens: 10, cachedTokens: 5, cacheWriteTokens: 1 })
    expect(u.lastSevenDays.runs).toBe(2)
    expect(u.lastSevenDays.inputTokens).toBe(300)
    expect(u.total.runs).toBe(3)
    expect(u.total.inputTokens).toBe(700)
  })

  it('Kullanım görünümü harcaması: Claude API (claude-agent + doğrudan anthropic) ve OpenRouter ayrı; abonelik ve yerel sayılmaz; bilinmeyen maliyet ayrı', () => {
    const { db } = openDatabase(':memory:')
    const repos = createRepos(db)
    const now = new Date(2026, 10, 16, 15, 0, 0).getTime()
    const base = { agentId: null, parentAgentId: null, sessionId: null, agentSessionId: null, projectId: null, modelId: 'm', providerRequestId: null, runId: null, purpose: 'agent' as const, outputTokens: 10, cachedTokens: 0, cacheWriteTokens: 0, reasoningTokens: null, totalTokens: null, usageSource: 'provider' as const, costSource: 'provider' as const, pricingId: null, status: 'ok' as const, errorCode: null, finishReason: null }
    const add = (at: number, providerId: string, backend: string, cost: number | null, locality: 'local' | 'cloud' = 'cloud') =>
      repos.usage.add({ ...base, providerId, backend, locality, inputTokens: 100, costUsd: cost, requestedAt: at, respondedAt: at + 1 } as Parameters<typeof repos.usage.add>[0])
    add(now - HOUR, 'anthropic', 'claude-agent', 0.25) // bugün
    add(now - 3 * 24 * HOUR, 'anthropic', 'native', 0.5) // 7 gün
    add(now - 20 * 24 * HOUR, 'anthropic', 'claude-agent', 1) // 30 gün
    add(now - 60 * 24 * HOUR, 'anthropic', 'claude-agent', null) // yalnızca toplam, maliyet bilinmiyor
    add(now - HOUR, 'anthropic', 'claude-subscription', 0) // abonelik: sayılmaz
    add(now - HOUR, 'openrouter', 'native', 0.1)
    add(now - 2 * 24 * HOUR, 'openrouter', 'native', 0)
    add(now - HOUR, 'ollama', 'native', 0, 'local') // yerel: sayılmaz
    const s = codepartnerSpend(repos, now)
    expect(s.claudeApi.today).toMatchObject({ runs: 1, costUsd: 0.25 })
    expect(s.claudeApi.last7Days).toMatchObject({ runs: 2, costUsd: 0.75 })
    expect(s.claudeApi.last30Days).toMatchObject({ runs: 3, costUsd: 1.75 })
    expect(s.claudeApi.total).toMatchObject({ runs: 4, costUsd: 1.75, unknownCost: 1, inputTokens: 400, outputTokens: 40 })
    expect(s.openrouter.today).toMatchObject({ runs: 1, costUsd: 0.1 })
    expect(s.openrouter.total).toMatchObject({ runs: 2, costUsd: 0.1, unknownCost: 0 })
  })
})

describe('OpenRouter GET /key hesap kullanımı', () => {
  let server: Server | null = null
  afterEach(() => server?.close())
  // credits: GET /credits yanıtı (verilmezse 404 — hesap bakiyesi alınamaz, diğer bilgiler yine döner)
  const serve = (status: number, body: unknown, credits?: unknown) =>
    new Promise<string>((resolve) => {
      server = createServer((req, res) => {
        expect(['/api/v1/key', '/api/v1/credits']).toContain(req.url)
        if (req.url === '/api/v1/credits') {
          res.writeHead(credits ? 200 : 404, { 'content-type': 'application/json' })
          return res.end(JSON.stringify(credits ?? { error: { message: 'not found' } }))
        }
        res.writeHead(status, { 'content-type': 'application/json' })
        res.end(JSON.stringify(body))
      }).listen(0, '127.0.0.1', () => resolve(`http://127.0.0.1:${(server!.address() as AddressInfo).port}/api/v1`))
    })

  it('kullanım, limit ve ücretsiz model sayacı ayrıştırılır', async () => {
    const base = await serve(200, { data: { label: 'sk-or-v1-abc...xyz', usage: 1.25, usage_daily: 0.01, usage_weekly: 0.2, usage_monthly: 0.9, limit: 10, limit_remaining: 8.75, limit_reset: 'monthly', is_free_tier: false, free_model_daily_requests: { used: 3, limit: 1000, remaining: 997 } } })
    const a = await fetchOpenRouterAccount(base, 'sk-or-v1-gizli')
    expect(a).toMatchObject({ label: 'sk-or-v1-abc...xyz', usage: 1.25, usageDaily: 0.01, usageWeekly: 0.2, usageMonthly: 0.9, limit: 10, limitRemaining: 8.75, limitReset: 'monthly', isFreeTier: false, freeModelDaily: { used: 3, limit: 1000, remaining: 997 } })
  })

  it('hesabın toplam kredisi /credits ile alınır; alınamazsa null', async () => {
    const base = await serve(200, { data: { usage: 10.01, limit: 10, limit_remaining: 0 } }, { data: { total_credits: 429, total_usage: 355.765 } })
    expect((await fetchOpenRouterAccount(base, 'k')).credits).toEqual({ total: 429, used: 355.765 })
    server!.close()
    const base2 = await serve(200, { data: { usage: 1 } })
    expect((await fetchOpenRouterAccount(base2, 'k')).credits).toBeNull()
  })

  it('limitsiz anahtar ve eksik alanlar null olur', async () => {
    const base = await serve(200, { data: { usage: 0, limit: null } })
    expect(await fetchOpenRouterAccount(base, 'k')).toMatchObject({ usage: 0, limit: null, limitRemaining: null, usageDaily: null, freeModelDaily: null })
  })

  it('401: anlaşılır hata, anahtar mesajda yok', async () => {
    const base = await serve(401, { error: { message: 'User not found.', code: 401 } })
    const err = await fetchOpenRouterAccount(base, 'sk-or-v1-gizli').catch((e: Error) => e)
    expect((err as Error).message).toContain('401')
    expect((err as Error).message).not.toContain('sk-or-v1-gizli')
  })
})
