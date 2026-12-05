// Çalışma modu kontrolü (Aşama 10.6; 1.0.2'den beri yazma kutusunda açılır menü): Manual / Intelligent / Free.
// Mod tüm YENİ görevlere uygulanır; çalışan görev başka moda/modele taşınmaz (kullanıcı isterse durdurup yeniden başlatır).
import { useEffect, useState } from 'react'
import { BrainCircuit, Check, ChevronDown, Hand, PiggyBank, Settings2 } from 'lucide-react'
import { OPERATING_MODE_LABEL, type OperatingMode } from '@shared/mode-types'
import { useT, type MessageKey } from '../../lib/i18n'
import { selectActiveProject, selectActiveSession, useApp } from '../../stores/app'
import { useChat } from '../../stores/chat'
import { useModes } from '../../stores/modes'
import { cn } from '../../lib/utils'
import { Button } from '../ui/button'
import { Dialog, Menu, MenuContent, MenuItem, MenuLabel, MenuSeparator, MenuTrigger } from '../ui/primitives'
import { ModePanel } from './ModePanel'

export const MODE_ICON = { manual: Hand, intelligent: BrainCircuit, free: PiggyBank } as const
const SOURCE_LABEL_KEY: Record<'session' | 'project' | 'global', MessageKey> = {
  session: 'shell.ModeSwitcher.sourceSession',
  project: 'shell.ModeSwitcher.sourceProject',
  global: 'shell.ModeSwitcher.sourceGlobal'
}
export const MODE_HINT_KEY: Record<OperatingMode, MessageKey> = {
  manual: 'shell.ModeSwitcher.hintManual',
  intelligent: 'shell.ModeSwitcher.hintIntelligent',
  free: 'shell.ModeSwitcher.hintFree'
}

export function ModeSwitcher() {
  const t = useT()
  const SOURCE_LABEL = { session: t(SOURCE_LABEL_KEY.session), project: t(SOURCE_LABEL_KEY.project), global: t(SOURCE_LABEL_KEY.global) }
  const OPERATING_MODE_HINT = { manual: t(MODE_HINT_KEY.manual), intelligent: t(MODE_HINT_KEY.intelligent), free: t(MODE_HINT_KEY.free) }
  const session = useApp(selectActiveSession)
  const project = useApp(selectActiveProject)
  const view = useModes((s) => s.view)
  const load = useModes((s) => s.load)
  const setMode = useModes((s) => s.set)
  const restart = useModes((s) => s.restartWithCurrentMode)
  const running = useChat((s) => (session ? !!s.streams[session.id] : false))
  const [panel, setPanel] = useState(false)
  const [pending, setPending] = useState<OperatingMode | null>(null)

  useEffect(() => {
    void load(session?.id ?? null)
  }, [session?.id, running]) // eslint-disable-line react-hooks/exhaustive-deps

  const mode = view?.mode ?? 'manual'
  const apply = async (m: OperatingMode): Promise<boolean> => {
    // Tercihin geldiği kapsam korunur: oturum/proje tercihi varsa o güncellenir, yoksa genel varsayılan
    const src = view?.source ?? 'global'
    if (src === 'session' && session) return setMode('session', m, { id: session.id, sessionId: session.id })
    if (src === 'project' && project) return setMode('project', m, { id: project.id, sessionId: session?.id })
    return setMode('global', m, { sessionId: session?.id })
  }
  const choose = (m: OperatingMode): void => {
    if (m === mode) return
    if (running && session) {
      setPending(m)
      return
    }
    void apply(m)
  }

  const Cur = MODE_ICON[mode]
  return (
    <>
      <Menu>
        <MenuTrigger asChild>
          <button
            data-testid="opmode-switcher"
            data-mode={mode}
            aria-label={t('shell.ModeSwitcher.ariaMode', { mode: OPERATING_MODE_LABEL[mode] })}
            title={`${t('shell.ModeSwitcher.ariaMode', { mode: OPERATING_MODE_LABEL[mode] })} — ${OPERATING_MODE_HINT[mode]}${view ? ` ${t('shell.ModeSwitcher.sourceParen', { source: SOURCE_LABEL[view.source] })}` : ''}`}
            className={cn(
              'no-drag flex h-7 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md border px-2 text-[12px] font-medium',
              mode === 'free' ? 'border-ok/40 bg-ok/10 text-ok' : mode === 'intelligent' ? 'border-accent/30 bg-accent/10 text-accent' : 'border-border bg-panel-2 text-fg hover:border-border-strong'
            )}
          >
            <Cur className="size-3.5" /> {OPERATING_MODE_LABEL[mode]}
            <ChevronDown className="size-3 opacity-70" />
          </button>
        </MenuTrigger>
        <MenuContent align="start" className="w-[320px]">
          <MenuLabel>{t('shell.ModeSwitcher.menuLabel')}{view ? ` · ${SOURCE_LABEL[view.source]}` : ''}</MenuLabel>
          {(['manual', 'intelligent', 'free'] as const).map((m) => {
            const I = MODE_ICON[m]
            return (
              <MenuItem key={m} testId={`opmode-${m}`} onSelect={() => choose(m)} className="items-start py-2">
                <I className={cn('mt-0.5', m === 'free' ? 'text-ok' : m === 'intelligent' ? 'text-accent' : 'text-muted')} />
                <span className="flex-1">
                  <span className="flex items-center gap-1.5 font-medium">
                    {OPERATING_MODE_LABEL[m]} {m === mode && <Check className="size-3.5 text-accent" />}
                  </span>
                  <span className="block text-[11.5px] leading-snug text-muted">{OPERATING_MODE_HINT[m]}</span>
                </span>
              </MenuItem>
            )
          })}
          <MenuSeparator />
          <MenuItem testId="opmode-panel-open" onSelect={() => setPanel(true)}>
            <Settings2 className="text-muted" /> {t('shell.ModeSwitcher.details')}
          </MenuItem>
        </MenuContent>
      </Menu>

      <Dialog open={panel} onOpenChange={setPanel} title={t('shell.ModeSwitcher.ariaMode', { mode: OPERATING_MODE_LABEL[mode] })} description={OPERATING_MODE_HINT[mode]} wide>
        <ModePanel onClose={() => setPanel(false)} />
      </Dialog>

      <Dialog
        open={!!pending}
        onOpenChange={(v) => !v && setPending(null)}
        title={t('shell.ModeSwitcher.switchTitle', { mode: pending ? OPERATING_MODE_LABEL[pending] : '' })}
        description={t('shell.ModeSwitcher.switchDesc', { mode: view?.running ? OPERATING_MODE_LABEL[view.running] : OPERATING_MODE_LABEL[mode] })}
        footer={
          <>
            <Button variant="ghost" onClick={() => setPending(null)}>
              {t('shell.ModeSwitcher.cancel')}
            </Button>
            <Button
              data-testid="opmode-keep-running"
              onClick={() => {
                const m = pending!
                setPending(null)
                void apply(m)
              }}
            >
              {t('shell.ModeSwitcher.keepRunning')}
            </Button>
            <Button
              variant="danger"
              data-testid="opmode-restart"
              onClick={() => {
                const m = pending!
                setPending(null)
                void apply(m).then((ok) => {
                  if (ok && session) void restart(session.id)
                })
              }}
            >
              {t('shell.ModeSwitcher.restart')}
            </Button>
          </>
        }
      />
    </>
  )
}
