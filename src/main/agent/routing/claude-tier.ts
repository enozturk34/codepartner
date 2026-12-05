// Intelligent modda Claude model kademesi (1.0.5): kullanıcının seçtiği Claude modeli ÜST SINIRDIR; iş daha basitse daha
// küçük ve ucuz bir kademe kullanılır (abonelikte kota, API'de ücret tasarrufu). Kademeler (küçükten büyüğe):
// haiku < sonnet < opus < fable. Asla seçilenden büyüğüne çıkılmaz. Manual modda bu modül kullanılmaz (seçilen model aynen).
import type { Complexity } from '@shared/orchestrator-types'
import type { MessageKey } from '@shared/i18n'
import { mt } from '../orchestrator/i18n'

export type ClaudeFamily = 'haiku' | 'sonnet' | 'opus' | 'fable'
const RANK: Record<ClaudeFamily, number> = { haiku: 1, sonnet: 2, opus: 3, fable: 4 }
const LABEL: Record<ClaudeFamily, string> = { haiku: 'Haiku', sonnet: 'Sonnet', opus: 'Opus', fable: 'Fable' }
const COMPLEXITY_LABEL: Record<Complexity, MessageKey> = { simple: 'mm1.tier.simple', moderate: 'mm1.tier.moderate', complex: 'mm1.tier.complex' }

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

// 1.0.7: kısa bir istek ("taksi sitesi yap") karmaşıklık tahmininde "basit" çıkıp Haiku'ya düşüyordu. Artık:
// kalite gerektiren işler (site, arayüz, tasarım, oyun, uygulama…) ve "beğenmedim, daha iyisini yap" istekleri seçilen
// modelle; kod/üretim işleri en az Sonnet ile; Haiku yalnızca soru, özet, arama gibi işlerde.
// Türkçe (İ→i, I→ı) ve İngilizce (LANDING→landing) küçük harf birlikte denenir
const lower = (s: string): string => `${s.toLocaleLowerCase('tr')}\n${s.toLowerCase()}`

/** Görsel/ürün kalitesi sonucu belirleyen işler */
export function qualitySensitive(text: string): boolean {
  return /(web ?sitesi|websitesi|\bsite|website|landing|açılış sayfa|ana ?sayfa|arayüz|\bui\b|\bux\b|tasarım|tasarla|design|görsel|animasyon|oyun|\bgame|uygulama|\bapp\b|dashboard|frontend|ön ?yüz|logo|portfolyo|portfolio|e-?ticaret|mağaza|three\.?js|\b3d\b|tailwind|\bcss\b)/.test(lower(text))
}

/** Bir şey üreten/değiştiren iş (yalnızca soru/özet değil) */
export function buildsSomething(text: string): boolean {
  return /(\byap\b|yapar mısın|oluştur|geliştir|kodla|\byaz\b|yazar mısın|hazırla|\bkur\b|\bekle\b|düzelt|uygula|refactor|implement|build|create|make|write|\bfix\b|\badd\b)/.test(lower(text))
}

/** Kullanıcı önceki sonuçtan memnun değil / daha iyisini istiyor */
export function wantsBetter(text: string): boolean {
  return /(beğenmed|begenmed|beğenmiyorum|daha iyi|daha güzel|daha düzgün|düzgün bir|dandik|kötü|berbat|olmamış|olmadı|baştan yap|yeniden yap|tekrar yap|çirkin|amatör|profesyonel|kalitesiz|özensiz|not good|better|ugly|redo)/.test(lower(text))
}

export interface TierHints {
  /** Görevin metni */
  text?: string
  /** Kullanıcının son mesajı (kalite ve memnuniyetsizlik sinyali) */
  userText?: string
  role?: string | null
}

/** İşin karmaşıklığına ve türüne göre kademe (seçilen model üst sınır, asla aşılmaz) */
export function claudeTierFor(complexity: Complexity, selected: string | null | undefined, hints: TierHints = {}): ClaudeTierChoice {
  const cap = capOf(selected)
  const text = `${hints.text ?? ''}\n${hints.userText ?? ''}`
  let want: ClaudeFamily = complexity === 'simple' ? 'haiku' : complexity === 'moderate' ? 'sonnet' : cap
  let why = mt('mm1.tier.whyComplexity', { complexity: mt(COMPLEXITY_LABEL[complexity]) })
  // Kalite sinyali yalnızca sonucu üreten işe uygulanır (doğrudan iş, kod, yaratıcı); araştırma/test/inceleme
  // görevleri isteğin tamamı "site" olsa da ucuz kademede kalır (kota/ücret)
  const producer = !hints.role || hints.role === 'code' || hints.role === 'creative' || hints.role === 'design'
  if (!producer) {
    // karmaşıklık kademesi aynen
  } else if (hints.userText && wantsBetter(hints.userText)) {
    want = cap
    why = mt('mm1.tier.whyBetter')
  } else if (qualitySensitive(text) || hints.role === 'design') {
    want = cap
    why = mt('mm1.tier.whyQuality')
  } else if (want === 'haiku' && (buildsSomething(text) || hints.role === 'code')) {
    want = 'sonnet'
    why = mt('mm1.tier.whyCode')
  }
  const family = RANK[want] <= RANK[cap] ? want : cap
  const downshifted = family !== cap
  const model = downshifted ? family : selected && selected !== 'default' ? selected : family
  return {
    model,
    family,
    downshifted,
    reason: downshifted ? mt('mm1.tier.downshifted', { why, family: LABEL[family], cap: LABEL[cap] }) : mt('mm1.tier.kept', { why, cap: LABEL[cap] })
  }
}

/** Planlama/analiz çağrısı (araçsız, JSON plan): en fazla Sonnet yeterli; seçilen daha küçükse o */
export function claudePlannerModel(selected: string | null | undefined): string {
  const cap = capOf(selected)
  return RANK[cap] <= RANK.sonnet ? (selected && selected !== 'default' ? selected : cap) : 'sonnet'
}
