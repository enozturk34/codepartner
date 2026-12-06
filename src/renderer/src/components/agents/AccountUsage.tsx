// Hesap kullanımı (Aşama 9.7): OpenRouter anahtar/hesap kullanımı (GET /key) ve Claude aboneliği kotası.
// Claude kotası Claude Code'un kendi çıktısından (rate_limit_event) son gözlenen değerdir; CodePartner OAuth token
// okumaz ve Anthropic'e ayrıca istek atmaz. Tam ve güncel değer için resmi kullanım sayfası bağlantısı verilir.
import { useCallback, useEffect, useState } from 'react'
import { RefreshCw } from 'lucide-react'
import type { AccountUsageReport, ClaudeRateWindow, UsageWindowTotals } from '@shared/types'
import { call } from '../../lib/api'
import { formatCost } from '../../stores/models'
import { cn, formatTokens } from '../../lib/utils'
import { t, useLang, useT } from '../../lib/i18n'
import { Button } from '../ui/button'
import { Card } from './charts'

const CLAUDE_USAGE_URL = 'https://claude.ai/settings/usage'
const OPENROUTER_CREDITS_URL = 'https://openrouter.ai/settings/credits'
const resetLabel = (k: string): string =>
  k === 'daily' ? t('agents.AccountUsage.reset.daily') : k === 'weekly' ? t('agents.AccountUsage.reset.weekly') : k === 'monthly' ? t('agents.AccountUsage.reset.monthly') : k

const locale = (): string => (useLang.getState().lang === 'en' ? 'en-US' : 'tr-TR')

function fmtTime(ms: number): string {
  const d = new Date(ms)
  const sameDay = d.toDateString() === new Date().toDateString()
  const time = d.toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit' })
  return sameDay ? time : `${d.toLocaleDateString(locale(), { weekday: 'long' })} ${time}`
}

function ago(ms: number): string {
  const m = Math.round((Date.now() - ms) / 60_000)
  if (m < 1) return t('agents.AccountUsage.ago.now')
  if (m < 60) return t('agents.AccountUsage.ago.min', { m })
  const h = Math.round(m / 60)
  return h < 24 ? t('agents.AccountUsage.ago.hour', { h }) : t('agents.AccountUsage.ago.day', { d: Math.round(h / 24) })
}

function Meter({ label, w, testId }: { label: string; w: ClaudeRateWindow | null; testId: string }) {
  const tr = useT()
  const pct = w ? Math.round(w.utilization * 100) : null
  return (
    <div data-testid={testId} data-pct={pct ?? ''} className="flex items-center gap-3 py-1">
      <div className="w-28 shrink-0">
        <div className="text-[12px]">{label}</div>
        <div className="text-[11px] text-subtle">
          {w?.resetsAt ? tr('agents.AccountUsage.resets', { time: fmtTime(w.resetsAt) }) : w ? tr('agents.AccountUsage.resetUnknown') : tr('agents.AccountUsage.notReported')}
        </div>
      </div>
      <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-panel-2">
        {pct !== null && <div className={cn('h-full rounded-full', pct >= 90 ? 'bg-danger' : pct >= 70 ? 'bg-warning' : 'bg-accent')} style={{ width: `${Math.min(100, pct)}%` }} />}
      </div>
      <div className="w-24 shrink-0 text-right text-[12px] text-muted">{pct === null ? '—' : tr('agents.AccountUsage.usedPct', { pct })}</div>
    </div>
  )
}

function Row({ label, value, testId }: { label: string; value: string; testId?: string }) {
  return (
    <div data-testid={testId} className="flex items-baseline justify-between gap-2 py-0.5 text-[12px]">
      <span className="text-subtle">{label}</span>
      <span className="truncate font-medium" title={value}>
        {value}
      </span>
    </div>
  )
}

const totals = (w: UsageWindowTotals): string => (w.runs ? t('agents.AccountUsage.totals.runs', { runs: w.runs, tokens: formatTokens(w.inputTokens + w.outputTokens) }) : t('agents.AccountUsage.totals.none'))
const usd = (v: number | null): string => (v === null ? t('agents.AccountUsage.notReported') : formatCost(v))

/** Türkiye saati (UTC+3): bilgisayarın saat diliminden bağımsız */
export function fmtTr(ms: number): string {
  const d = new Date(ms)
  const loc = locale()
  const fmt = (o: Intl.DateTimeFormatOptions) => d.toLocaleString(loc, { timeZone: 'Europe/Istanbul', ...o })
  const isToday = fmt({ dateStyle: 'short' }) === new Date().toLocaleString(loc, { timeZone: 'Europe/Istanbul', dateStyle: 'short' })
  return t('agents.AccountUsage.trTime', {
    day: isToday ? t('agents.AccountUsage.today') : fmt({ day: 'numeric', month: 'long' }),
    time: fmt({ hour: '2-digit', minute: '2-digit' })
  })
}

function untilText(ms: number): string {
  const m = Math.max(1, Math.round((ms - Date.now()) / 60_000))
  return m < 60 ? t('agents.AccountUsage.until.min', { m }) : t('agents.AccountUsage.until.hourMin', { h: Math.floor(m / 60), m: m % 60 })
}

export function OpenRouterPanel({ or, freeQuota }: { or: AccountUsageReport['openrouter']; freeQuota?: AccountUsageReport['freeQuota'] }) {
  const tr = useT()
  return (
    <div data-testid="account-openrouter" data-status={or.status} className="rounded-md border border-border bg-panel-2 p-2.5">
      <div className="mb-1 text-[12px] font-semibold">OpenRouter</div>
      {freeQuota?.exhausted && (
        <div data-testid="or-free-quota-exhausted" className="mb-1.5 rounded-md border border-danger/40 bg-danger/10 p-2 text-[12px] text-danger">
          {tr('agents.AccountUsage.freeExhausted')}{' '}
          {freeQuota.resetAt ? tr('agents.AccountUsage.freeAvailableAgain', { at: fmtTr(freeQuota.resetAt), until: untilText(freeQuota.resetAt) }) : tr('agents.AccountUsage.freeResetUnknown')}
        </div>
      )}
      {or.status === 'no_key' && <div className="text-[12px] text-muted">{tr('agents.AccountUsage.noKey')}</div>}
      {or.status === 'error' && <div className="text-[12px] text-danger">{tr('agents.AccountUsage.fetchError', { error: or.error })}</div>}
      {or.status === 'ok' && (
        <>
          {or.account.credits && (
            <Row
              testId="or-credits"
              label={tr('agents.AccountUsage.accountBalance')}
              value={tr('agents.AccountUsage.creditsValue', { left: formatCost(Math.max(0, or.account.credits.total - or.account.credits.used)), total: formatCost(or.account.credits.total) })}
            />
          )}
          <Row testId="or-daily" label={tr('agents.AccountUsage.todayUtc')} value={usd(or.account.usageDaily)} />
          <Row testId="or-weekly" label={tr('agents.AccountUsage.thisWeek')} value={usd(or.account.usageWeekly)} />
          <Row testId="or-monthly" label={tr('agents.AccountUsage.thisMonth')} value={usd(or.account.usageMonthly)} />
          <Row testId="or-total" label={tr('agents.AccountUsage.total')} value={usd(or.account.usage)} />
          <Row
            testId="or-limit"
            label={tr('agents.AccountUsage.keyLimit')}
            value={
              or.account.limit === null
                ? tr('agents.AccountUsage.unlimited')
                : `${tr('agents.AccountUsage.limitValue', { limit: formatCost(or.account.limit), remaining: usd(or.account.limitRemaining) })}${or.account.limitReset ? tr('agents.AccountUsage.limitResets', { period: resetLabel(or.account.limitReset) }) : ''}`
            }
          />
          {or.account.freeModelDaily && (
            <Row label={tr('agents.AccountUsage.freeModelToday')} value={tr('agents.AccountUsage.freeModelValue', { used: or.account.freeModelDaily.used, limit: or.account.freeModelDaily.limit })} />
          )}
          <div className="mt-1 text-[11px] text-subtle">
            {tr('agents.AccountUsage.orFooter', { ago: ago(or.account.fetchedAt) })}{' '}
            <a className="text-accent hover:underline" href={OPENROUTER_CREDITS_URL} target="_blank" rel="noreferrer">
              {tr('agents.AccountUsage.orCredits')}
            </a>
          </div>
        </>
      )}
    </div>
  )
}

export function ClaudePanel({ c }: { c: AccountUsageReport['claude'] }) {
  const tr = useT()
  const rl = c.rateLimit
  const sub = c.authMode === 'subscription'
  const loginState = !c.cliInstalled
    ? tr('agents.AccountUsage.cliMissing')
    : c.loggedIn
      ? c.authMethod === 'claude.ai'
        ? tr('agents.AccountUsage.claudeAiSub')
        : (c.authMethod ?? tr('agents.AccountUsage.unknown'))
      : tr('agents.AccountUsage.noLogin')
  return (
    <div data-testid="account-claude" data-mode={c.authMode} className="rounded-md border border-border bg-panel-2 p-2.5">
      <div className="mb-1 flex items-center gap-2 text-[12px] font-semibold">
        {tr('agents.AccountUsage.claudeSub')}
        <span data-testid="account-claude-mode" className={cn('rounded px-1.5 py-px text-[10px] font-medium', sub ? 'bg-accent/10 text-accent' : 'bg-panel text-subtle')}>
          {sub ? tr('agents.AccountUsage.modeOn') : tr('agents.AccountUsage.modeOff')}
        </span>
      </div>
      <div className="text-[11px] text-subtle">{tr('agents.AccountUsage.claudeLogin', { state: loginState })}</div>
      {rl ? (
        <div className="mt-1.5">
          <Meter testId="claude-five-hour" label={tr('agents.AccountUsage.currentSession')} w={rl.fiveHour} />
          <Meter testId="claude-seven-day" label={tr('agents.AccountUsage.thisWeek')} w={rl.sevenDay} />
          <div data-testid="claude-rate-status" data-status={rl.status} className={cn('text-[11px]', rl.status === 'rejected' ? 'text-danger' : rl.status === 'allowed_warning' ? 'text-warning' : 'text-subtle')}>
            {rl.status === 'rejected' ? tr('agents.AccountUsage.quotaRejected') : rl.status === 'allowed_warning' ? tr('agents.AccountUsage.quotaWarning') : tr('agents.AccountUsage.quotaOk')}
            {rl.resetsAt && rl.status !== 'allowed' ? tr('agents.AccountUsage.quotaResets', { time: fmtTime(rl.resetsAt) }) : ''}
            {tr('agents.AccountUsage.quotaReported', { ago: ago(rl.observedAt) })}
          </div>
        </div>
      ) : (
        <div data-testid="claude-rate-none" className="mt-1.5 text-[12px] text-muted">
          {tr('agents.AccountUsage.quotaNone')}
        </div>
      )}
      <div className="mt-1.5 border-t border-border pt-1.5">
        <div className="mb-0.5 text-[11px] text-subtle">{tr('agents.AccountUsage.cpUsage')}</div>
        <Row testId="claude-cp-5h" label={tr('agents.AccountUsage.last5h')} value={totals(c.lastFiveHours)} />
        <Row testId="claude-cp-7d" label={tr('agents.AccountUsage.last7d')} value={totals(c.lastSevenDays)} />
        <Row label={tr('agents.AccountUsage.total')} value={totals(c.total)} />
      </div>
      <div className="mt-1 text-[11px] text-subtle">
        {tr('agents.AccountUsage.quotaNote')}{' '}
        <a className="text-accent hover:underline" href={CLAUDE_USAGE_URL} target="_blank" rel="noreferrer">
          {tr('agents.AccountUsage.usagePage')}
        </a>
      </div>
    </div>
  )
}

export function AccountUsage() {
  const tr = useT()
  const [r, setR] = useState<AccountUsageReport | null>(null)
  const [loading, setLoading] = useState(false)
  const load = useCallback(async (refresh: boolean) => {
    setLoading(true)
    try {
      setR(await call('usage:accounts', { refresh }))
    } catch {
      setR(null)
    } finally {
      setLoading(false)
    }
  }, [])
  useEffect(() => {
    void load(false)
  }, [load])
  return (
    <Card
      testId="account-usage"
      className="mt-3"
      title={
        <span className="flex items-center gap-2">
          {tr('agents.AccountUsage.title')}
          <span className="flex-1" />
          <Button size="sm" variant="ghost" onClick={() => void load(true)} title={tr('agents.AccountUsage.refreshTitle')} data-testid="account-usage-refresh">
            <RefreshCw className={cn(loading && 'animate-spin')} /> {tr('agents.AccountUsage.refresh')}
          </Button>
        </span>
      }
    >
      {r ? (
        <div className="grid gap-2 md:grid-cols-2">
          <ClaudePanel c={r.claude} />
          <OpenRouterPanel or={r.openrouter} freeQuota={r.freeQuota} />
        </div>
      ) : (
        <div className="text-[12px] text-muted">{loading ? tr('agents.AccountUsage.loading') : tr('agents.AccountUsage.failed')}</div>
      )}
    </Card>
  )
}
