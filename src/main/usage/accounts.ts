// Hesap kullanımı (Aşama 9.7): sağlayıcı hesaplarının kullanım/kota bilgisi ve CodePartner'ın bu hesaplardan payı.
// - OpenRouter: GET /key (normal anahtarla; USD kredi). Hesap bakiyesi /credits yönetim anahtarı istediği için yok.
// - Claude aboneliği: kota, Claude Code'un kendi stream-json çıktısındaki `rate_limit_event` mesajından gözlenir
//   (OAuth token okunmaz, Anthropic'e ayrıca istek atılmaz). Yalnızca CodePartner abonelikle görev çalıştırdığında
//   güncellenir; son gözlem zamanıyla gösterilir.
import type { ClaudeRateLimit, UsageWindowTotals } from '@shared/types'
import type { Repos } from '../persistence/repositories'

export const CLAUDE_RATE_LIMIT_KEY = 'claude.rateLimit'
const HOUR = 3_600_000

const empty = (): UsageWindowTotals => ({ runs: 0, inputTokens: 0, outputTokens: 0, cachedTokens: 0, cacheWriteTokens: 0 })

/** CodePartner'ın Claude aboneliği üzerinden yaptığı çalıştırmalar (son 5 saat, son 7 gün, toplam) */
export function claudeSubscriptionUsage(repos: Repos, now = Date.now()): { lastFiveHours: UsageWindowTotals; lastSevenDays: UsageWindowTotals; total: UsageWindowTotals } {
  const out = { lastFiveHours: empty(), lastSevenDays: empty(), total: empty() }
  for (const u of repos.usage.list({}, 200_000)) {
    if (u.backend !== 'claude-subscription') continue
    const at = u.requestedAt ?? 0
    const targets = [out.total]
    if (at >= now - 7 * 24 * HOUR) targets.push(out.lastSevenDays)
    if (at >= now - 5 * HOUR) targets.push(out.lastFiveHours)
    for (const t of targets) {
      t.runs++
      t.inputTokens += u.inputTokens ?? 0
      t.outputTokens += u.outputTokens ?? 0
      t.cachedTokens += u.cachedTokens ?? 0
      t.cacheWriteTokens += u.cacheWriteTokens ?? 0
    }
  }
  return out
}

/** Son gözlenen kota; süresi geçmiş pencereler (sıfırlanma zamanı geçmiş) gösterilmez */
export function lastClaudeRateLimit(repos: Repos, now = Date.now()): ClaudeRateLimit | null {
  const rl = repos.kv.get<ClaudeRateLimit>(CLAUDE_RATE_LIMIT_KEY)
  if (!rl || typeof rl.observedAt !== 'number') return null
  const fresh = (w: ClaudeRateLimit['fiveHour']) => (w && (w.resetsAt === null || w.resetsAt > now) ? w : null)
  return { ...rl, fiveHour: fresh(rl.fiveHour), sevenDay: fresh(rl.sevenDay) }
}

export function saveClaudeRateLimit(repos: Repos, rl: Omit<ClaudeRateLimit, 'observedAt'>, now = Date.now()): void {
  // Aynı çalıştırmada birden çok olay gelebilir; yalnızca pencere bilgisi olmayan olay öncekini silmez
  const prev = repos.kv.get<ClaudeRateLimit>(CLAUDE_RATE_LIMIT_KEY)
  repos.kv.set(CLAUDE_RATE_LIMIT_KEY, {
    ...rl,
    fiveHour: rl.fiveHour ?? (prev && prev.fiveHour?.resetsAt && prev.fiveHour.resetsAt > now ? prev.fiveHour : null),
    sevenDay: rl.sevenDay ?? (prev && prev.sevenDay?.resetsAt && prev.sevenDay.resetsAt > now ? prev.sevenDay : null),
    observedAt: now
  } satisfies ClaudeRateLimit)
}
