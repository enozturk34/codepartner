import { forwardRef, type InputHTMLAttributes, type ReactNode } from 'react'
import { Dialog as RDialog, DropdownMenu as RMenu, Switch as RSwitch } from 'radix-ui'
import { X } from 'lucide-react'
import { cn } from '../../lib/utils'
import { useT } from '../../lib/i18n'
import { Button } from './button'

// ---------- Input ----------
export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(({ className, ...props }, ref) => (
  <input
    ref={ref}
    className={cn(
      'h-8 w-full rounded-md border border-border bg-panel-2 px-2.5 text-[13px] text-fg placeholder:text-subtle focus:border-accent/60 focus:outline-none disabled:opacity-50',
      className
    )}
    {...props}
  />
))
Input.displayName = 'Input'

// ---------- Switch ----------
export function Switch(props: { checked: boolean; onCheckedChange(v: boolean): void; disabled?: boolean; id?: string }) {
  return (
    <RSwitch.Root
      id={props.id}
      checked={props.checked}
      onCheckedChange={props.onCheckedChange}
      disabled={props.disabled}
      className="relative h-5 w-9 shrink-0 rounded-full border border-border bg-elevated transition-colors data-[state=checked]:border-accent-strong data-[state=checked]:bg-accent-strong disabled:opacity-50"
    >
      <RSwitch.Thumb className="block size-3.5 translate-x-0.5 rounded-full bg-fg transition-transform data-[state=checked]:translate-x-[18px]" />
    </RSwitch.Root>
  )
}

// ---------- Badge ----------
export function Badge({
  children,
  tone = 'neutral',
  className,
  title
}: {
  children: ReactNode
  tone?: 'neutral' | 'accent' | 'ok' | 'warn' | 'danger'
  className?: string
  title?: string
}) {
  const tones = {
    neutral: 'border-border text-muted bg-panel-2',
    accent: 'border-accent/30 text-accent bg-accent/10',
    ok: 'border-ok/30 text-ok bg-ok/10',
    warn: 'border-warning/30 text-warning bg-warning/10',
    danger: 'border-danger/30 text-danger bg-danger/10'
  }
  return (
    <span
      title={title}
      className={cn('inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded border px-1.5 py-px text-[11px] font-medium leading-4', tones[tone], className)}
    >
      {children}
    </span>
  )
}

// ---------- Dialog ----------
export function Dialog({
  open,
  onOpenChange,
  title,
  description,
  children,
  footer,
  wide
}: {
  open: boolean
  onOpenChange(v: boolean): void
  title: string
  description?: string
  children?: ReactNode
  footer?: ReactNode
  /** İçerik genişliğini belirler (ör. katalog tablosu) */
  wide?: boolean
}) {
  const t = useT()
  return (
    <RDialog.Root open={open} onOpenChange={onOpenChange}>
      <RDialog.Portal>
        <RDialog.Overlay className="fixed inset-0 z-40 bg-black/55" />
        <RDialog.Content
          className={cn(
            'fixed left-1/2 top-1/2 z-50 max-w-[92vw] -translate-x-1/2 -translate-y-1/2 rounded-lg border border-border bg-panel p-5 shadow-2xl',
            wide ? 'w-auto' : 'w-[440px]'
          )}
        >
          <div className="mb-3 flex items-start justify-between gap-4">
            <div>
              <RDialog.Title className="text-[15px] font-semibold">{title}</RDialog.Title>
              {description && <RDialog.Description className="mt-1 text-[13px] text-muted">{description}</RDialog.Description>}
            </div>
            <RDialog.Close asChild>
              <Button variant="ghost" size="icon-sm" aria-label={t('misc.ui.close')}>
                <X />
              </Button>
            </RDialog.Close>
          </div>
          {children}
          {footer && <div className="mt-5 flex flex-wrap justify-end gap-2">{footer}</div>}
        </RDialog.Content>
      </RDialog.Portal>
    </RDialog.Root>
  )
}

export function ConfirmDialog(props: {
  open: boolean
  onOpenChange(v: boolean): void
  title: string
  description: string
  confirmLabel: string
  danger?: boolean
  onConfirm(): void
}) {
  const t = useT()
  return (
    <Dialog
      open={props.open}
      onOpenChange={props.onOpenChange}
      title={props.title}
      description={props.description}
      footer={
        <>
          <Button variant="ghost" onClick={() => props.onOpenChange(false)}>
            {t('misc.ui.cancel')}
          </Button>
          <Button
            variant={props.danger ? 'danger' : 'primary'}
            onClick={() => {
              props.onConfirm()
              props.onOpenChange(false)
            }}
          >
            {props.confirmLabel}
          </Button>
        </>
      }
    />
  )
}

// ---------- Dropdown menu ----------
export const Menu = RMenu.Root
export const MenuTrigger = RMenu.Trigger

export function MenuContent({ children, align = 'start', className }: { children: ReactNode; align?: 'start' | 'end' | 'center'; className?: string }) {
  return (
    <RMenu.Portal>
      <RMenu.Content
        align={align}
        sideOffset={6}
        className={cn('z-50 min-w-[200px] rounded-lg border border-border bg-panel p-1 shadow-2xl', className)}
      >
        {children}
      </RMenu.Content>
    </RMenu.Portal>
  )
}

export function MenuItem({
  children,
  onSelect,
  disabled,
  danger,
  className,
  testId
}: {
  children: ReactNode
  onSelect?(): void
  disabled?: boolean
  danger?: boolean
  className?: string
  testId?: string
}) {
  return (
    <RMenu.Item
      data-testid={testId}
      disabled={disabled}
      onSelect={onSelect}
      className={cn(
        'flex cursor-default items-center gap-2 rounded-md px-2 py-1.5 text-[13px] outline-none data-[disabled]:opacity-45 data-[highlighted]:bg-hover [&_svg]:size-4 [&_svg]:shrink-0',
        danger ? 'text-danger' : 'text-fg',
        className
      )}
    >
      {children}
    </RMenu.Item>
  )
}

export function MenuLabel({ children }: { children: ReactNode }) {
  return <RMenu.Label className="px-2 pb-1 pt-2 text-[11px] font-semibold uppercase tracking-wide text-subtle">{children}</RMenu.Label>
}

export function MenuSeparator() {
  return <RMenu.Separator className="my-1 h-px bg-border" />
}
