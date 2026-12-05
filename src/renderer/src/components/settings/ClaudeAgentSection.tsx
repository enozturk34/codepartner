// Claude Agent (Aşama 9.2): resmi Claude Code CLI'ı alt ajan arka ucu olarak, yalnızca Anthropic API anahtarıyla.
// Marka kuralı: CodePartner kendini "Claude Code" olarak sunmaz; arayüzde "Claude Agent" / "Powered by Claude" kullanılır.
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { AlertTriangle, Check, Download, ExternalLink, KeyRound, Loader2, LogIn, RefreshCw } from 'lucide-react'
import type { ClaudeAgentStatus, ClaudeEffort, SubagentRole } from '@shared/types'
import { call, errorMessage } from '../../lib/api'
import { cn } from '../../lib/utils'
import { t as tt, useT, type MessageKey } from '../../lib/i18n'
import { toast } from '../../stores/toast'
import { useApp } from '../../stores/app'
import { Button } from '../ui/button'
import { Badge, ConfirmDialog, Input, Switch } from '../ui/primitives'
import { Card, Row, Segmented, Title } from './parts'
import { useClaudeLogin } from './ClaudeLoginDialog'
import { useSetup } from '../../stores/setup'

/** CLI'ın bildirdiği giriş yöntemi, kullanıcıya anlaşılır adıyla */
function authMethodLabel(m: string | null | undefined): string {
  if (m === 'claude.ai') return tt('set1.ClaudeAgent.methodClaudeAi')
  if (m === 'api_key') return tt('set1.ClaudeAgent.methodApiKey')
  return m ?? '?'
}

/**
 * 1.0.7: Claude Code bu ekrandan kurulur (Kurulum merkezinin 'claude' bileşeni: winget ya da resmî betik). Kurulum
 * bitince durum kendiliğinden yeniden denetlenir; giriş düğmesi etkinleşir.
 */
function ClaudeInstallButton() {
  const t = useT()
  const running = useSetup((s) => s.running)
  const current = useSetup((s) => s.current)
  const result = useSetup((s) => s.results.claude)
  const lastLog = useSetup((s) => s.logs.claude?.at(-1) ?? null)
  const busy = running && current === 'claude'
  const prev = useRef(busy)
  useEffect(() => {
    // Kurulum bitti → Claude durumu yeniden okunur (Ayarlar bölümü 'claude-status-refresh' olayını dinler)
    if (prev.current && !busy) window.dispatchEvent(new Event('claude-status-refresh'))
    prev.current = busy
  }, [busy])
  return (
    <span className="inline-flex flex-col gap-1">
      <span className="inline-flex items-center gap-2">
        <Button size="sm" className="h-6" data-testid="claude-install-step" disabled={running} onClick={() => void useSetup.getState().install(['claude'])}>
          {busy ? <Loader2 className="animate-spin" /> : <Download />} {busy ? t('set1.ClaudeAgent.installing') : t('set1.ClaudeAgent.install')}
        </Button>
        {running && !busy && <span className="text-[11.5px] text-subtle">{t('set1.ClaudeAgent.otherInstall')}</span>}
      </span>
      {busy && lastLog && <span className="max-w-[420px] truncate font-mono text-[11px] text-subtle">{lastLog}</span>}
      {!busy && result && !result.ok && <span className="text-[11.5px] text-danger">{t('set1.ClaudeAgent.installFailed', { error: result.error ?? '' })}</span>}
    </span>
  )
}

/** Geçmeyen her uygunluk kontrolü için kullanıcının yapması gereken adım */
function SubscriptionSteps({ st, attested }: { st: ClaudeAgentStatus; attested: boolean }) {
  const t = useT()
  const failed = new Set(st.subscription.checks.filter((c) => !c.pass).map((c) => c.id))
  const method = st.cli.auth?.authMethod
  const steps: ReactNode[] = []
  if (failed.has('binary')) {
    steps.push(
      st.cli.installed ? (
        t('set1.ClaudeAgent.stepUnsigned')
      ) : (
        <>
          {t('set1.ClaudeAgent.stepInstall')} <ClaudeInstallButton />
        </>
      )
    )
  }
  if (failed.has('login')) {
    steps.push(
      <>
        {st.cli.auth?.loggedIn && method !== 'claude.ai' ? (
          <>
            {t('set1.ClaudeAgent.stepWrongAuth1')}
            <b>{authMethodLabel(method)}</b>
            {t('set1.ClaudeAgent.stepWrongAuth2')}{' '}
          </>
        ) : (
          t('set1.ClaudeAgent.stepLogin')
        )}
        <Button
          size="sm"
          className="ml-1 h-6"
          data-testid="claude-login-step"
          disabled={!st.cli.installed}
          title={st.cli.installed ? undefined : t('set1.ClaudeAgent.installFirst')}
          onClick={() => useClaudeLogin.getState().start('claudeai')}
        >
          <LogIn /> {t('set1.ClaudeAgent.loginWithClaude')}
        </Button>
      </>
    )
  }
  if (!attested) steps.push(t('set1.ClaudeAgent.stepAttest'))
  if (steps.length === 0) return null
  return (
    <div data-testid="claude-subscription-steps" className="rounded-md border border-border bg-panel px-3 py-2 text-fg">
      <div className="mb-1 font-medium">{t('set1.ClaudeAgent.stepsTitle')}</div>
      <ol className="list-decimal space-y-1 pl-5">
        {steps.map((s, i) => (
          <li key={i}>{s}</li>
        ))}
      </ol>
    </div>
  )
}

function AuthModePanel({ st, onChange }: { st: ClaudeAgentStatus | null; onChange(): void }) {
  const t = useT()
  // Beyanlar daha önce kaydedildiyse kutular işaretli başlar (sekmeye tıklamak kayıtlı beyanı sıfırlamasın)
  const saved = (id: string): boolean => !!st?.subscription.checks.find((c) => c.id === id)?.pass
  const [commercial, setCommercial] = useState(false)
  const [own, setOwn] = useState(false)
  const [busy, setBusy] = useState(false)
  const loaded = !!st
  useEffect(() => {
    if (!loaded) return
    setCommercial((v) => v || saved('commercial'))
    setOwn((v) => v || saved('own_account'))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loaded])
  const setSettings = useApp((s) => s.setSettings)
  // Kutu işaretlenince beyan hemen kaydedilir (ayrı "Kaydet" yok); sonra uygunluk listesi yenilenir
  const saveAttest = async (c: boolean, o: boolean): Promise<void> => {
    setCommercial(c)
    setOwn(o)
    try {
      setSettings(await call('claudeAgent:setAttest', { commercialTerms: c, ownAccount: o }))
      onChange()
    } catch (err) {
      toast.error(errorMessage(err))
    }
  }
  if (!st) return null
  const sub = st.subscription
  const isSub = st.authMode === 'subscription'
  // Kullanıcının kendisinin düzeltebileceği (beyan dışı) engeller
  const blockers = sub.checks.filter((c) => !c.pass && c.id !== 'commercial' && c.id !== 'own_account')
  const ready = blockers.length === 0 && commercial && own
  const set = async (mode: 'api_key' | 'subscription'): Promise<void> => {
    setBusy(true)
    try {
      setSettings(await call('claudeAgent:setAuthMode', mode === 'subscription' ? { mode, attest: { commercialTerms: commercial, ownAccount: own } } : { mode }))
      toast.success(mode === 'subscription' ? t('set1.ClaudeAgent.toastSubOn') : t('set1.ClaudeAgent.toastApiOn'))
    } catch (err) {
      toast.error(errorMessage(err))
    } finally {
      setBusy(false)
    }
    onChange()
  }
  return (
    <div className="mb-4 space-y-2">
      <div
        data-testid="claude-active-auth"
        className={cn('rounded-lg border px-3 py-2 text-[12.5px]', isSub ? 'border-ok/40 bg-ok/10' : 'border-border bg-panel')}
      >
        <div className="font-medium">
          {t('set1.ClaudeAgent.activeNow')}{' '}
          <span className={isSub ? 'text-ok' : 'text-fg'}>{isSub ? t('set1.ClaudeAgent.activeSub') : t('set1.ClaudeAgent.activeApi')}</span>
        </div>
        <div className="mt-0.5 text-muted">
          {isSub ? t('set1.ClaudeAgent.activeSubDesc') : t('set1.ClaudeAgent.activeApiDesc')} {t('set1.ClaudeAgent.activeDecidedBy')}
        </div>
      </div>
      <div data-testid="claude-auth-mode" className="flex items-center gap-2 text-[12.5px]">
        <span className="font-medium">{t('set1.ClaudeAgent.authLabel')}</span>
        <Segmented
          value={st.authMode}
          options={[
            { value: 'api_key', label: t('set1.ClaudeAgent.methodApiKey') },
            { value: 'subscription', label: t('set1.ClaudeAgent.authSubscription') }
          ]}
          onChange={(v) => void set(v)}
        />
      </div>
      <div data-testid="claude-subscription" className="flex gap-2 rounded-lg border border-warning/40 bg-warning/10 p-3 text-[12.5px] text-warning">
        <AlertTriangle className="mt-0.5 size-4 shrink-0" />
        <div className="space-y-1.5">
          <div>
            <b>{sub.enabled ? t('set1.ClaudeAgent.subEnabled') : t('set1.ClaudeAgent.subDisabled')}</b> {t('set1.ClaudeAgent.subPolicy')}
          </div>
          <ul data-testid="claude-compliance" className="space-y-0.5 text-fg">
            {sub.checks.map((c) => (
              <li key={c.id} data-testid="compliance-check" data-pass={c.pass} className="flex gap-1.5">
                <span className={c.pass ? 'text-ok' : 'text-danger'}>{c.pass ? '✓' : '✗'}</span>
                <span>
                  {c.label} <span className="text-subtle">— {c.detail}</span>
                </span>
              </li>
            ))}
          </ul>
          {!isSub && <SubscriptionSteps st={st} attested={commercial && own} />}
          {!isSub && (
            <div className="space-y-1 text-fg">
              <label className="flex items-start gap-1.5">
                <input data-testid="claude-attest-commercial" type="checkbox" checked={commercial} onChange={(e) => void saveAttest(e.target.checked, own)} className="mt-0.5" />
                {t('set1.ClaudeAgent.attestCommercial')}
              </label>
              <label className="flex items-start gap-1.5">
                <input data-testid="claude-attest-own" type="checkbox" checked={own} onChange={(e) => void saveAttest(commercial, e.target.checked)} className="mt-0.5" />
                {t('set1.ClaudeAgent.attestOwn')}
              </label>
              <div className="flex flex-wrap items-center gap-2 pt-1.5">
                <Button size="sm" variant="primary" data-testid="claude-enable-subscription" disabled={!ready || busy} onClick={() => void set('subscription')}>
                  <Check /> {t('set1.ClaudeAgent.enableSub')}
                </Button>
                <Button size="sm" variant="ghost" onClick={onChange}>
                  <RefreshCw /> {t('set1.Common.recheck')}
                </Button>
                {!ready && (
                  <span className="text-[11.5px] text-muted">
                    {blockers.length > 0 ? t('set1.ClaudeAgent.completeSteps') : t('set1.ClaudeAgent.checkBoth')}
                  </span>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

const ROLES: Array<[SubagentRole, MessageKey]> = [
  ['research', 'set1.ClaudeAgent.role.research'],
  ['code', 'set1.ClaudeAgent.role.code'],
  ['test', 'set1.ClaudeAgent.role.test'],
  ['review', 'set1.ClaudeAgent.role.review'],
  ['creative', 'set1.ClaudeAgent.role.creative']
]

export function ClaudeAgentSection() {
  const t = useT()
  const settings = useApp((s) => s.settings)
  const setSettings = useApp((s) => s.setSettings)
  const updateSettings = useApp((s) => s.updateSettings)
  const [st, setSt] = useState<ClaudeAgentStatus | null>(null)
  const [key, setKey] = useState('')
  const [pending, setPending] = useState<{ role: SubagentRole; value: 'native' | 'claude-agent' } | null>(null)
  const [ackOpen, setAckOpen] = useState(false)
  const [logoutOpen, setLogoutOpen] = useState(false)
  const load = async (refresh = false): Promise<void> => {
    try {
      setSt(await call('claudeAgent:status', { refresh }))
    } catch (err) {
      toast.error(errorMessage(err))
    }
  }
  // Giriş/çıkış penceresi bir şey değiştirince durum yeniden okunur
  const loginVersion = useClaudeLogin((s) => s.version)
  useEffect(() => {
    void load(loginVersion > 0)
  }, [loginVersion])
  // 1.0.7: bu ekrandan yapılan Claude Code kurulumu bitince durum yeniden okunur
  useEffect(() => {
    const h = (): void => void load(true)
    window.addEventListener('claude-status-refresh', h)
    return () => window.removeEventListener('claude-status-refresh', h)
  }, [])
  if (!settings) return null
  const cfg = settings.claudeAgent
  const setBackend = async (role: SubagentRole, value: 'native' | 'claude-agent', ack = false): Promise<void> => {
    if (value === 'claude-agent' && !cfg.dataAck && !ack) return setPending({ role, value })
    try {
      setSettings(await call('claudeAgent:setBackends', { backends: { ...cfg.backends, [role]: value }, ack }))
    } catch (err) {
      toast.error(errorMessage(err))
    }
  }
  const saveKey = async (): Promise<void> => {
    try {
      await call('claudeAgent:setKey', { key })
      setKey('')
      toast.success(t('set1.ClaudeAgent.toastKeySaved'))
      await load()
    } catch (err) {
      toast.error(errorMessage(err))
    }
  }
  const cli = st?.cli
  return (
    <>
      <Title desc={t('set1.ClaudeAgent.desc')}>{t('set1.ClaudeAgent.title')}</Title>
      <AuthModePanel st={st} onChange={() => void load(true)} />
      <Card>
        <Row
          label={t('set1.ClaudeAgent.dataAck')}
          desc={cfg.dataAck ? t('set1.ClaudeAgent.dataAckOn') : t('set1.ClaudeAgent.dataAckOff')}
        >
          <div data-testid="claude-data-ack" data-on={cfg.dataAck}>
            <Switch
              checked={cfg.dataAck}
              onCheckedChange={(v) => {
                if (v) setAckOpen(true)
                else
                  void call('claudeAgent:setDataAck', { enabled: false })
                    .then(setSettings)
                    .catch((e) => toast.error(errorMessage(e)))
              }}
            />
          </div>
        </Row>
      </Card>
      <ConfirmDialog
        open={logoutOpen}
        onOpenChange={setLogoutOpen}
        title={t('set1.ClaudeAgent.logoutTitle')}
        description={t('set1.ClaudeAgent.logoutDesc')}
        confirmLabel={t('set1.ClaudeAgent.logout')}
        danger
        onConfirm={() =>
          void call('claudeAgent:logout')
            .then((r) => {
              if (r.ok) toast.success(t('set1.ClaudeAgent.toastLoggedOut'))
              else toast.error(t('set1.ClaudeAgent.toastLogoutFailed'))
              useClaudeLogin.getState().bump()
            })
            .catch((e) => toast.error(errorMessage(e)))
        }
      />
      <ConfirmDialog
        open={ackOpen}
        onOpenChange={setAckOpen}
        title={t('set1.ClaudeAgent.ackTitle')}
        description={t('set1.ClaudeAgent.ackDesc', { billing: cfg.authMode === 'subscription' ? t('set1.ClaudeAgent.ackBillingSub') : t('set1.ClaudeAgent.ackBillingApi') })}
        confirmLabel={t('set1.Common.confirm')}
        onConfirm={() =>
          void call('claudeAgent:setDataAck', { enabled: true, ack: true })
            .then((s) => {
              setSettings(s)
              toast.success(t('set1.ClaudeAgent.toastAckGiven'))
            })
            .catch((e) => toast.error(errorMessage(e)))
        }
      />
      <div className="mt-4" />
      <Card>
        <Row
          label="Claude Code CLI"
          desc={
            cli ? (
              cli.installed ? (
                <span data-testid="claude-cli">
                  {t('set1.ClaudeAgent.cliInstalled', { version: cli.version ?? t('set1.ClaudeAgent.unknown') })}
                  <span className="font-mono text-[11px]">{cli.path}</span>
                </span>
              ) : (
                <span className="inline-flex flex-wrap items-center gap-2">
                  <span data-testid="claude-cli">{t('set1.ClaudeAgent.cliNotInstalled')}</span>
                  <ClaudeInstallButton />
                  <a className="text-[11.5px] text-subtle underline" href={st!.installUrl} target="_blank" rel="noreferrer">
                    {t('set1.ClaudeAgent.officialPage')} <ExternalLink className="inline size-3" />
                  </a>
                </span>
              )
            ) : (
              t('set1.ClaudeAgent.checking')
            )
          }
        >
          <Button size="sm" variant="ghost" onClick={() => void load(true)}>
            <RefreshCw /> {t('set1.Common.recheck')}
          </Button>
        </Row>
        <Row label={t('set1.ClaudeAgent.account')} desc={t('set1.ClaudeAgent.accountDesc')}>
          <div className="flex flex-wrap items-center justify-end gap-1.5">
            <span data-testid="claude-auth" className="text-[12px] text-muted">
              {cli?.auth ? (cli.auth.loggedIn ? t('set1.ClaudeAgent.loggedIn', { method: authMethodLabel(cli.auth.authMethod) }) : t('set1.ClaudeAgent.notLoggedIn')) : '—'}
            </span>
            {cli?.installed && (
              <>
                <Button size="sm" variant={cli.auth?.loggedIn && cli.auth.authMethod === 'claude.ai' ? 'secondary' : 'primary'} data-testid="claude-login-btn" onClick={() => useClaudeLogin.getState().start('claudeai')}>
                  <LogIn /> {cli.auth?.loggedIn ? t('set1.ClaudeAgent.switchAccount') : t('set1.ClaudeAgent.loginWithClaude')}
                </Button>
                {cli.auth?.loggedIn && (
                  <Button size="sm" variant="ghost" data-testid="claude-logout-btn" onClick={() => setLogoutOpen(true)}>
                    {t('set1.ClaudeAgent.logout')}
                  </Button>
                )}
              </>
            )}
          </div>
        </Row>
        <Row
          label={t('set1.ClaudeAgent.consoleLogin')}
          desc={
            <>
              {t('set1.ClaudeAgent.consoleLoginDesc1')}
              <b>{t('set1.ClaudeAgent.consoleLoginDesc2')}</b>
            </>
          }
        >
          <Button size="sm" variant="secondary" disabled={!cli?.installed} onClick={() => useClaudeLogin.getState().start('console')}>
            <LogIn /> {t('set1.ClaudeAgent.consoleLoginBtn')}
          </Button>
        </Row>
        <Row label={t('set1.ClaudeAgent.apiKey')} desc={st?.hasKey ? t('set1.ClaudeAgent.apiKeySaved') : t('set1.ClaudeAgent.apiKeyHint')}>
          <div className="flex items-center gap-1.5">
            {st?.hasKey ? (
              <>
                <Badge tone="ok">
                  <KeyRound className="size-3" /> {t('set1.ClaudeAgent.keySavedBadge')}
                </Badge>
                <Button size="sm" variant="ghost" onClick={() => void call('claudeAgent:clearKey').then(() => load())}>
                  {t('set1.Common.delete')}
                </Button>
              </>
            ) : (
              <>
                <Input data-testid="claude-key" type="password" value={key} onChange={(e) => setKey(e.target.value)} placeholder="sk-ant-…" className="h-8 w-56" />
                <Button size="sm" variant="primary" disabled={key.length < 10} onClick={() => void saveKey()}>
                  {t('set1.Common.save')}
                </Button>
              </>
            )}
          </div>
        </Row>
      </Card>
      <h3 className="mb-2 mt-6 text-[13px] font-semibold">{t('set1.ClaudeAgent.backendsTitle')}</h3>
      <p className="mb-2 text-[12px] text-muted">{t('set1.ClaudeAgent.backendsDesc')}</p>
      <Card>
        {ROLES.map(([role, label]) => (
          <Row key={role} label={t(label)}>
            <div data-testid={`claude-backend-${role}`}>
              <Segmented
                value={cfg.backends[role]}
                options={[
                  { value: 'native', label: t('set1.ClaudeAgent.backendNative') },
                  { value: 'claude-agent', label: 'Claude Agent' }
                ]}
                onChange={(v) => void setBackend(role, v)}
              />
            </div>
          </Row>
        ))}
        <Row label={t('set1.ClaudeAgent.model')} desc={t('set1.ClaudeAgent.modelDesc')}>
          <Input defaultValue={cfg.model} className="h-8 w-40" onBlur={(e) => e.target.value !== cfg.model && void updateSettings({ claudeAgent: { model: e.target.value.trim() } })} />
        </Row>
        <Row label={t('set1.ClaudeAgent.effort')} desc={t('set1.ClaudeAgent.effortDesc')}>
          <EffortSelect testid="claude-effort" value={cfg.effort} supported={st?.cli.supportsEffort} onChange={(v) => void updateSettings({ claudeAgent: { effort: v } })} />
        </Row>
        <Row label={t('set1.ClaudeAgent.idleTimeout')} desc={t('set1.ClaudeAgent.idleTimeoutDesc')}>
          <Input
            data-testid="claude-idle-timeout"
            type="number"
            min={1}
            max={120}
            defaultValue={cfg.idleTimeoutMin}
            className="h-8 w-20"
            onBlur={(e) => {
              const v = Math.round(Number(e.target.value))
              if (v >= 1 && v <= 120 && v !== cfg.idleTimeoutMin) void updateSettings({ claudeAgent: { idleTimeoutMin: v } })
            }}
          />
        </Row>
      </Card>
      <ConfirmDialog
        open={!!pending}
        onOpenChange={(o) => !o && setPending(null)}
        title={t('set1.ClaudeAgent.pendingTitle')}
        description={t('set1.ClaudeAgent.pendingDesc')}
        confirmLabel={t('set1.Common.confirm')}
        onConfirm={() => {
          if (pending) void setBackend(pending.role, pending.value, true)
          setPending(null)
        }}
      />
    </>
  )
}

const EFFORT_LABEL: Record<ClaudeEffort, MessageKey> = {
  default: 'set1.ClaudeAgent.effort.default',
  low: 'set1.ClaudeAgent.effort.low',
  medium: 'set1.ClaudeAgent.effort.medium',
  high: 'set1.ClaudeAgent.effort.high',
  xhigh: 'set1.ClaudeAgent.effort.xhigh',
  max: 'set1.ClaudeAgent.effort.max'
}

function EffortSelect({ value, onChange, supported, testid }: { value: ClaudeEffort; onChange: (v: ClaudeEffort) => void; supported?: boolean; testid: string }) {
  const t = useT()
  return (
    <div className="flex flex-col items-end gap-1">
      <select data-testid={testid} className="h-8 rounded-md border border-border bg-panel px-2 text-[12.5px]" value={value} onChange={(e) => onChange(e.target.value as ClaudeEffort)}>
        {(Object.keys(EFFORT_LABEL) as ClaudeEffort[]).map((k) => (
          <option key={k} value={k}>
            {t(EFFORT_LABEL[k])}
          </option>
        ))}
      </select>
      {supported === false && <span className="text-[11px] text-warning">{t('set1.ClaudeAgent.effortUnsupported')}</span>}
    </div>
  )
}
