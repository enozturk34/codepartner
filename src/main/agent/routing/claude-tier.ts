// Intelligent modda Claude model kademesi (1.0.5): kullanıcının seçtiği Claude modeli ÜST SINIRDIR; iş daha basitse daha
// küçük ve ucuz bir kademe kullanılır (abonelikte kota, API'de ücret tasarrufu). Kademeler (küçükten büyüğe):
// haiku < sonnet < opus < fable. Asla seçilenden büyüğüne çıkılmaz. Manual modda bu modül kullanılmaz (seçilen model aynen).
import type { Complexity } from '@shared/orchestrator-types'

export type ClaudeFamily = 'haiku' | 'sonnet' | 'opus' | 'fable'
const RANK: Record<ClaudeFamily, number> = { haiku: 1, sonnet: 2, opus: 3, fable: 4 }
const LABEL: Record<ClaudeFamily, string> = { haiku: 'Haiku', sonnet: 'Sonnet', opus: 'Opus', fable: 'Fable' }
const COMPLEXITY_LABEL: Record<Complexity, string> = { simple: 'basit', moderate: 'orta', complex: 'karmaşık' }

/** Takma ad (opus) ya da tam ad (claude-opus-5-5) → aile; 'default' / bilinmeyen → null */
export function claudeFamily(model: string | null | undefined): ClaudeFamily | null {
  const m = (model ?? '').toLowerCase()
  for (const f of ['haiku', 'sonnet', 'opus', 'fable'] as const) if (m === f || m.includes(`-${f}`) || m.startsWith(`${f}-`)) return f
  return null
}

/** Seçilen modelin kademesi; 'default' (CLI varsayılanı) ya da bilinmeyen ad Opus kademesi sayılır */
function capOf(selected: string | null | undefined): ClaudeFamily {
  return claudeFamily(selected) ?? 'opus'
}

export interface ClaudeTierChoice {
  /** CLI'a verilecek --model değeri (seçilen kademe aynıysa kullanıcının seçtiği ad korunur) */
  model: string
  family: ClaudeFamily
  /** Seçilen modelden daha küçük bir kademeye inildi mi */
  downshifted: boolean
  reason: string
}

/** İşin karmaşıklığına göre kademe: basit → Haiku, orta → Sonnet, karmaşık → seçilen model (üst sınır aşılmaz) */
export function claudeTierFor(complexity: Complexity, selected: string | null | undefined): ClaudeTierChoice {
  const cap = capOf(selected)
  const want: ClaudeFamily = complexity === 'simple' ? 'haiku' : complexity === 'moderate' ? 'sonnet' : cap
  const family = RANK[want] <= RANK[cap] ? want : cap
  const downshifted = family !== cap
  const model = downshifted ? family : selected && selected !== 'default' ? selected : family
  return {
    model,
    family,
    downshifted,
    reason: downshifted
      ? `İş ${COMPLEXITY_LABEL[complexity]} olduğu için Claude ${LABEL[family]} kullanıldı (seçilen ${LABEL[cap]} üst sınır; daha az kota/ücret).`
      : `İş ${COMPLEXITY_LABEL[complexity]}: seçilen Claude ${LABEL[cap]} kullanıldı.`
  }
}

/** Planlama/analiz çağrısı (araçsız, JSON plan): en fazla Sonnet yeterli; seçilen daha küçükse o */
export function claudePlannerModel(selected: string | null | undefined): string {
  const cap = capOf(selected)
  return RANK[cap] <= RANK.sonnet ? (selected && selected !== 'default' ? selected : cap) : 'sonnet'
}
