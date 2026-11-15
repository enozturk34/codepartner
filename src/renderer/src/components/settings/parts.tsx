import type { ReactNode } from 'react'
import { cn } from '../../lib/utils'

export function Title({ children, desc }: { children: ReactNode; desc?: string }) {
  return (
    <div className="mb-6">
      <h2 className="text-lg font-semibold">{children}</h2>
      {desc && <p className="mt-1 text-[13px] text-muted">{desc}</p>}
    </div>
  )
}

export function Row({ label, desc, children }: { label: string; desc?: ReactNode; children: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-6 border-b border-border py-3.5 last:border-b-0">
      <div className="min-w-0">
        <div className="text-[13px] font-medium">{label}</div>
        {desc && <div className="mt-0.5 text-[12px] text-muted">{desc}</div>}
      </div>
      <div className="shrink-0">{children}</div>
    </div>
  )
}

export function Card({ children }: { children: ReactNode }) {
  return <div className="rounded-lg border border-border bg-panel px-4">{children}</div>
}

export function Segmented<T extends string | number>({ value, options, onChange }: { value: T; options: { value: T; label: string; disabled?: boolean }[]; onChange(v: T): void }) {
  return (
    <div className="flex rounded-md border border-border bg-panel-2 p-0.5">
      {options.map((o) => (
        <button
          key={String(o.value)}
          disabled={o.disabled}
          onClick={() => onChange(o.value)}
          className={cn(
            'rounded px-2.5 py-1 text-[12px] disabled:opacity-40',
            value === o.value ? 'bg-elevated text-fg shadow' : 'text-muted hover:text-fg'
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  )
}

