// 1.0.13: Claude dışı modellerde Intelligent mod kademe merdiveni
import { describe, expect, it } from 'vitest'
import { buildLadder, ladderEscalate, ladderSmallest, ladderTierFor } from '../src/main/agent/routing/model-ladder'
import type { QualityTier, RegistryEntry } from '../src/shared/routing-types'
import { tierFromName, tierFromSuffix } from '../src/main/agent/routing/registry'
import { createRoutingHooks, type HookContext } from '../src/main/agent/routing/orchestrator-hooks'
import type { PlanTask } from '../src/shared/orchestrator-types'

const cap = (v: 'yes' | 'no' | 'unknown') => ({ value: v, source: 'inferred' as const })
function entry(id: string, tier: QualityTier | null, o: { provider?: string; out?: number | null; free?: boolean; local?: boolean; tools?: 'yes' | 'no' | 'unknown'; ctx?: number | null; family?: string | null; available?: boolean } = {}): RegistryEntry {
  const free = !!o.free || !!o.local
  return {
    ref: { providerId: o.provider ?? (o.local ? 'ollama' : 'openrouter'), modelId: id },
    displayName: id,
    family: o.family ?? null,
    providerName: o.provider ?? 'OpenRouter',
    kind: 'llm',
    locality: o.local ? 'local' : 'cloud',
    available: o.available ?? true,
    availabilityReason: null,
    executable: true,
    executableReason: null,
    license: null,
    pricePerMTok: free ? { input: 0, output: 0, cacheRead: null, cacheWrite: null } : o.out === null ? null : { input: 0.1, output: o.out ?? 1, cacheRead: null, cacheWrite: null },
    priceSource: 'provider_verified',
    priceNote: null,
    free,
    contextLength: o.ctx === undefined ? 128_000 : o.ctx,
    contextSource: 'provider_verified',
    maxOutputTokens: null,
    capabilities: { tool_calling: cap(o.tools ?? 'yes') } as RegistryEntry['capabilities'],
    tier,
    tierSource: 'inferred',
    tierNote: null
  }
}

const glm = entry('z-ai/glm-5.3', 'strong', { out: 9, family: 'glm' })
const catalog: RegistryEntry[] = [
  glm,
  entry('z-ai/glm-4.5-air', 'standard', { out: 1.1, family: 'glm' }),
  entry('qwen/qwen3-30b', 'standard', { out: 0.3 }),
  entry('mistral/small', 'light', { out: 0.2 }),
  entry('expensive/light', 'light', { out: 12 }),
  entry('notools/light', 'light', { out: 0.1, tools: 'no' }),
  entry('tiny-ctx/light', 'light', { out: 0.1, ctx: 8_000 }),
  entry('other-provider/light', 'light', { out: 0.1, provider: 'groq' }),
  entry('frontier/x', 'frontier', { out: 40 }),
  entry('local/llama-8b', 'light', { local: true }),
  entry('free/a:free', 'light', { free: true })
]

describe('Claude dışı model merdiveni (1.0.13)', () => {
  it('yalnızca aynı sağlayıcıdan, daha ucuz, araç destekli ve bağlamı yeterli küçük modeller; seviye başına en uygun tek model', () => {
    const l = buildLadder(catalog, glm.ref)!
    expect(l.cap.label).toBe('z-ai/glm-5.3')
    // standart: aynı aile önce (glm-4.5-air daha pahalı olsa da); hafif: ücretsiz model en ucuz
    expect(l.below.map((s) => s.label)).toEqual(['free/a:free', 'z-ai/glm-4.5-air'])
  })

  it('ücretsiz seçiliyse yalnızca ücretsiz; yerel seçiliyse yalnızca yerel; seviyesi bilinmeyen seçimde merdiven yok', () => {
    const free = entry('free/big:free', 'strong', { free: true })
    expect(buildLadder([...catalog, free], free.ref)!.below.map((s) => s.label)).toEqual(['free/a:free'])
    const local = entry('local/qwen-32b', 'strong', { local: true })
    expect(buildLadder([...catalog, local], local.ref)!.below.map((s) => s.label)).toEqual(['local/llama-8b'])
    const unknown = entry('x/unknown', null, { out: 5 })
    expect(buildLadder([...catalog, unknown], unknown.ref)).toBeNull()
    // fiyatı bilinmeyen ücretli seçim: daha ucuz olduğu kanıtlanamaz → yalnızca ücretsizlere inilebilir
    const noPrice = entry('x/noprice', 'strong', { out: null })
    expect(buildLadder([...catalog, noPrice], noPrice.ref)!.below.map((s) => s.label)).toEqual(['free/a:free'])
  })

  it('işe göre basamak: soru → hafif, kod → standart, tasarım/zor iş → seçilen model; gerekçede model adları', () => {
    const l = buildLadder(catalog, glm.ref)!
    const q = ladderTierFor('simple', l, { text: 'bu dosya ne işe yarıyor' })
    expect(q.step.label).toBe('free/a:free')
    expect(q.downshifted).toBe(true)
    expect(q.meta.label).toBe('free/a:free')
    expect(q.meta.capLabel).toBe('z-ai/glm-5.3')
    expect(q.meta.reason).toMatch(/free\/a:free/)
    expect(ladderTierFor('simple', l, { text: 'yeni bir yardımcı fonksiyon yaz' }).step.label).toBe('z-ai/glm-4.5-air')
    const d = ladderTierFor('simple', l, { text: 'kurumsal web sitesi tasarla' })
    expect(d.step.label).toBe('z-ai/glm-5.3')
    expect(d.downshifted).toBe(false)
    // devam isteği önceki basamağın altına inmez
    expect(ladderTierFor('simple', l, { text: 'devam et', userText: 'devam et', previousFamily: 'opus' }).step.label).toBe('z-ai/glm-5.3')
    // öğrenilen alt sınır uygulanır
    const settings = { minTier: { design: 'auto', hard: 'auto', debug: 'auto', code: 'auto', question: 'auto' } as const, learn: true, learned: { 'p1:question': 'sonnet' as const } }
    expect(ladderTierFor('simple', l, { text: 'bu dosya ne işe yarıyor', projectId: 'p1', settings }).step.label).toBe('z-ai/glm-4.5-air')
  })

  it('istenen seviyede model yoksa bir üstteki seçilir (kalite düşmez)', () => {
    const l = buildLadder([glm, entry('z-ai/glm-4.5-air', 'standard', { out: 1.1, family: 'glm' })], glm.ref)!
    expect(ladderTierFor('simple', l, { text: 'bu dosya ne işe yarıyor' }).step.label).toBe('z-ai/glm-4.5-air')
  })

  it('başarısızlıkta bir üst basamak, en sonda seçilen model; sınıflandırıcı en küçük basamak', () => {
    const l = buildLadder(catalog, glm.ref)!
    expect(ladderEscalate(l, { providerId: 'openrouter', modelId: 'free/a:free' })!.label).toBe('z-ai/glm-4.5-air')
    expect(ladderEscalate(l, { providerId: 'openrouter', modelId: 'z-ai/glm-4.5-air' })!.label).toBe('z-ai/glm-5.3')
    expect(ladderEscalate(l, glm.ref)).toBeNull()
    expect(ladderSmallest(l)!.label).toBe('free/a:free')
  })
})

describe('Model adından seviye (1.0.13)', () => {
  it('bilinen aileler: küçük sürüm ekleri ana modelden önce tanınır; ücretsiz/tarih ekleri yok sayılır', () => {
    expect(tierFromName('z-ai/glm-5.3')).toBe('strong')
    expect(tierFromName('z-ai/glm-4.5-air:free')).toBe('standard')
    expect(tierFromName('openai/gpt-5')).toBe('strong')
    expect(tierFromName('openai/gpt-5-mini')).toBe('standard')
    expect(tierFromName('openai/gpt-5-nano')).toBe('light')
    expect(tierFromName('openai/gpt-5-pro')).toBe('frontier')
    expect(tierFromName('google/gemini-2.5-pro')).toBe('strong')
    expect(tierFromName('google/gemini-2.5-flash')).toBe('standard')
    expect(tierFromName('google/gemini-2.5-flash-lite')).toBe('light')
    expect(tierFromName('deepseek/deepseek-r1:free')).toBe('strong')
    expect(tierFromName('moonshotai/kimi-k2')).toBe('strong')
    expect(tierFromName('acme/frontier')).toBeNull()
    expect(tierFromName('acme/nano')).toBeNull()
  })

  it('bilinmeyen ailede ekler yalnızca yedek bilgi', () => {
    expect(tierFromSuffix('acme/foo-nano')).toBe('light')
    expect(tierFromSuffix('acme/foo-mini:free')).toBe('standard')
    expect(tierFromSuffix('acme/foo')).toBeNull()
    expect(tierFromSuffix('acme/minimal-model')).toBeNull()
  })
})

describe('Orkestra alt görevinde Claude dışı yükseltme (1.0.13)', () => {
  const task = { id: 'T1', title: 'Ana sayfa', description: 'Ana sayfa kodunu yaz', role: 'code', tierCategory: 'code' } as unknown as PlanTask
  const hooks = (o: Partial<HookContext> = {}, learned: string[] = []) => {
    const ctx = {
      router: { registry: async () => catalog },
      settings: () => ({ routing: { claudeTiers: { minTier: {}, classifier: true, learn: true, learned: {} } } }),
      requestId: 'r', sessionId: 's', projectId: 'p1',
      central: { ref: glm.ref, kind: 'native', locality: 'cloud' },
      intelligent: true,
      learnTier: (k: string, f: string) => learned.push(`${k}=${f}`),
      ...o
    } as unknown as HookContext
    return createRoutingHooks(ctx, { orchestrationId: 'o', autoCloud: [], analysis: null })
  }

  it('merdivendeki küçük modelden bir üst basamağa çıkar ve öğrenir', async () => {
    const learned: string[] = []
    const up = await hooks({}, learned).escalate({ ...task }, { providerId: 'openrouter', modelId: 'free/a:free' })
    expect(up!.model.modelId).toBe('z-ai/glm-4.5-air')
    expect(up!.note).toMatch(/glm-4.5-air/)
    expect(learned).toEqual(['p1:code=sonnet'])
  })

  it('merdiven dışındaki daha zayıf modelden merkezi modele çıkar; yerelden buluta ve zaten güçlü modelde çıkmaz', async () => {
    expect((await hooks().escalate({ ...task }, { providerId: 'groq', modelId: 'other-provider/light' }))!.model.modelId).toBe('z-ai/glm-5.3')
    expect(await hooks().escalate({ ...task }, { providerId: 'ollama', modelId: 'local/llama-8b' })).toBeNull()
    expect(await hooks().escalate({ ...task }, { providerId: 'openrouter', modelId: 'frontier/x' })).toBeNull()
    expect(await hooks().escalate({ ...task }, glm.ref)).toBeNull()
  })

  it('Intelligent dışında ya da Free Mode seçiminde yükseltme yok', async () => {
    expect(await hooks({ intelligent: false }).escalate({ ...task }, { providerId: 'openrouter', modelId: 'free/a:free' })).toBeNull()
    expect(await hooks({ decide: (async () => ({})) as unknown as HookContext['decide'] }).escalate({ ...task }, { providerId: 'openrouter', modelId: 'free/a:free' })).toBeNull()
  })
})
