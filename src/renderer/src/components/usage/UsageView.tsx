// Kullanım ve bakiye: Claude Code aboneliği kotası, Claude API (anahtar modu) harcaması, OpenRouter hesap bakiyesi/harcaması.
// Kaynaklar dürüstçe ayrılır: sağlayıcı hesabının kendi verisi (OpenRouter GET /key, Claude Code kota bildirimi) ile
// CodePartner'ın kendi kullanım kayıtları. Anthropic kalan bakiyeyi normal API anahtarıyla paylaşmadığı için resmi sayfa bağlantısı verilir.
import { useCallback, useEffect, useState } from 'react'
import { ExternalLink, RefreshCw } from 'lucide-react'
import type { AccountUsageReport, SpendTotals, SpendWindows } from '@shared/types'
import { call, errorMessage } from '../../lib/api'
import { formatCost } from '../../stores/models'
import { useApp } from '../../stores/app'
import { cn, formatTokens } from '../../lib/utils'
import { Button } from '../ui/button'
import { Card } from '../agents/charts'
import { ClaudePanel, OpenRouterPanel } from '../agents/AccountUsage'

const ANTHROPIC_BILLING_URL = 'https://console.anthropic.com/settings/billing'
const ANTHROPIC_USAGE_URL = 'https://console.anthropic.com/settings/usage'

function SpendTable({ w, testId, costNote }: { w: SpendWindows; testId: string; costNote: string }) {
  const rows: Array<[string, SpendTotals]> = [
    ['Bugün', w.today],
    ['Son 7 gün', w.last7Days],
    ['Son 30 gün', w.last30Days],
    ['Toplam', w.total]
  ]
  return (
    <div data-testid={testId}>
      <table className="w-full text-[12px]">
        <thead>
          <tr className="text-[11px] text-subtle">
            <th className="py-0.5 text-left font-normal" />
            <th className="py-0.5 text-right font-normal">Harcama</th>
            <th className="py-0.5 text-right font-normal">Çağrı</th>
            <th className="py-0.5 text-right font-normal">Token</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(([label, t]) => (
            <tr key={label} data-testid={`${testId}-${label}`} className="border-t border-border/60">
              <td className="py-1 text-subtle">{label}</td>
              <td className="py-1 text-right font-medium">
                {formatCost(t.costUsd)}
                {t.unknownCost > 0 && <span className="ml-1 text-[10.5px] text-warning" title={`${t.unknownCost} çağrının maliyeti bilinmiyor`}>+?</span>}
              </td>
              <td className="py-1 text-right text-muted">{t.runs}</td>
              <td className="py-1 text-right text-muted">{t.runs ? formatTokens(t.inputTokens + t.outputTokens) : '—'}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="mt-1 text-[11px] text-subtle">{costNote}</div>
    </div>
  )
}

function ClaudeApiPanel({ r }: { r: AccountUsageReport }) {
  const openSettings = useApp((s) => s.openSettings)
  const active = r.claude.authMode === 'api_key'
  return (
    <div data-testid="usage-claude-api" className="rounded-md border border-border bg-panel-2 p-2.5">
      <div className="mb-1 flex items-center gap-2 text-[12px] font-semibold">
        Claude API (Anthropic anahtarı)
        <span className={cn('rounded px-1.5 py-px text-[10px] font-medium', active ? 'bg-warning/15 text-warning' : 'bg-panel text-subtle')}>
          {active ? 'Claude modelleri bununla çalışıyor' : 'Kullanılmıyor (abonelik modu)'}
        </span>
      </div>
      <div className="mb-1.5 text-[11px] text-subtle">
        API anahtarı: {r.anthropicKeySaved ? 'kayıtlı (şifreli)' : 'yok'} ·{' '}
        <button className="text-accent hover:underline" onClick={() => openSettings('claude')}>
          Ayarlar → Claude Agent
        </button>
      </div>
      <SpendTable w={r.spend.claudeApi} testId="usage-claude-api-spend" costNote="CodePartner'ın bu bilgisayardaki Claude API kullanımı; maliyet Claude Code CLI'ın bildirdiği tahmindir." />
      <div className="mt-1.5 border-t border-border pt-1.5 text-[11px] text-subtle">
        Kalan bakiye: Anthropic bunu normal API anahtarıyla paylaşmaz, CodePartner gösteremez. Güncel bakiye ve tüm kullanım:{' '}
        <a className="inline-flex items-center gap-0.5 text-accent hover:underline" href={ANTHROPIC_BILLING_URL} target="_blank" rel="noreferrer">
          Claude Console → Faturalandırma <ExternalLink className="size-3" />
        </a>{' '}
        ·{' '}
        <a className="inline-flex items-center gap-0.5 text-accent hover:underline" href={ANTHROPIC_USAGE_URL} target="_blank" rel="noreferrer">
          Kullanım <ExternalLink className="size-3" />
        </a>
      </div>
    </div>
  )
}

/** OpenRouter bakiye özeti: anahtar limiti varsa kalan tutar büyük gösterilir */
function OpenRouterBalance({ r }: { r: AccountUsageReport }) {
  const or = r.openrouter
  if (or.status !== 'ok') return null
  const a = or.account
  return (
    <div data-testid="usage-or-balance" className="mb-2 flex flex-wrap items-baseline gap-x-4 gap-y-1">
      <div>
        <div className="text-[11px] text-subtle">Kalan (anahtar limiti)</div>
        <div className="text-[18px] font-semibold">{a.limit === null ? 'Limitsiz' : formatCost(a.limitRemaining ?? 0)}</div>
      </div>
      {a.limit !== null && (
        <div>
          <div className="text-[11px] text-subtle">Limit</div>
          <div className="text-[13px] font-medium">{formatCost(a.limit)}</div>
        </div>
      )}
      <div>
        <div className="text-[11px] text-subtle">Harcanan (hesap, toplam)</div>
        <div className="text-[13px] font-medium">{a.usage === null ? 'bildirilmedi' : formatCost(a.usage)}</div>
      </div>
    </div>
  )
}

export function UsageView() {
  const [r, setR] = useState<AccountUsageReport | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const load = useCallback(async (refresh: boolean) => {
    setLoading(true)
    try {
      setR(await call('usage:accounts', { refresh }))
      setError(null)
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setLoading(false)
    }
  }, [])
  useEffect(() => {
    void load(true)
  }, [load])

  return (
    <div data-testid="usage-view" className="min-h-0 flex-1 overflow-y-auto p-5">
      <div className="mx-auto flex max-w-6xl flex-col gap-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-[12px] text-muted">
            Hesap bilgileri sağlayıcılardan alınır; harcama tabloları CodePartner'ın bu bilgisayardaki kayıtlarından hesaplanır. Yerel modeller API ücreti oluşturmaz.
          </p>
          <Button size="sm" variant="ghost" onClick={() => void load(true)} disabled={loading} data-testid="usage-refresh">
            <RefreshCw className={cn(loading && 'animate-spin')} /> Yenile
          </Button>
        </div>
        {error && <div className="rounded-md border border-danger/40 bg-danger/10 p-2.5 text-[12px] text-danger">Kullanım alınamadı: {error}</div>}
        {!r && !error && <div className="text-[12px] text-muted">Yükleniyor…</div>}
        {r && (
          <div className="grid gap-4 lg:grid-cols-3">
            <Card title="Claude Code (abonelik)" testId="usage-card-claude-code">
              <ClaudePanel c={r.claude} />
            </Card>
            <Card title="Claude API" testId="usage-card-claude-api">
              <ClaudeApiPanel r={r} />
            </Card>
            <Card title="OpenRouter" testId="usage-card-openrouter">
              <OpenRouterBalance r={r} />
              <OpenRouterPanel or={r.openrouter} freeQuota={r.freeQuota} />
              <div className="mt-2 rounded-md border border-border bg-panel-2 p-2.5">
                <div className="mb-1 text-[12px] font-semibold">CodePartner'ın OpenRouter harcaması</div>
                <SpendTable w={r.spend.openrouter} testId="usage-or-spend" costNote="Sağlayıcının bildirdiği ya da fiyat tablosundan hesaplanan maliyet; ücretsiz modeller $0." />
              </div>
            </Card>
          </div>
        )}
      </div>
    </div>
  )
}
