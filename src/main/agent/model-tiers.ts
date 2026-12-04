// Model yetkinlik seviyeleri ve görev uygunluğu (yönlendirici/öneri çubuğu için).
// Tablolar yapılandırılabilir: aşağıdaki sabitleri düzenleyin ya da routeModel'e `tiers` verin.
// Seviye: basit (küçük/hafif) < orta < ileri. Görev kategorisi + karmaşıklık → gereken en düşük seviye.
import type { ModelInfo, TaskCategory } from '@shared/types'

export type CapTier = 'basit' | 'orta' | 'ileri'
export type Complexity = 'simple' | 'moderate' | 'complex'

export const CAP_TIER_RANK: Record<CapTier, number> = { basit: 1, orta: 2, ileri: 3 }
export const CAP_TIER_LABEL: Record<CapTier, string> = { basit: 'Basit', orta: 'Orta', ileri: 'İleri' }

export interface TierRule {
  /** Küçük harfli `${id} ${displayName}` üzerinde aranır; ilk eşleşen kural geçerlidir */
  pattern: RegExp
  tier: CapTier
  /** Bu modelin uygun OLMADIĞI kategoriler (ör. kod uzmanı model araştırma/doküman işinde zayıf) */
  unsuitable?: TaskCategory[]
}

/** Sıra önemlidir: özel/küçük varyantlar (mini, nano, lite…) genel aile kurallarından ÖNCE gelir */
export const MODEL_TIER_RULES: TierRule[] = [
  { pattern: /nano|flash-lite|-lite\b|tiny|\bsmall\b|phi-?[234]|\b(0\.5|1|1\.5|2|3|4|7|8|9)b\b/, tier: 'basit' },
  { pattern: /haiku|mini\b|gpt-oss-20b|flash|devstral|\b(12|13|14|20|22|24|27|30|32)b\b|llama.*70b|qwen.*72b|mistral-(small|medium)/, tier: 'orta' },
  { pattern: /coder.*(480|235)b|(480|235)b.*coder/, tier: 'ileri' },
  { pattern: /opus|sonnet|gpt-5|gpt-4\.1|gpt-4o|gpt-oss-120b|\bo[134]\b|gemini.*pro|deepseek-(r1|v3|chat|reasoner)|kimi-k2|glm-4\.[5-9]|mistral-large|llama.*(405b|maverick)|qwen3?-max|grok-[34]/, tier: 'ileri' },
  { pattern: /coder/, tier: 'orta', unsuitable: ['research', 'docs'] }
]

/** Kategori × karmaşıklık → gereken en düşük seviye */
export const MIN_TIER_TABLE: Record<TaskCategory, Record<Complexity, CapTier>> = {
  architecture: { simple: 'orta', moderate: 'ileri', complex: 'ileri' },
  codegen: { simple: 'basit', moderate: 'orta', complex: 'ileri' },
  bugfix: { simple: 'basit', moderate: 'orta', complex: 'ileri' },
  refactor: { simple: 'basit', moderate: 'orta', complex: 'ileri' },
  review: { simple: 'basit', moderate: 'orta', complex: 'ileri' },
  testing: { simple: 'basit', moderate: 'orta', complex: 'ileri' },
  research: { simple: 'basit', moderate: 'orta', complex: 'ileri' },
  docs: { simple: 'basit', moderate: 'basit', complex: 'orta' },
  browser: { simple: 'basit', moderate: 'orta', complex: 'ileri' },
  computer: { simple: 'basit', moderate: 'orta', complex: 'ileri' }
}

/** Fiyat (USD / 1M çıkış tokenı) eşikleri: model adı tanınmadığında yedek sezgi */
export const PRICE_TIER_THRESHOLDS = { advancedMin: 5, midMin: 0.8 }

const COMPLEX_RE = /karmaşık|kapsamlı|zor\b|sıfırdan|baştan yaz|mimari|tüm proje|tüm kod|kod tabanı|complex|architecture|migrat|from scratch|multi-?file|büyük ölçek/i

/** Görev metninden ve boyutundan karmaşıklık çıkarımı (sezgisel) */
export function inferComplexity(category: TaskCategory | null, task: string, estimatedTokens = 0): Complexity {
  const t = task.trim()
  if (COMPLEX_RE.test(t) || t.length > 1500) return 'complex'
  if (t.length > 400 || estimatedTokens > 20_000 || category === 'architecture' || category === 'refactor' || category === 'review') return 'moderate'
  return 'simple'
}

/** Modelin yetkinlik seviyesi; bilinmiyorsa null (yalnızca basit işlerde uygun sayılır) */
export function tierOf(info: ModelInfo, rules: TierRule[] = MODEL_TIER_RULES): { tier: CapTier | null; rule: TierRule | null } {
  const hay = `${info.id} ${info.displayName}`.toLowerCase()
  let tier: CapTier | null = null
  let rule: TierRule | null = null
  const hit = rules.find((r) => r.pattern.test(hay))
  if (hit) {
    tier = hit.tier
    rule = hit
  } else {
    const ps = /(\d+(?:\.\d+)?)\s*b\b/i.exec(info.parameterSize ?? '')
    if (ps) {
      const b = Number(ps[1])
      tier = b <= 9 ? 'basit' : b <= 40 ? 'orta' : 'ileri'
    } else if (info.pricing && !info.pricingVariable && !info.free && info.pricing.completion > 0) {
      const perM = info.pricing.completion * 1e6
      tier = perM >= PRICE_TIER_THRESHOLDS.advancedMin ? 'ileri' : perM >= PRICE_TIER_THRESHOLDS.midMin ? 'orta' : 'basit'
    }
  }
  // Çok küçük bağlam penceresi yetkinliği sınırlar
  const ctx = info.capabilities.contextLength
  if (tier && ctx && ctx < 8000) tier = 'basit'
  else if (tier === 'ileri' && ctx && ctx < 32_000) tier = 'orta'
  return { tier, rule }
}

/** Model bu kategori/karmaşıklık için yeterli mi? Neden yetersizse metin döner. */
export function tierShortfall(info: ModelInfo, category: TaskCategory | null, complexity: Complexity, rules?: TierRule[]): string | null {
  const { tier, rule } = tierOf(info, rules)
  if (category && rule?.unsuitable?.includes(category)) return 'Bu görev kategorisine uygun değil'
  const need = MIN_TIER_TABLE[category ?? 'codegen'][complexity]
  const have = tier ?? 'basit'
  if (CAP_TIER_RANK[have] < CAP_TIER_RANK[need]) return `Yetkinlik yetersiz (${CAP_TIER_LABEL[have]} < gereken ${CAP_TIER_LABEL[need]})`
  return null
}

export function tierRank(info: ModelInfo, rules?: TierRule[]): number {
  return CAP_TIER_RANK[tierOf(info, rules).tier ?? 'basit']
}
