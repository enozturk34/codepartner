import type { OperatingMode } from './mode-types'
// Ajan Yönetim Merkezi, kullanım (token) ve maliyet tipleri — Aşama 9.0+.
// Bu dosya Node veya DOM API'si içermez.
import type { SubagentRole, ToolCallView, ToolStatus } from './types'
import type { AgentRoutingInfo } from './routing-types'

/** Ajan durumları — yalnızca gerçek çalışma zamanı olaylarından türetilir (sahte ilerleme yüzdesi yok) */
export type AgentStatus =
  | 'queued'
  | 'planning'
  | 'running'
  | 'waiting_tool'
  | 'waiting_approval'
  | 'paused'
  | 'completed'
  | 'failed'
  | 'cancelled'

export const ACTIVE_AGENT_STATUSES: readonly AgentStatus[] = ['queued', 'planning', 'running', 'waiting_tool', 'waiting_approval', 'paused']
export const FINAL_AGENT_STATUSES: readonly AgentStatus[] = ['completed', 'failed', 'cancelled']

export type AgentEventType =
  | 'AgentCreated'
  | 'AgentStarted'
  | 'TaskAssigned'
  | 'PlanningStarted'
  | 'ToolCallStarted'
  | 'ToolCallCompleted'
  | 'FileRead'
  | 'FileChanged'
  | 'TerminalCommandStarted'
  | 'TerminalCommandCompleted'
  | 'WaitingForApproval'
  | 'AgentPaused'
  | 'AgentResumed'
  | 'AgentCompleted'
  | 'AgentFailed'
  | 'AgentCancelled'
  | 'UsageRecorded'
  | 'BudgetWarning'
  | 'BudgetExceeded'
  // Merkezi Orchestrator (Aşama 10.4)
  | 'OrchestrationStarted'
  | 'OrchestrationDirect'
  | 'PlanCreated'
  | 'PlanInvalid'
  | 'PlanNote'
  | 'PlanApproved'
  | 'PlanRejected'
  | 'TaskResultReceived'
  | 'ContextLimitReached'
  | 'OrchestrationCompleted'

export type AgentRoleId = 'main' | SubagentRole

/** Görev kategorileri (Aşama 9.1 model performansı) */
export type TaskCategory =
  | 'architecture'
  | 'codegen'
  | 'bugfix'
  | 'refactor'
  | 'review'
  | 'testing'
  | 'research'
  | 'docs'
  | 'browser'
  | 'computer'

/** Ajanın model çağrılarını yürüten arka uç */
export type AgentBackend = 'native' | 'claude-agent' | 'claude-subscription'

/** Bir ajanın (veya alt ağacının) token/maliyet toplamı. Bilinmeyen değerler toplamlara katılmaz, sayıları ayrıca verilir. */
export interface TokenTotals {
  calls: number
  input: number
  output: number
  cached: number
  cacheWrite: number
  reasoning: number
  total: number
  costUsd: number
  /** Sağlayıcı token bildirmediği için token sayısı bilinmeyen çağrılar */
  unknownUsageCalls: number
  /** Fiyat/maliyet bilinmeyen çağrılar (toplam maliyete katılmadı) */
  unknownCostCalls: number
  /** Maliyeti tahmini olan çağrılar (eksik önbellek fiyatı, istemci tarafı tahmin vb.) */
  estimatedCostCalls: number
  /** 1.0.7: abonelikle (ücretsiz, kotadan) yapılan çağrılar ve yerel model çağrıları */
  subscriptionCalls?: number
  localCalls?: number
  /**
   * 2.1: prompt önbelleğinin sağladığı tasarruf (USD) — YALNIZCA kayıttaki fiyat anlık görüntüsünde cache okuma/yazma
   * fiyatı bilinen çağrılardan: okunan × (giriş − cache okuma) + yazılan × (giriş − cache yazma). Tahmin yok.
   */
  cacheSavingsUsd?: number
  /** Önbellek kullanan ama cache fiyatı bilinmediği için tasarrufu hesaplanamayan çağrılar */
  cacheSavingsUnknownCalls?: number
  /** OpenRouter'ın yönlendirdiği gerçek sağlayıcılar (bildirilenler); birden fazlaysa sağlayıcı değişmiştir */
  providers?: string[]
}

export const EMPTY_TOTALS: TokenTotals = {
  calls: 0,
  input: 0,
  output: 0,
  cached: 0,
  cacheWrite: 0,
  reasoning: 0,
  total: 0,
  costUsd: 0,
  unknownUsageCalls: 0,
  unknownCostCalls: 0,
  estimatedCostCalls: 0
}

export function addTotals(a: TokenTotals, b: TokenTotals): TokenTotals {
  return {
    calls: a.calls + b.calls,
    input: a.input + b.input,
    output: a.output + b.output,
    cached: a.cached + b.cached,
    cacheWrite: a.cacheWrite + b.cacheWrite,
    reasoning: a.reasoning + b.reasoning,
    total: a.total + b.total,
    costUsd: a.costUsd + b.costUsd,
    unknownUsageCalls: a.unknownUsageCalls + b.unknownUsageCalls,
    unknownCostCalls: a.unknownCostCalls + b.unknownCostCalls,
    estimatedCostCalls: a.estimatedCostCalls + b.estimatedCostCalls,
    subscriptionCalls: (a.subscriptionCalls ?? 0) + (b.subscriptionCalls ?? 0),
    localCalls: (a.localCalls ?? 0) + (b.localCalls ?? 0),
    cacheSavingsUsd: (a.cacheSavingsUsd ?? 0) + (b.cacheSavingsUsd ?? 0),
    cacheSavingsUnknownCalls: (a.cacheSavingsUnknownCalls ?? 0) + (b.cacheSavingsUnknownCalls ?? 0),
    providers: [...new Set([...(a.providers ?? []), ...(b.providers ?? [])])]
  }
}

/** 2.1: önbellek isabet oranı = önbellekten okunan / toplam giriş (giriş bildirilmediyse null) */
export function cacheHitRate(t: Pick<TokenTotals, 'input' | 'cached'>): number | null {
  return t.input > 0 ? Math.min(1, t.cached / t.input) : null
}

/** 1.0.7: giriş tokenı önbellek dahil kaydedilir; yeni (önbelleksiz) giriş = giriş − önbellek okuma − önbellek yazma */
export function tokenParts(t: TokenTotals): { fresh: number; cacheRead: number; cacheWrite: number; output: number } {
  return { fresh: Math.max(0, t.input - t.cached - t.cacheWrite), cacheRead: t.cached, cacheWrite: t.cacheWrite, output: t.output }
}

export interface AgentView {
  id: string
  requestId: string
  /** Kök (kullanıcıya görünen) oturum */
  rootSessionId: string
  /** Ajanın mesaj geçmişinin tutulduğu oturum (alt ajanlarda alt oturum) */
  sessionId: string
  projectId: string | null
  /** Gruplama (T1): proje adı/klasör yolu ve oturum başlığı/ilk prompt; eski veya silinmiş kayıtlar için güvenli varsayılan */
  projectName?: string
  projectPath?: string | null
  sessionTitle?: string
  sessionPrompt?: string
  parentAgentId: string | null
  /** Alt ajanı başlatan spawn_subagent çağrısı */
  toolCallId: string | null
  name: string
  role: AgentRoleId
  task: string
  /** Ana ajandan gelen ek talimat/bağlam */
  instruction: string | null
  category: TaskCategory | null
  status: AgentStatus
  providerId: string | null
  modelId: string | null
  backend: AgentBackend
  createdAt: number
  startedAt: number | null
  finishedAt: number | null
  steps: number
  toolCalls: number
  filesRead: string[]
  filesChanged: string[]
  lastAction: string | null
  currentAction: string | null
  /** Yalnızca gerçek veriden (plan adımı); yoksa null */
  nextAction: string | null
  error: string | null
  retryOf: string | null
  usage: TokenTotals
  /** Kendisi + tüm alt ajanları (her kullanım kaydı tek bir ajana aittir; çift sayım yok) */
  subtreeUsage: TokenTotals
  /** Model yönlendirme özeti (Aşama 10.5): kategori, seçim kaynağı, gerekçe, tahmin */
  routing?: AgentRoutingInfo | null
  /** Aşama 10.6: görevin çalışma modu (10.6 öncesi görevlerde null) */
  operatingMode?: OperatingMode | null
  /** Aşama 10.6: kullanım kayıtlarına göre bu ajanın gerçekten çağırdığı modeller */
  usedModels?: Array<{ providerId: string; modelId: string; calls: number }>
}

export interface AgentEventRecord {
  id: number
  agentId: string
  type: AgentEventType
  data: Record<string, unknown> | null
  createdAt: number
}

export type UsageSource = 'provider' | 'estimated' | 'unavailable' | 'cache'
export type CostSource = 'provider' | 'pricing' | 'estimated' | 'free' | 'local' | 'cache' | 'subscription' | 'unavailable'

/** Komut günlüğü kaydı (Aşama 9.7) */
export interface CommandLogEntry {
  id: string
  agentId: string | null
  sessionId: string | null
  projectId: string | null
  toolCallId: string | null
  tool: string
  command: string
  cwd: string
  exitCode: number | null
  timedOut: boolean
  cancelled: boolean
  output: string | null
  startedAt: number
  finishedAt: number | null
}

/** Değişiklik günlüğü denetim kaydı (Aşama 9.7) */
export interface FileChangeAudit {
  id: string
  sessionId: string | null
  agentId: string
  path: string
  newPath: string | null
  op: 'create' | 'modify' | 'delete' | 'rename'
  beforeHash: string | null
  afterHash: string | null
  createdAt: number
  toolCallId: string | null
}
export type UsagePurpose = 'agent' | 'compaction' | 'benchmark' | 'orchestration'

export interface UsageRecordView {
  id: string
  agentId: string | null
  parentAgentId: string | null
  sessionId: string | null
  agentSessionId: string | null
  projectId: string | null
  providerId: string
  modelId: string
  locality: 'local' | 'cloud'
  backend: AgentBackend
  /** Sağlayıcının yanıt/generation kimliği (varsa) */
  providerRequestId: string | null
  /** 2.1: OpenRouter'ın isteği yönlendirdiği gerçek sağlayıcı; bilinmiyorsa null */
  upstreamProvider: string | null
  runId: string | null
  purpose: UsagePurpose
  inputTokens: number | null
  outputTokens: number | null
  cachedTokens: number | null
  cacheWriteTokens: number | null
  reasoningTokens: number | null
  totalTokens: number | null
  usageSource: UsageSource
  costUsd: number | null
  costSource: CostSource
  /** Hesaplamada kullanılan fiyat anlık görüntüsü (geçmiş maliyet eski fiyatla korunur) */
  pricingId: string | null
  requestedAt: number
  respondedAt: number | null
  status: 'ok' | 'error' | 'cancelled'
  finishReason: string | null
  /** Prompt önbelleği stratejisi (none|implicit|anthropic|explicit-block|claude-agent) ve TTL — Aşama 9.3 */
  cacheStrategy: string | null
  cacheTtl: string | null
}

export interface AgentDetail {
  agent: AgentView
  children: AgentView[]
  /** Kök ajan ve tüm torunları (hiyerarşi çizimi için) */
  tree: AgentView[]
  events: AgentEventRecord[]
  toolCalls: ToolCallView[]
  terminal: Array<{ toolCallId: string; command: string; output: string; isError: boolean; status: ToolStatus }>
  errors: string[]
  usage: UsageRecordView[]
  /** 9.7: ajanın dosya değişiklikleri (SHA-256 özetleriyle) ve komutları (çalışma dizini, çıkış kodu) */
  fileChanges: FileChangeAudit[]
  commands: CommandLogEntry[]
}

export interface UsageFilters {
  projectId?: string
  sessionId?: string
  from?: number
  to?: number
  providerId?: string
  modelId?: string
  role?: AgentRoleId
  status?: AgentStatus
}

export interface UsageSummary {
  cards: {
    activeAgents: number
    completedAgents: number
    failedAgents: number
    cancelledAgents: number
    input: number
    output: number
    total: number
    costUsd: number
    calls: number
    unknownUsageCalls: number
    unknownCostCalls: number
    estimatedCostCalls: number
    topTokenModel: { providerId: string; modelId: string; total: number } | null
    topCostAgent: { agentId: string; name: string; role: AgentRoleId; costUsd: number } | null
  }
  bucket: 'hour' | 'day'
  tokensOverTime: Array<{ t: number; input: number; output: number }>
  tokensByModel: Array<{ providerId: string; modelId: string; input: number; output: number; total: number }>
  costByModel: Array<{ providerId: string; modelId: string; costUsd: number; estimated: boolean; unknown: number }>
  costByAgent: Array<{ agentId: string; name: string; role: AgentRoleId; costUsd: number }>
}

export type BudgetScope = 'session' | 'project' | 'agent' | 'daily'

export interface CostBudget {
  id: string
  scope: BudgetScope
  /** session/project kimliği; agent ve daily için null (her ajan için ayrı / günlük toplam) */
  scopeId: string | null
  /** Bulut API maliyet sınırı (USD) */
  limitUsd: number | null
  /** Bulut modellerin token sınırı */
  limitTokens: number | null
  /** Yerel modellerin token sınırı (API maliyeti $0 olduğundan ayrı tutulur) */
  localLimitTokens: number | null
  /** Bu orana ulaşılınca uyarı (0.5–0.99) */
  warnRatio: number
  enabled: boolean
  createdAt: number
}

export interface BudgetStatus {
  budget: CostBudget
  label: string
  spentUsd: number
  cloudTokens: number
  localTokens: number
  /** Maliyeti bilinmeyen çağrı sayısı (bütçe hesabına katılamadı) */
  unknownCostCalls: number
  /** En yüksek doluluk oranı */
  ratio: number
  state: 'ok' | 'warning' | 'exceeded'
}

export interface BudgetApprovalRequest {
  id: string
  requestId: string
  sessionId: string
  agentId: string
  agentName: string
  budgetId: string
  label: string
  kind: 'model_call' | 'spawn'
  reason: string
  createdAt: number
}

export type BudgetEvent =
  | { type: 'warning'; sessionId: string; agentId: string; label: string; message: string }
  | { type: 'approval'; request: BudgetApprovalRequest }
  | { type: 'resolved'; id: string; decision: 'continue' | 'stop' }

export interface AgentLiveEvent {
  agent: AgentView
  event: AgentEventRecord | null
}

// ---------- Claude Agent (Aşama 9.2) ----------
export interface ClaudeAgentStatus {
  cli: {
    installed: boolean
    path: string | null
    version: string | null
    /** `claude auth status` genel bilgisi (token içermez) */
    auth: { loggedIn: boolean; authMethod: string | null; apiProvider: string | null } | null
    /** 1.0.7: CLI `--effort` destekliyor mu */
    supportsEffort?: boolean
    error?: string
  }
  installUrl: string
  hasKey: boolean
  /** Seçili kimlik doğrulama yolu (API anahtarı varsayılan) */
  authMode: 'api_key' | 'subscription'
  /** Abonelik modu: uygunluk kontrolü (legal-and-compliance) — hepsi geçmedikçe etkinleştirilemez */
  subscription: {
    enabled: boolean
    allowed: boolean
    reason: string
    checks: Array<{ id: string; label: string; pass: boolean; detail: string }>
  }
  encryptionAvailable: boolean
}

// ---------- Model Performance Intelligence (Aşama 9.1) ----------
/** Model (ve isteğe bağlı görev kategorisi) başına gerçek kullanımdan türetilen ölçümler. Veri yoksa alan null. */
export interface ModelPerfRow {
  providerId: string
  modelId: string
  /** null → tüm kategoriler */
  category: TaskCategory | null
  /** Sonuçlanan görev sayısı (tamamlanan + başarısız; iptaller başarı oranına katılmaz) */
  tasks: number
  completed: number
  failed: number
  cancelled: number
  successRate: number | null
  testRuns: number
  testSuccessRate: number | null
  toolCalls: number
  toolSuccessRate: number | null
  avgDurationMs: number | null
  avgInputTokens: number | null
  avgOutputTokens: number | null
  /** Önbellekten okunan / toplam giriş (yalnızca önbellek bilgisi bildiren çağrılar) */
  cacheHitRate: number | null
  avgCostUsd: number | null
  costPerCompletedTask: number | null
  /** Maliyeti tam bilinmeyen görev sayısı (bu görevler maliyet ortalamalarına katılmadı) */
  costUnknownTasks: number
  retries: number
  locality: 'local' | 'cloud'
}

export interface PerfHighlight {
  providerId: string
  modelId: string
  value: number
  sample: number
}

export interface PerformanceReport {
  rows: ModelPerfRow[]
  byCategory: ModelPerfRow[]
  highlights: {
    mostSuccessful: PerfHighlight | null
    mostEconomical: PerfHighlight | null
    fastest: PerfHighlight | null
    bestToolCalling: PerfHighlight | null
  }
  bestByCategory: Array<{ category: TaskCategory; best: PerfHighlight | null }>
  thresholds: { minTasks: number; minToolCalls: number; minCategoryTasks: number }
}

export interface PerfFilters {
  projectId?: string
  from?: number
  category?: TaskCategory
}

export interface BenchmarkTask {
  id: string
  title: string
  category: TaskCategory
  prompt: string
}

export type BenchmarkItemStatus = 'pending' | 'running' | 'completed' | 'failed' | 'cancelled' | 'skipped'

export interface BenchmarkState {
  id: string
  projectId: string
  budgetUsd: number | null
  spentUsd: number
  running: boolean
  startedAt: number
  finishedAt: number | null
  items: Array<{ providerId: string; modelId: string; taskId: string; sessionId: string; status: BenchmarkItemStatus; agentId: string | null; error: string | null }>
}

// ---------- Prompt önbelleği analitiği (Aşama 9.3) ----------
export interface CacheAnalytics {
  /** Token bildirilen çağrılar */
  calls: number
  /** Önbellek alanı (okuma/yazma) bildiren çağrılar */
  callsWithCacheInfo: number
  promptTokens: number
  cachedRead: number
  cacheWrite: number
  uncached: number
  /** Önbelleksiz giriş maliyeti, yazma maliyeti, okuma maliyeti (fiyatı bilinen kayıtlar) */
  normalCost: number
  writeCost: number
  readCost: number
  /** Karşı olgusal maliyet − gerçekleşen (yazma primi düşülmüş). Fiyat bilinmiyorsa null. */
  savingsUsd: number | null
  /** Önbellek fiyatı katalogda olmadığı için belgelenmiş çarpanla tahmin edildi */
  savingsEstimated: boolean
  /** Katalog önbellek fiyatıyla hesaplanan tasarruf (gerçek fiyat) */
  savingsActualUsd: number
  /** Belgelenmiş çarpanla veya önbellek fiyatı olmadan hesaplanan tasarruf (tahmini) */
  savingsEstimatedUsd: number
  savingsUnknownCalls: number
  /** Önbellekten okunan / giriş (yalnızca önbellek bilgisi bildiren çağrılar) */
  hitRate: number | null
  byStrategy: Array<{ strategy: string; ttl: string | null; calls: number; promptTokens: number; cachedRead: number; cacheWrite: number }>
  byModel: Array<{ providerId: string; modelId: string; promptTokens: number; cachedRead: number; cacheWrite: number; hitRate: number | null; savingsUsd: number | null }>
}


// ---------- Intelligent Model Router (Aşama 9.5) ----------
export interface RouteDecision {
  recommended: ModelRefLite | null
  scores: Array<{ ref: ModelRefLite; score: number; reasons: string[]; excluded?: string; estimatedCostUsd: number | null; locality: 'local' | 'cloud' }>
  /** Önerilen model bulutta ve buna geçiş açık veri paylaşımı onayı gerektiriyor */
  requiresConsent: boolean
  /** Otomatik modda oturuma onaysız uygulanabilir (aynı gizlilik sınıfı) */
  switchAllowed: boolean
  reason: string
  /** Pahalı modelden yeterli ucuz/ücretsiz alternatife geçişte tahmini tasarruf (USD) */
  savingsUsd?: number
}

export interface ModelRefLite {
  providerId: string
  modelId: string
}

// ---------- Birleşik maliyet panosu (Aşama 9.6) ----------
/** Claude abonelik kotası penceresi (CLI `rate_limit_event`): kullanım oranı 0–1, sıfırlanma zamanı (ms) */
export interface ClaudeRateWindow {
  utilization: number
  resetsAt: number | null
}

/** Claude Code'un son bildirdiği abonelik kotası durumu (CodePartner'ın çalıştırdığı görevlerden gözlenir) */
export interface ClaudeRateLimit {
  status: 'allowed' | 'allowed_warning' | 'rejected'
  /** O an sınırlayan pencere (five_hour, seven_day, …) */
  rateLimitType: string | null
  utilization: number | null
  resetsAt: number | null
  fiveHour: ClaudeRateWindow | null
  sevenDay: ClaudeRateWindow | null
  observedAt: number
}

export interface UsageWindowTotals {
  runs: number
  inputTokens: number
  outputTokens: number
  cachedTokens: number
  cacheWriteTokens: number
}

/** OpenRouter `GET /key` (normal API anahtarıyla erişilebilen hesap/anahtar kullanımı; USD kredi) */
export interface OpenRouterAccount {
  label: string | null
  usage: number | null
  usageDaily: number | null
  usageWeekly: number | null
  usageMonthly: number | null
  limit: number | null
  limitRemaining: number | null
  limitReset: string | null
  isFreeTier: boolean | null
  freeModelDaily: { used: number; limit: number; remaining: number } | null
  /** Hesabın toplam kredisi (`GET /credits`): yüklenen ve harcanan; kalan = total − used. Alınamazsa null */
  credits: { total: number; used: number } | null
  fetchedAt: number
}

/** CodePartner'ın kendi kullanım kayıtlarından harcama (sağlayıcı/CLI bildirimi veya fiyat tablosu) */
export interface SpendTotals {
  runs: number
  inputTokens: number
  outputTokens: number
  costUsd: number
  /** Maliyeti bilinmeyen çağrı sayısı */
  unknownCost: number
}
export interface SpendWindows {
  /** Yerel saatle bugün */
  today: SpendTotals
  last7Days: SpendTotals
  last30Days: SpendTotals
  total: SpendTotals
}

export interface AccountUsageReport {
  /** CodePartner'ın bu bilgisayardaki harcaması: Claude API (anahtar modu) ve OpenRouter */
  spend: { claudeApi: SpendWindows; openrouter: SpendWindows }
  /** Anthropic API anahtarı kayıtlı mı (değer asla gönderilmez) */
  anthropicKeySaved: boolean
  openrouter: { status: 'ok'; account: OpenRouterAccount } | { status: 'no_key' } | { status: 'error'; error: string }
  /** OpenRouter günlük ücretsiz (:free) model kotası doldu mu; doluysa sıfırlanma zamanı (epoch ms, TR saatiyle gösterilir) */
  freeQuota: { exhausted: boolean; resetAt: number | null }
  claude: {
    authMode: 'api_key' | 'subscription'
    cliInstalled: boolean
    loggedIn: boolean
    authMethod: string | null
    /** Son gözlenen kota (yoksa null: henüz abonelikle görev çalışmadı) */
    rateLimit: ClaudeRateLimit | null
    /** CodePartner'ın abonelik üzerinden yaptığı çalıştırmalar */
    lastFiveHours: UsageWindowTotals
    lastSevenDays: UsageWindowTotals
    total: UsageWindowTotals
  }
}

export interface UnifiedCostReport {
  calls: number
  cost: {
    totalUsd: number
    /** Sağlayıcının yanıtta bildirdiği gerçek maliyet (OpenRouter usage.cost) */
    providerReportedUsd: number
    /** Katalog fiyat anlık görüntüsünden hesaplanan */
    pricingUsd: number
    /** Tahmini (eksik önbellek fiyatı, Claude CLI istemci tarafı tahmini) */
    estimatedUsd: number
    unknownCalls: number
    freeCalls: number
  }
  /** Claude aboneliği: ayara göre (9.7); çalıştırma sayısı claude-subscription kayıtlarından */
  subscription: { enabled: boolean; reason: string; calls: number }
  claudeAgent: { calls: number; estimatedUsd: number }
  local: { calls: number; inputTokens: number; outputTokens: number; unknownUsageCalls: number }
  tokens: { input: number; uncached: number; cachedRead: number; cacheWrite: number; output: number; reasoning: number }
  cacheSavings: { actualUsd: number; estimatedUsd: number; unknownCalls: number }
  responseCache: { hits: number; entries: number; savedInputTokens: number; savedOutputTokens: number; savedCostUsd: number }
  /** Kayıtlarda kullanılan farklı fiyat anlık görüntüsü sayısı */
  pricingVersions: number
  cheapestModel: PerfHighlight | null
  bestByCategory: Array<{ category: TaskCategory; best: PerfHighlight | null }>
}

// ---------- 1.0.7: oturum bağlamı ve kullanım paneli ----------
export type ContextPartId = 'system' | 'memory' | 'tools' | 'mcp' | 'files' | 'messages' | 'claude-prompt' | 'claude-system'

/** Ana ajanın son model çağrısına giden bağlamın tahmini dökümü (token, karakter tabanlı tahmin) */
export interface ContextSnapshot {
  at: number
  providerId: string
  modelId: string
  backend: AgentBackend
  /** Modelin bağlam penceresi (bilinmiyorsa null) */
  window: number | null
  parts: Array<{ id: ContextPartId; label: string; tokens: number }>
  total: number
  /** Claude Code CLI: kendi sistem istemi ve araçları CodePartner'a bildirilmez */
  note?: string
}

export interface SessionUsageView {
  totals: TokenTotals
  byModel: Array<{ providerId: string | null; modelId: string | null; totals: TokenTotals }>
  byRole: Array<{ role: AgentRoleId | null; totals: TokenTotals }>
  context: ContextSnapshot | null
}
