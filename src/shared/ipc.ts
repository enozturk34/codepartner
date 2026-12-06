// IPC sözleşmesi: kanal adları ve girdi/çıktı tipleri.
// Çalışma zamanı doğrulaması main tarafında (src/main/ipc/schemas.ts) Zod ile yapılır.
// Preload yalnızca buradaki listelerde yer alan kanalları açar.

import type { ChatAttachmentDraft } from './types'
import type {
  SetupComponentId,
  SetupEvent,
  UpdateState,
  SetupStatus,
  LocalAiEvent,
  ImageRequest,
  ImageResult,
  ImageStatus,
  VideoRequest,
  VideoResult,
  VideoStatus,
  LocalAiStatus,
  TtsEngine,
  TtsResult,
  TtsStyle,
  VoiceStatus,
  AccountUsageReport,
  UnifiedCostReport,
  RouteDecision,
  CacheAnalytics,
  ClaudeAgentStatus,
  ClaudeAgentSettings,
  BenchmarkState,
  BenchmarkTask,
  PerfFilters,
  PerformanceReport,
  AgentDetail,
  AgentLiveEvent,
  AgentView,
  BudgetApprovalRequest,
  BudgetEvent,
  BudgetScope,
  BudgetStatus,
  UsageFilters,
  UsageRecordView,
  UsageSummary,
  SessionUsageView,
  AppInfo,
  AppSettings,
  ApprovalDecision,
  ChatStreamEvent,
  Checkpoint,
  ComputerStatus,
  CustomModelSpec,
  CustomProvider,
  McpServerConfig,
  McpServerStatus,
  SkillView,
  CommandView,
  ProjectMcpView,
  MemoryItem,
  ModelInfo,
  OpenRouterKeyInfo,
  ProviderId,
  PermissionHistoryItem,
  PermissionMode,
  PermissionRule,
  ProjectSettings,
  FileChange,
  FileChangeDetail,
  PlanStep,
  CapabilityStatus,
  CentralModelInfo,
  OrchestrationView,
  OrchestratorEvent,
  ToolCallView,
  Message,
  ModelRef,
  Project,
  ProviderStatus,
  Session,
  ShellId,
  ShellInfo,
  TerminalInfo
} from './types'
import type { PinnableRole, RegistryEntry, RoutingDecision, RoutingDecisionRecord } from './routing-types'
import type { EffectiveMode, FreeCatalogView, GuardEventView, ModeUsageReport, ModesSettings, OperatingMode } from './mode-types'
import type { ResourceEvent, ResourceSettings, ResourceStatus, VramAdvice, VramEstimate } from './resource-types'
import type { CreativeHealth, CreativeRouteDecision, CreativeStatus, CreativeTask } from './creative-types'
import type { PMActionResult, PMChange, PMChangesPreview, PMFileContent, PMFileDiff, PMFilePreview, PMHistoryDetail, PMOverview } from './project-memory-types'
import type { ReleaseNote } from './release-notes'
import type { ModelCacheInfo } from './cache-info'

export type IpcResult<T> = { ok: true; data: T } | { ok: false; error: string; code?: string }

export type DeepPartial<T> = { [K in keyof T]?: T[K] extends object ? DeepPartial<T[K]> : T[K] }

/** renderer → main, yanıt bekleyen çağrılar */
export interface InvokeMap {
  'app:info': { in: void; out: AppInfo }
  'app:openUserData': { in: void; out: void }
  /** "CodePartner ile aç" ile başlatıldıysa açılacak proje (bir kez döner, sonra temizlenir) */
  'app:takePendingFolder': { in: void; out: { projectId: string } | null }
  /** Deneme bildirimi (Ayarlar → Bildirimler); supported=false ise sistem bildirimleri kullanılamıyor */
  'app:testNotification': { in: void; out: { supported: boolean } }
  /** Gezgin sağ tık menüsü: durum (enable verilirse önce ekler/kaldırır) */
  'shell:contextMenu': { in: { enable?: boolean }; out: { supported: boolean; enabled: boolean; current: boolean } }

  'settings:get': { in: void; out: AppSettings }
  'settings:update': { in: DeepPartial<AppSettings>; out: AppSettings }

  'projects:list': { in: void; out: Project[] }
  'projects:pickAndAdd': { in: void; out: Project | null }
  /** 1.0.9: klasör seçmeden sohbet — uygulamanın genel çalışma klasörü (Belgeler\\CodePartner Sohbetleri) */
  'projects:general': { in: void; out: Project }
  'projects:open': { in: { id: string }; out: Project }
  'projects:setPinned': { in: { id: string; pinned: boolean }; out: Project }
  'projects:remove': { in: { id: string }; out: void }
  'projects:reveal': { in: { id: string }; out: void }

  'sessions:list': { in: { projectId: string }; out: Session[] }
  /** Tüm klasörlerin oturumları (en yeni önce; arşivlenmemiş) */
  'sessions:listAll': { in: void; out: Session[] }
  'sessions:create': { in: { projectId: string; model?: ModelRef | null }; out: Session }
  'sessions:rename': { in: { id: string; title: string }; out: Session }
  /** Bulut modeline geçiş `cloudAck: true` gerektirir (veri gizliliği onayı) */
  'sessions:setModel': { in: { id: string; model: ModelRef; cloudAck?: boolean }; out: Session }
  'sessions:delete': { in: { id: string }; out: void }
  'sessions:fork': { in: { id: string; messageId?: string | null }; out: { session: Session; copied: number } }
  'sessions:setPinned': { in: { id: string; pinned: boolean }; out: Session }
  'sessions:setArchived': { in: { id: string; archived: boolean }; out: Session }
  'messages:list': { in: { sessionId: string }; out: Message[] }

  'providers:status': { in: { refresh?: boolean }; out: ProviderStatus[] }
  'providers:test': { in: { providerId: ProviderId; baseUrl?: string }; out: ProviderStatus }
  'providers:catalog': { in: { providerId: 'openrouter'; refresh?: boolean }; out: ModelInfo[] }
  /** Anahtar şifrelenerek saklanır; değer bir daha renderer'a dönmez */
  'providers:setKey': { in: { providerId: ProviderId; key: string }; out: { hasKey: boolean; keyInfo?: OpenRouterKeyInfo; warning?: string } }
  'providers:clearKey': { in: { providerId: ProviderId }; out: { hasKey: boolean } }
  'customProviders:list': { in: void; out: CustomProvider[] }
  'customProviders:save': {
    in: {
      id?: ProviderId
      name: string
      baseUrl: string
      locality: 'local' | 'cloud'
      enabled: boolean
      models: CustomModelSpec[]
      /** undefined → değiştirme, null → sil */
      apiKey?: string | null
    }
    out: CustomProvider
  }
  'customProviders:remove': { in: { id: ProviderId }; out: void }

  /** immediate: görev çalışıyorsa sıraya almak yerine mevcut adımı keser ve mesajla hemen yeniden başlar ("Şimdi gönder") */
  'chat:send': { in: { sessionId: string; content: string; attachments?: string[]; immediate?: boolean }; out: { requestId: string; interjected: boolean } }
  /** 2.1.1: sıradaki mesajı hemen gönder — çalışan görev durdurulur, mesaj yeni görev olarak başlar */
  'chat:sendQueued': { in: { sessionId: string; messageId: string }; out: { requestId: string } }
  /** 1.0.2: dosya seçme penceresiyle ek (birden çok dosya; reddedilenler gerekçesiyle) */
  'attachments:pick': { in: void; out: { items: ChatAttachmentDraft[]; errors: string[] } }
  /** Sürükle-bırak / yapıştırma: dosya içeriği base64 */
  'attachments:add': { in: { name: string; dataBase64: string }; out: ChatAttachmentDraft }
  /** Gönderilmiş mesajdaki resmin önizlemesi (data URL) */
  'attachments:preview': { in: { id: string }; out: string | null }
  /** 1.0.2: sesli mesaj — yerel Whisper durumu ve kaydı yazıya çevirme */
  'voice:sttStatus': { in: { refresh?: boolean }; out: { available: boolean; python: string | null; model: string; reason: string | null } }
  'voice:transcribe': { in: { audioBase64: string; mime: string; language?: string }; out: { text: string; seconds: number; language: string; elapsed: number } }
  'chat:cancel': { in: { requestId?: string; sessionId?: string }; out: { cancelled: boolean } }

  'agent:approve': { in: { toolCallId: string; decision: ApprovalDecision }; out: { ok: boolean } }
  /** ask_user sorusunun yanıtı (seçenek etiketi ya da serbest metin) */
  'agent:answer': { in: { toolCallId: string; answer: string }; out: { ok: boolean } }
  'agent:pause': { in: { requestId: string }; out: { ok: boolean } }
  'agent:resume': { in: { requestId: string }; out: { ok: boolean } }
  'agent:plan': { in: { sessionId: string }; out: PlanStep[] }
  'tools:list': { in: { sessionId: string }; out: ToolCallView[] }

  'files:changes': { in: { sessionId: string }; out: FileChange[] }
  'files:change': { in: { id: string }; out: FileChangeDetail }
  'files:read': { in: { projectId: string; path: string }; out: { path: string; content: string } }
  'files:write': { in: { projectId: string; path: string; content: string }; out: FileChange }
  'files:revert': { in: { id: string; force?: boolean }; out: FileChange }
  'files:revertSession': { in: { sessionId: string }; out: { reverted: number; skipped: Array<{ path: string; reason: string }> } }

  'sessions:setMode': { in: { id: string; mode: PermissionMode | null; acknowledged?: boolean }; out: Session }
  'projects:updateSettings': { in: { id: string; patch: Partial<ProjectSettings>; acknowledged?: boolean }; out: Project }

  'permissions:setDefaultMode': { in: { mode: PermissionMode; acknowledged?: boolean }; out: AppSettings }
  'permissions:rules': { in: void; out: PermissionRule[] }
  'permissions:addRule': { in: Omit<PermissionRule, 'id' | 'createdAt'>; out: PermissionRule }
  'permissions:removeRule': { in: { id: string }; out: void }
  'permissions:pickDir': { in: { list: 'allowed' | 'denied' }; out: AppSettings }
  'permissions:removeDir': { in: { list: 'allowed' | 'denied'; path: string }; out: AppSettings }
  'permissions:history': { in: { limit: number }; out: PermissionHistoryItem[] }
  'permissions:reset': { in: void; out: AppSettings }

  'computer:setEnabled': { in: { enabled: boolean; acknowledged?: boolean }; out: AppSettings }
  'computer:status': { in: void; out: ComputerStatus }
  /** Acil durdurma: tüm görevleri iptal eder, masaüstü otomasyonunu sonlandırır */
  'computer:stop': { in: void; out: { stopped: number } }
  'computer:closeBrowser': { in: void; out: void }
  'attachments:get': { in: { id: string }; out: { dataUrl: string | null } }

  'chat:compact': { in: { sessionId: string }; out: { compacted: boolean; messageCount: number } }

  'memory:list': { in: { projectId: string }; out: MemoryItem[] }
  'memory:add': { in: { projectId: string; kind: 'fact' | 'instruction'; content: string }; out: MemoryItem }
  'memory:update': { in: { id: string; content: string }; out: MemoryItem }
  'memory:remove': { in: { id: string }; out: void }

  // ---------- Proje Hafızası paneli (dosya tabanlı: talimatlar, .codepartner, öneriler, geçmiş) ----------
  'projectMemory:overview': { in: { projectId: string }; out: PMOverview }
  'projectMemory:readFile': { in: { projectId: string; path: string }; out: PMFileContent }
  'projectMemory:previewFile': { in: { projectId: string; path: string; content: string }; out: PMFilePreview }
  /** baseHash: düzenleme başladığındaki içerik özeti (dosya arada değiştiyse PM_STALE_BASE); kritikse confirmed gerekir */
  'projectMemory:writeFile': { in: { projectId: string; path: string; content: string; baseHash: string | null; confirmed?: boolean }; out: PMActionResult }
  'projectMemory:previewChanges': { in: { projectId: string; changes: PMChange[] }; out: PMChangesPreview }
  'projectMemory:applyChanges': { in: { projectId: string; changes: PMChange[]; reason?: string; confirmed?: boolean }; out: PMActionResult }
  'projectMemory:approve': { in: { projectId: string; id: string; force?: boolean; confirmed?: boolean }; out: PMActionResult }
  'projectMemory:reject': { in: { projectId: string; id: string }; out: { ok: boolean } }
  'projectMemory:editProposal': { in: { projectId: string; id: string; changes: PMChange[]; confirmed?: boolean }; out: PMActionResult }
  'projectMemory:historyDetail': { in: { projectId: string; id: string }; out: PMHistoryDetail }
  'projectMemory:undo': { in: { projectId: string; id: string; force?: boolean; confirmed?: boolean }; out: PMActionResult }
  'projectMemory:externalDiff': { in: { projectId: string; path: string }; out: PMFileDiff }
  'projectMemory:acceptExternal': { in: { projectId: string; path: string }; out: { ok: boolean } }

  'mcp:list': { in: void; out: { servers: McpServerConfig[]; status: McpServerStatus[] } }
  'mcp:save': {
    in: {
      id?: string
      name: string
      transport: 'stdio' | 'http'
      command?: string | null
      args: string[]
      url?: string | null
      enabled: boolean
      /** Ortam değişkenleri (stdio) / HTTP başlıkları — şifreli saklanır; null → sil */
      secrets?: Record<string, string | null>
    }
    out: McpServerStatus
  }
  'mcp:remove': { in: { id: string }; out: void }
  'mcp:reconnect': { in: { id: string }; out: McpServerStatus }
  'mcp:authorize': { in: { id: string }; out: McpServerStatus }
  /** Sağlayıcı hesabının engellediği model sınıfları (ör. OpenRouter ücretsiz modeller; gerekçe ya da null) */
  'providers:accountBlocks': { in: void; out: { openrouterFree: string | null } }
  // ---------- Skills ve özel komutlar ----------
  'skills:list': { in: { projectId?: string }; out: SkillView[] }
  'skills:setEnabled': { in: { key: string; enabled: boolean }; out: void }
  /** Skill klasörünü (ya da kullanıcı skills klasörünü) Gezgin'de açar */
  'skills:openDir': { in: { projectId?: string; key?: string }; out: void }
  /** Kullanıcı skills klasöründe şablonla yeni skill oluşturur */
  'skills:create': { in: { name: string; description: string }; out: SkillView }
  'commands:list': { in: { projectId?: string }; out: CommandView[] }
  /** Özel komutu argümanlarla açar (gönderilecek metin); komut yoksa null */
  'commands:expand': { in: { projectId?: string; name: string; args: string }; out: { text: string } | null }
  /** Projenin .mcp.json sunucuları (yeniden okunur) */
  'mcp:project': { in: { projectId: string }; out: ProjectMcpView }
  /** Proje sunucularını onayla / reddet (onaysız hiçbir komut çalıştırılmaz) */
  'mcp:approveProject': { in: { projectId: string; approve: boolean; hash: string }; out: ProjectMcpView }
  'mcp:reconnectProject': { in: { projectId: string; name: string }; out: ProjectMcpView }
  'mcp:removeProject': { in: { projectId: string; name: string }; out: ProjectMcpView }
  'mcp:authorizeProject': { in: { projectId: string; name: string }; out: ProjectMcpView }

  'checkpoints:list': { in: { projectId: string }; out: Checkpoint[] }
  'checkpoints:create': { in: { projectId: string; label?: string }; out: Checkpoint }
  'checkpoints:restore': { in: { id: string }; out: { safety: Checkpoint | null } }

  'terminal:shells': { in: void; out: ShellInfo[] }
  'terminal:create': {
    in: { shell: ShellId; projectId: string | null; cols: number; rows: number }
    out: TerminalInfo
  }
  'terminal:kill': { in: { id: string }; out: void }
  'terminal:list': { in: void; out: TerminalInfo[] }
  'wsl:status': { in: { refresh?: boolean }; out: { available: boolean; version: number | null; defaultDistro: string | null; distros: Array<{ name: string; default: boolean; version: number; state: string }> } }

  // ---------- Ajan Yönetim Merkezi (Aşama 9.0) ----------
  'agents:list': { in: { filters: UsageFilters; limit?: number }; out: AgentView[] }
  'agents:get': { in: { id: string }; out: AgentDetail }
  'agents:control': { in: { id: string; action: 'pause' | 'resume' | 'cancel' | 'retry' }; out: { ok: boolean; requestId?: string } }
  'usage:summary': { in: { filters: UsageFilters }; out: UsageSummary }
  'usage:session': { in: { sessionId: string }; out: SessionUsageView }
  'usage:records': { in: { filters: UsageFilters; limit?: number }; out: UsageRecordView[] }
  'budgets:list': { in: void; out: BudgetStatus[] }
  'budgets:save': {
    in: {
      id?: string
      scope: BudgetScope
      scopeId: string | null
      limitUsd: number | null
      limitTokens: number | null
      localLimitTokens: number | null
      warnRatio: number
      enabled: boolean
    }
    out: BudgetStatus
  }
  'budgets:remove': { in: { id: string }; out: void }
  'budgets:pending': { in: void; out: BudgetApprovalRequest[] }
  'budgets:decide': { in: { id: string; decision: 'continue' | 'stop' }; out: { ok: boolean } }
  // Merkezi AI Orchestrator (Aşama 10.4)
  'orchestrator:list': { in: { sessionId: string }; out: OrchestrationView[] }
  'orchestrator:get': { in: { id: string }; out: OrchestrationView }
  'orchestrator:decide': { in: { id: string; decision: 'approve' | 'reject' }; out: { ok: boolean } }
  'orchestrator:centralModels': { in: void; out: CentralModelInfo[] }
  'orchestrator:capabilities': { in: void; out: CapabilityStatus[] }
  // ---------- Aşama 10.5: akıllı model yönlendirici ----------
  'routing:registry': { in: { refresh?: boolean }; out: RegistryEntry[] }
  'routing:decisions': { in: { sessionId?: string; orchestrationId?: string; limit?: number }; out: RoutingDecisionRecord[] }
  'routing:preview': { in: { sessionId: string; task: string }; out: RoutingDecision }
  'routing:setTaskModel': { in: { id: string; taskId: string; model: ModelRef; confirmCloud: boolean }; out: OrchestrationView }
  'routing:resetLearned': { in: { key?: string }; out: AppSettings }
  'routing:setPin': { in: { role: PinnableRole; model: ModelRef | null }; out: AppSettings }
  // ---------- Aşama 10.6: birleşik çalışma modları ----------
  /** Etkin mod (oturum → proje → genel), çalışan görevin modu ve Free Mode ayarları */
  'modes:get': { in: { sessionId?: string }; out: EffectiveMode & { running: OperatingMode | null; settings: ModesSettings } }
  /** Mod tercihi: genel varsayılan, proje veya oturum (mode null → üst kapsamdan devral). Çalışan görev etkilenmez. */
  'modes:set': { in: { scope: 'global' | 'project' | 'session'; id?: string; mode: OperatingMode | null; sessionId?: string }; out: EffectiveMode & { running: OperatingMode | null; settings: ModesSettings } }
  /** Free Mode ayarları; bulut modellerine izin için `cloudAck: true` (veri paylaşımı onayı) zorunlu */
  'modes:setFree': { in: { allowCloud?: boolean; cloudAck?: boolean; allowMcp?: boolean }; out: ModesSettings }
  'modes:freeCatalog': { in: { verify?: boolean }; out: FreeCatalogView }
  'modes:usage': { in: { since?: number; projectId?: string }; out: ModeUsageReport }
  'modes:guardEvents': { in: { sessionId?: string; limit?: number }; out: GuardEventView[] }

  // ---------- Model Performansı (Aşama 9.1) ----------
  'performance:report': { in: { filters: PerfFilters }; out: PerformanceReport }
  'benchmark:tasks': { in: void; out: BenchmarkTask[] }
  /** Bulut modeller için `ack: true` (ücretli kullanım + veri paylaşımı) ve `budgetUsd` zorunludur */
  'benchmark:start': { in: { projectId: string; models: ModelRef[]; taskIds: string[]; budgetUsd: number | null; ack: boolean }; out: BenchmarkState }
  'benchmark:status': { in: void; out: BenchmarkState | null }
  'benchmark:cancel': { in: void; out: { cancelled: boolean } }

  // ---------- Claude Agent (Aşama 9.2) ----------
  'claudeAgent:status': { in: { refresh?: boolean }; out: ClaudeAgentStatus }
  /** Anthropic API anahtarı DPAPI ile şifrelenir; değer renderer'a dönmez */
  'claudeAgent:setKey': { in: { key: string }; out: { hasKey: boolean } }
  'claudeAgent:clearKey': { in: void; out: { hasKey: boolean } }
  /** Herhangi bir rol 'claude-agent' olursa bulut veri paylaşımı onayı (`ack`) gerekir */
  'claudeAgent:setBackends': { in: { backends: ClaudeAgentSettings['backends']; ack?: boolean }; out: AppSettings }
  /** Resmi giriş akışını (`claude auth login --console`) ayrı konsolda açar */
  'claudeAgent:openLogin': { in: { mode?: 'claudeai' | 'console' } | void; out: { opened: boolean } }
  'claudeAgent:logout': { in: void; out: { ok: boolean } }
  /** Kimlik doğrulama yolu (9.7): abonelik yalnızca uygunluk kontrolü geçerse etkinleşir */
  'claudeAgent:setAuthMode': { in: { mode: 'api_key' | 'subscription'; attest?: { commercialTerms: boolean; ownAccount: boolean } }; out: AppSettings }
  /** Abonelik beyanlarını kaydeder (modu değiştirmez) */
  'claudeAgent:setAttest': { in: { commercialTerms: boolean; ownAccount: boolean }; out: AppSettings }
  /** Claude'a (Anthropic) proje verisi gönderme onayı — açmak için kullanıcının açık onayı (ack) gerekir */
  'claudeAgent:setDataAck': { in: { enabled: boolean; ack?: boolean }; out: AppSettings }
  /** OpenRouter katalog açıklamalarının Türkçesi: model null → yalnızca önbellek; yerel model verilirse eksikler çevrilir */
  'catalog:cacheInfo': {
    in: { modelId: string; refresh?: boolean }
    out: ModelCacheInfo
  }
  'catalog:translateDescriptions': {
    in: { model: ModelRef | null; items: Array<{ id: string; text: string }> }
    out: { translations: Record<string, string>; error: string | null }
  }

  // ---------- Prompt önbelleği (Aşama 9.3) ----------
  'cache:analytics': { in: { filters: UsageFilters }; out: CacheAnalytics }
  // ---------- Yerel bağlam ve yanıt önbelleği (Aşama 9.4) ----------
  'localCache:stats': {
    in: void
    out: {
      context: { entries: number; hits: number; revalidated: number; misses: number; invalidated: number }
      response: { entries: number; hits: number; savedInputTokens: number; savedOutputTokens: number; savedCostUsd: number }
    }
  }
  'localCache:clear': { in: { which: 'context' | 'response' }; out: void }
  // ---------- Model yönlendirici (Aşama 9.5) ----------
  'router:recommend': { in: { sessionId: string; task: string }; out: RouteDecision }
  // ---------- Birleşik maliyet panosu (Aşama 9.6) ----------
  'usage:unified': { in: { filters: UsageFilters }; out: UnifiedCostReport }
  // ---------- Hesap kullanımı (Aşama 9.7) ----------
  'usage:accounts': { in: { refresh?: boolean }; out: AccountUsageReport }
  // ---------- Aşama 10.1: yerel modeller ve Türkçe ses ----------
  'localAi:status': { in: undefined; out: LocalAiStatus }
  'localAi:pull': { in: { name: string }; out: { started: boolean } }
  'localAi:cancelPull': { in: { name: string }; out: boolean }
  'localAi:load': { in: { name: string }; out: void }
  'localAi:unload': { in: { name: string }; out: void }
  /** Geri alınamaz: confirmName model adıyla birebir aynı olmalı */
  'localAi:delete': { in: { name: string; confirmName: string }; out: void }
  // ---------- 1.0.6: Kurulum merkezi ----------
  'setup:status': { in: { refresh?: boolean }; out: SetupStatus }
  'setup:install': { in: { ids: SetupComponentId[] }; out: { started: boolean; queue: SetupComponentId[] } }
  'setup:cancel': { in: undefined; out: boolean }
  'update:status': { in: undefined; out: UpdateState }
  'update:check': { in: undefined; out: UpdateState }
  'update:download': { in: undefined; out: UpdateState }
  'update:install': { in: undefined; out: boolean }
  /** GitHub sürüm notları; ağ yoksa null */
  'update:releaseNotes': { in: undefined; out: ReleaseNote[] | null }
  'voice:status': { in: { health?: boolean }; out: VoiceStatus }
  'voice:install': { in: undefined; out: { started: boolean } }
  /** Sohbette sesli okuma: tek bir konuşma parçası (renderer parçalara böler) */
  'voice:read': { in: { text: string }; out: { result: TtsResult; wavBase64: string } }
  // ---------- Aşama 10.2: görsel üretimi ----------
  'image:status': { in: undefined; out: ImageStatus }
  'image:install': { in: undefined; out: { started: boolean } }
  'image:generate': { in: ImageRequest; out: { result: ImageResult; pngBase64: string } }
  // ---------- Aşama 10.3: anlatımlı video ----------
  'video:status': { in: undefined; out: VideoStatus }
  // ---------- Aşama 10.7: kaynak yöneticisi ----------
  'resources:status': { in: undefined; out: ResourceStatus }
  /** Elle boşaltma: aktif görevi olan model reddedilir */
  'resources:unload': { in: { key: string }; out: void }
  'resources:pin': { in: { key: string; pinned: boolean }; out: ResourceSettings }
  /** Bekleyen işi kuyruktan çıkarır; çalışan işi sahibinin iptal mekanizmasıyla durdurur */
  'resources:cancel': { in: { id: string }; out: boolean }
  'resources:advise': { in: { name: string }; out: VramAdvice & { estimate: VramEstimate | null } }
  // ---------- Aşama 10.8: yaratıcı yetenek kaydı ----------
  'creative:status': { in: { rescan?: boolean }; out: CreativeStatus }
  /** deep: gerçek küçük bir çalıştırma (ör. 1 kare oluşturma) */
  'creative:check': { in: { id: string; deep: boolean }; out: CreativeHealth }
  'creative:install': { in: { id: string }; out: { ok: boolean; detail: string } }
  'creative:setEnabled': { in: { id: string; enabled: boolean }; out: CreativeStatus }
  /** Manual modda görev için kullanıcının seçtiği yetenek (null = seçimi kaldır) */
  'creative:setManual': { in: { task: CreativeTask; id: string | null }; out: CreativeStatus }
  'creative:route': { in: { task: CreativeTask; mode?: 'manual' | 'intelligent' | 'free' }; out: CreativeRouteDecision }
  'creative:cancel': { in: { runId: string }; out: boolean }
  /** Önizleme videosu userData/video-preview altına yazılır; yol ve içerik döner */
  'video:create': { in: VideoRequest; out: { result: VideoResult; path: string; mp4Base64: string } }
  'video:cancel': { in: undefined; out: boolean }
  'voice:preview': { in: { text: string; engine?: TtsEngine; style?: TtsStyle; speed?: number }; out: { result: TtsResult; wavBase64: string } }
}

/** renderer → main, tek yönlü (yüksek frekanslı) mesajlar */
export interface SendMap {
  'terminal:write': { id: string; data: string }
  'terminal:resize': { id: string; cols: number; rows: number }
}

/** main → renderer olayları */
export interface EventMap {
  'terminal:data': { id: string; data: string }
  'terminal:exit': { id: string; exitCode: number }
  'terminal:created': TerminalInfo
  'chat:event': ChatStreamEvent
  /** Genel kısayolla (Ctrl+Shift+Q) acil durdurma yapıldı */
  'computer:stopped': { stopped: number }
  /** Ajan durum/olay güncellemesi (canlı aktarım) */
  'agents:event': AgentLiveEvent
  /** Bütçe uyarısı / onay isteği / karar */
  'budget:event': BudgetEvent
  'orchestrator:event': OrchestratorEvent
  /** Model indirme ilerlemesi, ses kurulumu günlüğü */
  'localAi:event': LocalAiEvent
  'setup:event': SetupEvent
  'update:event': UpdateState
  /** Kaynak yöneticisi: iş kuyruğu ve model durum değişiklikleri */
  'resources:event': ResourceEvent
  /** Aşama 10.8: yaratıcı yetenek durumu değişti (çalıştırma, sağlık kontrolü, ayar) */
  'creative:event': { type: 'changed' }
  /** Uygulama açıkken "CodePartner ile aç" ile bir klasör istendi */
  'app:openFolder': { projectId: string }
  /** Masaüstü bildirimine tıklandı: ilgili sohbet açılır */
  'app:openSession': { projectId: string; sessionId: string }
}

export type InvokeChannel = keyof InvokeMap
export type SendChannel = keyof SendMap
export type EventChannel = keyof EventMap

export const INVOKE_CHANNELS = [
  'app:info',
  'app:openUserData',
  'app:takePendingFolder',
  'app:testNotification',
  'shell:contextMenu',
  'settings:get',
  'settings:update',
  'projects:list',
  'projects:general',
  'projects:pickAndAdd',
  'projects:open',
  'projects:setPinned',
  'projects:remove',
  'projects:reveal',
  'sessions:list',
  'sessions:listAll',
  'sessions:create',
  'sessions:rename',
  'sessions:setModel',
  'sessions:delete',
  'sessions:fork',
  'sessions:setPinned',
  'sessions:setArchived',
  'messages:list',
  'providers:status',
  'providers:test',
  'providers:catalog',
  'providers:setKey',
  'providers:clearKey',
  'customProviders:list',
  'customProviders:save',
  'customProviders:remove',
  'chat:send',
  'chat:sendQueued',
  'attachments:pick',
  'attachments:add',
  'attachments:preview',
  'voice:sttStatus',
  'voice:transcribe',
  'chat:cancel',
  'agent:approve',
  'agent:answer',
  'agent:pause',
  'agent:resume',
  'agent:plan',
  'tools:list',
  'files:changes',
  'files:change',
  'files:read',
  'files:write',
  'files:revert',
  'files:revertSession',
  'sessions:setMode',
  'projects:updateSettings',
  'permissions:setDefaultMode',
  'permissions:rules',
  'permissions:addRule',
  'permissions:removeRule',
  'permissions:pickDir',
  'permissions:removeDir',
  'permissions:history',
  'permissions:reset',
  'chat:compact',
  'memory:list',
  'memory:add',
  'memory:update',
  'memory:remove',
  'projectMemory:overview',
  'projectMemory:readFile',
  'projectMemory:previewFile',
  'projectMemory:writeFile',
  'projectMemory:previewChanges',
  'projectMemory:applyChanges',
  'projectMemory:approve',
  'projectMemory:reject',
  'projectMemory:editProposal',
  'projectMemory:historyDetail',
  'projectMemory:undo',
  'projectMemory:externalDiff',
  'projectMemory:acceptExternal',
  'mcp:list',
  'mcp:save',
  'mcp:remove',
  'mcp:reconnect',
  'mcp:authorize',
  'providers:accountBlocks',
  'skills:list',
  'skills:setEnabled',
  'skills:openDir',
  'skills:create',
  'commands:list',
  'commands:expand',
  'mcp:project',
  'mcp:approveProject',
  'mcp:reconnectProject',
  'mcp:removeProject',
  'mcp:authorizeProject',
  'computer:setEnabled',
  'computer:status',
  'computer:stop',
  'computer:closeBrowser',
  'attachments:get',
  'checkpoints:list',
  'checkpoints:create',
  'checkpoints:restore',
  'terminal:shells',
  'terminal:create',
  'terminal:kill',
  'terminal:list',
  'wsl:status',
  'agents:list',
  'agents:get',
  'agents:control',
  'usage:summary',
  'usage:session',
  'usage:records',
  'budgets:list',
  'budgets:save',
  'budgets:remove',
  'budgets:pending',
  'budgets:decide',
  'orchestrator:list',
  'orchestrator:get',
  'orchestrator:decide',
  'orchestrator:centralModels',
  'orchestrator:capabilities',
  'routing:registry',
  'routing:decisions',
  'routing:preview',
  'routing:setTaskModel',
  'routing:setPin',
  'routing:resetLearned',
  'modes:get',
  'modes:set',
  'modes:setFree',
  'modes:freeCatalog',
  'modes:usage',
  'modes:guardEvents',
  'performance:report',
  'benchmark:tasks',
  'benchmark:start',
  'benchmark:status',
  'benchmark:cancel',
  'claudeAgent:status',
  'claudeAgent:setKey',
  'claudeAgent:clearKey',
  'claudeAgent:setBackends',
  'claudeAgent:openLogin',
  'claudeAgent:logout',
  'claudeAgent:setAuthMode',
  'claudeAgent:setAttest',
  'claudeAgent:setDataAck',
  'catalog:translateDescriptions',
  'catalog:cacheInfo',
  'cache:analytics',
  'localCache:stats',
  'localCache:clear',
  'router:recommend',
  'usage:unified',
  'usage:accounts',
  'localAi:status',
  'localAi:pull',
  'localAi:cancelPull',
  'localAi:load',
  'localAi:unload',
  'localAi:delete',
  'setup:status',
  'setup:install',
  'setup:cancel',
  'update:status',
  'update:check',
  'update:download',
  'update:install',
  'update:releaseNotes',
  'voice:status',
  'voice:install',
  'voice:read',
  'image:status',
  'image:install',
  'image:generate',
  'video:status',
  'video:create',
  'video:cancel',
  'voice:preview',
  'resources:status',
  'resources:unload',
  'resources:pin',
  'resources:cancel',
  'resources:advise',
  'creative:status',
  'creative:check',
  'creative:install',
  'creative:setEnabled',
  'creative:setManual',
  'creative:route',
  'creative:cancel'
] as const satisfies readonly InvokeChannel[]

export const SEND_CHANNELS = ['terminal:write', 'terminal:resize'] as const satisfies readonly SendChannel[]

export const EVENT_CHANNELS = ['terminal:data', 'terminal:exit', 'terminal:created', 'chat:event', 'computer:stopped', 'agents:event', 'budget:event', 'localAi:event', 'setup:event', 'update:event', 'orchestrator:event', 'resources:event', 'creative:event', 'app:openFolder', 'app:openSession'] as const satisfies readonly EventChannel[]

/** Preload'un renderer'a açtığı API */
export interface CodePartnerBridge {
  invoke<C extends InvokeChannel>(
    channel: C,
    ...args: InvokeMap[C]['in'] extends void ? [] : [InvokeMap[C]['in']]
  ): Promise<IpcResult<InvokeMap[C]['out']>>
  send<C extends SendChannel>(channel: C, payload: SendMap[C]): void
  on<C extends EventChannel>(channel: C, listener: (payload: EventMap[C]) => void): () => void
}
