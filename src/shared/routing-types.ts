// Akıllı Model Yönlendirici ve Uzman Model Seçimi (Aşama 10.5; şartnamede "Phase 10.2").
// Bu dosya Node veya DOM API'si içermez.
import type { ModelRef } from './types'
import { translate, type Lang } from './i18n'

// ---------------- Model Yetenek Kaydı ----------------

/** Bir yetenek bilgisinin kaynağı (şartnamedeki etiketler) */
export type CapabilitySource = 'provider_verified' | 'docs_verified' | 'benchmark_verified' | 'user_configured' | 'inferred' | 'unknown'

export const CAPABILITY_SOURCE_LABEL: Record<CapabilitySource, string> = {
  provider_verified: 'Provider Verified',
  docs_verified: 'Model Documentation Verified',
  benchmark_verified: 'Benchmark Verified',
  user_configured: 'User Configured',
  inferred: 'Inferred',
  unknown: 'Unknown'
}

export type ModelCapKey =
  | 'tool_calling'
  | 'vision'
  | 'reasoning'
  | 'coding'
  | 'architecture'
  | 'research'
  | 'image_generation'
  | 'image_editing'
  | 'video_generation'
  | 'audio_input'
  | 'audio_output'
  | 'tts'
  | 'asr'
  | 'music'
  | 'streaming'

export const MODEL_CAP_KEYS: readonly ModelCapKey[] = [
  'tool_calling',
  'vision',
  'reasoning',
  'coding',
  'architecture',
  'research',
  'image_generation',
  'image_editing',
  'video_generation',
  'audio_input',
  'audio_output',
  'tts',
  'asr',
  'music',
  'streaming'
]

export const MODEL_CAP_LABEL: Record<ModelCapKey, string> = {
  tool_calling: 'Tool calling',
  vision: 'Vision',
  reasoning: 'Reasoning',
  coding: 'Kodlama',
  architecture: 'Mimari',
  research: 'Araştırma',
  image_generation: 'Görsel üretimi',
  image_editing: 'Görsel düzenleme',
  video_generation: 'Video üretimi',
  audio_input: 'Ses girişi',
  audio_output: 'Ses çıkışı',
  tts: 'TTS',
  asr: 'ASR',
  music: 'Müzik',
  streaming: 'Streaming'
}

/** Seçilen dilde yetenek etiketi (MODEL_CAP_LABEL Türkçe varsayılan olarak ana süreçte kullanılmaya devam eder) */
export function modelCapLabel(lang: Lang, k: ModelCapKey): string {
  return translate(lang, `lbl.cap.${k}`)
}

export interface CapValue {
  value: 'yes' | 'no' | 'unknown'
  source: CapabilitySource
  /** Kısa açıklama (ör. "OpenRouter supported_parameters", "Ollama /api/show") */
  note?: string
}

/** Kalite kademesi: fiyattan, parametre boyutundan, gerçek görev/benchmark verisinden veya kullanıcıdan çıkarılır */
export type QualityTier = 'light' | 'standard' | 'strong' | 'frontier'
export const QUALITY_TIERS: readonly QualityTier[] = ['light', 'standard', 'strong', 'frontier']
export const QUALITY_TIER_LABEL: Record<QualityTier, string> = { light: 'Hafif', standard: 'Standart', strong: 'Güçlü', frontier: 'En üst' }

export type RegistryKind = 'llm' | 'media'

export interface RegistryEntry {
  ref: ModelRef
  displayName: string
  family: string | null
  providerName: string
  kind: RegistryKind
  locality: 'local' | 'cloud'
  /** Sağlayıcı bağlı/etkin ve (bulutta) anahtar var mı */
  available: boolean
  availabilityReason: string | null
  /** CodePartner bu girdiyi gerçekten çalıştırabiliyor mu (ör. bulut görsel modelinin çıktısı işlenmiyorsa false) */
  executable: boolean
  executableReason: string | null
  license: string | null
  /** USD / 1M token; yerel/ücretsiz → 0; bilinmiyorsa null */
  pricePerMTok: { input: number; output: number; cacheRead: number | null; cacheWrite: number | null } | null
  priceSource: CapabilitySource
  /** Abonelik / CLI tarafından bildirilen maliyet gibi açıklamalar */
  priceNote: string | null
  free: boolean
  contextLength: number | null
  contextSource: CapabilitySource
  maxOutputTokens: number | null
  capabilities: Record<ModelCapKey, CapValue>
  tier: QualityTier | null
  tierSource: CapabilitySource
  tierNote: string | null
}

// ---------------- Görev analizi ----------------

export type RoutingGroup = 'software' | 'creative' | 'research' | 'multimodal'

export type RoutingCategory =
  // SOFTWARE
  | 'complex_coding'
  | 'routine_coding'
  | 'debugging'
  | 'refactoring'
  | 'architecture'
  | 'code_review'
  | 'testing'
  // CREATIVE
  | 'creative_direction'
  | 'ui_ux'
  | 'graphic_design'
  | 'image_prompt_engineering'
  | 'motion_design'
  | 'animation'
  // RESEARCH
  | 'web_research'
  | 'deep_research'
  | 'technical_research'
  | 'data_analysis'
  | 'document_analysis'
  // MULTIMODAL
  | 'image_generation'
  | 'image_editing'
  | 'video_generation'
  | 'tts'
  | 'asr'
  | 'music_generation'
  | 'sound_effects'

export const ROUTING_CATEGORIES: Record<RoutingGroup, readonly RoutingCategory[]> = {
  software: ['complex_coding', 'routine_coding', 'debugging', 'refactoring', 'architecture', 'code_review', 'testing'],
  creative: ['creative_direction', 'ui_ux', 'graphic_design', 'image_prompt_engineering', 'motion_design', 'animation'],
  research: ['web_research', 'deep_research', 'technical_research', 'data_analysis', 'document_analysis'],
  multimodal: ['image_generation', 'image_editing', 'video_generation', 'tts', 'asr', 'music_generation', 'sound_effects']
}

export const ROUTING_GROUP_LABEL: Record<RoutingGroup, string> = { software: 'SOFTWARE', creative: 'CREATIVE', research: 'RESEARCH', multimodal: 'MULTIMODAL' }

export const ROUTING_CATEGORY_LABEL: Record<RoutingCategory, string> = {
  complex_coding: 'Complex Coding',
  routine_coding: 'Routine Coding',
  debugging: 'Debugging',
  refactoring: 'Refactoring',
  architecture: 'Architecture',
  code_review: 'Code Review',
  testing: 'Testing',
  creative_direction: 'Creative Direction',
  ui_ux: 'UI/UX',
  graphic_design: 'Graphic Design',
  image_prompt_engineering: 'Image Prompt Engineering',
  motion_design: 'Motion Design',
  animation: 'Animation',
  web_research: 'Web Research',
  deep_research: 'Deep Research',
  technical_research: 'Technical Research',
  data_analysis: 'Data Analysis',
  document_analysis: 'Document Analysis',
  image_generation: 'Image Generation',
  image_editing: 'Image Editing',
  video_generation: 'Video Generation',
  tts: 'Text to Speech',
  asr: 'Speech to Text (ASR)',
  music_generation: 'Music Generation',
  sound_effects: 'Sound Effects'
}

export function groupOf(c: RoutingCategory): RoutingGroup {
  for (const g of Object.keys(ROUTING_CATEGORIES) as RoutingGroup[]) if (ROUTING_CATEGORIES[g].includes(c)) return g
  return 'software'
}

export type LatencyPreference = 'fast' | 'balanced' | 'quality'
export type QualityPreference = 'economy' | 'balanced' | 'max'

export interface RoutingAnalysis {
  category: RoutingCategory
  group: RoutingGroup
  complexity: 'simple' | 'moderate' | 'complex'
  /** Zorunlu model yetenekleri (karşılamayan aday maliyet skorundan ÖNCE elenir) */
  requiredCaps: ModelCapKey[]
  /** Tercih edilen güçlü yönler (puanlamada kullanılır, eleme yapmaz) */
  strengths: ModelCapKey[]
  /** Medya görevlerinde işi yapan motorun yeteneği (ör. image_generation); LLM görevlerinde null */
  engineCap: ModelCapKey | null
  /** Gereken en düşük kalite kademesi */
  minTier: QualityTier
  /** Tahmini toplam giriş (maliyet tahmini; okunacak dosyalar dahil) */
  estimatedInputTokens: number
  /** Başlangıçta MUTLAKA sığması gereken bağlam (geçmiş/bağımlı sonuçlar + görev + sistem istemi/araçlar); sığmayan model elenir */
  requiredContextTokens: number
  estimatedOutputTokens: number
  expectedOutput: string
  tools: string[]
  privacy: 'local_only' | 'cloud_allowed'
  latency: LatencyPreference
  quality: QualityPreference
  budgetUsd: number | null
  /** Görev bu kurulumda yalnızca öneri olarak işlenebiliyorsa (ör. müzik üretimi) açıklama */
  unsupportedReason: string | null
  /** Sınırlamalar (ör. web erişimi yok → yalnızca proje dosyalarından araştırma) */
  limitations: string[]
  signals: string[]
}

// ---------------- Rol profilleri ----------------

export type RoleProfileId =
  | 'orchestrator'
  | 'senior_coder'
  | 'routine_coder'
  | 'researcher'
  | 'creative_director'
  | 'tester'
  | 'image_generator'
  | 'video_generator'
  | 'tts'

export const ROLE_PROFILE_LABEL: Record<RoleProfileId, string> = {
  orchestrator: 'Orchestrator',
  senior_coder: 'Senior Coder',
  routine_coder: 'Routine Coder',
  researcher: 'Researcher',
  creative_director: 'Creative Director',
  tester: 'Tester',
  image_generator: 'Image Generator',
  video_generator: 'Video Generator',
  tts: 'TTS'
}

/** Kullanıcının model sabitleyebildiği roller (merkezi model `orchestrator.centralModel` ayarıdır) */
export type PinnableRole = 'senior_coder' | 'routine_coder' | 'researcher' | 'creative_director' | 'tester'
export const PINNABLE_ROLES: readonly PinnableRole[] = ['senior_coder', 'routine_coder', 'researcher', 'creative_director', 'tester']

// ---------------- Seçim motoru ----------------

export interface RoutingWeights {
  capability: number
  quality: number
  success: number
  benchmark: number
  cost: number
  context: number
  tools: number
  speed: number
  preference: number
  privacy: number
  availability: number
}

export const DEFAULT_ROUTING_WEIGHTS: RoutingWeights = {
  capability: 0.1,
  quality: 0.2,
  success: 0.15,
  benchmark: 0.05,
  cost: 0.15,
  context: 0.05,
  tools: 0.1,
  speed: 0.05,
  preference: 0.05,
  privacy: 0.05,
  availability: 0.05
}

export const ROUTING_WEIGHT_LABEL: Record<keyof RoutingWeights, string> = {
  capability: 'Yetenek uyumu',
  quality: 'Kalite kademesi',
  success: 'Gerçek görev başarısı',
  benchmark: 'Benchmark',
  cost: 'Maliyet',
  context: 'Bağlam yeterliliği',
  tools: 'Tool calling güvenilirliği',
  speed: 'Hız',
  preference: 'Kullanıcı tercihi',
  privacy: 'Gizlilik',
  availability: 'Kullanılabilirlik'
}

/** Seçim kaynağı (Ajan Yönetim Merkezi'nde gösterilir) */
export type SelectionSource = 'automatic' | 'pinned' | 'manual'
export const SELECTION_SOURCE_LABEL: Record<SelectionSource, string> = { automatic: 'Automatic', pinned: 'Pinned', manual: 'Manual' }

export interface CandidateScore {
  ref: ModelRef
  label: string
  providerName: string
  locality: 'local' | 'cloud'
  tier: QualityTier | null
  score: number
  parts: Partial<Record<keyof RoutingWeights, number>>
  estimatedCostUsd: number | null
  /** Elenme nedeni (yetenek, bağlam, gizlilik, bütçe, kullanılabilirlik) */
  excluded: string | null
  /** Seçilmezse kullanıcı onayı gerektirir (ör. buluta geçiş) */
  needsConsent: string | null
  reasons: string[]
}

export interface BudgetAssessment {
  /** Uygulanan en sıkı sınır (USD); yoksa null */
  limitUsd: number | null
  limitLabel: string | null
  status: 'ok' | 'downgraded' | 'insufficient' | 'unknown_cost'
  note: string | null
  /** Bütçe nedeniyle daha düşük kademeye inildiyse kalite farkı açıklaması */
  qualityGap: string | null
  /** Görevin bölünmesi önerisi */
  splitSuggestion: string | null
}

export interface RoutingDecision {
  profile: RoleProfileId
  analysis: RoutingAnalysis
  source: SelectionSource
  chosen: ModelRef | null
  chosenLabel: string | null
  chosenProvider: string | null
  chosenLocality: 'local' | 'cloud' | null
  /** Medya görevlerinde işi yapan motor (ör. local-media/z-image-turbo) */
  engine: ModelRef | null
  engineLabel: string | null
  rationale: string[]
  estimatedCostUsd: number | null
  estimatedTokens: { input: number; output: number }
  /** Değerlendirilen adaylar (seçilen dahil, puan sırasıyla; elenenler sonda) */
  candidates: CandidateScore[]
  /** Medya motoru adayları (yalnızca multimodal görevler) */
  engineCandidates: CandidateScore[]
  /** Değerlendirilen uygun aday sayısı 3'ten azsa açıklama */
  candidateNote: string | null
  budget: BudgetAssessment
  /** Kullanıcı onayı gerekiyor mu (bütçe düşürmesi, sabit model erişilemez vb.) */
  requiresApproval: boolean
  approvalReason: string | null
  /** Seçim yapılamadıysa kullanıcıya sunulan seçenekler */
  options: string[]
  createdAt: number
}

export interface FallbackEvent {
  from: ModelRef
  to: ModelRef | null
  reason: string
  at: number
}

/** Kalıcı karar kaydı (migration 12) */
export interface RoutingDecisionRecord {
  id: string
  requestId: string
  sessionId: string
  orchestrationId: string | null
  taskId: string | null
  agentId: string | null
  profile: RoleProfileId
  category: RoutingCategory
  source: SelectionSource
  chosen: ModelRef | null
  decision: RoutingDecision
  fallbacks: FallbackEvent[]
  estimatedCostUsd: number | null
  estimatedInputTokens: number
  estimatedOutputTokens: number
  /** Gerçek kullanım: usage_records (ajan kimliğiyle) — her kayıt tek ajana ait, çift sayım yok */
  actual: { calls: number; input: number; output: number; costUsd: number; unknownCostCalls: number } | null
  status: 'planned' | 'running' | 'completed' | 'failed' | 'cancelled' | 'skipped'
  createdAt: number
  finishedAt: number | null
}

/** Ajan Yönetim Merkezi özeti */
export interface AgentRoutingInfo {
  decisionId: string
  profile: RoleProfileId
  category: RoutingCategory
  group: RoutingGroup
  source: SelectionSource
  rationale: string[]
  estimatedCostUsd: number | null
  estimatedInputTokens: number
  estimatedOutputTokens: number
  fallbacks: FallbackEvent[]
}

export interface RoutingSettings {
  /** Orchestrator görevlerinde uzman model seçimi */
  enabled: boolean
  quality: QualityPreference
  latency: LatencyPreference
  /** Rol başına sabit model */
  pins: Partial<Record<PinnableRole, ModelRef>>
  weights: RoutingWeights
  /** Kullanıcı tanımlı yetenek düzeltmeleri (kaynak: User Configured) */
  overrides: Array<{ ref: ModelRef; cap: ModelCapKey | 'tier'; value: 'yes' | 'no' | QualityTier }>
  /** Intelligent modda Claude kademe seçimi (1.0.13) */
  claudeTiers: ClaudeTierSettings
}

// ---------------- Intelligent mod: Claude kademe seçimi (1.0.13) ----------------

export type ClaudeFamily = 'haiku' | 'sonnet' | 'opus' | 'fable'
export const CLAUDE_FAMILIES: ClaudeFamily[] = ['haiku', 'sonnet', 'opus', 'fable']

/** Kademe seçiminde iş türü */
export const TIER_CATEGORIES = ['design', 'hard', 'debug', 'code', 'question'] as const
export type TierCategory = (typeof TIER_CATEGORIES)[number]

export interface ClaudeTierSettings {
  /** İş türü başına en düşük kademe ('auto': yalnızca otomatik seçim). Seçilen model yine üst sınırdır. */
  minTier: Record<TierCategory, ClaudeFamily | 'auto'>
  /** Belirsiz durumlarda işi Haiku ile sınıflandır (kısa, araçsız tek çağrı) */
  classifier: boolean
  /** "Beğenmedim / hâlâ olmadı" geri bildiriminden öğren: o projede o iş türünün en düşük kademesini yükselt */
  learn: boolean
  /** Öğrenilen alt sınırlar: `<projeId>:<iş türü>` → kademe */
  learned: Record<string, ClaudeFamily>
}

/** Yanıtın hangi kademeyle ve neden üretildiği (sohbette gösterilir) */
export interface TierMeta {
  category: TierCategory
  family: ClaudeFamily
  cap: ClaudeFamily
  downshifted: boolean
  reason: string
  /** Claude dışı modellerde kullanılan ve seçilen modelin adı (yoksa "Claude <kademe>" gösterilir) */
  label?: string
  capLabel?: string
}
