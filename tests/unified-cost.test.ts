// Aşama 9.6: birleşik maliyet panosu — maliyet kaynakları, abonelik (devre dışı), yerel kullanım, token dökümü,
// önbellek tasarrufu (gerçek/tahmini ayrı), çift sayım yok, fiyat anlık görüntüsüyle geçmişin korunması.
import { describe, it, expect } from 'vitest'
import { openDatabase } from '../src/main/persistence/db'
import { createRepos, type Repos } from '../src/main/persistence/repositories'
import { unifiedCost } from '../src/main/usage/unified'
import { listAgents } from '../src/main/usage/summary'
import { buildSummary } from '../src/main/usage/summary'
import type { NewUsageRecord } from '../src/main/persistence/agent-repos'

const loc = (p: string): 'local' | 'cloud' => (p === 'ollama' ? 'local' : 'cloud')

function env() {
  const { db } = openDatabase(':memory:')
  const repos: Repos = createRepos(db)
  const p = repos.projects.upsert('p', 'C:\\tmp\\p-unified')
  const s = repos.sessions.create(p.id, 's', 'openrouter', 'anthropic/x')
  let n = 0
  const agent = (parent: string | null, role: 'main' | 'research', modelId: string, providerId = 'openrouter'): string => {
    const id = `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`
    repos.agents.create({ id, requestId: 'r', rootSessionId: s.id, sessionId: s.id, projectId: p.id, parentAgentId: parent, toolCallId: null, name: role, role, task: 'görev', instruction: null, category: 'research', status: 'running', providerId, modelId, backend: 'native', retryOf: null })
    repos.agents.update(id, { status: 'completed', startedAt: 1, finishedAt: 1001 })
    return id
  }
  const usage = (o: Partial<NewUsageRecord> & { agentId: string | null }): void =>
    void repos.usage.add({
      parentAgentId: null, sessionId: s.id, agentSessionId: s.id, projectId: p.id, providerId: 'openrouter', modelId: 'anthropic/x', locality: 'cloud', backend: 'native',
      providerRequestId: null, runId: 'r', purpose: 'agent', inputTokens: 1000, outputTokens: 100, cachedTokens: null, cacheWriteTokens: null, reasoningTokens: null, totalTokens: 1100,
      usageSource: 'provider', costUsd: 0, costSource: 'provider', pricingId: null, requestedAt: Date.now(), respondedAt: Date.now(), status: 'ok', finishReason: 'stop', ...o
    })
  return { repos, sessionId: s.id, projectId: p.id, agent, usage }
}

describe('Birleşik maliyet panosu', () => {
  it('maliyet kaynaklara ayrılır; abonelik kullanılmaz; yerel ve yanıt önbelleği ayrı; çift sayım yok', () => {
    const e = env()
    const main = e.agent(null, 'main', 'anthropic/x')
    const sub = e.agent(main, 'research', 'anthropic/x')
    const local = e.agent(main, 'research', 'gemma', 'ollama')
    const withCache = e.repos.pricing.snapshot({ providerId: 'openrouter', modelId: 'anthropic/x', pricing: { prompt: 3e-6, completion: 1.5e-5, cacheRead: 3e-7, cacheWrite: 3.75e-6 }, variable: false, free: false, source: 't' })
    e.usage({ agentId: main, costUsd: 0.01, costSource: 'provider', cachedTokens: 600, cacheWriteTokens: 0, pricingId: withCache.id })
    e.usage({ agentId: sub, parentAgentId: main, costUsd: 0.005, costSource: 'pricing', pricingId: withCache.id })
    e.usage({ agentId: sub, parentAgentId: main, providerId: 'anthropic', modelId: 'claude-sonnet-x', backend: 'claude-agent', costUsd: 0.02, costSource: 'estimated', cachedTokens: 300, cacheWriteTokens: 200, inputTokens: 600, outputTokens: 50 })
    e.usage({ agentId: main, costUsd: null, costSource: 'unavailable' })
    e.usage({ agentId: local, parentAgentId: main, providerId: 'ollama', modelId: 'gemma', locality: 'local', costUsd: 0, costSource: 'local', inputTokens: 500, outputTokens: 50 })
    e.usage({ agentId: sub, parentAgentId: main, usageSource: 'cache', costUsd: 0, costSource: 'cache', inputTokens: null, outputTokens: null, totalTokens: null })
    const r = unifiedCost(e.repos, { sessionId: e.sessionId }, loc)
    expect(r.cost.totalUsd).toBeCloseTo(0.035)
    expect(r.cost).toMatchObject({ unknownCalls: 1 })
    expect(r.cost.providerReportedUsd).toBeCloseTo(0.01)
    expect(r.cost.pricingUsd).toBeCloseTo(0.005)
    expect(r.cost.estimatedUsd).toBeCloseTo(0.02)
    expect(r.subscription).toMatchObject({ enabled: false, calls: 0 })
    expect(r.subscription.reason).toContain('API anahtarı')
    expect(r.claudeAgent.calls).toBe(1)
    expect(r.claudeAgent.estimatedUsd).toBeCloseTo(0.02)
    expect(r.local).toMatchObject({ calls: 1, inputTokens: 500, outputTokens: 50 })
    expect(r.responseCache.hits).toBe(1)
    // Token dökümü (önbellek isabeti kaydı token içermez)
    expect(r.tokens).toMatchObject({ input: 1000 + 1000 + 600 + 1000 + 500, cachedRead: 900, cacheWrite: 200, output: 100 + 100 + 50 + 100 + 50 })
    expect(r.tokens.uncached).toBe(r.tokens.input - 900 - 200)
    // Önbellek tasarrufu: fiyatı bilinen kayıt gerçek; Claude kaydının fiyatı yok → bilinmiyor
    expect(r.cacheSavings.actualUsd).toBeCloseTo(600 * (3e-6 - 3e-7), 10)
    expect(r.cacheSavings.estimatedUsd).toBe(0)
    expect(r.cacheSavings.unknownCalls).toBe(1)
    // Çift sayım yok: oturum toplamı = ana ajanın alt ağaç toplamı = birleşik toplam
    const mainView = listAgents(e.repos, { sessionId: e.sessionId }, () => []).find((a) => a.id === main)!
    expect(mainView.subtreeUsage.costUsd).toBeCloseTo(r.cost.totalUsd)
    expect(e.repos.usage.totalsForSession(e.sessionId).costUsd).toBeCloseTo(r.cost.totalUsd)
    expect(buildSummary(e.repos, { sessionId: e.sessionId }).cards.costUsd).toBeCloseTo(r.cost.totalUsd)
    // En ekonomik model ve görev türüne göre en başarılı (gerçek kayıtlardan)
    expect(r.cheapestModel).toMatchObject({ modelId: 'gemma', value: 0 })
    expect(r.bestByCategory.find((b) => b.category === 'research')!.best).toBeTruthy()
  })

  it('fiyat değişince eski kayıtların maliyeti ve fiyat sürümü korunur', () => {
    const e = env()
    const main = e.agent(null, 'main', 'anthropic/x')
    const v1 = e.repos.pricing.snapshot({ providerId: 'openrouter', modelId: 'anthropic/x', pricing: { prompt: 1e-6, completion: 2e-6 }, variable: false, free: false, source: 't' })
    e.usage({ agentId: main, costUsd: 0.0012, costSource: 'pricing', pricingId: v1.id })
    const before = unifiedCost(e.repos, {}, loc)
    const v2 = e.repos.pricing.snapshot({ providerId: 'openrouter', modelId: 'anthropic/x', pricing: { prompt: 5e-6, completion: 1e-5 }, variable: false, free: false, source: 't' })
    expect(v2.id).not.toBe(v1.id)
    const after = unifiedCost(e.repos, {}, loc)
    expect(after.cost.totalUsd).toBeCloseTo(before.cost.totalUsd)
    expect(after.pricingVersions).toBe(1)
    e.usage({ agentId: main, costUsd: 0.006, costSource: 'pricing', pricingId: v2.id })
    const later = unifiedCost(e.repos, {}, loc)
    expect(later.pricingVersions).toBe(2)
    expect(later.cost.totalUsd).toBeCloseTo(0.0072)
  })

  it('tahmini önbellek tasarrufu gerçekten ayrı raporlanır (Anthropic çarpanı)', () => {
    const e = env()
    const main = e.agent(null, 'main', 'anthropic/x')
    const noCachePrice = e.repos.pricing.snapshot({ providerId: 'openrouter', modelId: 'anthropic/x', pricing: { prompt: 3e-6, completion: 1.5e-5 }, variable: false, free: false, source: 't' })
    e.usage({ agentId: main, costUsd: 0.001, costSource: 'provider', cachedTokens: 800, cacheWriteTokens: 0, pricingId: noCachePrice.id, cacheTtl: '5m' })
    const r = unifiedCost(e.repos, {}, loc)
    expect(r.cacheSavings.actualUsd).toBe(0)
    expect(r.cacheSavings.estimatedUsd).toBeCloseTo(800 * 3e-6 * 0.9, 12)
  })
})
