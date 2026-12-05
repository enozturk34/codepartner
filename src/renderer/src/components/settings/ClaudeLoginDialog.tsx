// 1.0.6 — Claude Code'a uygulamanın içinden giriş: kullanıcı komut yazmaz. Resmi giriş akışı ayrı küçük bir pencerede
// açılır (CLI tarayıcıda Claude'un giriş sayfasını açar); CodePartner girişi `claude auth status` ile kendiliğinden
// algılar. Kimlik bilgisi CodePartner'dan geçmez. Başka yöntemle (ör. API anahtarı) giriş yapılmışsa önce çıkış yapılır.
import { useEffect, useRef, useState } from 'react'
import { create } from 'zustand'
import { CheckCircle2, Loader2, LogIn, RefreshCw } from 'lucide-react'
import { runLoginFlow, type ClaudeLoginMode, type LoginPhase } from '@shared/claude-login'
import { call, errorMessage } from '../../lib/api'
import { useT } from '../../lib/i18n'
import { useApp } from '../../stores/app'
import { Button } from '../ui/button'
import { Dialog } from '../ui/primitives'


interface LoginStore {
  open: boolean
  mode: ClaudeLoginMode
  /** Başarılı giriş/çıkıştan sonra artar: ilgili ekranlar durumu yeniden okur */
  version: number
  start(mode?: ClaudeLoginMode): void
  close(): void
  bump(): void
}

export const useClaudeLogin = create<LoginStore>((set) => ({
  open: false,
  mode: 'claudeai',
  version: 0,
  start: (mode = 'claudeai') => set({ open: true, mode }),
  close: () => set({ open: false }),
  bump: () => set((s) => ({ version: s.version + 1 }))
}))

export const POLL_MS = 3000
export const TIMEOUT_MS = 10 * 60_000

type Phase = LoginPhase | 'error'

export function ClaudeLoginDialog() {
  const t = useT()
  const { open, mode, close, bump } = useClaudeLogin()
  const openView = useApp((s) => s.openView)
  const [phase, setPhase] = useState<Phase>('checking')
  const [error, setError] = useState<string | null>(null)
  const [method, setMethod] = useState<string | null>(null)
  const run = useRef(0)

  const begin = async (): Promise<void> => {
    const id = ++run.current
    setError(null)
    try {
      await runLoginFlow(
        mode,
        {
          status: async () => (await call('claudeAgent:status', { refresh: true })).cli,
          logout: () => call('claudeAgent:logout'),
          openLogin: (m) => call('claudeAgent:openLogin', { mode: m })
        },
        (p, m) => {
          if (run.current !== id) return
          setPhase(p)
          if (p === 'done') {
            setMethod(m ?? null)
            bump()
          }
        },
        { alive: () => run.current === id, pollMs: POLL_MS, timeoutMs: TIMEOUT_MS }
      )
    } catch (err) {
      if (run.current !== id) return
      setError(errorMessage(err))
      setPhase('error')
    }
  }

  useEffect(() => {
    if (open) void begin()
    else run.current++ // pencere kapanınca bekleme durur
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, mode])

  const reopen = (): void => {
    void call('claudeAgent:openLogin', { mode }).catch((e) => setError(errorMessage(e)))
  }
  const title = mode === 'claudeai' ? t('set1.ClaudeLogin.titleClaudeAi') : t('set1.ClaudeLogin.titleConsole')

  return (
    <Dialog
      open={open}
      onOpenChange={(v) => !v && close()}
      title={title}
      footer={
        phase === 'done' ? (
          <Button data-testid="claude-login-close" onClick={close}>
            {t('set1.ClaudeLogin.ok')}
          </Button>
        ) : phase === 'waiting' ? (
          <>
            <Button variant="ghost" onClick={close}>
              {t('set1.ClaudeLogin.cancel')}
            </Button>
            <Button variant="secondary" data-testid="claude-login-reopen" onClick={reopen}>
              <RefreshCw /> {t('set1.ClaudeLogin.reopen')}
            </Button>
          </>
        ) : phase === 'timeout' || phase === 'error' ? (
          <>
            <Button variant="ghost" onClick={close}>
              {t('set1.ClaudeLogin.close')}
            </Button>
            <Button data-testid="claude-login-retry" onClick={() => void begin()}>
              <LogIn /> {t('set1.ClaudeLogin.retry')}
            </Button>
          </>
        ) : undefined
      }
    >
      <div data-testid="claude-login-dialog" data-phase={phase} className="space-y-3 text-[13px]">
        {(phase === 'checking' || phase === 'logging-out') && (
          <div className="flex items-center gap-2 text-muted">
            <Loader2 className="size-4 animate-spin" />
            {phase === 'checking' ? t('set1.ClaudeLogin.checking') : t('set1.ClaudeLogin.loggingOut')}
          </div>
        )}
        {phase === 'not-installed' && (
          <div>
            <p className="text-muted">{t('set1.ClaudeLogin.notInstalled')}</p>
            <Button
              className="mt-3"
              data-testid="claude-login-open-setup"
              onClick={() => {
                close()
                openView('setup')
              }}
            >
              {t('set1.ClaudeLogin.openSetup')}
            </Button>
          </div>
        )}
        {phase === 'waiting' && (
          <>
            <ol className="list-decimal space-y-1.5 pl-5 text-muted">
              <li>{t('set1.ClaudeLogin.step1')}</li>
              <li>
                {t('set1.ClaudeLogin.step2a')}
                {mode === 'claudeai' ? <b className="text-fg">{t('set1.ClaudeLogin.whoClaudeAi')}</b> : <b className="text-fg">{t('set1.ClaudeLogin.whoConsole')}</b>}
                {t('set1.ClaudeLogin.step2b')}
                <b className="text-fg">{t('set1.ClaudeLogin.authorize')}</b>
                {t('set1.ClaudeLogin.step2c')}
              </li>
              <li>{t('set1.ClaudeLogin.step3')}</li>
            </ol>
            <div className="flex items-center gap-2 rounded-md border border-border bg-panel-2 px-3 py-2 text-[12px] text-subtle">
              <Loader2 className="size-3.5 animate-spin" /> {t('set1.ClaudeLogin.waiting')}
            </div>
            <p className="text-[11.5px] text-subtle">{t('set1.ClaudeLogin.hint')}</p>
          </>
        )}
        {phase === 'done' && (
          <div className="flex items-start gap-2">
            <CheckCircle2 className="mt-0.5 size-5 shrink-0 text-success" />
            <div>
              <div className="font-medium">{t('set1.ClaudeLogin.connected')}</div>
              <div className="text-muted">
                {method === 'claude.ai' ? t('set1.ClaudeLogin.doneSubscription') : t('set1.ClaudeLogin.doneOther', { method: method ?? 'Console' })}
              </div>
            </div>
          </div>
        )}
        {phase === 'timeout' && <p className="text-muted">{t('set1.ClaudeLogin.timeout')}</p>}
        {phase === 'error' && <p className="text-danger">{error}</p>}
      </div>
    </Dialog>
  )
}
