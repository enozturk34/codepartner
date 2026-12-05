// Intelligent modda Claude model kademesi (1.0.5): kullanıcının seçtiği Claude modeli ÜST SINIRDIR; iş daha basitse daha
// küçük ve ucuz bir kademe kullanılır (abonelikte kota, API'de ücret tasarrufu). Kademeler (küçükten büyüğe):
// haiku < sonnet < opus < fable. Asla seçilenden büyüğüne çıkılmaz. Manual modda bu modül kullanılmaz (seçilen model aynen).
import type { Complexity } from '@shared/orchestrator-types'
import type { MessageKey } from '@shared/i18n'
import type { ClaudeFamily, ClaudeTierSettings, TierCategory, TierMeta } from '@shared/routing-types'
import { mt } from '../orchestrator/i18n'

export type { ClaudeFamily }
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

const byRank = (r: number): ClaudeFamily => (Object.keys(RANK) as ClaudeFamily[]).find((f) => RANK[f] === Math.max(1, Math.min(r, RANK.fable)))!

export interface ClaudeTierChoice {
  /** CLI'a verilecek --model değeri (seçilen kademe aynıysa kullanıcının seçtiği ad korunur) */
  model: string
  family: ClaudeFamily
  /** Seçilen modelden daha küçük bir kademeye inildi mi */
  downshifted: boolean
  reason: string
  /** İş türü (ayarlardaki alt sınır ve geri bildirimden öğrenme bu türe göre) */
  category: TierCategory
  cap: ClaudeFamily
  /** Seçimin gerekçesi (model adı olmadan; Claude dışı merdiven kendi cümlesini kurar) */
  why: string
}

/** Sohbette gösterilecek kayıt */
export function tierMeta(c: ClaudeTierChoice): TierMeta {
  return { category: c.category, family: c.family, cap: c.cap, downshifted: c.downshifted, reason: c.reason }
}

/** Haiku sınıflandırıcısının sonucu */
export interface TierClassification {
  category: TierCategory
  difficulty: 'simple' | 'moderate' | 'hard'
}

// 1.0.7: kısa bir istek ("taksi sitesi yap") karmaşıklık tahmininde "basit" çıkıp Haiku'ya düşüyordu. Artık:
// kalite gerektiren işler (site, arayüz, tasarım, oyun, uygulama…) ve "beğenmedim, daha iyisini yap" istekleri seçilen
// modelle; kod/üretim işleri en az Sonnet ile; Haiku yalnızca soru, özet, arama gibi işlerde.
// Türkçe (İ→i, I→ı) ve İngilizce (LANDING→landing) küçük harf birlikte denenir
const lower = (s: string): string => `${s.toLocaleLowerCase('tr')}\n${s.toLowerCase()}`

/** Görsel/ürün kalitesi sonucu belirleyen işler */
export function qualitySensitive(text: string): boolean {
  return /(web ?sitesi|websitesi|\bsite|website|landing|açılış sayfa|ana ?sayfa|arayüz|\bui\b|\bux\b|tasarım|tasarla|design|görsel|animasyon|oyun|\bgame|uygulama|\bapp\b|dashboard|frontend|ön ?yüz|logo|portfolyo|portfolio|e-?ticaret|mağaza|three\.?js|\b3d\b|tailwind|\bcss\b|\btema|theme|renk|\bfont|tipografi|typography|layout|yerleşim|responsive|mobil uyum|header|footer|navbar|\bhero|buton|button|kart tasarım|\bstil|styling|ikon|\bicon)/.test(lower(text))
}

/** Bir şey üreten/değiştiren iş (yalnızca soru/özet değil) */
export function buildsSomething(text: string): boolean {
  return /(\byap\b|yapar mısın|oluştur|geliştir|kodla|\byaz\b|yazar mısın|hazırla|\bkur\b|\bekle\b|düzelt|uygula|refactor|implement|build|create|make|write|\bfix\b|\badd\b)/.test(lower(text))
}

/** Kullanıcı önceki sonuçtan memnun değil / daha iyisini istiyor */
export function wantsBetter(text: string): boolean {
  return /(beğenmed|begenmed|beğenmiyorum|daha iyi|daha güzel|daha düzgün|düzgün bir|dandik|kötü|berbat|olmamış|olmadı|baştan yap|yeniden yap|tekrar yap|çirkin|amatör|profesyonel|kalitesiz|özensiz|not good|better|ugly|redo)/.test(lower(text))
}

/** Hata ayıklama / sorun inceleme: kısa yazılsa da basit iş değildir (en az Sonnet) */
export function debugging(text: string): boolean {
  return /(hata|çalışmıyor|çalışmadı|çalışmıyo|sorun|\bneden\b|\bniye\b|\bbug|error|exception|crash|çöktü|çöküyor|bozul|açılmıyor|görünmüyor|gelmiyor|yüklenmiyor|boş (sayfa|görün|geliyor|ekran)|sayfa boş|takılıyor|donuyor|debug|stack ?trace|analiz et|incele)/.test(lower(text))
}

/** Gerçekten zor işler: mimari, büyük yeniden yapılandırma, güvenlik, performans, eşzamanlılık → seçilen model */
export function hardWork(text: string): boolean {
  return /(mimari|architect|refactor|yeniden yapılandır|tüm proje|bütün proje|projenin tamamı|baştan sona|migration|güvenlik açığ|security|performans|optimiz|eşzamanl|concurren|race condition|bellek sızıntı|memory leak|deadlock)/.test(lower(text))
}

/** "Hâlâ olmadı / yine aynı hata": önceki kademe yetmedi */
export function stillBroken(text: string): boolean {
  return /(hala|hâlâ|hâla|\byine\b|gene|aynı (hata|sorun)|still|again|değişen bir şey yok|düzelmedi)/.test(lower(text))
}

/** Önceki işin devamı ("devam et", "tamam", "evet, yap"): kısa ve kendi başına bir iş tanımlamıyor */
export function followUp(text: string): boolean {
  const t = text.trim()
  return t.length <= 40 || /^(devam|sürdür|tamam|evet|olur|peki|hadi|başla|ok\b|okay|yes|continue|go on|proceed)/i.test(t)
}

export interface TierHints {
  /** Görevin metni */
  text?: string
  /** Kullanıcının son mesajı (kalite ve memnuniyetsizlik sinyali) */
  userText?: string
  role?: string | null
  /** Bu sohbette bir önceki Claude çalıştırmasının modeli (devam isteklerinde kademe düşmez) */
  previousModel?: string | null
  /** Önceki yanıtın kademesi (Claude dışı modellerde adından çıkarılamaz; yanıt kaydındaki seviye) */
  previousFamily?: ClaudeFamily | null
  /** Sohbetteki önceki kullanıcı mesajları (konu tasarımsa kısa devam istekleri de tasarım işi sayılır) */
  sessionText?: string
  /** Ayarlar: iş türü başına alt sınır ve öğrenilenler */
  settings?: Pick<ClaudeTierSettings, 'minTier' | 'learned' | 'learn'>
  /** Öğrenilen alt sınırlar için proje kimliği */
  projectId?: string | null
  /** Haiku sınıflandırıcısının sonucu (belirsiz durumlarda) */
  classified?: TierClassification | null
}

/** Sezgisel iş türü (sınıflandırıcı yoksa) */
export function tierCategory(hints: TierHints): TierCategory {
  const text = [hints.text ?? '', hints.userText ?? ''].join(' ')
  if (hints.role === 'design' || qualitySensitive(text) || (!hints.role && !!hints.sessionText && qualitySensitive(hints.sessionText) && followUp(hints.userText ?? text))) return 'design'
  if (hardWork(text)) return 'hard'
  if (debugging(text)) return 'debug'
  if (buildsSomething(text) || hints.role === 'code') return 'code'
  return 'question'
}

/** Sınıflandırıcı gerekli mi: güçlü bir sinyal yoksa ve seçilenden küçük bir kademeye inilecekse */
export function tierUncertain(c: { downshifted: boolean }, hints: TierHints): boolean {
  if (!c.downshifted) return false
  const u = hints.userText ?? hints.text ?? ''
  if (hints.role && hints.role !== 'code' && hints.role !== 'creative' && hints.role !== 'design') return false
  return !wantsBetter(u) && !stillBroken(u)
}

/** Planlayıcının görev başına yazdığı tür/zorluk → sınıflandırma (eksikse null: sezgi kullanılır) */
export function planClass(t: { tierCategory?: TierCategory | null; difficulty?: TierClassification['difficulty'] | null }): TierClassification | null {
  return t.tierCategory && t.difficulty ? { category: t.tierCategory, difficulty: t.difficulty } : null
}

/**
 * Başarısız iş için bir üst kademe (seçilen model üst sınır). Zaten üst sınırdaysa null.
 * `model`: CLI'a verilecek ad (üst sınıra ulaşıldıysa kullanıcının seçtiği ad korunur).
 */
export function escalateTier(current: string | null | undefined, selected: string | null | undefined): { model: string; family: ClaudeFamily } | null {
  const cap = capOf(selected)
  const fam = claudeFamily(current) ?? cap
  if (RANK[fam] >= RANK[cap]) return null
  const family = byRank(RANK[fam] + 1)
  return { family, model: family === cap && selected && selected !== 'default' ? selected : family }
}

/**
 * Alt ajan raporu işin yapılamadığını söylüyor mu (yalnızca üreten görevlerde; test/inceleme raporundaki "test başarısız"
 * bir bulgudur, modelin başarısızlığı değil)
 */
export function reportsFailure(output: string): boolean {
  return /(yapamadım|tamamlayamadım|tamamlanamadı|başaramadım|çözemedim|düzeltemedim|derleme (başarısız|hata verdi)|build failed|could not (complete|finish|fix)|unable to (complete|finish|fix)|i was unable|failed to (complete|implement|fix))/i.test(output)
}

/** Öğrenme anahtarı */
export const learnedKey = (projectId: string, category: TierCategory): string => `${projectId}:${category}`

/**
 * Geri bildirim: kullanıcı önceki yanıttan memnun değilse ("beğenmedim", "hâlâ olmadı") ve o yanıt seçilenden küçük bir
 * kademeyle üretildiyse, o projede o iş türü için alt sınır bir üst kademeye çıkar. Öğrenilecek bir şey yoksa null.
 */
export function learnFromFeedback(prev: TierMeta | undefined, userText: string, current: ClaudeFamily | undefined): ClaudeFamily | null {
  if (!prev || !prev.downshifted) return null
  if (!wantsBetter(userText) && !stillBroken(userText)) return null
  const next = byRank(Math.min(RANK[prev.family] + 1, RANK[prev.cap]))
  return current && RANK[current] >= RANK[next] ? null : next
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
  } else if (qualitySensitive(text) || hints.role === 'design' || (!hints.role && !!hints.sessionText && qualitySensitive(hints.sessionText) && followUp(hints.userText ?? text))) {
    want = cap
    why = mt('mm1.tier.whyQuality')
  } else if (hardWork(text)) {
    want = cap
    why = mt('mm1.tier.whyHard')
  } else if (want === 'haiku' && debugging(text)) {
    want = 'sonnet'
    why = mt('mm1.tier.whyDebug')
  } else if (want === 'haiku' && (buildsSomething(text) || hints.role === 'code')) {
    want = 'sonnet'
    why = mt('mm1.tier.whyCode')
  }
  // Devam isteği önceki kademenin altına inmez; "hâlâ olmadı" bir üst kademeye çıkar (üst sınır yine seçilen model)
  const prev = producer ? (claudeFamily(hints.previousModel) ?? hints.previousFamily ?? null) : null
  const userText = hints.userText ?? hints.text ?? ''
  if (prev && stillBroken(userText) && RANK[prev] + 1 > RANK[want]) {
    want = byRank(RANK[prev] + 1)
    why = mt('mm1.tier.whyStill')
  } else if (prev && followUp(userText) && RANK[prev] > RANK[want]) {
    want = prev
    why = mt('mm1.tier.whyFollowUp')
  }
  // Sınıflandırıcı (yalnızca yükseltir: sezgi işi küçümsediyse düzeltir; araştırma/test görevlerine uygulanmaz)
  const category = producer && hints.classified ? hints.classified.category : tierCategory(hints)
  if (producer && hints.classified) {
    const c = hints.classified
    const byClass: ClaudeFamily = c.category === 'design' || c.category === 'hard' || c.difficulty === 'hard' ? cap : c.difficulty === 'moderate' || c.category === 'debug' || c.category === 'code' ? 'sonnet' : 'haiku'
    if (RANK[byClass] > RANK[want]) {
      want = byClass
      why = mt('mm1.tier.whyClassified', { category: mt(`mm1.tier.cat.${category}` as MessageKey) })
    }
  }
  // Ayarlardaki alt sınır ve geri bildirimden öğrenilen alt sınır (seçilen model yine üst sınırdır)
  if (producer && hints.settings) {
    const min = hints.settings.minTier[category]
    if (min && min !== 'auto' && RANK[min] > RANK[want]) {
      want = min
      why = mt('mm1.tier.whyUserMin', { category: mt(`mm1.tier.cat.${category}` as MessageKey), family: LABEL[min] })
    }
    const learned = hints.settings.learn && hints.projectId ? hints.settings.learned[learnedKey(hints.projectId, category)] : undefined
    if (learned && RANK[learned] > RANK[want]) {
      want = learned
      why = mt('mm1.tier.whyLearned', { category: mt(`mm1.tier.cat.${category}` as MessageKey), family: LABEL[learned] })
    }
  }
  const family = RANK[want] <= RANK[cap] ? want : cap
  const downshifted = family !== cap
  const model = downshifted ? family : selected && selected !== 'default' ? selected : family
  return {
    model,
    family,
    downshifted,
    category,
    cap,
    why,
    reason: downshifted ? mt('mm1.tier.downshifted', { why, family: LABEL[family], cap: LABEL[cap] }) : mt('mm1.tier.kept', { why, cap: LABEL[cap] })
  }
}

/** Planlama/analiz çağrısı (araçsız, JSON plan): en fazla Sonnet yeterli; seçilen daha küçükse o */
export function claudePlannerModel(selected: string | null | undefined): string {
  const cap = capOf(selected)
  return RANK[cap] <= RANK.sonnet ? (selected && selected !== 'default' ? selected : cap) : 'sonnet'
}
