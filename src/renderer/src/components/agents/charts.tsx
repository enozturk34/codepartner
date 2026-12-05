// Grafik kütüphanesi eklemeden, saf SVG ile çizilen küçük grafikler.
import type { ReactNode } from 'react'
import { cn } from '../../lib/utils'
import { useLang, useT } from '../../lib/i18n'

export interface BarItem {
  key: string
  label: string
  value: number
  /** Değerin yanında gösterilecek ek not (ör. "tahmini") */
  note?: string
  title?: string
}

/** Yatay çubuk grafik */
export function HBarChart({ items, format, empty, testId }: { items: BarItem[]; format: (n: number) => string; empty?: string; testId?: string }) {
  const tr = useT()
  const max = Math.max(0, ...items.map((i) => i.value))
  if (!items.length || max <= 0) return <p className="py-6 text-center text-[12px] text-subtle">{empty ?? tr('agents.charts.noData')}</p>
  const rowH = 22
  const labelW = 170
  const valueW = 90
  const width = 520
  const barW = width - labelW - valueW
  return (
    <svg data-testid={testId} viewBox={`0 0 ${width} ${items.length * rowH}`} className="w-full" role="img">
      {items.map((it, i) => {
        const w = Math.max(1, (it.value / max) * barW)
        const y = i * rowH
        return (
          <g key={it.key}>
            <title>{it.title ?? `${it.label}: ${format(it.value)}${it.note ? ` (${it.note})` : ''}`}</title>
            <text x={0} y={y + 15} className="fill-muted" fontSize={11}>
              {it.label.length > 26 ? `${it.label.slice(0, 25)}…` : it.label}
            </text>
            <rect x={labelW} y={y + 5} width={w} height={rowH - 10} rx={3} className="fill-accent/70" />
            <text x={labelW + barW + 6} y={y + 15} className="fill-fg" fontSize={11}>
              {format(it.value)}
              {it.note ? ` · ${it.note}` : ''}
            </text>
          </g>
        )
      })}
    </svg>
  )
}

/** Zamana göre yığılmış sütun grafik (giriş/çıkış tokenı) */
export function TimeStackChart({ points, bucket, format, testId }: { points: Array<{ t: number; input: number; output: number }>; bucket: 'hour' | 'day'; format: (n: number) => string; testId?: string }) {
  const tr = useT()
  const lang = useLang((s) => s.lang)
  const loc = lang === 'en' ? 'en-US' : 'tr-TR'
  const max = Math.max(0, ...points.map((p) => p.input + p.output))
  if (!points.length || max <= 0) return <p className="py-6 text-center text-[12px] text-subtle">{tr('agents.charts.noTokens')}</p>
  const width = 560
  const height = 170
  const padL = 44
  const padB = 22
  const plotW = width - padL - 8
  const plotH = height - padB - 8
  const gap = 4
  const bw = Math.max(3, Math.min(40, plotW / points.length - gap))
  const label = (t: number): string =>
    bucket === 'hour' ? new Date(t).toLocaleTimeString(loc, { hour: '2-digit', minute: '2-digit' }) : new Date(t).toLocaleDateString(loc, { day: '2-digit', month: '2-digit' })
  const step = Math.ceil(points.length / 8)
  return (
    <svg data-testid={testId} viewBox={`0 0 ${width} ${height}`} className="w-full" role="img">
      {[0, 0.5, 1].map((f) => (
        <g key={f}>
          <line x1={padL} x2={width - 8} y1={8 + plotH * (1 - f)} y2={8 + plotH * (1 - f)} className="stroke-border" strokeWidth={1} />
          <text x={padL - 6} y={12 + plotH * (1 - f)} textAnchor="end" className="fill-subtle" fontSize={10}>
            {format(max * f)}
          </text>
        </g>
      ))}
      {points.map((p, i) => {
        const x = padL + i * (bw + gap) + gap / 2
        const hIn = (p.input / max) * plotH
        const hOut = (p.output / max) * plotH
        return (
          <g key={p.t}>
            <title>{tr('agents.charts.timeTitle', { time: label(p.t), input: format(p.input), output: format(p.output) })}</title>
            <rect x={x} y={8 + plotH - hIn} width={bw} height={hIn} className="fill-accent/70" />
            <rect x={x} y={8 + plotH - hIn - hOut} width={bw} height={hOut} className="fill-indigo-400/70" />
            {i % step === 0 && (
              <text x={x + bw / 2} y={height - 6} textAnchor="middle" className="fill-subtle" fontSize={10}>
                {label(p.t)}
              </text>
            )}
          </g>
        )
      })}
    </svg>
  )
}

export function Legend({ items }: { items: Array<{ label: string; className: string }> }) {
  return (
    <div className="flex gap-3 text-[11px] text-muted">
      {items.map((i) => (
        <span key={i.label} className="flex items-center gap-1">
          <span className={cn('inline-block size-2.5 rounded-sm', i.className)} />
          {i.label}
        </span>
      ))}
    </div>
  )
}

export function Card({ title, children, className, testId }: { title: ReactNode; children: ReactNode; className?: string; testId?: string }) {
  return (
    <section data-testid={testId} className={cn('rounded-lg border border-border bg-panel p-3', className)}>
      <h3 className="mb-2 text-[12px] font-semibold text-muted">{title}</h3>
      {children}
    </section>
  )
}
