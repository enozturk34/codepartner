// Model kataloğu filtreleri: fiyat aralığı ve parametre boyutu.
// OpenRouter parametre sayısını vermez; boyut model kimliğinden/adından çıkarılır (ör. "llama-3.3-70b", "mixtral-8x22b", "gemma-4-26b-a4b").
import type { ModelInfo } from './types'

export type PriceBand = 'any' | 'free' | 'p1' | 'p5' | 'p15'
export type SizeBand = 'any' | 'xs' | 's' | 'm' | 'l' | 'xl'

/** Çıkış (completion) fiyatı üst sınırı, 1M token başına USD */
export const PRICE_BANDS: Array<{ id: PriceBand; max: number | null }> = [
  { id: 'any', max: null },
  { id: 'free', max: 0 },
  { id: 'p1', max: 1 },
  { id: 'p5', max: 5 },
  { id: 'p15', max: 15 }
]

/** Toplam parametre (milyar) aralıkları: [alt, üst) */
export const SIZE_BANDS: Array<{ id: SizeBand; min: number; max: number }> = [
  { id: 'any', min: 0, max: Infinity },
  { id: 'xs', min: 0, max: 10 },
  { id: 's', min: 10, max: 40 },
  { id: 'm', min: 40, max: 100 },
  { id: 'l', min: 100, max: 400 },
  { id: 'xl', min: 400, max: Infinity }
]

/**
 * Kimlik veya addan toplam parametre sayısı (milyar). Bilinmiyorsa null.
 * "8x22b" → 176; "a4b"/"a22b" gibi etkin parametre işaretleri yok sayılır; "1.5t" → 1500; "500m" → 0.5.
 */
export function paramBillions(m: Pick<ModelInfo, 'id' | 'displayName'>): number | null {
  const hay = `${m.id.split('/').pop() ?? m.id} ${m.displayName}`.toLowerCase()
  const moe = /(?:^|[^a-z0-9.])(\d+)x(\d+(?:\.\d+)?)b(?![a-z0-9])/.exec(hay)
  if (moe) return Number(moe[1]) * Number(moe[2])
  let best: number | null = null
  for (const mm of hay.matchAll(/(?:^|[^a-z0-9.])(\d+(?:\.\d+)?)([btm])(?![a-z0-9])/g)) {
    const n = Number(mm[1])
    const v = mm[2] === 't' ? n * 1000 : mm[2] === 'm' ? n / 1000 : n
    // "4o", "gpt-5" gibi sürüm numaraları birimsiz olduğundan yakalanmaz; en büyük değer toplam parametredir
    if (v > 0 && (best === null || v > best)) best = v
  }
  return best
}

export function inPriceBand(m: Pick<ModelInfo, 'free' | 'pricing' | 'pricingVariable'>, band: PriceBand): boolean {
  const b = PRICE_BANDS.find((x) => x.id === band)
  if (!b || b.max === null) return true
  if (b.max === 0) return !!m.free
  if (m.free) return true
  // 1.0.14: fiyatlar token başına (OpenRouter API); aralıklar 1M token başına. Önceden birim çevrilmediği için
  // her model her aralığa giriyordu. Küçük pay: 0.000001 * 1e6 kayan noktada 1'i biraz aşabilir.
  return !!m.pricing && !m.pricingVariable && m.pricing.completion >= 0 && m.pricing.completion * 1_000_000 <= b.max + 1e-9
}

export function inSizeBand(m: Pick<ModelInfo, 'id' | 'displayName'>, band: SizeBand): boolean {
  if (band === 'any') return true
  const b = SIZE_BANDS.find((x) => x.id === band)!
  const p = paramBillions(m)
  return p !== null && p >= b.min && p < b.max
}
