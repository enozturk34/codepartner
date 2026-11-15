// Main, preload ve renderer arasında paylaşılan veri tipleri.
// Bu dosya Node veya DOM API'si içermez.

export interface Project {
  id: string
  name: string
  path: string
  pinned: boolean
  createdAt: number
  lastOpenedAt: number
}

export interface Session {
  id: string
  projectId: string | null
  title: string
  providerId: string | null
  modelId: string | null
  createdAt: number
  updatedAt: number
}

export type MessageRole = 'user' | 'assistant' | 'system' | 'tool'

export interface ToolCallRef {
  id: string
  name: string
  /** Modelin ürettiği ham argüman JSON'u */
  args: string
}

export interface MessageMeta {
  providerId?: string
  modelId?: string
  usage?: { promptTokens: number; completionTokens: number }
  finishReason?: string
  error?: string
  cancelled?: boolean
  /** assistant: bu adımda istenen araç çağrıları */
  toolCalls?: ToolCallRef[]
  /** tool: hangi çağrının sonucu */
  toolCallId?: string
  toolName?: string
  isError?: boolean
  /** user: ajan çalışırken araya giren mesaj */
  interjection?: boolean
  /** assistant: metin protokolüyle (tool calling olmadan) çalışıldı */
  protocol?: 'native' | 'text'
}

// ---------- Araçlar ----------
export type ToolStatus = 'pending_approval' | 'running' | 'done' | 'error' | 'denied' | 'cancelled'

export interface ToolRisk {
  kind: 'none' | 'read' | 'write' | 'delete' | 'exec' | 'network' | 'desktop' | 'external'
  scope: 'project' | 'outside' | 'system'
  /** Sabit korunan işlem nedeni — hiçbir modda otomatik çalışmaz */
  protectedReason?: string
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

export type ApprovalDecision = 'allow' | 'allow_session' | 'deny'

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
  maxSteps: number
  /** Tek bir araç çağrısı için üst sınır (sn) */
  toolTimeoutSec: number
  /** run_command için varsayılan zaman aşımı (sn) */
  commandTimeoutSec: number
  protocol: ToolProtocol
  temperature: number
}

export interface AppSettings {
  ui: { fontSize: number }
  agent: AgentSettings
  terminal: { defaultShell: ShellId; fontSize: number }
  providers: {
    ollama: ProviderEndpointSettings
    lmstudio: ProviderEndpointSettings
  }
  defaultModel: ModelRef | null
}

export interface ModelRef {
  providerId: LocalProviderId
  modelId: string
}

// ---------- Sağlayıcılar ----------
export type LocalProviderId = 'ollama' | 'lmstudio'
export type Capability = 'yes' | 'no' | 'unknown'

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
  providerId: LocalProviderId
  id: string
  displayName: string
  capabilities: ModelCapabilities
  sizeBytes?: number
  quantization?: string
  parameterSize?: string
  family?: string
}

export interface ProviderStatus {
  providerId: LocalProviderId
  name: string
  locality: 'local' | 'cloud'
  enabled: boolean
  baseUrl: string
  connected: boolean
  version?: string
  error?: string
  models: ModelInfo[]
  checkedAt: number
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
  | Ev<'state', { state: AgentRunState; step: number; maxSteps: number }>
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
