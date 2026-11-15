// Aşama 10.5 (şartnamede "Phase 10.2"): Akıllı Model Yönlendirici ve Uzman Model Seçimi.
import { describe, it, expect } from 'vitest'
import { buildRegistry, entryCost, parseParamsB, tierFromPrice, type RegistrySources } from '../src/main/agent/routing/registry'
import { mapOpenRouterModel } from '../src/main/providers/openrouter'
import type { ModelInfo, PerformanceReport, ProviderStatus } from '../src/shared/types'

export const emptyPerf: PerformanceReport = { rows: [], byCategory: [], highlights: { mostSuccessful: null, mostEconomical: null, fastest: null, bestToolCalling: null }, bestByCategory: [], thresholds: { minTasks: 3, minToolCalls: 5, minCategoryTasks: 2 } }

export const llm = (providerId: string, id: string, o: Partial<ModelInfo['capabilities']> = {}, extra: Partial<ModelInfo> = {}): ModelInfo => ({
  providerId,
  id,
  displayName: id,
  capabilities: { text: true, tools: 'yes', streaming: 'yes', vision: 'no', reasoning: 'no', contextLength: 32_000, ...o },
  ...extra
})
/** USD / 1M token → USD / token */
export const per = (inPerM: number, outPerM: number): ModelInfo['pricing'] => ({ prompt: inPerM / 1e6, completion: outPerM / 1e6, currency: 'USD' })

export const status = (providerId: string, kind: ProviderStatus['kind'], locality: 'local' | 'cloud', models: ModelInfo[], o: Partial<ProviderStatus> = {}): ProviderStatus => ({
  providerId,
  kind,
  name: kind === 'openrouter' ? 'OpenRouter' : kind === 'ollama' ? 'Ollama' : kind === 'lmstudio' ? 'LM Studio' : 'Özel',
  locality,
  enabled: true,
  baseUrl: 'http://x',
  connected: true,
  hasKey: locality === 'cloud',
  needsKey: false,
  models,
  checkedAt: 0,
  ...o
})

export const sources = (o: Partial<RegistrySources> = {}): RegistrySources => ({
  statuses: [],
  openRouterCatalog: [],
  claude: null,
  media: { tts: { installed: false, enabled: false, engine: 'ema' }, image: { installed: false, enabled: false }, video: { available: false, enabled: false } },
  perf: emptyPerf,
  benchmark: [],
  overrides: [],
  ...o
})

describe('Model Yetenek Kaydı', () => {
  it('OpenRouter kataloğu dinamik: fiyat, bağlam, modaliteler sağlayıcıdan; kaynak etiketli', () => {
    const m = mapOpenRouterModel({
      id: 'acme/painter',
      name: 'Painter',
      context_length: 64000,
      pricing: { prompt: '0.000001', completion: '0.00001', input_cache_read: '0.0000001' },
      architecture: { input_modalities: ['text', 'image'], output_modalities: ['text', 'image'] },
      supported_parameters: ['tools', 'reasoning'],
      top_provider: { max_completion_tokens: 8000 }
    })
    const reg = buildRegistry(sources({ statuses: [status('openrouter', 'openrouter', 'cloud', [])], openRouterCatalog: [m] }))
    const e = reg.find((x) => x.ref.modelId === 'acme/painter')!
    expect(e.pricePerMTok).toEqual({ input: 1, output: 10, cacheRead: 0.1, cacheWrite: null })
    expect(e.priceSource).toBe('provider_verified')
    expect(e.contextLength).toBe(64000)
    expect(e.maxOutputTokens).toBe(8000)
    expect(e.capabilities.tool_calling).toMatchObject({ value: 'yes', source: 'provider_verified' })
    expect(e.capabilities.vision.value).toBe('yes')
    expect(e.capabilities.image_generation).toMatchObject({ value: 'yes', source: 'provider_verified' })
    // Bulut medya çıktısı CodePartner'da işlenmez → yalnızca öneri
    expect(e.executableReason).toMatch(/öneri/)
    expect(e.tier).toBe('strong')
    expect(e.tierSource).toBe('inferred')
  })

  it('bilinmeyen yetenek destekli gösterilmez; yerel sağlayıcıda medya üretimi "no"', () => {
    const reg = buildRegistry(
      sources({
        statuses: [
          status('ollama', 'ollama', 'local', [llm('ollama', 'gemma4:12b', { tools: 'yes', vision: 'yes', reasoning: 'yes', contextLength: 131072 }, { parameterSize: '12.2B' })]),
          status('openrouter', 'openrouter', 'cloud', [], {}),
          status('custom:00000000-0000-0000-0000-000000000001', 'custom', 'cloud', [llm('custom:00000000-0000-0000-0000-000000000001', 'my-model', { tools: 'no' })])
        ],
        openRouterCatalog: [llm('openrouter', 'x/unknown', { tools: 'unknown', vision: 'unknown', reasoning: 'unknown', contextLength: undefined })]
      })
    )
    const g = reg.find((x) => x.ref.modelId === 'gemma4:12b')!
    expect(g.locality).toBe('local')
    expect(g.pricePerMTok?.output).toBe(0)
    expect(g.capabilities.image_generation).toMatchObject({ value: 'no', source: 'provider_verified' })
    expect(g.tier).toBe('standard')
    expect(g.tierNote).toMatch(/parametre/)
    const u = reg.find((x) => x.ref.modelId === 'x/unknown')!
    expect(u.capabilities.tool_calling).toEqual({ value: 'unknown', source: 'unknown' })
    expect(u.capabilities.image_generation.value).toBe('unknown')
    expect(u.contextLength).toBeNull()
    expect(u.pricePerMTok).toBeNull()
    expect(entryCost(u, 1000, 1000)).toBeNull()
    const c = reg.find((x) => x.ref.modelId === 'my-model')!
    expect(c.capabilities.tool_calling).toMatchObject({ value: 'no', source: 'user_configured' })
  })

  it('yerel medya motorları yalnızca kuruluysa kullanılabilir; lisans ve gerekçe', () => {
    const none = buildRegistry(sources())
    const img = none.find((x) => x.ref.modelId === 'image:z-image-turbo')!
    expect(img.available).toBe(false)
    expect(img.availabilityReason).toMatch(/Kurulu değil/)
    expect(img.capabilities.image_generation.value).toBe('yes')
    expect(img.capabilities.image_editing.value).toBe('no')
    expect(img.license).toBe('Apache-2.0')
    const on = buildRegistry(sources({ media: { tts: { installed: true, enabled: true, engine: 'ahenk-cep' }, image: { installed: true, enabled: true }, video: { available: true, enabled: false } } }))
    expect(on.find((x) => x.ref.modelId === 'image:z-image-turbo')!.available).toBe(true)
    expect(on.find((x) => x.ref.modelId === 'tts:ahenk-cep')!.available).toBe(true)
    expect(on.find((x) => x.ref.modelId === 'tts:ema')!.available).toBe(false)
    expect(on.find((x) => x.ref.modelId === 'tts:ahenk-cep')!.license).toMatch(/CC BY 4\.0/)
    const v = on.find((x) => x.ref.modelId === 'video:ffmpeg-narrated')!
    expect(v.available).toBe(false)
    expect(v.capabilities.video_generation.note).toMatch(/metinden video modeli DEĞİL/)
    // Müzik/ASR motoru kurulu değil: kayıtta müzik veya ASR yapabilen hiçbir girdi yok
    expect(on.some((x) => x.capabilities.music.value === 'yes' || x.capabilities.asr.value === 'yes')).toBe(false)
  })

  it('Claude Agent: belge doğrulamalı kodlama, fiyat önceden bilinmiyor, onay yoksa kullanılamaz', () => {
    const reg = buildRegistry(sources({ claude: { bridge: true, installed: true, dataAck: false, authMode: 'subscription', model: 'sonnet' } }))
    const c = reg.find((x) => x.ref.providerId === 'claude-agent')!
    expect(c.capabilities.coding).toMatchObject({ value: 'yes', source: 'docs_verified' })
    expect(c.available).toBe(false)
    expect(c.availabilityReason).toMatch(/onay/)
    expect(c.pricePerMTok).toBeNull()
    expect(c.priceNote).toMatch(/Abonelik/)
    expect(c.tier).toBe('strong')
  })

  it('gerçek görev verisi "Benchmark Verified"; kullanıcı düzeltmesi "User Configured"', () => {
    const perf: PerformanceReport = {
      ...emptyPerf,
      byCategory: [{ providerId: 'ollama', modelId: 'q', category: 'codegen', tasks: 4, completed: 4, failed: 0, cancelled: 0, successRate: 1, testRuns: 0, testSuccessRate: null, toolCalls: 0, toolSuccessRate: null, avgDurationMs: null, avgInputTokens: null, avgOutputTokens: null, cacheHitRate: null, avgCostUsd: null, costPerCompletedTask: null, costUnknownTasks: 0, retries: 0, locality: 'local' }]
    }
    const reg = buildRegistry(
      sources({
        perf,
        statuses: [status('ollama', 'ollama', 'local', [llm('ollama', 'q'), llm('ollama', 'r')])],
        overrides: [
          { ref: { providerId: 'ollama', modelId: 'r' }, cap: 'tier', value: 'strong' },
          { ref: { providerId: 'ollama', modelId: 'r' }, cap: 'vision', value: 'yes' }
        ]
      })
    )
    expect(reg.find((x) => x.ref.modelId === 'q')!.capabilities.coding).toMatchObject({ value: 'yes', source: 'benchmark_verified' })
    const r = reg.find((x) => x.ref.modelId === 'r')!
    expect(r.tier).toBe('strong')
    expect(r.tierSource).toBe('user_configured')
    expect(r.capabilities.vision).toMatchObject({ value: 'yes', source: 'user_configured' })
  })

  it('yardımcılar: parametre ve fiyat kademesi', () => {
    expect(parseParamsB('12.2B')).toBe(12.2)
    expect(parseParamsB(undefined, 'llama-3.1-70b-instruct')).toBe(70)
    expect(parseParamsB('gpt-x')).toBeNull()
    expect(tierFromPrice(0.4)).toBe('light')
    expect(tierFromPrice(5)).toBe('standard')
    expect(tierFromPrice(15)).toBe('strong')
    expect(tierFromPrice(25)).toBe('frontier')
  })
})
