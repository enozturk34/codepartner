// 1.0.6 — Claude Code'a uygulamanın içinden giriş: kullanıcı komut yazmaz. Resmi giriş akışı ayrı küçük bir pencerede
// açılır (CLI tarayıcıda Claude'un giriş sayfasını açar); CodePartner girişi `claude auth status` ile kendiliğinden
// algılar. Kimlik bilgisi CodePartner'dan geçmez. Başka yöntemle (ör. API anahtarı) giriş yapılmışsa önce çıkış yapılır.
import { useEffect, useRef, useState } from 'react'
import { create } from 'zustand'
import { CheckCircle2, Loader2, LogIn, RefreshCw } from 'lucide-react'
import { runLoginFlow, type ClaudeLoginMode, type LoginPhase } from '@shared/claude-login'
import { call, errorMessage } from '../../lib/api'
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
  const title = mode === 'claudeai' ? 'Claude hesabınızla giriş' : 'Claude Console ile giriş (API faturası)'

  return (
    <Dialog
      open={open}
      onOpenChange={(v) => !v && close()}
      title={title}
      footer={
        phase === 'done' ? (
          <Button data-testid="claude-login-close" onClick={close}>
            Tamam
          </Button>
        ) : phase === 'waiting' ? (
          <>
            <Button variant="ghost" onClick={close}>
              İptal
            </Button>
            <Button variant="secondary" data-testid="claude-login-reopen" onClick={reopen}>
              <RefreshCw /> Giriş penceresini yeniden aç
            </Button>
          </>
        ) : phase === 'timeout' || phase === 'error' ? (
          <>
            <Button variant="ghost" onClick={close}>
              Kapat
            </Button>
            <Button data-testid="claude-login-retry" onClick={() => void begin()}>
              <LogIn /> Tekrar dene
            </Button>
          </>
        ) : undefined
      }
    >
      <div data-testid="claude-login-dialog" data-phase={phase} className="space-y-3 text-[13px]">
        {(phase === 'checking' || phase === 'logging-out') && (
          <div className="flex items-center gap-2 text-muted">
            <Loader2 className="size-4 animate-spin" />
            {phase === 'checking' ? 'Claude Code denetleniyor…' : 'Önceki girişten çıkılıyor (hesap değiştirme)…'}
          </div>
        )}
        {phase === 'not-installed' && (
          <div>
            <p className="text-muted">Bu bilgisayarda Claude Code kurulu değil. Önce Kurulum ekranından kurun, sonra buradan giriş yapın.</p>
            <Button
              className="mt-3"
              data-testid="claude-login-open-setup"
              onClick={() => {
                close()
                openView('setup')
              }}
            >
              Kurulum ekranını aç
            </Button>
          </div>
        )}
        {phase === 'waiting' && (
          <>
            <ol className="list-decimal space-y-1.5 pl-5 text-muted">
              <li>Küçük bir "Claude giriş" penceresi açıldı ve tarayıcınızda Claude'un giriş sayfası açılıyor.</li>
              <li>
                Tarayıcıda {mode === 'claudeai' ? <b className="text-fg">Claude hesabınızla</b> : <b className="text-fg">Claude Console hesabınızla</b>} giriş yapın ve <b className="text-fg">Authorize / İzin ver</b>e basın.
              </li>
              <li>Hepsi bu. CodePartner girişi kendiliğinden algılar, hiçbir şey yazmanız gerekmez.</li>
            </ol>
            <div className="flex items-center gap-2 rounded-md border border-border bg-panel-2 px-3 py-2 text-[12px] text-subtle">
              <Loader2 className="size-3.5 animate-spin" /> Giriş bekleniyor…
            </div>
            <p className="text-[11.5px] text-subtle">
              Tarayıcı açılmadıysa "Giriş penceresini yeniden aç"a basın. Giriş penceresi bir kod isterse tarayıcıda gösterilen kodu o pencereye yapıştırın. Giriş bilgileriniz CodePartner'dan geçmez; onları Claude Code
              saklar.
            </p>
          </>
        )}
        {phase === 'done' && (
          <div className="flex items-start gap-2">
            <CheckCircle2 className="mt-0.5 size-5 shrink-0 text-success" />
            <div>
              <div className="font-medium">Bağlandı</div>
              <div className="text-muted">
                {method === 'claude.ai' ? 'Claude Code, Claude hesabınızla (abonelik) giriş yaptı. Model seçicide Claude Code → Abonelik ile kullanabilirsiniz.' : `Claude Code giriş yaptı (${method ?? 'Console'}).`}
              </div>
            </div>
          </div>
        )}
        {phase === 'timeout' && <p className="text-muted">Giriş 10 dakika içinde tamamlanmadı. Tarayıcıda izin verdiyseniz "Tekrar dene"ye basın.</p>}
        {phase === 'error' && <p className="text-danger">{error}</p>}
      </div>
    </Dialog>
  )
}
