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
import { currentLang, mt } from '../orchestrator/i18n'

const PROVIDER_FAILURE = /(HTTP\s*(5\d\d|429|404|408)|ECONNREFUSED|ECONNRESET|ETIMEDOUT|fetch failed|ulaşılamadı|could not be reached|zaman aşımı|timeout|timed out|socket hang up|model ['"]?[^'"]*['"]? not found|model bulunamadı|overloaded|rate limit|service unavailable|bad gateway)/i

/** Görev hatası mı sağlayıcı hatası mı? (yalnızca sağlayıcı hatasında yedek düşünülür) */
export function isProviderFailure(message: string): boolean {
  return PROVIDER_FAILURE.test(message)
}

/** OpenRouter ücretsiz model GÜNLÜK kotası (hesap bazlı: tüm :free modeller aynı kotayı paylaşır) */
const DAILY_QUOTA = /free-models-per-day|openrouter_free_tier_daily|free.models?.per.day/i

export interface DailyQuotaInfo {
  /** Kota sıfırlanma zamanı (epoch ms) */
  resetAt: number
}

/** Hata metni günlük ücretsiz kota tükenmesi mi? Sıfırlanma zamanı X-RateLimit-Reset'ten (yoksa sonraki UTC gece yarısı) alınır. */
export function parseDailyQuota(message: string, now = Date.now()): DailyQuotaInfo | null {
  if (!DAILY_QUOTA.test(message)) return null
  const m = /X-RateLimit-Reset"?\s*[:=]\s*"?(\d{9,16})/i.exec(message)
  let resetAt = m ? Number(m[1]) : NaN
  if (Number.isFinite(resetAt) && resetAt < 1e11) resetAt *= 1000 // saniye → ms
  if (!Number.isFinite(resetAt) || resetAt <= now) {
    const d = new Date(now)
    resetAt = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1)
  }
  return { resetAt }
}

/** Kullanıcıya gösterilen sıfırlanma zamanı: Türkiye saati (UTC+3), bilgisayarın saat diliminden bağımsız */
export function formatResetTime(resetAt: number): string {
  const date = new Date(resetAt).toLocaleString(currentLang() === 'en' ? 'en-GB' : 'tr-TR', { dateStyle: 'short', timeStyle: 'short', timeZone: 'Europe/Istanbul' })
  return mt('mm1.fb.resetTime', { date })
}

export type FallbackResult = { action: 'switch'; to: CandidateScore; reason: string } | { action: 'stop'; reason: string; options: string[] }

export interface FallbackOptions {
  tried: ModelRef[]
  isAvailable?: (r: ModelRef) => boolean
  /**
   * Başarısız model sağlayıcı hesabının politikası nedeniyle engellendi (Aşama 10.7). Bu durumda ücretsizden ücretliye,
   * YALNIZCA tanımlı bir bütçe varsa ve adayın bilinen tahmini maliyeti bu bütçeyi aşmıyorsa onaysız geçilir.
   */
  accountBlocked?: boolean
}

export function pickFallback(d: RoutingDecision, failed: ModelRef, opts: FallbackOptions = { tried: [] }): FallbackResult {
  if (d.source !== 'automatic') {
    return {
      action: 'stop',
      reason: mt('mm1.fb.fixedNoReply', { kind: mt(d.source === 'pinned' ? 'mm1.fb.kindPinned' : 'mm1.fb.kindManual'), model: `${failed.providerId}/${failed.modelId}` }),
      options: [mt('mm1.fb.optRetry'), mt('mm1.fb.optUnpin')]
    }
  }
  const prev = d.candidates.find((c) => sameRef(c.ref, failed))
  const prevCost = prev?.estimatedCostUsd ?? null
  const prevFree = prevCost === 0
  const options: string[] = []
  // Hesap engelinde bütçe içi ücretli yedek: bütçe tanımlı ve maliyet bilinmeli
  const budget = opts.accountBlocked && d.budget.limitUsd !== null ? d.budget.limitUsd : null
  const withinBudget = (c: CandidateScore): boolean => budget !== null && c.estimatedCostUsd !== null && c.estimatedCostUsd <= budget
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
      options.push(mt('mm1.fb.optLocalToCloud', { label }))
      continue
    }
    if (prevFree && c.estimatedCostUsd !== 0 && withinBudget(c)) {
      return {
        action: 'switch',
        to: c,
        reason: mt('mm1.fb.accountBlockedSwitch', { failed: `${failed.providerId}/${failed.modelId}`, label: c.label, cost: `$${c.estimatedCostUsd!.toFixed(4)}`, budget: `$${budget!.toFixed(4)}` })
      }
    }
    if (prevFree && c.estimatedCostUsd !== 0) {
      options.push(mt('mm1.fb.optPaid', { label }))
      continue
    }
    if (c.estimatedCostUsd === null && !prevFree && prevCost !== null) {
      options.push(mt('mm1.fb.optCostUnknown', { label }))
      continue
    }
    if (c.estimatedCostUsd !== null && prevCost !== null && c.estimatedCostUsd > prevCost) {
      options.push(mt('mm1.fb.optPricier', { label, cost: `$${c.estimatedCostUsd.toFixed(4)}`, prev: `$${prevCost.toFixed(4)}` }))
      continue
    }
    if (prevCost === null && c.estimatedCostUsd !== 0) {
      options.push(mt('mm1.fb.optNotComparable', { label }))
      continue
    }
    return { action: 'switch', to: c, reason: mt('mm1.fb.switched', { failed: `${failed.providerId}/${failed.modelId}`, label: c.label }) }
  }
  return {
    action: 'stop',
    reason: mt('mm1.fb.stopped', { failed: `${failed.providerId}/${failed.modelId}` }),
    options: options.length ? options : [mt('mm1.fb.optRetry')]
  }
}
