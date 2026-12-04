// Hesap kullanımı (Aşama 9.7): OpenRouter anahtar/hesap kullanımı (GET /key) ve Claude aboneliği kotası.
// Claude kotası Claude Code'un kendi çıktısından (rate_limit_event) son gözlenen değerdir; CodePartner OAuth token
// okumaz ve Anthropic'e ayrıca istek atmaz. Tam ve güncel değer için resmi kullanım sayfası bağlantısı verilir.
import { useCallback, useEffect, useState } from 'react'
import { RefreshCw } from 'lucide-react'
import type { AccountUsageReport, ClaudeRateWindow, UsageWindowTotals } from '@shared/types'
import { call } from '../../lib/api'
import { formatCost } from '../../stores/models'
import { cn, formatTokens } from '../../lib/utils'
import { Button } from '../ui/button'
import { Card } from './charts'

const CLAUDE_USAGE_URL = 'https://claude.ai/settings/usage'
const OPENROUTER_CREDITS_URL = 'https://openrouter.ai/settings/credits'
const RESET_LABEL: Record<string, string> = { daily: 'günlük', weekly: 'haftalık', monthly: 'aylık' }

function fmtTime(ms: number): string {
  const d = new Date(ms)
  const sameDay = d.toDateString() === new Date().toDateString()
  const t = d.toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' })
  return sameDay ? t : `${d.toLocaleDateString('tr-TR', { weekday: 'long' })} ${t}`
}

function ago(ms: number): string {
  const m = Math.round((Date.now() - ms) / 60_000)
  if (m < 1) return 'az önce'
  if (m < 60) return `${m} dk önce`
  const h = Math.round(m / 60)
  return h < 24 ? `${h} sa önce` : `${Math.round(h / 24)} gün önce`
}

function Meter({ label, w, testId }: { label: string; w: ClaudeRateWindow | null; testId: string }) {
  const pct = w ? Math.round(w.utilization * 100) : null
  return (
    <div data-testid={testId} data-pct={pct ?? ''} className="flex items-center gap-3 py-1">
      <div className="w-28 shrink-0">
        <div className="text-[12px]">{label}</div>
        <div className="text-[11px] text-subtle">{w?.resetsAt ? `Sıfırlanma: ${fmtTime(w.resetsAt)}` : w ? 'Sıfırlanma bilinmiyor' : 'Bildirilmedi'}</div>
      </div>
      <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-panel-2">
        {pct !== null && <div className={cn('h-full rounded-full', pct >= 90 ? 'bg-danger' : pct >= 70 ? 'bg-warning' : 'bg-accent')} style={{ width: `${Math.min(100, pct)}%` }} />}
      </div>
      <div className="w-24 shrink-0 text-right text-[12px] text-muted">{pct === null ? '—' : `%${pct} kullanılmış`}</div>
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

const totals = (t: UsageWindowTotals) => (t.runs ? `${t.runs} çalıştırma · ${formatTokens(t.inputTokens + t.outputTokens)} token` : 'yok')
const usd = (v: number | null) => (v === null ? 'bildirilmedi' : formatCost(v))

/** Türkiye saati (UTC+3): bilgisayarın saat diliminden bağımsız */
export function fmtTr(ms: number): string {
  const d = new Date(ms)
  const fmt = (o: Intl.DateTimeFormatOptions) => d.toLocaleString('tr-TR', { timeZone: 'Europe/Istanbul', ...o })
  const isToday = fmt({ dateStyle: 'short' }) === new Date().toLocaleString('tr-TR', { timeZone: 'Europe/Istanbul', dateStyle: 'short' })
  return `${isToday ? 'bugün' : fmt({ day: 'numeric', month: 'long' })} ${fmt({ hour: '2-digit', minute: '2-digit' })} (TR saati)`
}

function untilText(ms: number): string {
  const m = Math.max(1, Math.round((ms - Date.now()) / 60_000))
  return m < 60 ? `${m} dk` : `${Math.floor(m / 60)} sa ${m % 60} dk`
}

export function OpenRouterPanel({ or, freeQuota }: { or: AccountUsageReport['openrouter']; freeQuota?: AccountUsageReport['freeQuota'] }) {
  return (
    <div data-testid="account-openrouter" data-status={or.status} className="rounded-md border border-border bg-panel-2 p-2.5">
      <div className="mb-1 text-[12px] font-semibold">OpenRouter</div>
      {freeQuota?.exhausted && (
        <div data-testid="or-free-quota-exhausted" className="mb-1.5 rounded-md border border-danger/40 bg-danger/10 p-2 text-[12px] text-danger">
          Günlük ücretsiz model kotası doldu (tüm :free modeller ortak). {freeQuota.resetAt ? `Yeniden kullanılabilir: ${fmtTr(freeQuota.resetAt)} · ${untilText(freeQuota.resetAt)} sonra sıfırlanır.` : 'Sıfırlanma zamanı bilinmiyor.'}
        </div>
      )}
      {or.status === 'no_key' && <div className="text-[12px] text-muted">API anahtarı yok (Ayarlar → Sağlayıcılar).</div>}
      {or.status === 'error' && <div className="text-[12px] text-danger">Kullanım alınamadı: {or.error}</div>}
      {or.status === 'ok' && (
        <>
          <Row testId="or-daily" label="Bugün (UTC)" value={usd(or.account.usageDaily)} />
          <Row testId="or-weekly" label="Bu hafta" value={usd(or.account.usageWeekly)} />
          <Row testId="or-monthly" label="Bu ay" value={usd(or.account.usageMonthly)} />
          <Row testId="or-total" label="Toplam" value={usd(or.account.usage)} />
          <Row
            testId="or-limit"
            label="Anahtar limiti"
            value={or.account.limit === null ? 'limitsiz' : `${formatCost(or.account.limit)} · kalan ${usd(or.account.limitRemaining)}${or.account.limitReset ? ` (${RESET_LABEL[or.account.limitReset] ?? or.account.limitReset} sıfırlanır)` : ''}`}
          />
          {or.account.freeModelDaily && <Row label="Ücretsiz model (bugün)" value={`${or.account.freeModelDaily.used} / ${or.account.freeModelDaily.limit} istek`} />}
          <div className="mt-1 text-[11px] text-subtle">
            Tüm uygulamalardaki kullanım (yalnızca CodePartner değil) · {ago(or.account.fetchedAt)} alındı. Hesap bakiyesi yönetim anahtarı gerektirir:{' '}
            <a className="text-accent hover:underline" href={OPENROUTER_CREDITS_URL} target="_blank" rel="noreferrer">
              OpenRouter kredileri
            </a>
          </div>
        </>
      )}
    </div>
  )
}

export function ClaudePanel({ c }: { c: AccountUsageReport['claude'] }) {
  const rl = c.rateLimit
  const sub = c.authMode === 'subscription'
  return (
    <div data-testid="account-claude" data-mode={c.authMode} className="rounded-md border border-border bg-panel-2 p-2.5">
      <div className="mb-1 flex items-center gap-2 text-[12px] font-semibold">
        Claude aboneliği
        <span data-testid="account-claude-mode" className={cn('rounded px-1.5 py-px text-[10px] font-medium', sub ? 'bg-accent/10 text-accent' : 'bg-panel text-subtle')}>
          {sub ? 'CodePartner kullanıyor' : 'Kapalı (API anahtarı modu)'}
        </span>
      </div>
      <div className="text-[11px] text-subtle">
        Claude Code girişi: {!c.cliInstalled ? 'CLI kurulu değil' : c.loggedIn ? (c.authMethod === 'claude.ai' ? 'claude.ai (abonelik)' : (c.authMethod ?? 'bilinmiyor')) : 'giriş yok'}
      </div>
      {rl ? (
        <div className="mt-1.5">
          <Meter testId="claude-five-hour" label="Mevcut oturum" w={rl.fiveHour} />
          <Meter testId="claude-seven-day" label="Bu hafta" w={rl.sevenDay} />
          <div data-testid="claude-rate-status" data-status={rl.status} className={cn('text-[11px]', rl.status === 'rejected' ? 'text-danger' : rl.status === 'allowed_warning' ? 'text-warning' : 'text-subtle')}>
            {rl.status === 'rejected' ? 'Kota doldu' : rl.status === 'allowed_warning' ? 'Kota sınırına yaklaşıldı' : 'Kota uygun'}
            {rl.resetsAt && rl.status !== 'allowed' ? ` · sıfırlanma ${fmtTime(rl.resetsAt)}` : ''} · Claude Code {ago(rl.observedAt)} bildirdi
          </div>
        </div>
      ) : (
        <div data-testid="claude-rate-none" className="mt-1.5 text-[12px] text-muted">
          Kota henüz gözlenmedi. CodePartner aboneliğinizle bir Claude görevi çalıştırdığında Claude Code kota durumunu bildirir.
        </div>
      )}
      <div className="mt-1.5 border-t border-border pt-1.5">
        <div className="mb-0.5 text-[11px] text-subtle">CodePartner'ın bu abonelikten kullanımı</div>
        <Row testId="claude-cp-5h" label="Son 5 saat" value={totals(c.lastFiveHours)} />
        <Row testId="claude-cp-7d" label="Son 7 gün" value={totals(c.lastSevenDays)} />
        <Row label="Toplam" value={totals(c.total)} />
      </div>
      <div className="mt-1 text-[11px] text-subtle">
        Kota, Claude'un tüm kullanımınızı (sohbet, Claude Code, diğer cihazlar) kapsar; yalnızca CodePartner görevlerinde güncellenir. Güncel değer:{' '}
        <a className="text-accent hover:underline" href={CLAUDE_USAGE_URL} target="_blank" rel="noreferrer">
          Claude kullanım sayfası
        </a>
      </div>
    </div>
  )
}

export function AccountUsage() {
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
          Hesap kullanımı
          <span className="flex-1" />
          <Button size="sm" variant="ghost" onClick={() => void load(true)} title="Hesap kullanımını yenile" data-testid="account-usage-refresh">
            <RefreshCw className={cn(loading && 'animate-spin')} /> Yenile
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
        <div className="text-[12px] text-muted">{loading ? 'Yükleniyor…' : 'Hesap kullanımı alınamadı.'}</div>
      )}
    </Card>
  )
}
