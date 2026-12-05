// Aşama 10.8: Yaratıcı yetenek kaydı (Creative Capability Registry) tipleri.
// Bir yetenek ya gerçekten entegre edilmiş bir adaptördür (kind: 'adapter') ya da keşfedilip entegre EDİLEMEYEN bir
// skill'dir (kind: 'discovered'); ikincisi arayüzde ve kayıtta "entegre değil" olarak, nedeniyle birlikte durur.

export type CreativeCategory = 'image_generation' | 'image_editing' | 'design_styling' | 'marketing_creatives' | 'brand_design' | 'creative_analysis'

export const CREATIVE_CATEGORIES: readonly CreativeCategory[] = ['image_generation', 'image_editing', 'design_styling', 'marketing_creatives', 'brand_design', 'creative_analysis']

export const CREATIVE_CATEGORY_LABEL: Record<CreativeCategory, string> = {
  image_generation: 'Image Generation',
  image_editing: 'Image Editing',
  design_styling: 'Design & Styling',
  marketing_creatives: 'Marketing Creatives',
  brand_design: 'Brand Design',
  creative_analysis: 'Creative Analysis'
}

/** Orchestrator ve yönlendiricinin kullandığı yaratıcı görev türleri */
export type CreativeTask =
  | 'image_generation'
  | 'image_editing'
  | 'style_transfer'
  | 'design_styling'
  | 'motion_design'
  | 'ad_creative'
  | 'social_visual'
  | 'brand_design'
  | 'composition_analysis'

export const CREATIVE_TASKS: readonly CreativeTask[] = [
  'image_generation',
  'image_editing',
  'style_transfer',
  'design_styling',
  'motion_design',
  'ad_creative',
  'social_visual',
  'brand_design',
  'composition_analysis'
]

export const CREATIVE_TASK_LABEL: Record<CreativeTask, string> = {
  image_generation: 'Görsel üretimi',
  image_editing: 'Görsel düzenleme',
  style_transfer: 'Stil dönüştürme (görselden görsele)',
  design_styling: 'Stilli tasarım',
  motion_design: 'Motion design klibi',
  ad_creative: 'Reklam kreatifi',
  social_visual: 'Sosyal medya görseli',
  brand_design: 'Marka kimliğine uygun tasarım',
  composition_analysis: 'Görsel kompozisyon analizi'
}

export type CreativeExecMode = 'local' | 'cloud' | 'hybrid'
export type CreativeCost = 'free' | 'paid' | 'unknown'
export type CreativeIntegration = 'adapter' | 'discovered'

/** Kullanılabilirlik: available = çalıştırılabilir; disabled = kullanıcı kapattı; missing_deps = bağımlılık eksik;
 *  not_integrated = keşfedildi ama entegre edilmedi (neden yazılı); error = son sağlık kontrolü başarısız */
export type CreativeAvailability = 'available' | 'disabled' | 'missing_deps' | 'not_integrated' | 'error'

export interface CreativeDependency {
  id: string
  label: string
  ok: boolean
  /** Bulunan yol / sürüm ya da eksikse neden */
  detail: string
  /** Eksikliği yeteneği durdurur mu (false: yalnızca bir alt özellik kapanır) */
  required: boolean
  /** Eksikse nasıl giderileceği (kopyalanıp çalıştırılabilir adım/komut) */
  fix?: string
}

export interface CreativeHealth {
  ok: boolean
  /** 'deps' = yalnızca dosya/bağımlılık denetimi; 'deep' = gerçek küçük bir çalıştırma */
  level: 'deps' | 'deep'
  at: number
  detail: string
  durationMs: number
}

export interface CreativeLicense {
  /** SPDX ya da açıklama (ör. "MIT", "Apache-2.0", "özel (kukumav-internal)") */
  id: string
  /** Ticari kullanım değerlendirmesi */
  commercial: 'allowed' | 'restricted' | 'unknown'
  note: string
  /** Lisansın okunduğu dosya (doğrulama dayanağı); null = dosya bulunamadı */
  source: string | null
}

export interface CreativeResourceNeed {
  gpu: boolean
  /** Tahmini VRAM (MB); ölçülmediyse tahmin olduğu basis'te yazılır */
  vramMB: number
  basis: string
  /** Tipik süre (sn) — yönlendirici için kaba tahmin */
  typicalSec: number
}

export interface CreativeStats {
  activeJobs: number
  runs: number
  failures: number
  lastRunAt: number | null
  lastDurationMs: number | null
  lastError: string | null
  lastErrorAt: number | null
}

export interface CreativeCapability {
  id: string
  name: string
  description: string
  category: CreativeCategory
  /** Ek kategoriler (ör. bir motion kütüphanesi hem tasarım hem pazarlama kreatifi üretir) */
  categories: CreativeCategory[]
  tasks: CreativeTask[]
  /** Görev başına kalite puanı (0–1; yönlendirici kullanır) */
  quality: Partial<Record<CreativeTask, number>>
  integration: CreativeIntegration
  /** Bağlı model/servis (ör. "Z-Image Turbo (ComfyUI)", "headless Chrome + FFmpeg") */
  models: string[]
  dependencies: CreativeDependency[]
  execMode: CreativeExecMode
  cost: CreativeCost
  /** Çalışmak için internet gerekir mi */
  internet: boolean
  license: CreativeLicense
  resources: CreativeResourceNeed
  /** Keşfedilen konum (skill klasörü / kütüphane) */
  location: string | null
  enabled: boolean
  availability: CreativeAvailability
  /** Kullanılamıyorsa neden */
  reason: string | null
  health: CreativeHealth | null
  stats: CreativeStats
  /** Stil kataloğu varsa stil sayısı */
  styles: number | null
}

export interface CreativeRouteCandidate {
  id: string
  name: string
  score: number
  eligible: boolean
  reasons: string[]
}

export interface CreativeRouteDecision {
  task: CreativeTask
  mode: 'manual' | 'intelligent' | 'free'
  /** Seçilen yetenek; null = uygun yetenek yok (ya da Manual'da kullanıcı seçimi yok) */
  chosen: string | null
  /** Seçimin kaynağı */
  source: 'manual_pin' | 'auto' | 'none'
  candidates: CreativeRouteCandidate[]
  note: string
}

export interface CreativeStyle {
  id: string
  name: string
  /** Stil kılavuzunun kütüphane köküne göre yolu */
  file: string
}

export interface CreativeRunRecord {
  id: string
  capabilityId: string
  task: CreativeTask | null
  sessionId: string | null
  startedAt: number
  finishedAt: number | null
  status: 'running' | 'ok' | 'error' | 'cancelled'
  outputs: string[]
  error: string | null
  costUsd: number
  resource: string | null
}

export interface CreativeSettings {
  /** Kullanıcının kapattığı yetenekler */
  disabled: string[]
  /** Manual modda görev başına kullanıcının seçtiği yetenek (yönlendirici bunu değiştirmez) */
  manual: Partial<Record<CreativeTask, string>>
}

export interface CreativeStatus {
  capabilities: CreativeCapability[]
  recent: CreativeRunRecord[]
  settings: CreativeSettings
  /** Son tarama zamanı */
  scannedAt: number
}

/** Kategoride entegre yetenek yoksa arayüzde gösterilecek doğrulanmış neden (yetenek varmış gibi sunulmaz) */
export const CREATIVE_CATEGORY_GAP: Partial<Record<CreativeCategory, string>> = {
  image_editing: 'Kurulu görsel düzenleme iş akışı yok: ComfyUI kurulumunda yalnızca metinden görsel (Z-Image Turbo) iş akışı var; img2img/inpaint iş akışı ve modeli kurulu değil. Stil dönüştürme (görselden görsele) de bu nedenle desteklenmiyor.'
}
