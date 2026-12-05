import { useState } from 'react'
import { Check, ChevronDown, ShieldAlert, ShieldCheck, ShieldHalf, TriangleAlert } from 'lucide-react'
import type { PermissionMode } from '@shared/types'
import { selectActiveProject, selectActiveSession, useApp } from '../../stores/app'
import { alwaysBlocked, bypassGrants, effectiveMode, MODE_DESC, MODE_LABEL, modeSourceLabel } from '../../lib/permissions'
import { useT } from '../../lib/i18n'
import { cn } from '../../lib/utils'
import { Button } from '../ui/button'
import { Dialog, Menu, MenuContent, MenuItem, MenuLabel, MenuSeparator, MenuTrigger } from '../ui/primitives'

export const MODE_ICON = { ask: ShieldCheck, auto: ShieldHalf, bypass: ShieldAlert } as const

/** "İzinleri atla" modunu etkinleştirmeden önce neye yetki verildiğini gösteren onay diyaloğu */
export function BypassDialog({ open, onOpenChange, onConfirm, scopeText }: { open: boolean; onOpenChange(v: boolean): void; onConfirm(): void; scopeText: string }) {
  const t = useT()
  const [ack, setAck] = useState(false)
  return (
    <Dialog
      open={open}
      onOpenChange={(v) => {
        if (!v) setAck(false)
        onOpenChange(v)
      }}
      title={t('set2.ModePicker.bypassTitle')}
      description={t('set2.ModePicker.bypassDesc', { scope: scopeText })}
      footer={
        <>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            {t('set2.ModePicker.cancel')}
          </Button>
          <Button
            variant="danger"
            disabled={!ack}
            onClick={() => {
              onConfirm()
              setAck(false)
              onOpenChange(false)
            }}
          >
            <ShieldAlert /> {t('set2.ModePicker.enable')}
          </Button>
        </>
      }
    >
      <div className="max-h-[50vh] space-y-3 overflow-y-auto text-[12.5px]">
        <div>
          <div className="mb-1 font-medium text-warning">{t('set2.ModePicker.grants')}</div>
          <ul className="list-disc space-y-0.5 pl-5 text-muted">
            {bypassGrants().map((g) => (
              <li key={g}>{g}</li>
            ))}
          </ul>
        </div>
        <div>
          <div className="mb-1 font-medium text-ok">{t('set2.ModePicker.blocked')}</div>
          <ul className="list-disc space-y-0.5 pl-5 text-muted">
            {alwaysBlocked().map((g) => (
              <li key={g}>{g}</li>
            ))}
          </ul>
        </div>
        <label className="flex cursor-pointer items-start gap-2 rounded-md border border-warning/30 bg-warning/5 p-2.5">
          <input type="checkbox" className="mt-0.5 accent-[var(--color-warning)]" checked={ack} onChange={(e) => setAck(e.target.checked)} />
          <span>{t('set2.ModePicker.ack')}</span>
        </label>
      </div>
    </Dialog>
  )
}

/**
 * Yazma kutusunda Shift+Tab: izin modu "Onay iste" ↔ "Otomatik" arasında döner. "İzinleri atla" kısayolla asla seçilmez
 * (yalnızca menüden, onay diyaloğuyla); bypass açıkken Shift+Tab güvenli moda ("Onay iste") döndürür.
 */
export function useCyclePermissionMode(): () => void {
  const session = useApp(selectActiveSession)
  const project = useApp(selectActiveProject)
  const settings = useApp((s) => s.settings)
  const setSessionMode = useApp((s) => s.setSessionMode)
  const setDefaultMode = useApp((s) => s.setDefaultMode)
  return () => {
    const { mode } = effectiveMode(session, project, settings)
    const next: PermissionMode = mode === 'ask' ? 'auto' : 'ask'
    if (session) void setSessionMode(next)
    else void setDefaultMode(next)
  }
}

export function ModePicker() {
  const t = useT()
  const session = useApp(selectActiveSession)
  const project = useApp(selectActiveProject)
  const settings = useApp((s) => s.settings)
  const setSessionMode = useApp((s) => s.setSessionMode)
  const setDefaultMode = useApp((s) => s.setDefaultMode)
  const [bypassOpen, setBypassOpen] = useState(false)
  const { mode, source } = effectiveMode(session, project, settings)
  const Icon = MODE_ICON[mode]

  const choose = (m: PermissionMode | null): void => {
    if (m === 'bypass') {
      setBypassOpen(true)
      return
    }
    if (session) void setSessionMode(m)
    else if (m) void setDefaultMode(m)
  }

  return (
    <>
      <Menu>
        <MenuTrigger asChild>
          <button
            data-testid="mode-picker"
            className={cn(
              'flex h-7 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md border px-2 text-[12px] font-medium',
              mode === 'bypass' ? 'border-danger/40 bg-danger/10 text-danger' : mode === 'auto' ? 'border-warning/40 bg-warning/10 text-warning' : 'border-accent/30 bg-accent/10 text-accent'
            )}
            title={t('set2.ModePicker.pickerTitle', { source: modeSourceLabel(source), desc: MODE_DESC[mode] })}
          >
            <Icon className="size-3.5" /> {MODE_LABEL[mode]}
            <ChevronDown className="size-3 opacity-70" />
          </button>
        </MenuTrigger>
        <MenuContent align="start" className="w-[340px]">
          <MenuLabel>{session ? t('set2.ModePicker.sessionMode') : t('set2.ModePicker.defaultMode')}</MenuLabel>
          {(['ask', 'auto', 'bypass'] as const).map((m) => {
            const I = MODE_ICON[m]
            const selected = session ? session.permissionMode === m : settings?.permissions.defaultMode === m
            return (
              <MenuItem key={m} onSelect={() => choose(m)} className="items-start py-2">
                <I className={cn('mt-0.5', m === 'bypass' ? 'text-danger' : m === 'auto' ? 'text-warning' : 'text-accent')} />
                <span className="flex-1">
                  <span className="flex items-center gap-1.5 font-medium">
                    {MODE_LABEL[m]} {selected && <Check className="size-3.5 text-accent" />}
                  </span>
                  <span className="block text-[11.5px] leading-snug text-muted">{MODE_DESC[m]}</span>
                </span>
              </MenuItem>
            )
          })}
          {session && (
            <>
              <MenuSeparator />
              <MenuItem onSelect={() => choose(null)}>
                <Check className={cn(session.permissionMode === null ? 'text-accent' : 'invisible')} />
                {t('set2.ModePicker.useDefault', { mode: MODE_LABEL[project?.settings.defaultMode ?? settings?.permissions.defaultMode ?? 'ask'] })}
              </MenuItem>
            </>
          )}
          <div className="px-2 pt-1.5 text-[11px] text-subtle">{t('set2.ModePicker.shortcut')}</div>
          <div className="flex items-start gap-1.5 px-2 pb-1.5 pt-2 text-[11px] leading-snug text-subtle">
            <TriangleAlert className="mt-px size-3 shrink-0" /> {t('set2.ModePicker.protectedNote')}
          </div>
        </MenuContent>
      </Menu>
      <BypassDialog
        open={bypassOpen}
        onOpenChange={setBypassOpen}
        scopeText={session ? t('set2.ModePicker.scopeSession', { title: session.title }) : t('set2.ModePicker.scopeGlobal')}
        onConfirm={() => (session ? void setSessionMode('bypass', true) : void setDefaultMode('bypass', true))}
      />
    </>
  )
}
