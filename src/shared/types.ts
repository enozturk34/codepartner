import type { ModesSettings, OperatingMode } from './mode-types'
// Main, preload ve renderer arasında paylaşılan veri tipleri.
// Bu dosya Node veya DOM API'si içermez.
export * from './agent-types'
export * from './local-ai-types'
export * from './orchestrator-types'
export * from './routing-types'
export * from './resource-types'
import type { ImageSettings, VideoSettings, VoiceSettings } from './local-ai-types'
import type { ResourceSettings } from './resource-types'
import type { OrchestratorSettings } from './orchestrator-types'
import type { RoutingSettings, TierMeta } from './routing-types'

export type PermissionMode = 'ask' | 'auto' | 'bypass'

export interface ProjectSettings {
  /** null → genel varsayılan mod kullanılır */
  defaultMode: PermissionMode | null
  /** Ajan bir görevde ilk kez yazma/komut yapmadan önce Git checkpoint oluştur */
  autoCheckpoint: boolean
  /** Proje içinde ajanın erişemeyeceği yollar (glob, proje köküne göre) */
  deniedPaths: string[]
}

export interface Project {
  id: string
  name: string
  path: string
  pinned: boolean
  createdAt: number
  lastOpenedAt: number
  settings: ProjectSettings
  /** Klasör diskte bulunamadı (silinmiş/taşınmış); yalnızca listeleme sırasında hesaplanır */
  missing?: boolean
}

export interface Session {
  id: string
  projectId: string | null
  title: string
  providerId: string | null
  modelId: string | null
  /** null → proje/genel varsayılan */
  permissionMode: PermissionMode | null
  /** Alt ajan oturumuysa ana oturum */
  parentId: string | null
  agentRole: SubagentRole | null
  /** Dallandırılmış oturumsa kaynak oturum ve dallandırılan mesaj (null → oturumun tamamı) */
  forkedFromSessionId: string | null
  forkedFromMessageId: string | null
  pinnedAt: number | null
  archivedAt: number | null
  createdAt: number
  updatedAt: number
}

export type SubagentRole = 'research' | 'code' | 'test' | 'review' | 'creative'

export interface MemoryItem {
  id: string
  projectId: string
  kind: 'fact' | 'instruction' | 'summary'
  content: string
  source: 'user' | 'agent'
  sessionId: string | null
  createdAt: number
  updatedAt: number
}

export interface McpServerConfig {
  id: string
  name: string
  transport: 'stdio' | 'http'
  command: string | null
  args: string[]
  url: string | null
  enabled: boolean
  /** Ortam değişkeni / başlık ADLARI (değerler şifreli saklanır, arayüze gönderilmez) */
  secretKeys: string[]
  createdAt: number
}

export interface McpToolInfo {
  name: string
  /** Modele sunulan tam ad: mcp__<sunucu>__<araç> */
  qualifiedName: string
  description: string
}

export interface McpServerStatus {
  id: string
  name: string
  state: 'disabled' | 'connecting' | 'connected' | 'error' | 'needs-auth'
  error?: string
  tools: McpToolInfo[]
  serverVersion?: string
  /** Genel (Ayarlar) ya da proje (.mcp.json) sunucusu */
  scope?: 'global' | 'project'
  transport?: 'stdio' | 'http' | 'sse'
  projectId?: string
}

/** Projenin .mcp.json durumu (sohbetteki MCP penceresi) */
export interface ProjectMcpView {
  path: string | null
  exists: boolean
  error: string | null
  /** Kullanıcı kararı: onaylanmadan hiçbir proje sunucusu başlatılmaz */
  decision: 'approved' | 'denied' | 'pending' | null
  /** Gösterilen .mcp.json içeriğinin özeti: onay isteği bunu geri gönderir (denetim run-1) */
  hash?: string | null
  servers: Array<{ name: string; transport: 'stdio' | 'http' | 'sse'; detail: string; status: McpServerStatus | null }>
}

export interface PermissionRule {
  id: string
  scope: 'global' | 'project' | 'session'
  scopeId: string | null
  /** Araç adı veya '*' */
  tool: string
  /** Komut araçlarında komut öneki; dosya araçlarında glob. null → her şey */
  pattern: string | null
  effect: 'allow' | 'deny' | 'ask'
  createdAt: number
}

export interface Checkpoint {
  id: string
  projectId: string
  sessionId: string | null
  kind: 'git'
  ref: string
  label: string
  createdAt: number
}

export interface PermissionHistoryItem {
  id: string
  tool: string
  args: string
  status: ToolStatus
  decision: string | null
  createdAt: number
  sessionTitle: string
  projectName: string
}

export type MessageRole = 'user' | 'assistant' | 'system' | 'tool'

export interface ToolCallRef {
  id: string
  name: string
  /** Modelin ürettiği ham argüman JSON'u */
  args: string
}

/** Sohbete eklenen dosya (1.0.2): resimler görsel modele gönderilir; belgelerin metni çıkarılıp mesaja eklenir */
export interface ChatAttachment {
  id: string
  kind: 'image' | 'document'
  name: string
  mime: string
  size: number
  /** Belge türü etiketi: PDF, Word, Metin */
  format?: string
  /** PDF sayfa sayısı */
  pages?: number
  /** Çıkarılan metin uzunluğu (karakter) */
  chars?: number
  /** Metin sınırı aşıldığı için kesildi */
  truncated?: boolean
  /** Resim: küçültüldüyse özgün boyut (bayt) */
  originalSize?: number
  /** Ses eki: süre (sn) — metni yerel Whisper ile çıkarılır */
  seconds?: number
}

/** Yazma kutusundaki taslak ek (resimlerde önizleme verisiyle) */
export interface ChatAttachmentDraft extends ChatAttachment {
  previewUrl?: string
}

export interface MessageMeta {
  providerId?: string
  modelId?: string
  usage?: { promptTokens: number; completionTokens: number }
  /** Bu istekte kullanılan gerçek bağlam penceresi (yerel modelde otomatik/ayarlı num_ctx); bağlam göstergesi bunu kullanır */
  contextWindow?: number
  /** Tahmini maliyet (USD) — sağlayıcı bildirdiyse o, yoksa katalog fiyatından */
  costUsd?: number
  finishReason?: string
  error?: string
  /** Hata bir kullanım sınırıysa (ücretsiz kota/hız sınırı): sohbette kırmızı hata yerine sıfırlanma zamanlı uyarı */
  limit?: { kind: 'daily' | 'weekly' | 'rate' | 'keyLimit' | 'credits'; resetAt: number | null }
  cancelled?: boolean
  /** Merkezi Orchestrator kaydı (Aşama 10.4) */
  orchestrationId?: string
  /** assistant: bu adımda istenen araç çağrıları */
  toolCalls?: ToolCallRef[]
  /** tool: hangi çağrının sonucu */
  toolCallId?: string
  toolName?: string
  isError?: boolean
  /** tool: araç çıktısına eklenen görsellerin kimlikleri */
  attachments?: string[]
  /** user: ajan çalışırken araya giren mesaj */
  interjection?: boolean
  /** user: kullanıcının değil CodePartner'ın eklediği otomatik yönlendirme (sohbette not olarak gösterilir) */
  autoNote?: boolean
  /** user: kullanıcının eklediği dosyalar (resim, PDF, Word, metin) — belge metinleri `content` içine eklenir */
  userAttachments?: ChatAttachment[]
  /** user: kullanıcının yazdığı metin (belge metinleri eklenmeden önce; sohbette bu gösterilir) */
  displayText?: string
  /**
   * user (2.1): bu istek için otomatik seçilen "ilgili dosyalar" notu. Mesajla birlikte saklanır ve sonraki turlarda da
   * aynen gönderilir; böylece konuşma öneki değişmez ve sağlayıcı önbelleği turlar arasında isabet eder.
   */
  requestContext?: string
  /** user: Ajan Yönetim Merkezi'nden "yeniden dene" ile oluşturuldu (önceki ajan kaydı) */
  retryOfAgent?: string
  /** system: bağlam sıkıştırma özeti — `upTo` dahil önceki mesajların yerini tutar */
  summary?: { upTo: string; messageCount: number }
  /** Sohbette kalıcı bilgi satırı (modele gönderilmez): ör. kota dolunca yerel yedek modele geçiş */
  notice?: 'modelFallback'
  /** assistant: metin protokolüyle (tool calling olmadan) çalışıldı */
  protocol?: 'native' | 'text'
  /** assistant: Intelligent modda seçilen Claude kademesi ve gerekçesi (1.0.13) */
  tier?: TierMeta
}

// ---------- Araçlar ----------
export type ToolStatus = 'pending_approval' | 'running' | 'done' | 'error' | 'denied' | 'cancelled'

export interface ToolRisk {
  kind: 'none' | 'read' | 'write' | 'delete' | 'exec' | 'network' | 'desktop' | 'external'
  scope: 'project' | 'outside' | 'system'
  /** Sabit korunan işlem nedeni — hiçbir modda çalışmaz */
  protectedReason?: string
  /** Etkilenen gerçek yollar (yasaklı dizin ve kural eşleşmesi için) */
  paths?: string[]
  /** Komut araçlarında komut metni */
  command?: string
  /** Komut, yan etkisi proje içiyle sınırlı bilinen bir geliştirme komutu mu (Auto modunda onaysız) */
  safe?: boolean
  /** Masaüstü/tarayıcı: yalnızca okuma (listeleme, inceleme, ekran görüntüsü) */
  readOnly?: boolean
  /** Ekran görüntüsü gibi kişisel olabilecek veri bulut modele gidecek → her modda onay (kural yoksa) */
  cloudData?: boolean
  /** Hedef uygulama/sayfa (arayüzde gösterim için) */
  target?: string
}

export interface ToolCallView {
  id: string
  sessionId: string
  name: string
  args: unknown
  summary: string
  status: ToolStatus
  risk: ToolRisk
  output?: string
  isError?: boolean
  diff?: string
  fileChangeId?: string
  durationMs?: number
  /** Onay beklerken kullanıcıya gösterilecek gerekçe */
  reason?: string
  /** Çalışırken komut çıktısının son kısmı (canlı; kalıcı kayıt output'tadır) */
  liveOutput?: string
  /** Kararın verildiği andaki izin modu */
  mode?: PermissionMode
  /** Alt ajanın yaptığı çağrıysa: onu başlatan spawn_subagent çağrısı ve rolü */
  parentToolCallId?: string
  agentRole?: SubagentRole
  /** spawn_subagent çağrısının oluşturduğu alt oturum */
  childSessionId?: string
  /** Araç çıktısındaki görseller (ekran görüntüleri) — 'attachments:get' ile alınır */
  attachments?: string[]
  /** Onaysız çalıştıysa nedeni (ör. "Otomatik modu", "kural (proje)"), kullanıcı onayladıysa "kullanıcı" */
  approvedBy?: string
}

export interface FileChange {
  id: string
  sessionId: string | null
  toolCallId: string | null
  projectId: string
  path: string
  newPath: string | null
  op: 'create' | 'modify' | 'delete' | 'rename'
  createdAt: number
  additions: number
  deletions: number
  revertedAt: number | null
  /** Önceki durum kaydedildi mi (geri alınabilir mi) */
  revertible: boolean
}

export interface FileChangeDetail extends FileChange {
  before: string | null
  after: string | null
}

export interface PlanStep {
  title: string
  status: 'pending' | 'in_progress' | 'done'
}

export type AgentRunState = 'running' | 'paused' | 'awaiting_approval'

export type ApprovalDecision = 'allow' | 'allow_session' | 'allow_project' | 'deny'

export interface Message {
  id: string
  sessionId: string
  role: MessageRole
  content: string
  meta: MessageMeta | null
  createdAt: number
}

// ---------- Ayarlar ----------
export type ShellId = 'powershell' | 'pwsh' | 'cmd' | 'wsl'

export interface ProviderEndpointSettings {
  enabled: boolean
  baseUrl: string
}

export type ToolProtocol = 'auto' | 'native' | 'text'

export interface AgentSettings {
  /** Araçlar açık mı; kapalıysa model yalnızca sohbet eder */
  toolsEnabled: boolean
  /** Tek bir araç çağrısı için üst sınır (sn) */
  toolTimeoutSec: number
  /** run_command için varsayılan zaman aşımı (sn) */
  commandTimeoutSec: number
  protocol: ToolProtocol
  temperature: number
  /** Ana ajanın alt ajan başlatabilmesi */
  subagents: boolean
  /** Bağlam bütçesinin bu oranı aşılınca eski konuşma LLM ile özetlenir (0 = kapalı) */
  autoCompactRatio: number
  /**
   * Bulut (ücretli olabilen) modellerde yanıt başına en fazla çıktı token'ı; istekte `max_tokens` olarak gönderilir,
   * modelin kendi üst sınırı daha küçükse o kullanılır. 0 = sınır gönderilmez. Yerel modellere uygulanmaz.
   */
  cloudMaxOutputTokens: number
  /**
   * OpenRouter modellerinde akıl yürütme eforu (`reasoning.effort`). Yalnızca katalogda `reasoning` destekleyen modellere
   * gönderilir; 'default' = istekte efor belirtilmez (modelin kendi varsayılanı). Alt ajanlar da aynı değeri kullanır.
   */
  reasoningEffort: ReasoningEffort
  /** 2.1: Ollama bağlam penceresi (num_ctx); 0 = otomatik */
  localContext: number
}

export type ReasoningEffort = 'default' | 'low' | 'medium' | 'high'
export const REASONING_EFFORTS: readonly ReasoningEffort[] = ['default', 'low', 'medium', 'high']

/**
 * Yerel modelde (Ollama / LM Studio) `reasoning_effort` gönderilebilir mi? Yetenek 'yes' ise (Ollama "thinking") ya da
 * model gpt-oss gibi kademeli efor tanıyan bir aileyse (LM Studio yeteneği bildirmez).
 */
export function localSupportsEffort(m: { capabilities: { reasoning?: string } } | null | undefined, modelId: string): boolean {
  return m?.capabilities.reasoning === 'yes' || /gpt-oss/i.test(modelId)
}

export interface PermissionSettings {
  defaultMode: PermissionMode
  /** Proje dışında ajanın okuyabileceği (yazma için onay istenir) klasörler */
  allowedDirs: string[]
  /** Ajanın hiçbir modda erişemeyeceği klasörler */
  deniedDirs: string[]
}

export interface ComputerUseSettings {
  /** Ana anahtar: kapalıyken tarayıcı ve masaüstü araçları modele hiç sunulmaz */
  enabled: boolean
  browser: boolean
  desktop: boolean
  browserChannel: 'msedge' | 'chrome'
  /** Ekran görüntülerinin bulut modele gönderilmesi: her oturumda sor / her zaman izin ver */
  cloudScreenshots: 'ask' | 'allow'
}

export interface ComputerStatus {
  enabled: boolean
  platformSupported: boolean
  browserOpen: boolean
  /** Acil durdurma genel kısayolu kayıtlı mı */
  stopShortcut: string | null
}

export type ClaudeEffort = 'default' | 'low' | 'medium' | 'high' | 'xhigh' | 'max'
export const CLAUDE_EFFORTS: readonly ClaudeEffort[] = ['default', 'low', 'medium', 'high', 'xhigh', 'max']

/** Claude Agent arka ucu (Aşama 9.2) — resmi Claude Code CLI, yalnızca Anthropic API anahtarıyla */
export interface ClaudeAgentSettings {
  /** Alt ajan rolü başına arka uç; varsayılan CodePartner'ın kendi döngüsü ('native') */
  backends: Record<SubagentRole, 'native' | 'claude-agent'>
  /** CLI `--model` değeri (sonnet, opus, haiku, fable veya tam model adı); boş → CLI varsayılanı */
  model: string
  /** 1.0.7: CLI `--effort` (düşünme eforu); 'default' → CLI/Claude Code ayarı. Ana ajan ve alt ajanlar aynı değeri kullanır */
  effort: ClaudeEffort
  /** 1.0.9: CLI bu kadar dakika hiçbir olay vermezse (ve köprü aracı çalışmıyorsa) süreç durdurulur ve hata bildirilir */
  idleTimeoutMin: number
  /** Proje içeriğinin Anthropic'e gönderileceği onaylandı mı (bulut veri paylaşımı) */
  dataAck: boolean
  /** Kimlik doğrulama: API anahtarı (varsayılan) veya uygunluk kontrolünden geçmiş abonelik (Aşama 9.7) */
  authMode: 'api_key' | 'subscription'
  /** Abonelik modu için kullanıcı/dağıtıcı beyanları */
  subscriptionAttest: { commercialTerms: boolean; ownAccount: boolean; at: number | null }
}

/** Model yönlendirici (Aşama 9.5) */
export interface RouterSettings {
  mode: 'manual' | 'recommend' | 'auto'
  /** Gizlilik: yalnızca yerel modeller önerilir */
  preferLocal: boolean
  /** Görev başına tahmini maliyet sınırı (USD); null → sınırsız */
  maxCostPerTaskUsd: number | null
  preferredModels: ModelRef[]
}

/** Prompt önbelleği (Aşama 9.3) */
export interface CachingSettings {
  mode: 'automatic' | 'aggressive' | 'disabled'
  /** Yanıt önbelleği (9.4): yalnızca sıcaklık 0 ve salt okunur bağlamlar (araştırma/inceleme, araçsız sohbet) */
  responseCache: boolean
}

/** Masaüstü bildirimleri */
export interface NotificationSettings {
  enabled: boolean
  /** Görev tamamlandı / hata ile bitti */
  completed: boolean
  /** Bir işlem onayınızı bekliyor */
  approval: boolean
  /** Ajan seçenekli soru soruyor (ask_user) */
  question: boolean
  /** Yalnızca CodePartner penceresi odakta değilken */
  onlyWhenUnfocused: boolean
}

/** Skills ve özel komutlar */
export interface SkillsSettings {
  /** Ajan skill listesini görür ve use_skill ile yükleyebilir */
  enabled: boolean
  /** Kapatılan skill anahtarları ("project:ad" | "user:ad") */
  disabled: string[]
}

export interface SkillView {
  key: string
  name: string
  description: string
  scope: 'project' | 'user'
  compat: boolean
  dir: string
  enabled: boolean
}

export interface CommandView {
  name: string
  description: string
  argumentHint: string | null
  scope: 'project' | 'user' | 'builtin'
  compat: boolean
}

export interface AppSettings {
  ui: { fontSize: number; language: 'tr' | 'en' }
  /** 1.0.6: ilk açılıştaki "eksik bileşenler" uyarısı kapatıldıysa zamanı */
  setup: { promptDismissedAt: number | null }
  /** 1.0.8: uygulama içi güncelleme — açılışta ve 6 saatte bir sessiz denetim (indirme kullanıcı onayıyla) */
  update: { autoCheck: boolean }
  notifications: NotificationSettings
  skills: SkillsSettings
  router: RouterSettings
  caching: CachingSettings
  claudeAgent: ClaudeAgentSettings
  agent: AgentSettings
  permissions: PermissionSettings
  computerUse: ComputerUseSettings
  /** Türkçe ses (Aşama 10.1) */
  voice: VoiceSettings
  /** Görsel üretimi (Aşama 10.2) */
  image: ImageSettings
  /** Anlatımlı video (Aşama 10.3) */
  video: VideoSettings
  /** Merkezi AI Orchestrator (Aşama 10.4) */
  orchestrator: OrchestratorSettings
  /** Akıllı model yönlendirici ve uzman model seçimi (Aşama 10.5) */
  routing: RoutingSettings
  /** Birleşik çalışma modları: Manual / Intelligent / Free (Aşama 10.6) */
  modes: ModesSettings
  /** GPU/sistem kaynak yöneticisi ve model zamanlayıcı (Aşama 10.7) */
  resources: ResourceSettings
  /** Aşama 10.8: yaratıcı yetenekler (devre dışı bırakılanlar, Manual görev seçimleri) */
  creative: import('./creative-types').CreativeSettings
  /** Proje hafızası ve talimat motoru (.codepartner/, AGENTS.md…) */
  projectMemory: ProjectMemorySettings
  /** environment: terminal ve ajan komutlarının çalışacağı ortam; wslDistro boşsa WSL varsayılan dağıtımı */
  terminal: { defaultShell: ShellId; fontSize: number; environment: 'windows' | 'wsl'; wslDistro: string }
  providers: {
    ollama: ProviderEndpointSettings
    lmstudio: ProviderEndpointSettings
    openrouter: ProviderEndpointSettings
  }
  defaultModel: ModelRef | null
  /** Son kullanılan modeller (model seçicide hızlı erişim; en yeni başta) */
  recentModels: ModelRef[]
}

export interface ModelRef {
  providerId: ProviderId
  modelId: string
}

/** src/main/projectMemory MEMORY_MODES ile aynı küme (settings.ts derleme anında denetler) */
export type ProjectMemoryMode = 'auto' | 'smart_auto' | 'manual' | 'read_only'

export interface ProjectMemorySettings {
  /** Kapalıysa: bağlama proje talimatı/hafızası eklenmez, hiçbir kanca çalışmaz (eski CODEPARTNER.md/AGENTS.md/CLAUDE.md okuması sürer) */
  enabled: boolean
  /** Hafıza yazım modu: read_only hiçbir şey yazmaz; manual her şeyi onaya düşürür */
  mode: ProjectMemoryMode
  /** Görev bitince gerçek git diff + test sonuçlarından hafıza güncelleme önerileri üret */
  autoUpdate: boolean
  /** Boş klasör proje olarak eklendiğinde minimal AGENTS.md / CODEPARTNER.md / .codepartner oluştur */
  scaffoldNewProjects: boolean
  /** Konuşma bağlam bütçesinin bu oranı aşılınca HANDOFF.md'ye devir notu yazılır (0 = kapalı) */
  handoffRatio: number
}

// ---------- Sağlayıcılar ----------
export type LocalProviderId = 'ollama' | 'lmstudio'
/** 'ollama' | 'lmstudio' | 'openrouter' | `custom:<uuid>` */
export type ProviderId = string

/**
 * Claude Code CLI'ı sohbet modeli olarak (oturum modeli `claude-agent/<id>`). 'default' = Ayarlar → Claude Agent'taki
 * model (boşsa CLI varsayılanı); diğerleri CLI --model takma adları.
 */
export const CLAUDE_CODE_PROVIDER = 'claude-agent'
export const CLAUDE_CODE_MODELS: ReadonlyArray<{ id: string; label: string }> = [
  { id: 'default', label: 'Claude Code (ayardaki model)' },
  { id: 'fable', label: 'Claude Code · Fable' },
  { id: 'opus', label: 'Claude Code · Opus' },
  { id: 'sonnet', label: 'Claude Code · Sonnet' },
  { id: 'haiku', label: 'Claude Code · Haiku' }
]
export type ProviderKind = 'ollama' | 'lmstudio' | 'openrouter' | 'custom'
export type Capability = 'yes' | 'no' | 'unknown'

export const PROVIDER_ID_RE = /^(ollama|lmstudio|openrouter|custom:[0-9a-f-]{36})$/

export interface CustomModelSpec {
  id: string
  contextWindow?: number
  tools: boolean
  vision: boolean
  streaming: boolean
}

/** Kullanıcının eklediği OpenAI uyumlu sağlayıcı. API anahtarı burada YOKTUR (yalnızca hasKey). */
export interface CustomProvider {
  id: ProviderId
  name: string
  baseUrl: string
  locality: 'local' | 'cloud'
  enabled: boolean
  models: CustomModelSpec[]
  hasKey: boolean
  createdAt: number
}

/** USD / token */
export interface ModelPricing {
  prompt: number
  completion: number
  /** Önbellekten okunan giriş tokenı (sağlayıcı bildirirse) */
  cacheRead?: number
  /** Önbelleğe yazılan giriş tokenı (sağlayıcı bildirirse) */
  cacheWrite?: number
  /** İç akıl yürütme tokenı (sağlayıcı ayrı fiyatlandırırsa) */
  reasoning?: number
  /** Para birimi (OpenRouter: USD) */
  currency?: 'USD'
  /** Fiyatın kaynaktan alındığı zaman */
  fetchedAt?: number
}

export interface ModelCapabilities {
  text: boolean
  tools: Capability
  streaming: Capability
  vision: Capability
  reasoning: Capability
  contextLength?: number
  maxOutputTokens?: number
}

export interface ModelInfo {
  providerId: ProviderId
  id: string
  displayName: string
  capabilities: ModelCapabilities
  sizeBytes?: number
  quantization?: string
  parameterSize?: string
  family?: string
  /** Bilinmiyorsa veya değişkense (yönlendiriciler) yok */
  pricing?: ModelPricing
  /** Fiyat değişken (OpenRouter yönlendiricileri -1 bildirir) */
  pricingVariable?: boolean
  free?: boolean
  /** Sağlayıcının bildirdiği tüm fiyat alanları tam $0 (ada bakılmaz; Aşama 10.6 Free Mode) */
  zeroPriceVerified?: boolean
  description?: string
  /** Sağlayıcının bildirdiği giriş/çıkış modaliteleri (OpenRouter architecture.*_modalities); bilinmiyorsa yok */
  modalities?: { input?: string[]; output?: string[] }
}

export interface ProviderStatus {
  providerId: ProviderId
  kind: ProviderKind
  name: string
  locality: 'local' | 'cloud'
  enabled: boolean
  baseUrl: string
  connected: boolean
  /** Bulut/özel sağlayıcılarda şifreli anahtar kayıtlı mı (değer asla gönderilmez) */
  hasKey?: boolean
  /** Anahtar gerektiren sağlayıcıda anahtar eksikse true */
  needsKey?: boolean
  version?: string
  error?: string
  /** OpenRouter'da tüm katalog burada değil, 'providers:catalog' ile alınır; burada son kullanılanlar bulunur */
  models: ModelInfo[]
  /** Katalogdaki toplam model sayısı (OpenRouter) */
  catalogSize?: number
  checkedAt: number
}

export interface OpenRouterKeyInfo {
  label?: string
  usage?: number
  limit?: number | null
  isFreeTier?: boolean
}

// ---------- Sohbet akışı ----------
type Ev<T extends string, P> = { type: T; sessionId: string; requestId: string } & P

export type ChatStreamEvent =
  | Ev<'start', { userMessage: Message }>
  | Ev<'text', { delta: string }>
  | Ev<'reasoning', { delta: string }>
  /** Ara adımda kalıcı hale gelen mesaj (araç çağrılı asistan mesajı, araç sonucu, araya giren kullanıcı mesajı) */
  | Ev<'message', { message: Message }>
  | Ev<'tool', { toolCall: ToolCallView }>
  | Ev<'plan', { steps: PlanStep[] }>
  | Ev<'checkpoint', { checkpoint: Checkpoint }>
  | Ev<'state', { state: AgentRunState; step: number; maxSteps: number }>
  /** Model yönlendirici (9.5): otomatik geçiş yapıldı (applied) veya yalnızca öneri (bulut onayı gerekiyor) */
  | Ev<'route', { from: ModelRef | null; to: ModelRef; applied: boolean; reason: string }>
  /** Çalışma modu (10.6): görev başında uygulanan mod, kullanılan model (Manual/Free) ve kullanıcıya notlar */
  | Ev<'mode', { mode: OperatingMode; model: ModelRef | null; notes: string[] }>
  /** Kaynak yöneticisi (10.7): model sırada bekliyor / yetersiz kaynakla başladı */
  | Ev<'resource', { message: string; queued: boolean }>
  | Ev<'done', { message: Message | null }>
  | Ev<'error', { error: string; message: Message | null }>

// ---------- Terminal ----------
export interface ShellInfo {
  id: ShellId
  label: string
  available: boolean
}

export interface TerminalInfo {
  id: string
  shell: ShellId
  title: string
  cwd: string
  pid: number
  exitCode: number | null
  owner: 'user' | 'agent'
  /** Ajan terminalinin ait olduğu proje kökü (denetim run-1: ajan araçları yalnızca kendi projesinin ajan terminallerine erişir) */
  projectRoot?: string | null
}

// ---------- Uygulama ----------
export interface AppInfo {
  version: string
  electron: string
  node: string
  sqlite: string
  platform: string
  userDataPath: string
  encryptionAvailable: boolean
  isDev: boolean
}

// ---------- 1.0.6: Kurulum merkezi (yerel bileşenleri indirip kurar) ----------
export type SetupComponentId = 'ollama' | 'model' | 'ffmpeg' | 'stt' | 'tts' | 'image' | 'claude'
/** installed: hazır · missing: kurulabilir · unsupported: bu bilgisayarda çalışmaz · needs-login: kurulu, giriş gerekli */
export type SetupState = 'installed' | 'missing' | 'unsupported' | 'needs-login'
export interface SetupComponent {
  id: SetupComponentId
  title: string
  /** Ne işe yaradığı (kullanıcıya) */
  purpose: string
  state: SetupState
  /** Sürüm, yol ya da neden kurulamadığı */
  detail: string | null
  /** Yaklaşık indirme boyutu (GB) */
  downloadGB: number
  /** Önerilen kurulum setinde mi (tam kapasite için) */
  recommended: boolean
  dependsOn: SetupComponentId[]
  license: string | null
}
export interface SetupStatus {
  components: SetupComponent[]
  running: { id: SetupComponentId | null; queue: SetupComponentId[] } | null
  freeDiskGB: number | null
  hardware: { gpu: string | null; vramGB: number | null; ramGB: number }
  /** Donanıma göre önerilen yerel model (Ollama) */
  model: string
}
export type SetupEvent =
  | { type: 'start'; queue: SetupComponentId[] }
  | { type: 'log'; id: SetupComponentId; line: string }
  | { type: 'progress'; id: SetupComponentId; label: string; done: number; total: number }
  | { type: 'item-done'; id: SetupComponentId; ok: boolean; error?: string }
  | { type: 'finished'; ok: boolean; cancelled: boolean }

// ---------- 1.0.8: uygulama içi güncelleme ----------
export type UpdatePhase = 'disabled' | 'idle' | 'checking' | 'available' | 'not-available' | 'downloading' | 'downloaded' | 'error'

export interface UpdateState {
  phase: UpdatePhase
  current: string
  latest: string | null
  /** Sürüm notları (düz metin) */
  notes: string | null
  releaseDate: string | null
  progress: { percent: number; transferred: number; total: number; bytesPerSecond: number } | null
  error: string | null
  checkedAt: number | null
  disabledReason?: string
}
