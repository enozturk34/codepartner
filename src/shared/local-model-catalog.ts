// Yerel model önerileri: ayarlardaki model yöneticisinde tek tıkla indirilebilen Ollama modelleri.
// Boyutlar Ollama kayıt deposundaki manifest katman toplamlarıdır (registry.ollama.ai, 2026-12).

export type LocalModelUse = 'general' | 'vision' | 'code' | 'reasoning'

export interface LocalModelEntry {
  name: string
  /** İndirme boyutu (GB, 10^9 bayt) */
  sizeGB: number
  uses: LocalModelUse[]
}

export const LOCAL_MODEL_CATALOG: readonly LocalModelEntry[] = [
  { name: 'qwen3:4b', sizeGB: 2.5, uses: ['general', 'reasoning'] },
  { name: 'gemma4:e2b', sizeGB: 4.59, uses: ['general', 'vision'] },
  { name: 'qwen2.5-coder:7b', sizeGB: 4.68, uses: ['code'] },
  { name: 'qwen3:8b', sizeGB: 5.23, uses: ['general', 'reasoning'] },
  { name: 'gemma4:e4b', sizeGB: 6.58, uses: ['general', 'vision'] },
  { name: 'gemma4:12b', sizeGB: 8.02, uses: ['general', 'vision', 'reasoning'] },
  { name: 'qwen2.5-coder:14b', sizeGB: 8.99, uses: ['code'] },
  { name: 'qwen3:14b', sizeGB: 9.28, uses: ['general', 'reasoning'] },
  { name: 'gpt-oss:20b', sizeGB: 13.79, uses: ['general', 'reasoning'] }
]

/**
 * Donanıma uygunluk (anlık boş VRAM'e değil, kartın toplam belleğine göre):
 * - gpu: ekran kartına tamamen sığar (≥ reserveMB pay kalır)
 * - partial: karta sığmaz; bir kısmı CPU/RAM'de çalışır (yavaş)
 * - cpu: NVIDIA GPU yok; CPU + RAM ile çalışır
 */
export type LocalModelFit = 'gpu' | 'partial' | 'cpu'

/** Gereken VRAM (MB): dosya boyutu + bağlam/KV için %20 pay (gpu.ts estimateModelVramMB ile aynı) */
export const modelNeedMB = (sizeGB: number): number => ((sizeGB * 1e9) / 1048576) * 1.2

export function localModelFit(sizeGB: number, totalVramMB: number | null, reserveMB = 800): LocalModelFit {
  if (!totalVramMB) return 'cpu'
  return modelNeedMB(sizeGB) + reserveMB <= totalVramMB ? 'gpu' : 'partial'
}
