// Aşama 10.1: yerel model yöneticisi ve Türkçe ses (TTS) tipleri. Node/DOM API'si içermez.

export interface GpuInfo {
  name: string
  totalMB: number
  usedMB: number
  freeMB: number
  /** GPU kullanım yüzdesi (0–100) */
  utilization: number | null
  driver: string | null
}

export interface VramPlan {
  verdict: 'fits' | 'tight' | 'partial' | 'unknown'
  needMB: number
  freeMB: number | null
  message: string
}

export interface LocalModelEntry {
  name: string
  sizeBytes: number | null
  digest: string | null
  modifiedAt: number | null
  family: string | null
  parameterSize: string | null
  quantization: string | null
  /** Bellekte yüklüyse çalışma zamanı bilgisi */
  loaded: { sizeBytes: number | null; vramBytes: number | null; contextLength: number | null; expiresAt: number | null } | null
}

export interface LocalAiStatus {
  gpus: GpuInfo[]
  ollama: { running: boolean; version: string | null; baseUrl: string; models: LocalModelEntry[]; error?: string }
}

export interface OllamaPullProgress {
  status: string
  digest: string | null
  total: number | null
  completed: number | null
  error: string | null
}

export type LocalAiEvent =
  | { type: 'pull'; name: string; progress: OllamaPullProgress }
  | { type: 'pull-done'; name: string; ok: boolean; error?: string }
  | { type: 'voice-install'; line: string }
  | { type: 'voice-install-done'; ok: boolean; error?: string }
  | { type: 'image-install'; line: string }
  | { type: 'image-download'; name: string; done: number; total: number }
  | { type: 'image-install-done'; ok: boolean; error?: string }

// ---------- Türkçe ses ----------
export type TtsEngine = 'ema' | 'ahenk-cep'
export type TtsStyle = 'neutral' | 'angry' | 'calm' | 'cheerful' | 'empathetic' | 'sad' | 'surprised'
export const TTS_STYLES: readonly TtsStyle[] = ['neutral', 'calm', 'cheerful', 'empathetic', 'sad', 'surprised', 'angry']
export const TTS_STYLE_LABEL: Record<TtsStyle, string> = {
  neutral: 'Nötr',
  calm: 'Sakin',
  cheerful: 'Neşeli',
  empathetic: 'Empatik',
  sad: 'Üzgün',
  surprised: 'Şaşkın',
  angry: 'Öfkeli'
}

export interface VoiceSettings {
  /** Ajanın `text_to_speech` aracını kullanabilmesi */
  enabled: boolean
  engine: TtsEngine
  /** Yalnızca Ahenk Cep */
  style: TtsStyle
  /** 0.5–2.0 */
  speed: number
  /** Ahenk Cep kalite/hız: 16 (en iyi), 8 (hızlı), 4 (çok hızlı) */
  steps: 4 | 8 | 16
  /** CPU iş parçacığı sınırı */
  threads: number
  /** Sohbette tamamlanan asistan yanıtlarını otomatik sesli oku */
  autoRead: boolean
}

export interface TtsHealth {
  python: string
  torch?: string
  cuda?: boolean
  threads?: number
  engines: Record<string, { available: boolean; version?: string | null; error?: string }>
  loaded: string[]
}

export interface TtsResult {
  path: string
  engine: TtsEngine
  style: TtsStyle | null
  sampleRate: number
  durationSec: number
  elapsedSec: number
  rtf: number | null
}

export interface VoiceStatus {
  installed: boolean
  runtimeDir: string
  running: boolean
  installing: boolean
  health: TtsHealth | null
  error?: string
  attribution: string
}

// ---------- Görsel üretimi (Aşama 10.2) ----------
export interface ImageSettings {
  /** Ajanın `generate_image` aracını kullanabilmesi */
  enabled: boolean
  width: number
  height: number
  /** Z-Image Turbo: 8 önerilir */
  steps: number
  /** Üretimden önce bellekteki yerel LLM'i boşalt (VRAM yetersizse) */
  autoUnloadLlm: boolean
}

export interface ImageRequest {
  prompt: string
  width?: number
  height?: number
  steps?: number
  seed?: number
}

export interface ImageResult {
  width: number
  height: number
  steps: number
  seed: number
  elapsedSec: number
  model: string
}

export interface ImageStatus {
  appInstalled: boolean
  modelsInstalled: boolean
  runtimeDir: string
  running: boolean
  installing: boolean
  /** İndirme boyutu ve lisans bilgisi */
  downloadGB: number
  license: string
}
