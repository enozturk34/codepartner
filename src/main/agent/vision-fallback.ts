// Görsel (vision) yeteneği ve fallback seçimi. Saf fonksiyonlar: runtime'dan bağımsız test edilebilir.
import type { ModelRef } from '@shared/types'

/** Yerel vision modeli yokken görseli açıklamak için kullanılan varsayılan OpenRouter ücretsiz vision modeli (ayarlanabilir sabit) */
export const DEFAULT_VISION_FALLBACK_MODEL: ModelRef = { providerId: 'openrouter', modelId: 'nvidia/nemotron-3.5-super-vl:free' }

/** Seçili model görsel girdi destekliyor mu? (yetenek metadata'sı; 'unknown' desteksiz sayılır) */
export function supportsVision(info: { capabilities: { vision: 'yes' | 'no' | 'unknown' } } | null | undefined): boolean {
  return info?.capabilities.vision === 'yes'
}

export type VisionDescriber =
  | { kind: 'local'; ref: ModelRef }
  | { kind: 'fallback'; ref: ModelRef }
  | { kind: 'none'; reason: string }

/**
 * Görseli kim açıklayacak: yerel vision modeli varsa o (fallback devreye girmez); yoksa OpenRouter ücretsiz vision modeli;
 * o da kullanılamıyorsa (anahtar yok / sağlayıcı kapalı) 'none' ve kullanıcıya gösterilecek neden.
 */
export function pickVisionDescriber(o: {
  local: ModelRef | null
  fallback?: ModelRef
  fallbackAvailable: boolean
  fallbackUnavailableReason?: string
}): VisionDescriber {
  if (o.local) return { kind: 'local', ref: o.local }
  const fb = o.fallback ?? DEFAULT_VISION_FALLBACK_MODEL
  if (o.fallbackAvailable) return { kind: 'fallback', ref: fb }
  return { kind: 'none', reason: o.fallbackUnavailableReason ?? 'Yerel görsel model yok ve OpenRouter görsel modeli kullanılamıyor.' }
}
