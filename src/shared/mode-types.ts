// Birleşik çalışma modları (Aşama 10.6): Manual / Intelligent / Free.
// Mod yeni görevin başında anlık görüntü olarak alınır; çalışan görev başka modele/moda taşınmaz.
import type { ModelRef } from './types'

export type OperatingMode = 'manual' | 'intelligent' | 'free'
export const OPERATING_MODES: readonly OperatingMode[] = ['manual', 'intelligent', 'free'] as const

export const OPERATING_MODE_LABEL: Record<OperatingMode, string> = { manual: 'Manual', intelligent: 'Intelligent', free: 'Free' }
export const OPERATING_MODE_HINT: Record<OperatingMode, string> = {
  manual: 'Seçtiğiniz tek model tüm çağrılarda (analiz, planlama, alt ajanlar) kullanılır. Otomatik geçiş yok.',
  intelligent: 'Merkezi Orchestrator ve model yönlendirici görev türüne göre uygun modeli seçer; gerekçe ve maliyet kaydedilir.',
  free: 'Yalnızca yerel modeller ve fiyatı sağlayıcıdan $0 olarak doğrulanmış ücretsiz modeller. Ücretli çağrı backend\'de engellenir.'
}

/** Modun nereden geldiği: oturum > proje > genel varsayılan */
export type ModeSource = 'session' | 'project' | 'global'

/** Free Mode'da uygun ücretsiz model yoksa gösterilen mesaj (şartnamedeki metin; değiştirilmemeli) */
export const FREE_NO_MODEL_MESSAGE =
  'Bu görev için uygun ve doğrulanmış ücretsiz bir model bulunamadı. Yerel alternatifleri inceleyebilir veya görevi daha sonra tekrar deneyebilirsiniz.'

export interface ModesSettings {
  /** Yeni görevler için genel varsayılan mod */
  default: OperatingMode
  free: {
    /** Fiyatı $0 doğrulanmış bulut (OpenRouter) modellerine izin (veri buluta gider; kullanıcı onayı gerekir) */
    allowCloud: boolean
    /** Ücretsiz bulut modelleri için veri paylaşımı onayı */
    cloudAck: boolean
    /** MCP araçları: maliyetleri doğrulanamadığı için Free Mode'da varsayılan kapalı */
    allowMcp: boolean
  }
}

export interface EffectiveMode {
  mode: OperatingMode
  source: ModeSource
  global: OperatingMode
  project: OperatingMode | null
  session: OperatingMode | null
}

/** Free Mode güvenlik katmanı denetim aşaması */
export type GuardStage = 'call' | 'retry' | 'fallback' | 'route' | 'media' | 'tool'
export type GuardKind = 'llm' | 'claude' | 'media' | 'tool'

export interface GuardEventView {
  id: string
  at: number
  requestId: string | null
  sessionId: string | null
  agentId: string | null
  kind: GuardKind
  stage: GuardStage
  providerId: string | null
  modelId: string | null
  /** Yalnızca sunucu adı (anahtar/sorgu içermez) */
  endpoint: string | null
  reason: string
  /** blocked: çağrı yapılmadı · violation: çağrı sonrası sağlayıcı sıfırdan farklı maliyet bildirdi */
  verdict: 'blocked' | 'violation'
}

/** Free Mode kataloğunda bir model: neden uygun / değil */
export interface FreeCatalogEntry {
  ref: ModelRef
  label: string
  providerName: string
  locality: 'local' | 'cloud'
  available: boolean
  /** Fiyat sağlayıcıdan $0 doğrulandı mı (yerel: API maliyeti yok) */
  verified: boolean
  /** Uygun değilse gerekçe */
  reason: string | null
  tools: 'yes' | 'no' | 'unknown'
  vision: 'yes' | 'no' | 'unknown'
  contextLength: number | null
  /** Görev türleri için öneri etiketleri (kodlama, araştırma, …) */
  goodFor: string[]
}

export interface FreeMediaEntry {
  kind: 'tts' | 'image' | 'video' | 'animation'
  label: string
  engine: string
  local: boolean
  available: boolean
  note: string
}

export interface FreeCatalogView {
  fetchedAt: number
  allowCloud: boolean
  cloudAck: boolean
  local: FreeCatalogEntry[]
  cloud: FreeCatalogEntry[]
  /** OpenRouter kataloğundaki ücretsiz görünen ama reddedilen modeller (gerekçeli; ilk 40) */
  rejected: FreeCatalogEntry[]
  media: FreeMediaEntry[]
  /** Görev türüne göre önerilen ücretsiz seçenek (yoksa null + mesaj) */
  byTask: Array<{ task: string; choice: string | null; note: string }>
  catalogError: string | null
}

export interface ModeCostRow {
  mode: OperatingMode | 'unknown'
  tasks: number
  calls: number
  localCalls: number
  inputTokens: number
  outputTokens: number
  /** Bilinen maliyetlerin toplamı */
  costUsd: number
  /** Maliyeti bilinmeyen çağrı sayısı (sıfır sayılmaz) */
  unknownCostCalls: number
}

export interface ModeUsageReport {
  byMode: ModeCostRow[]
  byModel: Array<{ mode: OperatingMode | 'unknown'; providerId: string; modelId: string; calls: number; inputTokens: number; outputTokens: number; costUsd: number; unknownCostCalls: number }>
  byProvider: Array<{ mode: OperatingMode | 'unknown'; providerId: string; calls: number; costUsd: number; unknownCostCalls: number }>
  byTask: Array<{ requestId: string; mode: OperatingMode; sessionId: string | null; createdAt: number; calls: number; costUsd: number; unknownCostCalls: number }>
  /** Free Mode'da engellenen ücretli/doğrulanamayan çağrılar */
  blocked: number
  violations: number
  /** Free Mode toplam API maliyeti (sağlayıcının bildirdiği; beklenen $0) */
  freeApiCostUsd: number
  recentGuardEvents: GuardEventView[]
}

/** Görev (istek) başına modun kaydı — Ajan Yönetim Merkezi ve maliyet raporu bunu okur */
export interface RunModeRecord {
  requestId: string
  sessionId: string | null
  projectId: string | null
  mode: OperatingMode
  source: ModeSource
  createdAt: number
}
