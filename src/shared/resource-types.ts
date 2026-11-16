// Aşama 10.7: GPU/sistem kaynak yöneticisi ve model zamanlayıcı tipleri. Node/DOM API'si içermez.

/** Model yaşam döngüsü */
export type ModelState = 'unloaded' | 'loading' | 'loaded' | 'running' | 'idle' | 'unloading' | 'error'
export const MODEL_STATE_LABEL: Record<ModelState, string> = {
  unloaded: 'Bellekte değil',
  loading: 'Yükleniyor',
  loaded: 'Yüklendi',
  running: 'Çalışıyor',
  idle: 'Boşta',
  unloading: 'Boşaltılıyor',
  error: 'Hata'
}

/** İş öncelik sınıfları (varsayılan sıra kullanıcı tarafından değiştirilebilir) */
export type WorkloadPriority = 'interactive' | 'orchestrator' | 'coding' | 'media' | 'background'
export const DEFAULT_PRIORITIES: readonly WorkloadPriority[] = ['interactive', 'orchestrator', 'coding', 'media', 'background']
export const PRIORITY_LABEL: Record<WorkloadPriority, string> = {
  interactive: 'Kullanıcının etkileşimli görevi',
  orchestrator: 'Merkezi Orchestrator',
  coding: 'Kodlama ve geliştirme ajanları',
  media: 'Medya üretimi',
  background: 'Arka plan işlemleri'
}

/** İş türü: llm/image GPU kullanır; tts (CPU torch) ve ffmpeg GPU kuyruğuna girmez */
/** creative: Aşama 10.8 yaratıcı yetenek işi (ör. headless Chrome ile koddan kare/video oluşturma) */
export type WorkloadKind = 'llm' | 'image' | 'tts' | 'ffmpeg' | 'creative'

export interface ResourceSettings {
  /** Planlanan VRAM kullanımı toplam belleğin bu yüzdesini aşmaz (geri kalanı masaüstü/oyun payı) */
  maxGpuPercent: number
  /** Sistem RAM'i bu yüzdenin üstündeyken yeni model/medya işi (bizim işlerimiz bellek bırakacaksa) sıraya alınır */
  maxRamPercent: number
  /** GPU'da aynı anda yüklü model sayısı (Ollama modelleri + ComfyUI) */
  maxConcurrentModels: number
  /** Aynı anda çalışan medya işi (görsel, ses, FFmpeg) */
  maxConcurrentMedia: number
  /** Aynı Ollama modeline aynı anda gönderilen istek sayısı */
  ollamaParallel: number
  /** Görev bittikten sonra modelin bellekte kalacağı süre (dakika); 0 = hemen boşalt */
  keepAliveMin: number
  /** Sürekli bellekte tutulan modeller (ör. "ollama:gemma4:12b") */
  pinned: string[]
  /** Yer açmak için boştaki (aktif görevi olmayan, sabitlenmemiş) modelleri otomatik boşalt */
  autoUnload: boolean
  /** Kaynak yetersizse işi sıraya al (kapalıysa iş hemen başlar, model kısmen CPU'da çalışabilir) */
  autoQueue: boolean
  /** Öncelik sırası (ilk = en yüksek) */
  priorities: WorkloadPriority[]
}

export const RESOURCE_LIMITS = {
  maxGpuPercent: [50, 98],
  maxRamPercent: [50, 95],
  maxConcurrentModels: [1, 4],
  maxConcurrentMedia: [1, 4],
  ollamaParallel: [1, 8],
  keepAliveMin: [0, 1440]
} as const

export interface GpuSample {
  index: number
  name: string
  totalMB: number
  usedMB: number
  freeMB: number
  /** GPU çekirdek kullanımı % */
  utilization: number | null
  /** Bellek denetleyicisi kullanımı % */
  memUtilization: number | null
  temperatureC: number | null
  powerW: number | null
  powerLimitW: number | null
  driver: string | null
}

export interface AiProcess {
  pid: number
  name: string
  role: 'ollama' | 'comfyui' | 'tts' | 'ffmpeg'
  ramMB: number | null
  /** Son iki örnek arasındaki CPU kullanımı (tüm çekirdeklere göre %) */
  cpuPercent: number | null
  /** Süreç başına VRAM: Windows WDDM'de nvidia-smi vermez → null */
  vramMB: number | null
}

export interface HardwareSnapshot {
  at: number
  gpus: GpuSample[]
  /** GPU okunamadıysa nedeni (sahte değer gösterilmez) */
  gpuError: string | null
  cpu: { model: string; cores: number; percent: number | null; temperatureC: number | null; temperatureNote: string | null }
  ram: { totalMB: number; usedMB: number; percent: number }
  disks: Array<{ label: string; path: string; totalGB: number; freeGB: number }>
  processes: AiProcess[]
  processesNote: string | null
}

export interface VramEstimate {
  weightsMB: number
  kvCacheMB: number
  overheadMB: number
  totalMB: number
  contextLength: number
  quantization: string | null
  /** Hesabın dayanağı (ör. "GGUF boyutu + mimariden KV önbelleği") */
  basis: string
}

export type VramSuggestionKind = 'smaller-model' | 'lower-quant' | 'reduce-context' | 'unload-idle' | 'queue'
export interface VramSuggestion {
  kind: VramSuggestionKind
  text: string
  model?: string
  contextLength?: number
  freesMB?: number
}

export interface VramAdvice {
  verdict: 'fits' | 'tight' | 'insufficient' | 'unknown'
  needMB: number
  /** Hedef sınırı içinde kullanılabilir VRAM */
  availableMB: number | null
  message: string
  suggestions: VramSuggestion[]
}

export interface ManagedModelView {
  /** "ollama:<ad>" | "comfyui:z-image-turbo" | "tts:<motor>" */
  key: string
  provider: 'ollama' | 'comfyui' | 'tts'
  name: string
  state: ModelState
  gpu: boolean
  vram: { estimatedMB: number | null; measuredMB: number | null; measuredBasis: string | null }
  contextLength: number | null
  activeTasks: string[]
  queued: number
  loadMs: number | null
  loadedAt: number | null
  /** Ollama: bellekten çıkacağı zaman (keep-alive) */
  expiresAt: number | null
  pinned: boolean
  error: string | null
}

export interface WorkloadView {
  id: string
  kind: WorkloadKind
  priority: WorkloadPriority
  label: string
  model: string | null
  gpu: boolean
  needMB: number
  state: 'queued' | 'running'
  enqueuedAt: number
  startedAt: number | null
  /** Sırada bekleme nedeni */
  reason: string | null
  /** Yetersiz kaynakla başladıysa uyarı */
  warning: string | null
}

export interface ComfyResourceView {
  installed: boolean
  running: boolean
  pid: number | null
  activeWorkflow: { label: string; promptId: string | null; steps: number; startedAt: number } | null
  checkpoints: Array<{ name: string; sizeMB: number }>
  queue: { running: number; pending: number } | null
  lastError: string | null
  /** Boşta kapanma zamanı */
  idleExpiresAt: number | null
}

export interface ResourceStatus {
  snapshot: HardwareSnapshot
  models: ManagedModelView[]
  workloads: WorkloadView[]
  comfy: ComfyResourceView
  ollama: { running: boolean; contextLength: number | null; error: string | null }
  /** Tahmini VRAM boşalma süresi (sn) — yalnızca güvenilir veri (keep-alive bitişi, boşta kapanma) varsa */
  etaFreeSec: number | null
  etaFreeBasis: string | null
  settings: ResourceSettings
  stats: { completed: number; cancelled: number; failed: number; queuedTotal: number; evictions: number }
}

export type ResourceEvent =
  | { type: 'workload'; workload: WorkloadView; phase: 'queued' | 'started' | 'finished' | 'cancelled' | 'failed' }
  | { type: 'model'; key: string; state: ModelState; error?: string }
  | { type: 'evicted'; key: string; reason: string }
