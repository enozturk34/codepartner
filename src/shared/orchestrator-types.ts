// Merkezi AI Orchestrator tipleri (Aşama 10.4). Bu dosya Node veya DOM API'si içermez.
import type { ModelRef, SubagentRole } from './types'
import type { TokenTotals } from './agent-types'
import type { FallbackEvent, ModelCapKey, RoleProfileId, RoutingCategory, RoutingGroup, SelectionSource, TierCategory } from './routing-types'

/** Görevin yönlendirme özeti (Aşama 10.5); tam karar `routing_decisions` tablosundadır */
export interface PlanTaskRouting {
  decisionId: string
  profile: RoleProfileId
  category: RoutingCategory
  group: RoutingGroup
  source: SelectionSource
  model: ModelRef | null
  modelLabel: string | null
  provider: string | null
  locality: 'local' | 'cloud' | null
  engineLabel: string | null
  rationale: string[]
  estimatedCostUsd: number | null
  estimatedTokens: { input: number; output: number }
  requiredCaps: ModelCapKey[]
  alternatives: Array<{ ref: ModelRef; label: string; provider: string; locality: 'local' | 'cloud'; estimatedCostUsd: number | null; score: number; excluded: string | null; needsConsent: string | null }>
  candidateNote: string | null
  budgetNote: string | null
  qualityGap: string | null
  requiresApproval: boolean
  approvalReason: string | null
  options: string[]
  fallbacks: FallbackEvent[]
  /** Görev yönlendirme nedeniyle çalıştırılamıyorsa (model yok/erişilemez/bütçe); yetenek eksikliğinden ayrı */
  blocked: boolean
}

/** Şartnamedeki 17 görev kategorisi */
export type OrchestratorCategory =
  | 'complex_engineering'
  | 'routine_coding'
  | 'debugging'
  | 'refactoring'
  | 'research'
  | 'architecture'
  | 'ui_ux'
  | 'graphic_design'
  | 'image_generation'
  | 'video_generation'
  | 'motion_design'
  | 'text_to_speech'
  | 'audio_generation'
  | 'music_generation'
  | 'documentation'
  | 'data_analysis'
  | 'computer_use'
  // Aşama 10.8: yaratıcı görevler (Creative Capability Registry'ye yönlenir)
  | 'image_editing'
  | 'style_transfer'
  | 'ad_creative'
  | 'social_visual'
  | 'brand_design'
  | 'creative_analysis'

export const ORCHESTRATOR_CATEGORIES: readonly OrchestratorCategory[] = [
  'complex_engineering',
  'routine_coding',
  'debugging',
  'refactoring',
  'research',
  'architecture',
  'ui_ux',
  'graphic_design',
  'image_generation',
  'video_generation',
  'motion_design',
  'text_to_speech',
  'audio_generation',
  'music_generation',
  'documentation',
  'data_analysis',
  'computer_use',
  'image_editing',
  'style_transfer',
  'ad_creative',
  'social_visual',
  'brand_design',
  'creative_analysis'
]

export const ORCHESTRATOR_CATEGORY_LABEL: Record<OrchestratorCategory, string> = {
  complex_engineering: 'Complex Software Engineering',
  routine_coding: 'Routine Coding',
  debugging: 'Debugging',
  refactoring: 'Refactoring',
  research: 'Research',
  architecture: 'Architecture',
  ui_ux: 'UI/UX',
  graphic_design: 'Graphic Design',
  image_generation: 'Image Generation',
  video_generation: 'Video Generation',
  motion_design: 'Motion Design',
  text_to_speech: 'Text to Speech',
  audio_generation: 'Audio Generation',
  music_generation: 'Music Generation',
  documentation: 'Documentation',
  data_analysis: 'Data Analysis',
  computer_use: 'Computer Use',
  image_editing: 'Image Editing',
  style_transfer: 'Style Transfer',
  ad_creative: 'Ad Creative',
  social_visual: 'Social Media Visual',
  brand_design: 'Brand Design',
  creative_analysis: 'Creative Analysis'
}

/** Yetenek kimlikleri. Desteklenmeyenler kayıtta `available: false` ve gerekçeyle bulunur. */
export type CapabilityId =
  | 'code_read'
  | 'code_write'
  | 'terminal'
  | 'git'
  | 'web_browser'
  | 'desktop_control'
  | 'vision'
  | 'text_to_speech'
  | 'image_generation'
  | 'narrated_video'
  | 'ai_video_model'
  | 'motion_design'
  | 'audio_generation'
  | 'music_generation'
  // Aşama 10.8: yaratıcı yetenek kaydından (registry) beslenenler
  | 'design_styling'
  | 'image_editing'
  | 'style_transfer'
  | 'ad_creative'
  | 'social_visual'
  | 'brand_design'
  | 'creative_analysis'

export interface CapabilityStatus {
  id: CapabilityId
  label: string
  available: boolean
  /** Kullanılamıyorsa neden (kurulu değil, ayar kapalı, bu sürümde desteklenmiyor) */
  reason: string | null
  /** Bu yeteneği sağlayan araçlar */
  tools: string[]
  /** Bu yeteneği kullanabilecek alt ajan rolü */
  role: SubagentRole | null
}

export type Complexity = 'simple' | 'moderate' | 'complex'
export type PrivacyRequirement = 'local_only' | 'cloud_allowed'

export interface TaskAnalysis {
  taskType: OrchestratorCategory
  complexity: Complexity
  requiredCapabilities: CapabilityId[]
  requiredTools: string[]
  /** Tahmini bağlam (token) — görev metni + oturum geçmişi + beklenen ek bağlam */
  estimatedContextTokens: number
  /** Tahmini toplam maliyet; yerel → 0, fiyat bilinmiyorsa null */
  estimatedCostUsd: number | null
  privacy: PrivacyRequirement
  expectedOutput: string
  /** İstenen ama bu kurulumda kullanılamayan yetenekler */
  unsupported: CapabilityId[]
  /** Sınıflandırmayı kim yaptı */
  source: 'heuristic' | 'model'
}

export type PlanTaskStatus = 'pending' | 'running' | 'completed' | 'failed' | 'cancelled' | 'skipped' | 'unsupported'
export type TaskPriority = 'high' | 'medium' | 'low'

export interface PlanTask {
  id: string
  title: string
  description: string
  parentTaskId: string | null
  /** Plan içi ajan anahtarı (aynı anahtar = aynı ajan oturumu yeniden kullanılır) */
  assignedAgent: string
  role: SubagentRole
  requiredCapability: CapabilityId | null
  preferredModel: ModelRef | null
  /** Tercih edilen model reddedildiyse nedeni */
  modelNote: string | null
  dependencies: string[]
  expectedOutput: string
  completionCriteria: string
  priority: TaskPriority
  /** 1.0.13: planlayıcının belirttiği iş türü ve zorluk (Intelligent modda Claude kademesi için) */
  tierCategory?: TierCategory | null
  difficulty?: 'simple' | 'moderate' | 'hard' | null
  estimatedCostUsd: number | null
  status: PlanTaskStatus
  /** Görevi yürüten ajan kaydı (Ajan Yönetim Merkezi) */
  agentId: string | null
  /** Alt ajanın raporu (kısaltılmış) */
  result: string | null
  error: string | null
  startedAt: number | null
  finishedAt: number | null
  /** Akıllı yönlendirici kararı (Aşama 10.5); yönlendirici kapalıysa veya eski kayıtta yok */
  routing?: PlanTaskRouting | null
}

export type OrchestrationStatus = 'analyzing' | 'planning' | 'awaiting_approval' | 'running' | 'synthesizing' | 'completed' | 'failed' | 'cancelled' | 'rejected'
export type OrchestrationMode = 'direct' | 'delegate'
export type PlanApprovalMode = 'ask' | 'auto'

export interface OrchestrationView {
  id: string
  requestId: string
  sessionId: string
  mainAgentId: string
  centralModel: ModelRef
  status: OrchestrationStatus
  mode: OrchestrationMode | null
  approvalMode: PlanApprovalMode
  analysis: TaskAnalysis | null
  tasks: PlanTask[]
  /** Kullanıcıya gösterilen kısa gerekçe/özet */
  summary: string | null
  error: string | null
  budgetUsd: number | null
  estimatedCostUsd: number | null
  createdAt: number
  finishedAt: number | null
  /** Merkezi modelin yönlendirme kararı (Aşama 10.5) */
  centralRouting?: PlanTaskRouting | null
  /** Gerçek kullanım (usage_records'tan; her kayıt tek ajana ait → çift sayım yok) */
  usage: { central: TokenTotals; subagents: TokenTotals; total: TokenTotals; byTask: Record<string, TokenTotals> }
}

export interface OrchestratorSettings {
  enabled: boolean
  /** null → oturumun kendi modeli merkezi model olarak kullanılır */
  centralModel: ModelRef | null
  /** Bulut merkezi model için veri paylaşımı onayı */
  cloudAck: boolean
  planApproval: PlanApprovalMode
  /** Alt ajan derinliği (1 = alt ajanlar alt ajan başlatamaz) */
  maxDepth: number
  /** Bir görevde oluşturulabilecek toplam alt ajan sayısı */
  maxAgents: number
  /** Aynı anda çalışabilecek alt ajan sayısı */
  maxConcurrent: number
  /** Plandaki en fazla görev */
  maxTasks: number
  /** Görev bütçesi (USD); null → sınırsız (genel bütçeler yine geçerli) */
  taskBudgetUsd: number | null
}

/** Merkezi model adayı ve yetenek özeti (Ayarlar) */
export interface CentralModelInfo {
  ref: ModelRef
  label: string
  providerName: string
  locality: 'local' | 'cloud'
  available: boolean
  contextLength: number | null
  tools: 'yes' | 'no' | 'unknown'
  vision: 'yes' | 'no' | 'unknown'
  streaming: 'yes' | 'no' | 'unknown'
  /** USD / 1M token (giriş, çıkış); yerel → 0; bilinmiyorsa null */
  pricePerMTok: { input: number; output: number } | null
  costNote: string
  warnings: string[]
}

export type OrchestratorEvent = { type: 'update'; orchestration: OrchestrationView }
