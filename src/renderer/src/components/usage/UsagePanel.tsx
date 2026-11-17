// 1.0.7: Sağ panel → Kullanım. Claude'daki bağlam paneline benzer: son model çağrısına giden bağlamın dökümü ve oturumun
// token kullanımı (yeni / önbellekten / çıkış), önbellek isabeti, ücretlendirme; model ve ajan rolü bazında.
import { useEffect, useState } from 'react'
import type { AgentRoleId, ContextPartId, SessionUsageView, TokenTotals } from '@shared/types'
import { tokenParts } from '@shared/types'
import { call } from '../../lib/api'
import { cn, formatTokens } from '../../lib/utils'
import { useChat } from '../../stores/chat'
import { billingLabel } from './TokenSummary'

const PART_COLOR: Record<ContextPartId, string> = {
  messages: 'bg-sky-500',
  system: 'bg-orange-500',
  tools: 'bg-violet-500',
  mcp: 'bg-emerald-500',
  memory: 'bg-amber-400',
  files: 'bg-pink-500',
  'claude-prompt': 'bg-sky-500',
  'claude-system': 'bg-orange-500'
}

const ROLE_LABEL: Record<AgentRoleId, string> = { main: 'Ana ajan', research: 'Araştırma', code: 'Kod', test: 'Test', review: 'İnceleme', creative: 'Yaratıcı' }

const pct = (n: number, d: number): string => (d > 0 ? `%${((n / d) * 100).toLocaleString('tr-TR', { maximumFractionDigits: 1 })}` : '—')

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="border-b border-border px-1 pb-3 pt-2 last:border-b-0">
      <h3 className="mb-2 text-[12px] font-medium text-muted">{title}</h3>
      {children}
    </section>
  )
}

function Line({ label, value, extra, dot, testid }: { label: string; value: string; extra?: string; dot?: string; testid?: string }) {
  return (
    <div data-testid={testid} className="flex items-center gap-2 py-0.5 text-[12px]">
      {dot && <span className={cn('size-2.5 shrink-0 rounded-sm', dot)} />}
      <span className="min-w-0 flex-1 truncate text-muted">{label}</span>
      <span className="tabular-nums text-fg">{value}</span>
      {extra !== undefined && <span className="w-12 text-right tabular-nums text-subtle">{extra}</span>}
    </div>
  )
}

function Totals({ t }: { t: TokenTotals }) {
  const p = tokenParts(t)
  return (
    <>
      <Line testid="usage-fresh" label="Yeni giriş" value={formatTokens(p.fresh)} />
      <Line testid="usage-cache-read" label="Önbellekten okunan" value={formatTokens(p.cacheRead)} />
      <Line label="Önbelleğe yazılan" value={formatTokens(p.cacheWrite)} />
      <Line testid="usage-output" label="Çıkış" value={formatTokens(p.output)} />
      {t.reasoning > 0 && <Line label="  (düşünme)" value={formatTokens(t.reasoning)} />}
      <Line label="Model çağrısı" value={String(t.calls)} />
      <Line testid="usage-cache-hit" label="Önbellek isabeti" value={pct(p.cacheRead, t.input)} />
      <Line testid="usage-billing" label="Ücret" value={billingLabel(t)} />
    </>
  )
}

export function UsagePanel({ sessionId }: { sessionId: string }) {
  const [data, setData] = useState<SessionUsageView | null>(null)
  const running = useChat((s) => !!s.streams[sessionId])
  useEffect(() => {
    let alive = true
    const load = (): void => {
      call('usage:session', { sessionId })
        .then((d) => alive && setData(d))
        .catch(() => {})
    }
    load()
    // Ajan çalışırken canlı; bittiğinde son kez yenilenir (running değişince efekt yeniden kurulur)
    const t = running ? setInterval(load, 3000) : null
    return () => {
      alive = false
      if (t) clearInterval(t)
    }
  }, [sessionId, running])

  if (!data) return <p className="p-2 text-[12px] text-subtle">Yükleniyor…</p>
  const c = data.context
  const used = c?.total ?? 0
  return (
    <div data-testid="usage-panel" className="flex flex-col">
      <Section title="Bağlam">
        {!c ? (
          <p className="text-[12px] text-subtle">Bu oturumda henüz model çağrısı yok.</p>
        ) : (
          <>
            <div className="mb-1.5 flex items-baseline justify-between text-[12.5px]">
              <span data-testid="context-used" className="font-medium text-fg">
                {c.window ? `${pct(used, c.window)} kullanılmış` : `~${formatTokens(used)} token`}
              </span>
              <span className="text-[11.5px] text-subtle tabular-nums">
                {formatTokens(used)}
                {c.window ? ` / ${formatTokens(c.window)}` : ''}
              </span>
            </div>
            <div className="mb-2 flex h-1.5 overflow-hidden rounded-full bg-elevated">
              {c.parts
                .filter((p) => p.tokens > 0)
                .map((p) => (
                  <span key={p.id} className={PART_COLOR[p.id]} style={{ width: `${(p.tokens / Math.max(c.window ?? used, 1)) * 100}%` }} />
                ))}
            </div>
            {c.parts.map((p) => (
              <Line key={p.id} testid={`context-part-${p.id}`} dot={PART_COLOR[p.id]} label={p.label} value={formatTokens(p.tokens)} extra={pct(p.tokens, c.window ?? used)} />
            ))}
            {c.window && <Line dot="bg-elevated" label="Boş alan" value={formatTokens(Math.max(0, c.window - used))} extra={pct(Math.max(0, c.window - used), c.window)} />}
            <p className="mt-1.5 text-[11px] text-subtle">
              {c.modelId} · {c.backend === 'claude-agent' ? 'Claude Code CLI' : c.providerId} · tahmini (karakter tabanlı)
            </p>
            {c.note && <p className="mt-1 text-[11px] leading-snug text-subtle">{c.note}</p>}
          </>
        )}
      </Section>

      <Section title="Oturum kullanımı">
        {data.totals.calls === 0 ? <p className="text-[12px] text-subtle">Henüz kullanım kaydı yok.</p> : <Totals t={data.totals} />}
        {data.totals.cached > 0 && (
          <p className="mt-1.5 text-[11px] leading-snug text-subtle">
            Önbellekten okunan token, her turda bağlamın yeniden okunmasıdır; API'de normal girişin yaklaşık onda biri fiyatlanır, abonelikte ücret yoktur.
          </p>
        )}
      </Section>

      {data.byModel.length > 0 && (
        <Section title="Model bazında">
          {data.byModel.map((m) => {
            const p = tokenParts(m.totals)
            return (
              <div key={`${m.providerId}|${m.modelId}`} data-testid="usage-model" className="py-1 text-[12px]">
                <div className="flex items-center gap-2">
                  <span className="min-w-0 flex-1 truncate text-fg">{m.modelId ?? 'bilinmiyor'}</span>
                  <span className="text-subtle">{billingLabel(m.totals)}</span>
                </div>
                <div className="text-[11px] text-subtle tabular-nums">
                  {formatTokens(p.fresh)} yeni · {formatTokens(p.cacheRead + p.cacheWrite)} önbellek · {formatTokens(p.output)} çıkış · {m.totals.calls} çağrı
                </div>
              </div>
            )
          })}
        </Section>
      )}

      {data.byRole.length > 0 && (
        <Section title="Ajan bazında">
          {data.byRole.map((r) => {
            const p = tokenParts(r.totals)
            return <Line key={r.role ?? 'other'} testid="usage-role" label={r.role ? ROLE_LABEL[r.role] : 'Diğer (özetleme vb.)'} value={`${formatTokens(p.fresh + p.output)} · ${formatTokens(p.cacheRead)} önb.`} />
          })}
        </Section>
      )}
    </div>
  )
}
