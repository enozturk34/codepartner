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

// ---------------- Görev analizi, seçim motoru, profiller, bütçe, fallback ----------------
import { analyzeTask, type AnalyzeInput } from '../src/main/agent/routing/analyze'
import { selectModel, type SelectInput } from '../src/main/agent/routing/select'
import { pickFallback, isProviderFailure } from '../src/main/agent/routing/fallback'
import { profileFor, pinFor } from '../src/main/agent/routing/profiles'
import { DEFAULT_ROUTING_WEIGHTS, QUALITY_TIERS, type RoutingAnalysis } from '../src/shared/routing-types'

const OR = (id: string, inM: number, outM: number, o: Partial<ModelInfo['capabilities']> = {}, extra: Partial<ModelInfo> = {}): ModelInfo =>
  llm('openrouter', id, { contextLength: 128_000, ...o }, { pricing: per(inM, outM), ...extra })

const cloudCatalog = [
  OR('acme/nano', 0.1, 0.4),
  OR('acme/mid', 1, 5),
  OR('acme/strong', 3, 15, { reasoning: 'yes' }),
  OR('acme/frontier', 15, 75, { reasoning: 'yes' }),
  OR('acme/notools', 0.05, 0.1, { tools: 'no' }),
  OR('acme/painter', 0.5, 2, {}, { modalities: { input: ['text'], output: ['text', 'image'] } })
]
const gemma = llm('ollama', 'gemma4:12b', { reasoning: 'yes', contextLength: 131_072 }, { parameterSize: '12.2B' })
const smallLocal = llm('ollama', 'tiny:1b', { contextLength: 4096 }, { parameterSize: '1B' })
const BIG_TASK = 'Uçtan uca bir e-ticaret uygulaması geliştir:\n- ürün kataloğu\n- sepet ve ödeme modülleri\n- kullanıcı girişi ve yönetim paneli\nAyrıca testleri yaz ve dokümantasyonu güncelle.'

const reg = (o: { local?: ModelInfo[]; cloud?: ModelInfo[]; media?: RegistrySources['media']; orAvailable?: boolean; ollamaUp?: boolean } = {}) =>
  buildRegistry(
    sources({
      statuses: [
        status('ollama', 'ollama', 'local', o.local ?? [], { connected: o.ollamaUp ?? true }),
        status('openrouter', 'openrouter', 'cloud', [], { needsKey: !(o.orAvailable ?? true) })
      ],
      openRouterCatalog: o.cloud ?? cloudCatalog,
      media: o.media ?? { tts: { installed: true, enabled: true, engine: 'ema' }, image: { installed: true, enabled: true }, video: { available: false, enabled: false } }
    })
  )

const analysis = (text: string, o: Partial<AnalyzeInput> = {}): RoutingAnalysis =>
  analyzeTask({ text, historyTokens: 0, preferLocal: false, quality: 'balanced', latency: 'balanced', budgetUsd: null, toolsEnabled: true, ...o })

const select = (a: RoutingAnalysis, o: Partial<SelectInput> = {}) =>
  selectModel({
    analysis: a,
    profile: profileFor(a),
    registry: reg(),
    perf: emptyPerf,
    benchmark: [],
    weights: DEFAULT_ROUTING_WEIGHTS,
    autoCloudProviders: ['openrouter'],
    pin: null,
    manual: null,
    preferred: [],
    current: null,
    budget: { limitUsd: null, label: null },
    now: 1,
    ...o
  })

const tierRank = (t: string | null) => QUALITY_TIERS.indexOf(t as never)
const sameModel = (a: { providerId: string; modelId: string }, b: { providerId: string; modelId: string } | null) => !!b && a.providerId === b.providerId && a.modelId === b.modelId

describe('Görev analizi', () => {
  it('SOFTWARE / CREATIVE / RESEARCH / MULTIMODAL kategorileri ve zorunlu yetenekler', () => {
    expect(analysis('utils.ts dosyasına iki sayıyı toplayan bir fonksiyon ekle')).toMatchObject({ category: 'routine_coding', group: 'software', complexity: 'simple', minTier: 'light' })
    expect(analysis('Bu PR değişikliklerini kod incelemesi yaparak gözden geçir').category).toBe('code_review')
    expect(analysis('Login sayfası için birim test yaz').category).toBe('testing')
    expect(analysis('Ödeme modülünün mimari tasarımını çıkar').minTier).toBe('strong')
    expect(analysis('Kampanya için kreatif konsept geliştir ve moodboard öner')).toMatchObject({ group: 'creative', category: 'creative_direction' })
    expect(analysis('React hatasını internette araştır, güncel sürüm notlarına bak')).toMatchObject({ category: 'web_research' })
    expect(analysis('Ürün için bir logo görsel üret')).toMatchObject({ group: 'multimodal', category: 'image_generation', engineCap: 'image_generation' })
    expect(analysis('Bu metni seslendir')).toMatchObject({ category: 'tts', engineCap: 'tts' })
    expect(analysis('Toplantı ses kaydını metne çevir (transkript)')).toMatchObject({ category: 'asr', engineCap: 'asr' })
    expect(analysis('Tanıtım için 30 saniyelik müzik üret').category).toBe('music_generation')
    expect(analysis('Ekran görüntüsündeki hatayı incele ve düzelt').requiredCaps).toContain('vision')
    // Plan görevinin rolü/yeteneği kategori ipucudur
    expect(analysis('README ve kaynak kodu incele', { role: 'research' }).category).toBe('technical_research')
    expect(analysis('Tanıtım görseli hazırla', { role: 'creative', capability: 'image_generation' }).category).toBe('image_generation')
    expect(analysis('Değişiklikleri doğrula', { role: 'test' }).category).toBe('testing')
  })

  it('tahminler, gizlilik, gecikme/kalite tercihi ve sınırlamalar', () => {
    const a = analysis('utils.ts dosyasına fonksiyon ekle', { historyTokens: 5000, preferLocal: true, quality: 'max', latency: 'fast', budgetUsd: 0.1 })
    expect(a.estimatedInputTokens).toBeGreaterThan(5000)
    expect(a.estimatedOutputTokens).toBeGreaterThan(0)
    expect(a.privacy).toBe('local_only')
    expect(a.minTier).toBe('standard') // max kalite: bir kademe yukarı
    expect(a.latency).toBe('fast')
    expect(a.budgetUsd).toBe(0.1)
    const w = analysis('React 20 sürümünü internette araştır', { systemCaps: [{ id: 'web_browser', label: 'Tarayıcı', available: false, reason: 'Kapalı', tools: [], role: null }] })
    expect(w.limitations.join(' ')).toMatch(/Web erişimi/)
    expect(analysis('Bir tanıtım videosu üret').limitations.join(' ')).toMatch(/Metinden video modeli yok/)
  })
})

describe('Seçim motoru — şartname senaryoları', () => {
  it('1) basit kodlama → ekonomik model (en pahalı seçilmez)', () => {
    const d = select(analysis('utils.ts dosyasına iki sayıyı toplayan bir fonksiyon ekle'))
    expect(d.source).toBe('automatic')
    expect(d.chosen?.modelId).toBe('acme/nano')
    const viable = d.candidates.filter((c) => !c.excluded)
    expect(viable.length).toBeGreaterThanOrEqual(3)
    expect(d.estimatedCostUsd).toBe(Math.min(...viable.map((c) => c.estimatedCostUsd ?? Infinity)))
    expect(d.candidateNote).toBeNull()
  })

  it('2) karmaşık kodlama → güçlü model (kaliteyi sağlayan en ekonomik)', () => {
    const a = analysis(BIG_TASK)
    expect(a.category).toBe('complex_coding')
    expect(a.minTier).toBe('strong')
    const d = select(a)
    expect(d.chosen?.modelId).toBe('acme/strong')
    expect(d.profile).toBe('senior_coder')
    expect(d.rationale.join(' ')).toMatch(/Daha pahalı\/güçlü adaylar gerekmedi/)
  })

  it('3) araştırma → tool calling uyumlu model', () => {
    const d = select(analysis('Projede kimlik doğrulama nasıl çalışıyor, hangi dosyalarda? Araştır.'))
    expect(d.analysis.group).toBe('research')
    expect(d.analysis.requiredCaps).toContain('tool_calling')
    expect(d.candidates.find((c) => c.ref.modelId === 'acme/notools')!.excluded).toMatch(/Tool calling desteklemiyor/)
    expect(d.chosen).not.toBeNull()
    expect(reg().find((e) => e.ref.modelId === d.chosen!.modelId)!.capabilities.tool_calling.value).toBe('yes')
  })

  it('4) görsel üretim → görsel modeli (motor) + aracı çağıran model', () => {
    const d = select(analysis('Ürün için bir logo görsel üret'))
    expect(d.profile).toBe('image_generator')
    expect(d.engine).toEqual({ providerId: 'local-media', modelId: 'image:z-image-turbo' })
    expect(d.engineLabel).toMatch(/Z-Image/)
    expect(d.chosen).not.toBeNull()
    expect(d.rationale[0]).toMatch(/Motor: Z-Image Turbo/)
  })

  it('5) yeteneği olmayan aday maliyetten önce elenir; desteklenmeyen üretim yalnızca öneri', () => {
    const d = select(analysis('Ürün için bir logo görsel üret'))
    const cheap = d.engineCandidates.find((c) => c.ref.modelId === 'acme/notools' || c.ref.modelId === 'acme/nano')!
    expect(cheap.excluded).toMatch(/Görsel üretimi yapamaz/)
    // Görsel çıktısı olan bulut modeli kayıtta var ama CodePartner'da işlenmiyor → elenir (yalnızca öneri)
    expect(d.engineCandidates.find((c) => c.ref.modelId === 'acme/painter')!.excluded).toMatch(/öneri/)
    const none = select(analysis('Ürün için bir logo görsel üret'), { registry: reg({ media: { tts: { installed: false, enabled: false, engine: 'ema' }, image: { installed: false, enabled: false }, video: { available: false, enabled: false } } }) })
    expect(none.chosen).toBeNull()
    expect(none.engine).toBeNull()
    expect(none.rationale[0]).toMatch(/çalıştırılamaz/)
    expect(none.options.join(' ')).toMatch(/Görsel üretimi/)
    const music = select(analysis('Tanıtım için 30 saniyelik müzik üret'))
    expect(music.chosen).toBeNull()
    expect(music.rationale[0]).toMatch(/Müzik için kullanılabilir motor yok/)
  })

  it('6) sabitleme korunur; sabit model erişilemezse otomatik değiştirilmez', () => {
    const pin = { providerId: 'openrouter', modelId: 'acme/frontier' }
    const d = select(analysis('utils.ts dosyasına fonksiyon ekle'), { pin })
    expect(d.source).toBe('pinned')
    expect(d.chosen).toEqual(pin)
    const gone = select(analysis('utils.ts dosyasına fonksiyon ekle'), { pin: { providerId: 'openrouter', modelId: 'acme/removed' } })
    expect(gone.source).toBe('pinned')
    expect(gone.chosen).toBeNull()
    expect(gone.requiresApproval).toBe(true)
    expect(gone.approvalReason).toMatch(/otomatik olarak değiştirilmedi/)
    expect(gone.options.length).toBeGreaterThan(0)
    const s = { routing: { pins: { senior_coder: pin } }, orchestrator: { centralModel: { providerId: 'ollama', modelId: 'gemma4:12b' } } } as never
    expect(pinFor('senior_coder', s)).toEqual(pin)
    expect(pinFor('orchestrator', s)).toEqual({ providerId: 'ollama', modelId: 'gemma4:12b' })
    expect(pinFor('tester', s)).toBeNull()
  })

  it('7) manuel seçim sabitlemeden de önce gelir ve korunur', () => {
    const manual = { providerId: 'openrouter', modelId: 'acme/mid' }
    const d = select(analysis(BIG_TASK), { pin: { providerId: 'openrouter', modelId: 'acme/frontier' }, manual })
    expect(d.source).toBe('manual')
    expect(d.chosen).toEqual(manual)
    expect(d.rationale[0]).toMatch(/Elle seçilen model korunuyor/)
  })

  it('8) bağlam kontrolü: sığmayan model elenir, içerik kırpılmaz', () => {
    const d = select(analysis('utils.ts dosyasına fonksiyon ekle', { historyTokens: 60_000 }), { registry: reg({ local: [gemma, smallLocal] }) })
    expect(d.candidates.find((c) => c.ref.modelId === 'tiny:1b')!.excluded).toMatch(/Bağlam penceresi yetersiz.*kırpılmaz/)
    expect(d.chosen?.modelId).not.toBe('tiny:1b')
    const big = select(analysis('utils.ts dosyasına fonksiyon ekle', { historyTokens: 2_000_000 }))
    expect(big.chosen).toBeNull()
    expect(big.candidateNote).toBe('Uygun aday bulunamadı.')
  })

  it('9) maliyet karşılaştırması: her adayın tahmini maliyeti; yerel $0, bilinmeyen null', () => {
    const unknown = llm('openrouter', 'acme/unpriced', { contextLength: 128_000 })
    const d = select(analysis('Projede kimlik doğrulama nasıl çalışıyor, araştır'), { registry: reg({ local: [gemma], cloud: [...cloudCatalog, unknown] }) })
    const by = (id: string) => d.candidates.find((c) => c.ref.modelId === id)!
    const a = d.analysis
    expect(by('gemma4:12b').estimatedCostUsd).toBe(0)
    expect(by('acme/unpriced').estimatedCostUsd).toBeNull()
    expect(by('acme/strong').estimatedCostUsd).toBeCloseTo((a.estimatedInputTokens * 3 + a.estimatedOutputTokens * 15) / 1e6, 10)
    expect(by('acme/nano').estimatedCostUsd!).toBeLessThan(by('acme/mid').estimatedCostUsd!)
    expect(by('acme/nano').parts.cost!).toBeGreaterThan(by('acme/frontier').parts.cost!)
  })

  it('10) bütçe sınırı asla aşılmaz: ekonomik model + kalite farkı + bölme önerisi + onay; yetmezse seçim yok', () => {
    const d = select(analysis(BIG_TASK), { budget: { limitUsd: 0.02, label: 'Görev bütçesi' } })
    expect(d.chosen?.modelId).toBe('acme/nano')
    expect(d.estimatedCostUsd!).toBeLessThanOrEqual(0.02)
    expect(d.budget.status).toBe('downgraded')
    expect(d.budget.qualityGap).toMatch(/Güçlü → Hafif/)
    expect(d.budget.splitSuggestion).toMatch(/bölünürse/)
    expect(d.requiresApproval).toBe(true)
    expect(d.candidates.find((c) => c.ref.modelId === 'acme/strong')!.excluded).toMatch(/bütçeyi aşıyor/)
    for (const c of d.candidates.filter((c) => !c.excluded)) expect(c.estimatedCostUsd ?? 0).toBeLessThanOrEqual(0.02)
    const none = select(analysis(BIG_TASK), { budget: { limitUsd: 0.000001, label: 'Görev bütçesi' } })
    expect(none.chosen).toBeNull()
    expect(none.budget.status).toBe('insufficient')
    expect(none.options.join(' ')).toMatch(/bölün/)
    const u = select(analysis('fonksiyon ekle'), { registry: reg({ cloud: [llm('openrouter', 'acme/unpriced', { contextLength: 128_000 })] }), budget: { limitUsd: 1, label: 'x' } })
    expect(u.candidates.find((c) => c.ref.modelId === 'acme/unpriced')!.excluded).toMatch(/Fiyat bilinmiyor/)
  })

  it('11) sağlayıcı hatasında kontrollü davranış: kurallara uyan yedek veya dur + seçenekler', () => {
    expect(isProviderFailure('Alt ajan hatası (Kod): HTTP 503 Service Unavailable')).toBe(true)
    expect(isProviderFailure('Ollama servisine ulaşılamadı (http://localhost:11434)')).toBe(true)
    expect(isProviderFailure('Adım sınırına (20) ulaşıldı')).toBe(false)
    const d = select(analysis('fonksiyon ekle'), { registry: reg({ local: [gemma, llm('ollama', 'qwen:7b', { contextLength: 32_768 }, { parameterSize: '7B' })] }), autoCloudProviders: [] })
    expect(d.chosenLocality).toBe('local')
    const fb = pickFallback(d, d.chosen!, { tried: [] })
    expect(fb.action).toBe('switch')
    if (fb.action === 'switch') expect(fb.to.locality).toBe('local')
    const pinned = select(analysis('fonksiyon ekle'), { pin: { providerId: 'openrouter', modelId: 'acme/mid' } })
    const st = pickFallback(pinned, pinned.chosen!, { tried: [] })
    expect(st.action).toBe('stop')
    if (st.action === 'stop') expect(st.reason).toMatch(/otomatik olarak değiştirilmedi/)
    const c = select(analysis('fonksiyon ekle'))
    expect(c.chosen?.modelId).toBe('acme/nano')
    const r = pickFallback(c, c.chosen!, { tried: [] })
    expect(r.action).toBe('stop')
    if (r.action === 'stop') expect(r.options.join(' ')).toMatch(/daha pahalı.*onayınız gerekir/)
  })

  it('12) yerelden izinsiz buluta geçilmez (seçim ve fallback)', () => {
    const r = reg({ local: [gemma] })
    const d = select(analysis(BIG_TASK), { registry: r, autoCloudProviders: [] })
    expect(d.chosen).toEqual({ providerId: 'ollama', modelId: 'gemma4:12b' })
    const strong = d.candidates.find((c) => c.ref.modelId === 'acme/strong')!
    expect(strong.excluded).toBeNull()
    expect(strong.needsConsent).toMatch(/onayı gerekir/)
    expect(d.options.join(' ')).toMatch(/Onayınızla daha güçlü model/)
    const fb = pickFallback(d, d.chosen!, { tried: [] })
    expect(fb.action).toBe('stop')
    if (fb.action === 'stop') expect(fb.options.join(' ')).toMatch(/onayı gerekir|onayınızla/)
    const priv = select(analysis(BIG_TASK, { preferLocal: true }), { registry: r, autoCloudProviders: ['openrouter'] })
    expect(priv.candidates.find((c) => c.ref.modelId === 'acme/strong')!.excluded).toMatch(/yalnızca yerel/)
    expect(priv.chosenLocality).toBe('local')
  })

  it('14) karar nedenleri raporlanır: kategori, model/sağlayıcı, gerekçe, maliyet, alternatifler, yetenekler', () => {
    const d = select(analysis('Projede kimlik doğrulama nasıl çalışıyor, araştır'))
    expect(d.analysis.category).toBe('technical_research')
    expect(d.chosenLabel).toBeTruthy()
    expect(d.chosenProvider).toBe('OpenRouter')
    expect(d.rationale.length).toBeGreaterThan(1)
    expect(d.rationale[0]).toMatch(/en yüksek puanı aldı/)
    expect(d.estimatedCostUsd).not.toBeNull()
    const alts = d.candidates.filter((c) => !sameModel(c.ref, d.chosen))
    expect(alts.length).toBeGreaterThanOrEqual(2)
    for (const c of alts.filter((x) => !x.excluded)) {
      expect(c.reasons.length).toBeGreaterThan(0)
      expect(c.parts.cost).toBeDefined()
    }
    expect(d.candidates.some((c) => c.excluded)).toBe(true)
    expect(d.analysis.requiredCaps).toEqual(['tool_calling'])
  })

  it('3 adaydan az uygun aday varsa dürüstçe belirtilir', () => {
    const d = select(analysis('fonksiyon ekle'), { registry: reg({ local: [gemma], cloud: [] }), autoCloudProviders: [] })
    expect(d.candidateNote).toMatch(/Yalnızca 1 uygun aday/)
  })

  it('ağırlıklar ayarlanabilir: maliyet ağırlığı sıfırlanınca kalite öne çıkar', () => {
    const w = { ...DEFAULT_ROUTING_WEIGHTS, cost: 0, quality: 0.6 }
    const d = select(analysis('Projede kimlik doğrulama nasıl çalışıyor, araştır', { quality: 'max' }), { weights: w })
    expect(tierRank(reg().find((e) => e.ref.modelId === d.chosen!.modelId)!.tier)).toBeGreaterThanOrEqual(tierRank('standard'))
  })

  it('rol profilleri: tercih edilen aile yalnızca katalogda varsa puan alır', () => {
    const withOpus = [...cloudCatalog, OR('anthropic/claude-opus-5.5', 3, 15, { reasoning: 'yes' })]
    const d = select(analysis(BIG_TASK), { registry: reg({ cloud: withOpus }) })
    expect(d.chosen?.modelId).toBe('anthropic/claude-opus-5.5')
    expect(d.candidates.find((c) => c.ref.modelId === 'anthropic/claude-opus-5.5')!.reasons.join(' ')).toMatch(/Rol profilinin tercih ettiği aile/)
    expect(select(analysis(BIG_TASK)).chosen?.modelId).toBe('acme/strong')
  })
})

// ============================================================================================
// Aşama 10.7: OpenRouter hesap politikası engeli (10.5.1 R5 bulgusu) — engellenen model atlanır, bütçe içi yedek
import { ModelRouter, ACCOUNT_POLICY_RE } from '../src/main/agent/routing/service'
import { DEFAULT_SETTINGS } from '../src/main/settings'

const POLICY_404 =
  'Sağlayıcı hatası (HTTP 404): {"error":{"message":"0 endpoints out of 1 requested are available matching your guardrail restrictions and data policy. We removed them for the following reasons (an endpoint may have matched multiple reasons):\nFree model training violation (account settings): 1 endpoint"}}'

describe('Hesap politikası engeli (Aşama 10.7)', () => {
  const freeA = OR('acme/lfm:free', 0, 0, {}, { free: true })
  const freeB = OR('acme/other:free', 0, 0, {}, { free: true })
  const catalog = [freeA, freeB, OR('acme/nano', 0.1, 0.4), OR('acme/mid', 1, 5)]
  const mkRouter = () =>
    new ModelRouter({
      repos: { routing: { benchmarkStats: () => [] } } as never,
      settings: () => DEFAULT_SETTINGS,
      statuses: async () => [status('openrouter', 'openrouter', 'cloud', [])],
      openRouterCatalog: async () => catalog,
      claude: async () => null,
      media: () => ({ tts: { installed: false, enabled: false, engine: 'ema' }, image: { installed: false, enabled: false }, video: { available: false, enabled: false } }),
      perf: () => emptyPerf
    })
  const ref = (modelId: string) => ({ providerId: 'openrouter', modelId })
  const input = { text: 'README.md dosyasını oku ve projeyi tek cümleyle özetle.', historyTokens: 0, autoCloudProviders: ['openrouter'], budget: { limitUsd: 0.005, label: 'test' } }

  it('politika dışı hata engel sayılmaz; politika 404\'ü tanınır', () => {
    const r = mkRouter()
    expect(ACCOUNT_POLICY_RE.test(POLICY_404)).toBe(true)
    expect(r.markAccountBlocked(ref('acme/lfm:free'), 'HTTP 503 Service Unavailable')).toBe(false)
    expect(r.accountBlockReason(ref('acme/lfm:free'), true)).toBeNull()
    expect(r.markAccountBlocked(ref('acme/lfm:free'), POLICY_404)).toBe(true)
  })

  it('"Free model training" engeli: engellenen model ve aynı sağlayıcının tüm $0 modelleri kullanılamaz (gerekçeli); ücretliler etkilenmez', async () => {
    const r = mkRouter()
    const before = await r.decide(input)
    expect(before.candidates.find((c) => c.ref.modelId === 'acme/other:free')!.excluded).toBeNull()
    r.markAccountBlocked(ref('acme/lfm:free'), POLICY_404)
    const regList = await r.registry()
    const e = (id: string) => regList.find((x) => x.ref.modelId === id)!
    expect(e('acme/lfm:free').available).toBe(false)
    expect(e('acme/other:free').available).toBe(false)
    expect(e('acme/other:free').availabilityReason).toMatch(/gizlilik ayarı ücretsiz/)
    expect(e('acme/nano').available).toBe(true)
    // Açık kayıtla çağrılan decide de engeli uygular
    const after = await r.decide(input, await mkRouter().registry())
    expect(after.chosen?.modelId).not.toMatch(/:free$/)
    expect(after.candidates.find((c) => c.ref.modelId === 'acme/other:free')!.excluded).toMatch(/Kullanılamıyor: Sağlayıcı hesabınızın/)
  })

  it('1.0.0: yanıt vermeyen bulut model (akış/bağlantı zaman aşımı) bir süre otomatik seçilmez; diğer hatalar ve yerel modeller etkilenmez', async () => {
    const r = mkRouter()
    const first = await r.decide(input)
    const chosen = first.chosen!
    expect(r.markUnresponsive(chosen, 'HTTP 503 Service Unavailable')).toBe(false)
    expect(r.unresponsiveReason(chosen)).toBeNull()
    expect(r.markUnresponsive(chosen, 'Akış koptu: sağlayıcıdan 180 sn boyunca veri gelmedi (akış zaman aşımı)')).toBe(true)
    const e = (await r.registry()).find((x) => x.ref.modelId === chosen.modelId)!
    expect(e.available).toBe(false)
    expect(e.availabilityReason).toMatch(/yanıt vermedi.*15 dk/)
    const again = await r.decide(input)
    expect(again.chosen?.modelId).not.toBe(chosen.modelId)
    // Yerel kayıt girdisine uygulanmaz (model yükleme gecikmesi zaman aşımına yol açabilir)
    const local = new ModelRouter({
      repos: { routing: { benchmarkStats: () => [] } } as never,
      settings: () => DEFAULT_SETTINGS,
      statuses: async () => [status('ollama', 'ollama', 'local', [llm('ollama', 'gemma4:12b', { tools: 'yes', contextLength: 131072 }, { parameterSize: '12.2B' })])],
      openRouterCatalog: async () => [],
      claude: async () => null,
      media: () => ({ tts: { installed: false, enabled: false, engine: 'ema' }, image: { installed: false, enabled: false }, video: { available: false, enabled: false } }),
      perf: () => emptyPerf
    })
    const before = (await local.registry()).filter((x) => x.locality === 'local')
    expect(before.length).toBeGreaterThan(0)
    for (const x of before) local.markUnresponsive(x.ref, 'Sağlayıcı 120 sn içinde yanıt vermedi (bağlantı zaman aşımı)')
    local.invalidate()
    const after = (await local.registry()).filter((x) => x.locality === 'local')
    expect(after.map((x) => x.available)).toEqual(before.map((x) => x.available))
  })

  it('pickFallback: ücretsiz model hesap engeline takılırsa YALNIZCA tanımlı bütçe içindeki bilinen maliyetli modele geçilir', () => {
    const registry = reg({ cloud: [freeA, OR('acme/nano', 0.1, 0.4), OR('acme/mid', 1, 5)] })
    const d = select(analysis('fonksiyon ekle'), { registry, budget: { limitUsd: 0.01, label: 'Görev bütçesi' } })
    const failed = ref('acme/lfm:free')
    expect(d.candidates.find((c) => c.ref.modelId === failed.modelId)).toMatchObject({ excluded: null, estimatedCostUsd: 0 })
    const sw = pickFallback(d, failed, { tried: [], accountBlocked: true })
    expect(sw.action).toBe('switch')
    if (sw.action === 'switch') {
      expect(sw.to.ref.modelId).not.toMatch(/:free$/)
      expect(sw.to.estimatedCostUsd!).toBeLessThanOrEqual(0.01)
      expect(sw.reason).toMatch(/Hesap ayarı .* engelledi; bütçe içindeki/)
    }
    // Engel değilse (genel sağlayıcı hatası) ücretsizden ücretliye onaysız geçilmez
    expect(pickFallback(d, failed, { tried: [] }).action).toBe('stop')
    // Bütçe tanımlı değilse geçilmez
    const nb = select(analysis('fonksiyon ekle'), { registry })
    expect(pickFallback(nb, failed, { tried: [], accountBlocked: true }).action).toBe('stop')
    // Bütçeyi aşan aday seçilmez (bütçe sınırı kararın kendisinde düşük)
    const low = { ...d, budget: { ...d.budget, limitUsd: 0.0000001 } }
    expect(pickFallback(low, failed, { tried: [], accountBlocked: true }).action).toBe('stop')
    // Sabitlenen model hiçbir durumda otomatik değiştirilmez
    const pinned = select(analysis('fonksiyon ekle'), { registry, pin: ref('acme/lfm:free'), budget: { limitUsd: 0.01, label: 'x' } })
    const st = pickFallback(pinned, pinned.chosen!, { tried: [], accountBlocked: true })
    expect(st.action).toBe('stop')
  })

  it('pickFallback: maliyeti bilinmeyen aday hesap engelinde de seçilmez; isAvailable ile engelli adaylar elenir', () => {
    const registry = reg({ cloud: [freeA, freeB, OR('acme/nano', 0.1, 0.4)] })
    const d = select(analysis('fonksiyon ekle'), { registry, budget: { limitUsd: 0.01, label: 'x' } })
    const unknown = { ...d, candidates: d.candidates.map((c) => (c.ref.modelId === 'acme/nano' ? { ...c, estimatedCostUsd: null } : c)) }
    const failed = ref('acme/lfm:free')
    const r1 = pickFallback(unknown, failed, { tried: [], accountBlocked: true, isAvailable: (r) => !/:free$/.test(r.modelId) })
    expect(r1.action).toBe('stop')
    const r2 = pickFallback(d, failed, { tried: [], accountBlocked: true, isAvailable: (r) => !/:free$/.test(r.modelId) })
    expect(r2.action === 'switch' && r2.to.ref.modelId).toBe('acme/nano')
  })
})
