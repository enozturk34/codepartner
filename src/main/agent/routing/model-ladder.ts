// 1.0.13: Claude dışındaki modeller için Intelligent mod kademe merdiveni.
// Seçilen model ÜST SINIRDIR. Basit işler için yalnızca şu kurallara uyan daha küçük modellere inilir:
//   - aynı yerellik (yerelden buluta geçilmez) ve bulutta aynı sağlayıcı (veri başka bir sağlayıcıya gitmez)
//   - seçilen ücretsizse yalnızca ücretsiz modeller; ücretliyse yalnızca fiyatı bilinen ve DAHA UCUZ modeller
//   - kullanılabilir, çalıştırılabilir, araç çağrısını destekleyen (bilinmiyorsa kabul) ve bağlamı yeterli modeller
// Kalite seviyesi yetenek kaydındaki kademeden gelir (hafif < standart < güçlü < en üst); seviye ↔ Claude kademesi:
// hafif = Haiku, standart = Sonnet, güçlü = Opus, en üst = Fable. Böylece aynı karar mantığı (claudeTierFor) kullanılır.
import type { ModelRef } from '@shared/types'
import type { ClaudeFamily, QualityTier, RegistryEntry, TierMeta } from '@shared/routing-types'
import type { Complexity } from '@shared/orchestrator-types'
import { claudeTierFor, type TierHints } from './claude-tier'
import { mt } from '../orchestrator/i18n'

const RANK: Record<QualityTier, number> = { light: 1, standard: 2, strong: 3, frontier: 4 }
const FAMILY_BY_RANK: ClaudeFamily[] = ['haiku', 'sonnet', 'opus', 'fable']
const MIN_CONTEXT = 32_000

export interface LadderStep {
  ref: ModelRef
  label: string
  rank: number
  /** Çıkış fiyatı (USD / 1M token); ücretsiz/yerel 0; bilinmiyorsa null */
  priceOut: number | null
}

export interface ModelLadder {
  /** Seçilen model (üst sınır) */
  cap: LadderStep
  /** Seçilenden küçük basamaklar, küçükten büyüğe (her seviyede en uygun tek model) */
  below: LadderStep[]
}

const same = (a: ModelRef, b: ModelRef): boolean => a.providerId === b.providerId && a.modelId === b.modelId
const step = (e: RegistryEntry): LadderStep => ({ ref: e.ref, label: e.displayName, rank: RANK[e.tier!], priceOut: e.free ? 0 : (e.pricePerMTok?.output ?? null) })

/** Seçilen model için merdiven; seçilenin seviyesi bilinmiyorsa ya da daha küçük uygun model yoksa below boş */
export function buildLadder(entries: RegistryEntry[], selected: ModelRef): ModelLadder | null {
  const sel = entries.find((e) => e.kind === 'llm' && same(e.ref, selected))
  if (!sel || !sel.tier) return null
  const cap = step(sel)
  const selPrice = cap.priceOut
  const ok = (e: RegistryEntry): boolean => {
    if (e.kind !== 'llm' || same(e.ref, selected) || !e.available || !e.executable || !e.tier) return false
    if (RANK[e.tier] >= cap.rank) return false
    if (e.capabilities.tool_calling?.value === 'no') return false
    if (e.contextLength !== null && e.contextLength < MIN_CONTEXT) return false
    if (e.locality !== sel.locality) return false
    if (sel.locality === 'cloud' && e.ref.providerId !== sel.ref.providerId) return false
    if (sel.free) return e.free
    if (e.free) return true
    const p = e.pricePerMTok?.output
    return p !== undefined && selPrice !== null && p < selPrice
  }
  const byRank = new Map<number, RegistryEntry[]>()
  for (const e of entries.filter(ok)) byRank.set(RANK[e.tier!], [...(byRank.get(RANK[e.tier!]) ?? []), e])
  const below: LadderStep[] = []
  for (const r of [...byRank.keys()].sort((a, b) => a - b)) {
    // Aynı aileden olan önce (ör. glm-5.3 → glm-4.5-air), sonra ucuz olan, sonra bağlamı büyük olan
    const best = byRank.get(r)!.sort((a, b) => {
      const fa = sel.family && a.family === sel.family ? 0 : 1
      const fb = sel.family && b.family === sel.family ? 0 : 1
      if (fa !== fb) return fa - fb
      const pa = a.free ? 0 : (a.pricePerMTok?.output ?? Infinity)
      const pb = b.free ? 0 : (b.pricePerMTok?.output ?? Infinity)
      if (pa !== pb) return pa - pb
      return (b.contextLength ?? 0) - (a.contextLength ?? 0)
    })[0]!
    below.push(step(best))
  }
  return { cap, below }
}

/** İstenen seviyeye en yakın basamak: tam yoksa bir üstteki (kalite düşmez); hiçbiri yoksa seçilen model */
function pick(l: ModelLadder, rank: number): LadderStep {
  if (rank >= l.cap.rank) return l.cap
  return l.below.find((s) => s.rank >= rank) ?? l.cap
}

export interface LadderChoice {
  step: LadderStep
  downshifted: boolean
  meta: TierMeta
}

/** İşe göre basamak (karar mantığı claudeTierFor ile aynı; seçilen model üst sınır) */
export function ladderTierFor(complexity: Complexity, l: ModelLadder, hints: TierHints): LadderChoice {
  const capFamily = FAMILY_BY_RANK[l.cap.rank - 1]!
  const c = claudeTierFor(complexity, capFamily, hints)
  const s = pick(l, FAMILY_BY_RANK.indexOf(c.family) + 1)
  const downshifted = !same(s.ref, l.cap.ref)
  const reason = downshifted ? mt('mm1.tier.downshiftedModel', { why: c.why, model: s.label, cap: l.cap.label }) : mt('mm1.tier.keptModel', { why: c.why, cap: l.cap.label })
  return {
    step: s,
    downshifted,
    meta: { category: c.category, family: FAMILY_BY_RANK[s.rank - 1]!, cap: capFamily, downshifted, reason, label: s.label, capLabel: l.cap.label }
  }
}

/** Başarısız iş için bir üst basamak (seçilen model üst sınır); zaten seçilendeyse null */
export function ladderEscalate(l: ModelLadder, current: ModelRef): LadderStep | null {
  if (same(current, l.cap.ref)) return null
  const cur = l.below.find((s) => same(s.ref, current))
  if (!cur) return l.cap
  return l.below.find((s) => s.rank > cur.rank) ?? l.cap
}

/** Sınıflandırma çağrısı için en küçük basamak (seçilenle aynı sağlayıcı/yerellik; yoksa null) */
export function ladderSmallest(l: ModelLadder): LadderStep | null {
  return l.below[0] ?? null
}
