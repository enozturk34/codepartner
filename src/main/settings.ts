import { z } from 'zod'
import { CLAUDE_CODE_MODELS, CLAUDE_CODE_PROVIDER, PROVIDER_ID_RE, type AppSettings, type ModelRef, type ProjectMemoryMode } from '@shared/types'
import { DEFAULT_MEMORY_MODE, MEMORY_MODES } from './projectMemory'
import { DEFAULT_ROUTING_WEIGHTS, type PinnableRole } from '@shared/routing-types'
import { DEFAULT_PRIORITIES, RESOURCE_LIMITS } from '@shared/resource-types'
import type { DeepPartial } from '@shared/ipc'
import type { KeyValueRepo } from './persistence/repositories'
import { setWslConfig } from './wsl'

const httpUrl = z
  .string()
  .trim()
  .url()
  .refine((u) => /^https?:\/\//i.test(u), 'Yalnızca http/https adresleri kabul edilir')
  .transform((u) => u.replace(/\/+$/, ''))

export const shellIdSchema = z.enum(['powershell', 'pwsh', 'cmd', 'wsl'])
/** WSL dağıtım adı; boş = WSL'nin varsayılan dağıtımı */
export const wslDistroSchema = z.string().max(100).regex(/^[\w.-]*$/, 'Geçersiz dağıtım adı')
export const localProviderIdSchema = z.enum(['ollama', 'lmstudio'])
export const providerIdSchema = z.string().regex(PROVIDER_ID_RE, 'Geçersiz sağlayıcı kimliği')

export const modelRefSchema = z.object({
  providerId: providerIdSchema,
  modelId: z.string().min(1).max(300)
})

/** Claude Code CLI oturum modeli (`claude-agent/<takma ad | claude-…>`): yalnızca bilinen takma adlar ve tam Claude model adları */
export const claudeCodeModelRefSchema = z.object({
  providerId: z.literal(CLAUDE_CODE_PROVIDER),
  modelId: z.union([z.enum(CLAUDE_CODE_MODELS.map((m) => m.id) as [string, ...string[]]), z.string().regex(/^claude-[a-z0-9][a-z0-9-]{2,60}$/)])
})

/** Oturum ve yeni oturum varsayılanı olabilen model: sağlayıcı modeli veya Claude Code */
export const sessionModelRefSchema = z.union([modelRefSchema, claudeCodeModelRefSchema])

export const agentSettingsSchema = z.object({
  toolsEnabled: z.boolean(),
  toolTimeoutSec: z.number().int().min(5).max(3600),
  commandTimeoutSec: z.number().int().min(5).max(3600),
  protocol: z.enum(['auto', 'native', 'text']),
  temperature: z.number().min(0).max(2),
  subagents: z.boolean(),
  autoCompactRatio: z.number().min(0).max(0.95),
  /** Bulut modeli yanıt başına en fazla çıktı token'ı (max_tokens); 0 = sınır gönderme (modelin kendi üst sınırı) */
  cloudMaxOutputTokens: z.number().int().min(0).max(200_000),
  /** OpenRouter akıl yürütme eforu (reasoning.effort); 'default' = gönderme */
  reasoningEffort: z.enum(['default', 'low', 'medium', 'high']),
  /** 2.1: Ollama bağlam penceresi (num_ctx); 0 = otomatik (16K, modelin üst sınırını aşmadan) */
  localContext: z.number().int().min(0).max(262_144)
})

export const permissionModeSchema = z.enum(['ask', 'auto', 'bypass'])

export const computerUseSchema = z.object({
  enabled: z.boolean(),
  browser: z.boolean(),
  desktop: z.boolean(),
  browserChannel: z.enum(['msedge', 'chrome']),
  cloudScreenshots: z.enum(['ask', 'allow'])
})

const backendSchema = z.enum(['native', 'claude-agent'])
export const routerSchema = z.object({
  mode: z.enum(['manual', 'recommend', 'auto']),
  preferLocal: z.boolean(),
  maxCostPerTaskUsd: z.number().positive().max(1000).nullable(),
  preferredModels: z.array(z.object({ providerId: z.string().regex(PROVIDER_ID_RE), modelId: z.string().min(1).max(300) })).max(20)
})
export const claudeAgentSchema = z.object({
  backends: z.object({ research: backendSchema, code: backendSchema, test: backendSchema, review: backendSchema, creative: backendSchema }),
  model: z.string().trim().max(100).regex(/^[\w.:@/-]*$/, 'Geçersiz model adı'),
  effort: z.enum(['default', 'low', 'medium', 'high', 'xhigh', 'max']),
  idleTimeoutMin: z.number().int().min(1).max(120),
  dataAck: z.boolean(),
  authMode: z.enum(['api_key', 'subscription']),
  subscriptionAttest: z.object({ commercialTerms: z.boolean(), ownAccount: z.boolean(), at: z.number().nullable() })
})

/** Merkezi model: sağlayıcı katmanındaki bir model veya Claude Code CLI ('claude-agent') */
export const centralModelSchema = z.object({
  providerId: z.string().regex(/^(ollama|lmstudio|openrouter|custom:[0-9a-f-]{36}|claude-agent)$/, 'Geçersiz sağlayıcı kimliği'),
  modelId: z.string().min(1).max(300)
})
export const orchestratorSchema = z.object({
  enabled: z.boolean(),
  centralModel: centralModelSchema.nullable(),
  cloudAck: z.boolean(),
  planApproval: z.enum(['ask', 'auto']),
  maxDepth: z.number().int().min(1).max(3),
  maxAgents: z.number().int().min(1).max(20),
  maxConcurrent: z.number().int().min(1).max(6),
  maxTasks: z.number().int().min(1).max(30),
  taskBudgetUsd: z.number().positive().max(1000).nullable()
})

const capKeySchema = z.enum(['tool_calling', 'vision', 'reasoning', 'coding', 'architecture', 'research', 'image_generation', 'image_editing', 'video_generation', 'audio_input', 'audio_output', 'tts', 'asr', 'music', 'streaming'])
const tierSchema = z.enum(['light', 'standard', 'strong', 'frontier'])
const weight = z.number().min(0).max(1)
const familySchema = z.enum(['haiku', 'sonnet', 'opus', 'fable'])
const minTierSchema = z.union([z.literal('auto'), familySchema])
export const claudeTiersSchema = z
  .object({
    minTier: z.object({ design: minTierSchema, hard: minTierSchema, debug: minTierSchema, code: minTierSchema, question: minTierSchema }).strict(),
    classifier: z.boolean(),
    learn: z.boolean(),
    learned: z.record(z.string().max(120), familySchema)
  })
  .strict()

export const routingSchema = z.object({
  enabled: z.boolean(),
  quality: z.enum(['economy', 'balanced', 'max']),
  latency: z.enum(['fast', 'balanced', 'quality']),
  pins: z
    .object({ senior_coder: modelRefSchema, routine_coder: modelRefSchema, researcher: modelRefSchema, creative_director: modelRefSchema, tester: modelRefSchema })
    .partial()
    .strict(),
  weights: z
    .object({ capability: weight, quality: weight, success: weight, benchmark: weight, cost: weight, context: weight, tools: weight, speed: weight, preference: weight, privacy: weight, availability: weight })
    .strict(),
  overrides: z
    .array(z.object({ ref: modelRefSchema, cap: z.union([capKeySchema, z.literal('tier')]), value: z.union([z.enum(['yes', 'no']), tierSchema]) }))
    .max(200),
  claudeTiers: claudeTiersSchema
})

export const operatingModeSchema = z.enum(['manual', 'intelligent', 'free'])
export const modesSchema = z.object({
  default: operatingModeSchema,
  free: z.object({ allowCloud: z.boolean(), cloudAck: z.boolean(), allowMcp: z.boolean() })
})

const lim = (k: keyof typeof RESOURCE_LIMITS): z.ZodNumber => z.number().int().min(RESOURCE_LIMITS[k][0]).max(RESOURCE_LIMITS[k][1])
const prioritySchema = z.enum(['interactive', 'orchestrator', 'coding', 'media', 'background'])
// Aşama 10.8: yaratıcı yetenek kaydı. Yalnızca creative:* IPC kanallarıyla değişir (settings:update kabul etmez).
export const creativeSettingsSchema = z.object({
  disabled: z.array(z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/)).max(64),
  manual: z.record(z.string(), z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/))
})

export const resourcesSchema = z.object({
  maxGpuPercent: lim('maxGpuPercent'),
  maxRamPercent: lim('maxRamPercent'),
  maxConcurrentModels: lim('maxConcurrentModels'),
  maxConcurrentMedia: lim('maxConcurrentMedia'),
  ollamaParallel: lim('ollamaParallel'),
  keepAliveMin: lim('keepAliveMin'),
  pinned: z.array(z.string().min(3).max(320).regex(/^(ollama|comfyui):/)).max(16),
  autoUnload: z.boolean(),
  autoQueue: z.boolean(),
  // Beş sınıfın her biri tam bir kez (sıra kullanıcıya ait)
  priorities: z.array(prioritySchema).length(5).refine((a) => new Set(a).size === 5, 'Öncelik sırası her sınıfı bir kez içermeli')
})

// Proje hafızası: mod kümesi çekirdek modülden gelir; paylaşılan tip ile eşitliği derleme anında denetlenir
const _modesMatch: readonly ProjectMemoryMode[] = MEMORY_MODES
const _modesMatchBack: readonly (typeof MEMORY_MODES)[number][] = [] as ProjectMemoryMode[]
void _modesMatch
void _modesMatchBack
export const projectMemorySettingsSchema = z.object({
  enabled: z.boolean(),
  mode: z.enum(MEMORY_MODES),
  autoUpdate: z.boolean(),
  scaffoldNewProjects: z.boolean(),
  handoffRatio: z.number().min(0).max(0.98)
})

export const notificationsSchema = z.object({ enabled: z.boolean(), completed: z.boolean(), approval: z.boolean(), question: z.boolean(), onlyWhenUnfocused: z.boolean() })

export const settingsSchema = z.object({
  ui: z.object({ fontSize: z.number().int().min(12).max(20), language: z.enum(['tr', 'en']) }),
  setup: z.object({ promptDismissedAt: z.number().int().nullable() }),
  update: z.object({ autoCheck: z.boolean() }),
  notifications: notificationsSchema,
  skills: z.object({ enabled: z.boolean(), disabled: z.array(z.string().min(3).max(140)).max(500) }),
  claudeAgent: claudeAgentSchema,
  caching: z.object({ mode: z.enum(['automatic', 'aggressive', 'disabled']), responseCache: z.boolean() }),
  router: routerSchema,
  agent: agentSettingsSchema,
  permissions: z.object({
    defaultMode: permissionModeSchema,
    allowedDirs: z.array(z.string().min(3).max(1000)).max(50),
    deniedDirs: z.array(z.string().min(3).max(1000)).max(100)
  }),
  computerUse: computerUseSchema,
  voice: z.object({
    enabled: z.boolean(),
    engine: z.enum(['ema', 'ahenk-cep']),
    style: z.enum(['neutral', 'angry', 'calm', 'cheerful', 'empathetic', 'sad', 'surprised']),
    speed: z.number().min(0.5).max(2),
    steps: z.union([z.literal(4), z.literal(8), z.literal(16)]),
    threads: z.number().int().min(1).max(32),
    autoRead: z.boolean()
  }),
  image: z.object({
    enabled: z.boolean(),
    width: z.number().int().min(256).max(2048).multipleOf(16),
    height: z.number().int().min(256).max(2048).multipleOf(16),
    steps: z.number().int().min(1).max(50),
    autoUnloadLlm: z.boolean()
  }),
  video: z.object({ enabled: z.boolean(), format: z.enum(['16:9', '9:16', '1:1']), subtitles: z.boolean(), motion: z.boolean() }),
  orchestrator: orchestratorSchema,
  routing: routingSchema,
  modes: modesSchema,
  resources: resourcesSchema,
  creative: creativeSettingsSchema,
  projectMemory: projectMemorySettingsSchema,
  terminal: z.object({ defaultShell: shellIdSchema, fontSize: z.number().int().min(10).max(24), environment: z.enum(['windows', 'wsl']), wslDistro: wslDistroSchema }),
  providers: z.object({
    ollama: z.object({ enabled: z.boolean(), baseUrl: httpUrl }),
    lmstudio: z.object({ enabled: z.boolean(), baseUrl: httpUrl }),
    // Bulut uç noktası yalnızca https (test/geliştirme için localhost http'ye izin verilir)
    openrouter: z.object({
      enabled: z.boolean(),
      baseUrl: httpUrl.refine((u) => /^https:\/\//i.test(u) || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?(\/|$)/i.test(u), 'Bulut sağlayıcı için https gerekir')
    })
  }),
  // Model seçicide açık oturum yokken seçilen model yeni oturumların varsayılanı olur (Claude Code dahil)
  defaultModel: sessionModelRefSchema.nullable(),
  recentModels: z.array(modelRefSchema).max(12)
}) satisfies z.ZodType<AppSettings, unknown>

export const DEFAULT_SETTINGS: AppSettings = {
  ui: { fontSize: 14, language: 'tr' },
  setup: { promptDismissedAt: null },
  update: { autoCheck: true },
  // Uzun görevlerde pencere arka plandayken haber verir; kullanıcı bakıyorsa göstermez
  notifications: { enabled: true, completed: true, approval: true, question: true, onlyWhenUnfocused: true },
  skills: { enabled: true, disabled: [] },
  caching: { mode: 'automatic', responseCache: false },
  router: { mode: 'manual', preferLocal: false, maxCostPerTaskUsd: null, preferredModels: [] },
  claudeAgent: { backends: { research: 'native', code: 'native', test: 'native', review: 'native', creative: 'native' }, model: '', effort: 'default', idleTimeoutMin: 10, dataAck: false, authMode: 'api_key', subscriptionAttest: { commercialTerms: false, ownAccount: false, at: null } },
  agent: {
    toolsEnabled: true,
    toolTimeoutSec: 300,
    commandTimeoutSec: 120,
    protocol: 'auto',
    temperature: 0.2,
    subagents: true,
    autoCompactRatio: 0.7,
    cloudMaxOutputTokens: 16_384,
    reasoningEffort: 'default',
    localContext: 0
  },
  permissions: { defaultMode: 'ask', allowedDirs: [], deniedDirs: [] },
  computerUse: { enabled: false, browser: true, desktop: true, browserChannel: 'msedge', cloudScreenshots: 'ask' },
  voice: { enabled: false, engine: 'ema', style: 'neutral', speed: 1, steps: 16, threads: 8, autoRead: false },
  image: { enabled: false, width: 1024, height: 1024, steps: 8, autoUnloadLlm: true },
  video: { enabled: false, format: '16:9', subtitles: true, motion: true },
  // Varsayılan kapalı: mevcut kullanıcıların akışı değişmez. Sınırlar spawn_subagent için de geçerlidir.
  orchestrator: { enabled: false, centralModel: null, cloudAck: false, planApproval: 'ask', maxDepth: 1, maxAgents: 8, maxConcurrent: 3, maxTasks: 12, taskBudgetUsd: null },
  // Yönlendirici yalnızca orchestrator açıkken alt görevlerde devreye girer; otomatik bulut geçişi yapmaz.
  routing: { enabled: true, quality: 'balanced', latency: 'balanced', pins: {}, weights: { ...DEFAULT_ROUTING_WEIGHTS }, overrides: [], claudeTiers: { minTier: { design: 'auto', hard: 'auto', debug: 'auto', code: 'auto', question: 'auto' }, classifier: true, learn: true, learned: {} } },
  // Varsayılan Manual: önceki sürümlerin davranışı (oturum modeli sabit, otomatik geçiş yok)
  modes: { default: 'manual', free: { allowCloud: false, cloudAck: false, allowMcp: false } },
  // Aşama 10.7: güvenli varsayılanlar (VRAM'in %10'u masaüstü/oyun payı; tek medya işi yerine iki)
  resources: {
    maxGpuPercent: 90,
    maxRamPercent: 85,
    maxConcurrentModels: 2,
    maxConcurrentMedia: 2,
    ollamaParallel: 2,
    keepAliveMin: 10,
    pinned: [],
    autoUnload: true,
    autoQueue: true,
    priorities: [...DEFAULT_PRIORITIES]
  },
  creative: { disabled: [], manual: {} },
  // Proje hafızası: ek model çağrısı yapmaz; yazımlar moda göre (smart_auto: yalnızca düşük riskli) uygulanır
  projectMemory: { enabled: true, mode: DEFAULT_MEMORY_MODE, autoUpdate: true, scaffoldNewProjects: true, handoffRatio: 0.85 },
  terminal: { defaultShell: 'powershell', fontSize: 13, environment: 'windows', wslDistro: '' },
  providers: {
    ollama: { enabled: true, baseUrl: 'http://localhost:11434' },
    lmstudio: { enabled: true, baseUrl: 'http://localhost:1234/v1' },
    openrouter: { enabled: true, baseUrl: 'https://openrouter.ai/api/v1' }
  },
  defaultModel: null,
  recentModels: []
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

export function deepMerge<T>(base: T, patch: unknown): T {
  if (!isPlainObject(base) || !isPlainObject(patch)) return (patch === undefined ? base : patch) as T
  const out: Record<string, unknown> = { ...base }
  for (const [k, v] of Object.entries(patch)) {
    if (v === undefined) continue
    out[k] = isPlainObject(v) && isPlainObject(out[k]) ? deepMerge(out[k], v) : v
  }
  return out as T
}

const KEY = 'settings'

export class SettingsService {
  private cache: AppSettings

  constructor(private readonly kv: KeyValueRepo) {
    const stored = kv.get<unknown>(KEY)
    // Eksik/eski alanlar varsayılanlarla tamamlanır; geçersizse varsayılana dönülür.
    const merged = deepMerge(DEFAULT_SETTINGS, stored ?? {})
    const parsed = settingsSchema.safeParse(merged)
    this.cache = parsed.success ? parsed.data : DEFAULT_SETTINGS
    this.applyWsl()
  }

  /** Terminal/ajan araçlarının okuduğu çalışma ortamı bilgisini ayarla eşitler */
  private applyWsl(): void {
    setWslConfig(this.cache.terminal)
  }

  get(): AppSettings {
    return structuredClone(this.cache)
  }

  update(patch: DeepPartial<AppSettings>): AppSettings {
    const next = settingsSchema.parse(deepMerge(this.cache, patch))
    this.kv.set(KEY, next)
    this.cache = next
    this.applyWsl()
    return this.get()
  }

  /** Rol sabitlemesi (Aşama 10.5): model null → sabitleme kaldırılır */
  setRoutingPin(role: PinnableRole, model: ModelRef | null): AppSettings {
    const pins = { ...this.cache.routing.pins }
    if (model) pins[role] = model
    else delete pins[role]
    const next = settingsSchema.parse({ ...this.cache, routing: { ...this.cache.routing, pins } })
    this.kv.set(KEY, next)
    this.cache = next
    return this.get()
  }

  /** 1.0.13: öğrenilen Claude kademe alt sınırı; value null → kayıt silinir, key yoksa tümü silinir */
  setLearnedTier(key: string | null, value: AppSettings['routing']['claudeTiers']['learned'][string] | null): AppSettings {
    let learned = { ...this.cache.routing.claudeTiers.learned }
    if (key === null) learned = {}
    else if (value) learned[key] = value
    else delete learned[key]
    // Sınırsız büyümesin: en çok 200 kayıt (en eskiler düşer)
    const keys = Object.keys(learned)
    if (keys.length > 200) for (const k of keys.slice(0, keys.length - 200)) delete learned[k]
    const next = settingsSchema.parse({ ...this.cache, routing: { ...this.cache.routing, claudeTiers: { ...this.cache.routing.claudeTiers, learned } } })
    this.kv.set(KEY, next)
    this.cache = next
    return this.get()
  }

  /** Aşama 10.8: yaratıcı ayarların tamamını değiştirir (deepMerge kayıttan anahtar silemez) */
  setCreative(c: AppSettings['creative']): AppSettings {
    const next = settingsSchema.parse({ ...this.cache, creative: c })
    this.kv.set(KEY, next)
    this.cache = next
    return this.get()
  }
}
