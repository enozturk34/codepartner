// Üst menüdeki çalışma modu kontrolü (Aşama 10.6): Manual / Intelligent / Free.
// Mod tüm YENİ görevlere uygulanır; çalışan görev başka moda/modele taşınmaz (kullanıcı isterse durdurup yeniden başlatır).
import { useEffect, useState } from 'react'
import { BrainCircuit, Hand, PiggyBank, Settings2 } from 'lucide-react'
import { OPERATING_MODE_HINT, OPERATING_MODE_LABEL, type OperatingMode } from '@shared/mode-types'
import { selectActiveProject, selectActiveSession, useApp } from '../../stores/app'
import { useChat } from '../../stores/chat'
import { useModes } from '../../stores/modes'
import { cn } from '../../lib/utils'
import { Button } from '../ui/button'
import { Dialog } from '../ui/primitives'
import { ModePanel } from './ModePanel'

export const MODE_ICON = { manual: Hand, intelligent: BrainCircuit, free: PiggyBank } as const
const SOURCE_LABEL = { session: 'bu oturum', project: 'bu proje', global: 'genel varsayılan' } as const

export function ModeSwitcher() {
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

  return (
    <>
      <div className="no-drag flex shrink-0 items-center gap-0.5 rounded-md border border-border bg-panel-2 p-0.5" role="radiogroup" aria-label="Çalışma modu" data-testid="opmode-switcher">
        {(['manual', 'intelligent', 'free'] as const).map((m) => {
          const I = MODE_ICON[m]
          const active = m === mode
          return (
            <button
              key={m}
              role="radio"
              aria-checked={active}
              data-testid={`opmode-${m}`}
              onClick={() => choose(m)}
              title={`${OPERATING_MODE_LABEL[m]}: ${OPERATING_MODE_HINT[m]}${active && view ? ` (kaynak: ${SOURCE_LABEL[view.source]})` : ''}`}
              className={cn(
                'flex h-6 items-center gap-1 rounded px-1.5 text-[11.5px] font-medium',
                active ? (m === 'free' ? 'bg-ok/15 text-ok' : m === 'intelligent' ? 'bg-accent/15 text-accent' : 'bg-elevated text-fg') : 'text-muted hover:bg-hover hover:text-fg'
              )}
            >
              <I className="size-3.5" />
              <span className="hidden lg:inline">{OPERATING_MODE_LABEL[m]}</span>
            </button>
          )
        })}
        <button
          data-testid="opmode-panel-open"
          onClick={() => setPanel(true)}
          className="flex size-6 items-center justify-center rounded text-muted hover:bg-hover hover:text-fg"
          title="Çalışma modu ayrıntıları: model, uzman ajanlar, ücretsiz katalog, kapsam"
          aria-label="Çalışma modu ayrıntıları"
        >
          <Settings2 className="size-3.5" />
        </button>
      </div>

      <Dialog open={panel} onOpenChange={setPanel} title={`Çalışma modu: ${OPERATING_MODE_LABEL[mode]}`} description={OPERATING_MODE_HINT[mode]} wide>
        <ModePanel onClose={() => setPanel(false)} />
      </Dialog>

      <Dialog
        open={!!pending}
        onOpenChange={(v) => !v && setPending(null)}
        title={`${pending ? OPERATING_MODE_LABEL[pending] : ''} moduna geçilsin mi?`}
        description={`Bu oturumda bir görev çalışıyor. Görev başladığı modda (${view?.running ? OPERATING_MODE_LABEL[view.running] : OPERATING_MODE_LABEL[mode]}) ve aynı modelle devam eder; sessizce başka modele taşınmaz. Yeni mod sonraki görevlerde geçerli olur.`}
        footer={
          <>
            <Button variant="ghost" onClick={() => setPending(null)}>
              Vazgeç
            </Button>
            <Button
              data-testid="opmode-keep-running"
              onClick={() => {
                const m = pending!
                setPending(null)
                void apply(m)
              }}
            >
              Görev mevcut modla sürsün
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
              Durdur ve yeni modla yeniden başlat
            </Button>
          </>
        }
      />
    </>
  )
}
