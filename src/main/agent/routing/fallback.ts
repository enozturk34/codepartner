// Sağlayıcı yedeği (Aşama 10.5). Sağlayıcı hatasında yalnızca şu koşulların HEPSİNİ sağlayan bir adaya geçilir:
// - seçim otomatik (sabit/manuel model asla otomatik değiştirilmez; kullanıcıya bildirilir)
// - yerel model başarısızsa yedek de yerel (yerel tercih varken buluta geçilmez)
// - ücretsiz model başarısızsa yedek de ücretsiz (ücretsiz tercih varken ücretli modele geçilmez)
// - yedek, başarısız modelden daha pahalı değil (izinsiz daha pahalı modele geçilmez)
// - yedek zorunlu yetenekleri ve bağlamı karşılıyor (içerik kırpılmaz; tool calling olmayan modelle sahte araç çağrısı yapılmaz)
// - yedek onay gerektirmiyor (başka bulut sağlayıcısına geçiş yok)
// Uygun yedek yoksa işlem durur ve kullanıcıya seçenekler sunulur.
import type { ModelRef } from '@shared/types'
import type { CandidateScore, RoutingDecision } from '@shared/routing-types'
import { sameRef } from './select'

const PROVIDER_FAILURE = /(HTTP\s*(5\d\d|429|404|408)|ECONNREFUSED|ECONNRESET|ETIMEDOUT|fetch failed|ulaşılamadı|zaman aşımı|timeout|timed out|socket hang up|model ['"]?[^'"]*['"]? not found|model bulunamadı|overloaded|rate limit|service unavailable|bad gateway)/i

/** Görev hatası mı sağlayıcı hatası mı? (yalnızca sağlayıcı hatasında yedek düşünülür) */
export function isProviderFailure(message: string): boolean {
  return PROVIDER_FAILURE.test(message)
}

export type FallbackResult = { action: 'switch'; to: CandidateScore; reason: string } | { action: 'stop'; reason: string; options: string[] }

export function pickFallback(d: RoutingDecision, failed: ModelRef, opts: { tried: ModelRef[]; isAvailable?: (r: ModelRef) => boolean } = { tried: [] }): FallbackResult {
  if (d.source !== 'automatic') {
    return {
      action: 'stop',
      reason: `${d.source === 'pinned' ? 'Sabitlenen' : 'Elle seçilen'} model (${failed.providerId}/${failed.modelId}) yanıt vermedi; otomatik olarak değiştirilmedi.`,
      options: ['Sağlayıcıyı kontrol edip görevi yeniden deneyin', 'Ayarlar → Model Yönlendirici\'den sabitlemeyi kaldırın veya başka model seçin']
    }
  }
  const prev = d.candidates.find((c) => sameRef(c.ref, failed))
  const prevCost = prev?.estimatedCostUsd ?? null
  const prevFree = prevCost === 0
  const options: string[] = []
  for (const c of d.candidates) {
    if (sameRef(c.ref, failed) || opts.tried.some((t) => sameRef(t, c.ref))) continue
    if (c.excluded) continue
    if (opts.isAvailable && !opts.isAvailable(c.ref)) continue
    const label = `${c.label} (${c.providerName})`
    if (c.needsConsent) {
      options.push(`${label} — ${c.needsConsent}`)
      continue
    }
    if (prev?.locality === 'local' && c.locality !== 'local') {
      options.push(`${label} — bulutta; yerelden buluta yalnızca onayınızla geçilir`)
      continue
    }
    if (prevFree && c.estimatedCostUsd !== 0) {
      options.push(`${label} — ücretli; ücretsiz modelden ücretliye yalnızca onayınızla geçilir`)
      continue
    }
    if (c.estimatedCostUsd === null && !prevFree && prevCost !== null) {
      options.push(`${label} — maliyeti bilinmiyor; onayınız gerekir`)
      continue
    }
    if (c.estimatedCostUsd !== null && prevCost !== null && c.estimatedCostUsd > prevCost) {
      options.push(`${label} — daha pahalı (~$${c.estimatedCostUsd.toFixed(4)} > $${prevCost.toFixed(4)}); onayınız gerekir`)
      continue
    }
    if (prevCost === null && c.estimatedCostUsd !== 0) {
      options.push(`${label} — önceki modelin maliyeti bilinmediğinden karşılaştırılamıyor; onayınız gerekir`)
      continue
    }
    return { action: 'switch', to: c, reason: `Sağlayıcı hatası: ${failed.providerId}/${failed.modelId} yerine aynı gizlilik sınıfında, daha pahalı olmayan ${c.label} kullanıldı.` }
  }
  return {
    action: 'stop',
    reason: `Sağlayıcı hatası: ${failed.providerId}/${failed.modelId} yanıt vermedi ve kurallara uyan (aynı gizlilik sınıfı, daha pahalı olmayan, yetenekleri karşılayan) bir yedek model yok.`,
    options: options.length ? options : ['Sağlayıcıyı kontrol edip görevi yeniden deneyin']
  }
}
