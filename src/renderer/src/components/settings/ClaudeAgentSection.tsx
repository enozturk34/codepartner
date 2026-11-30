// Claude Agent (Aşama 9.2): resmi Claude Code CLI'ı alt ajan arka ucu olarak, yalnızca Anthropic API anahtarıyla.
// Marka kuralı: CodePartner kendini "Claude Code" olarak sunmaz; arayüzde "Claude Agent" / "Powered by Claude" kullanılır.
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { AlertTriangle, Check, Download, ExternalLink, KeyRound, Loader2, LogIn, RefreshCw } from 'lucide-react'
import type { ClaudeAgentStatus, ClaudeEffort, SubagentRole } from '@shared/types'
import { call, errorMessage } from '../../lib/api'
import { cn } from '../../lib/utils'
import { toast } from '../../stores/toast'
import { useApp } from '../../stores/app'
import { Button } from '../ui/button'
import { Badge, ConfirmDialog, Input, Switch } from '../ui/primitives'
import { Card, Row, Segmented, Title } from './parts'
import { useClaudeLogin } from './ClaudeLoginDialog'
import { useSetup } from '../../stores/setup'

/** CLI'ın bildirdiği giriş yöntemi, kullanıcıya anlaşılır adıyla */
function authMethodLabel(m: string | null | undefined): string {
  if (m === 'claude.ai') return 'Claude hesabı (abonelik)'
  if (m === 'api_key') return 'API anahtarı (Claude Console)'
  return m ?? '?'
}

/**
 * 1.0.7: Claude Code bu ekrandan kurulur (Kurulum merkezinin 'claude' bileşeni: winget ya da resmî betik). Kurulum
 * bitince durum kendiliğinden yeniden denetlenir; giriş düğmesi etkinleşir.
 */
function ClaudeInstallButton() {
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
          {busy ? <Loader2 className="animate-spin" /> : <Download />} {busy ? 'Kuruluyor…' : "Claude Code'u kur"}
        </Button>
        {running && !busy && <span className="text-[11.5px] text-subtle">Başka bir kurulum sürüyor…</span>}
      </span>
      {busy && lastLog && <span className="max-w-[420px] truncate font-mono text-[11px] text-subtle">{lastLog}</span>}
      {!busy && result && !result.ok && <span className="text-[11.5px] text-danger">Kurulamadı: {result.error}</span>}
    </span>
  )
}

/** Geçmeyen her uygunluk kontrolü için kullanıcının yapması gereken adım */
function SubscriptionSteps({ st, attested }: { st: ClaudeAgentStatus; attested: boolean }) {
  const failed = new Set(st.subscription.checks.filter((c) => !c.pass).map((c) => c.id))
  const method = st.cli.auth?.authMethod
  const steps: ReactNode[] = []
  if (failed.has('binary')) {
    steps.push(
      st.cli.installed ? (
        'Claude Code CLI resmi imzalı görünmüyor. Resmi kurulumla yeniden kurun, sonra "Yeniden denetle"ye basın.'
      ) : (
        <>
          Claude Code'u kurun (Anthropic'in resmî kurulumu, ~100 MB). <ClaudeInstallButton />
        </>
      )
    )
  }
  if (failed.has('login')) {
    steps.push(
      <>
        {st.cli.auth?.loggedIn && method !== 'claude.ai' ? (
          <>
            CLI şu an <b>{authMethodLabel(method)}</b> ile giriş yapmış; abonelik için Claude hesabınızla giriş yapılmalı.{' '}
          </>
        ) : (
          'Claude hesabınızla (abonelik) giriş yapın. '
        )}
        <Button
          size="sm"
          className="ml-1 h-6"
          data-testid="claude-login-step"
          disabled={!st.cli.installed}
          title={st.cli.installed ? undefined : 'Önce Claude Code kurulmalı (1. adım)'}
          onClick={() => useClaudeLogin.getState().start('claudeai')}
        >
          <LogIn /> Claude ile giriş yap
        </Button>
      </>
    )
  }
  if (!attested) steps.push('Aşağıdaki iki beyan kutusunu işaretleyin.')
  if (steps.length === 0) return null
  return (
    <div data-testid="claude-subscription-steps" className="rounded-md border border-border bg-panel px-3 py-2 text-fg">
      <div className="mb-1 font-medium">Aboneliği kullanmak için yapmanız gerekenler</div>
      <ol className="list-decimal space-y-1 pl-5">
        {steps.map((s, i) => (
          <li key={i}>{s}</li>
        ))}
      </ol>
    </div>
  )
}

function AuthModePanel({ st, onChange }: { st: ClaudeAgentStatus | null; onChange(): void }) {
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
      toast.success(mode === 'subscription' ? 'Abonelik modu etkin: Claude modelleri artık aboneliğinizle çalışır.' : 'API anahtarı modu etkin: Claude modelleri API anahtarınızla (ücretli) çalışır.')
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
          Claude modelleri şu an:{' '}
          <span className={isSub ? 'text-ok' : 'text-fg'}>{isSub ? 'Claude aboneliğinizle' : 'API anahtarınızla (Claude Console)'}</span>
        </div>
        <div className="mt-0.5 text-muted">
          {isSub
            ? 'Model seçicide seçtiğiniz Claude modelleri ve Claude Agent alt ajanları abonelik kotanızdan düşer; ayrıca token başına API ücreti alınmaz.'
            : 'Model seçicide seçtiğiniz Claude modelleri ve Claude Agent alt ajanları kayıtlı Anthropic API anahtarınızla çalışır; her token Console hesabınıza ücretlendirilir.'}{' '}
          Bunu aşağıdaki "Kimlik doğrulama" seçimi belirler.
        </div>
      </div>
      <div data-testid="claude-auth-mode" className="flex items-center gap-2 text-[12.5px]">
        <span className="font-medium">Kimlik doğrulama:</span>
        <Segmented
          value={st.authMode}
          options={[
            { value: 'api_key', label: 'API anahtarı (Claude Console)' },
            { value: 'subscription', label: 'Claude aboneliği' }
          ]}
          onChange={(v) => void set(v)}
        />
      </div>
      <div data-testid="claude-subscription" className="flex gap-2 rounded-lg border border-warning/40 bg-warning/10 p-3 text-[12.5px] text-warning">
        <AlertTriangle className="mt-0.5 size-4 shrink-0" />
        <div className="space-y-1.5">
          <div>
            <b>{sub.enabled ? 'Abonelik modu etkin.' : 'Abonelik modu devre dışı.'}</b> Anthropic, üçüncü taraf uygulamaların claude.ai girişini sunmasına, Claude kimlik bilgilerini/oturum token'larını toplamasına
            ve abonelik kullanımına aracılık etmesine izin vermez; son kullanıcının değiştirilmemiş Claude Code ikili dosyasına kendi aboneliğiyle, Anthropic'in kendi akışıyla giriş yapması ise
            engellenmez. Claude Code'u bir ürün içinde çalıştırmak Ticari Koşulların kabulünü gerektirir. Aşağıdaki koşulların hepsi sağlanmadıkça abonelik kullanılmaz; emin değilseniz API anahtarı
            modunu kullanın.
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
                CodePartner'ı dağıtan taraf olarak Anthropic Ticari Koşullarını kabul ettiğimi ve "Claude Code'u ürün içinde çalıştırma" koşullarına uyduğumu beyan ederim.
              </label>
              <label className="flex items-start gap-1.5">
                <input data-testid="claude-attest-own" type="checkbox" checked={own} onChange={(e) => void saveAttest(commercial, e.target.checked)} className="mt-0.5" />
                Kendi aboneliğimle, kendi bilgisayarımda kullanıyorum; kullanım başkası adına ödenmiyor, satılmıyor veya aracılık edilmiyor.
              </label>
              <div className="flex flex-wrap items-center gap-2 pt-1.5">
                <Button size="sm" variant="primary" data-testid="claude-enable-subscription" disabled={!ready || busy} onClick={() => void set('subscription')}>
                  <Check /> Abonelik modunu etkinleştir
                </Button>
                <Button size="sm" variant="ghost" onClick={onChange}>
                  <RefreshCw /> Yeniden denetle
                </Button>
                {!ready && (
                  <span className="text-[11.5px] text-muted">
                    {blockers.length > 0 ? 'Önce yukarıdaki adımları tamamlayın.' : 'İki beyan kutusunu da işaretleyin.'}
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

const ROLES: Array<[SubagentRole, string]> = [
  ['research', 'Araştırma ajanı'],
  ['code', 'Kod ajanı'],
  ['test', 'Test ajanı'],
  ['review', 'İnceleme ajanı'],
  ['creative', 'Yaratıcı içerik ajanı']
]

export function ClaudeAgentSection() {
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
      toast.success('Anthropic API anahtarı şifreli kaydedildi.')
      await load()
    } catch (err) {
      toast.error(errorMessage(err))
    }
  }
  const cli = st?.cli
  return (
    <>
      <Title desc="Model seçicideki Claude modellerini ve seçtiğiniz alt ajan rollerini resmi Claude Code CLI'ı ile çalıştırır (Powered by Claude). Görevler, aşağıdaki seçime göre Claude aboneliğinizle ya da Anthropic API anahtarınızla yürütülür.">
        Claude Agent
      </Title>
      <AuthModePanel st={st} onChange={() => void load(true)} />
      <Card>
        <Row
          label="Claude'a veri gönderme onayı"
          desc={
            cfg.dataAck
              ? "Açık: Claude modelleri ve Claude Agent alt ajanları mesajlarınızı ve okudukları proje dosyalarını Anthropic'e gönderebilir."
              : "Kapalı: Claude modelleri ve Claude Agent alt ajanları çalışmaz. Açtığınızda mesajlarınız ve ajanın okuduğu proje dosyaları Anthropic'e gönderilir. Model seçicide Claude modelini seçip onaylamak da bu onayı verir."
          }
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
        title="Claude Code'dan çıkış yapılsın mı?"
        description="Claude Code bu bilgisayarda hesabınızdan çıkar; abonelik modu yeniden giriş yapana kadar çalışmaz. API anahtarı modu etkilenmez."
        confirmLabel="Çıkış yap"
        danger
        onConfirm={() =>
          void call('claudeAgent:logout')
            .then((r) => {
              if (r.ok) toast.success('Claude Code hesabından çıkış yapıldı.')
              else toast.error('Çıkış yapılamadı.')
              useClaudeLogin.getState().bump()
            })
            .catch((e) => toast.error(errorMessage(e)))
        }
      />
      <ConfirmDialog
        open={ackOpen}
        onOpenChange={setAckOpen}
        title="Claude'a veri gönderilsin mi?"
        description={`Claude modelleriyle çalışırken mesajlarınız, eklediğiniz dosyalar ve ajanın okuduğu proje dosyalarının içeriği Anthropic'e gönderilir. ${cfg.authMode === 'subscription' ? 'Kullanım abonelik kotanızdan düşer.' : 'Kullanım Anthropic API anahtarınızın hesabına ücretlendirilir.'} .env ve anahtar dosyaları yine gönderilmez.`}
        confirmLabel="Onaylıyorum"
        onConfirm={() =>
          void call('claudeAgent:setDataAck', { enabled: true, ack: true })
            .then((s) => {
              setSettings(s)
              toast.success("Claude'a veri gönderme onayı verildi.")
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
                  Kurulu · sürüm {cli.version ?? 'bilinmiyor'} · <span className="font-mono text-[11px]">{cli.path}</span>
                </span>
              ) : (
                <span className="inline-flex flex-wrap items-center gap-2">
                  <span data-testid="claude-cli">Kurulu değil.</span>
                  <ClaudeInstallButton />
                  <a className="text-[11.5px] text-subtle underline" href={st!.installUrl} target="_blank" rel="noreferrer">
                    Resmi kurulum sayfası <ExternalLink className="inline size-3" />
                  </a>
                </span>
              )
            ) : (
              'Denetleniyor…'
            )
          }
        >
          <Button size="sm" variant="ghost" onClick={() => void load(true)}>
            <RefreshCw /> Yeniden denetle
          </Button>
        </Row>
        <Row
          label="Claude hesabı"
          desc="Abonelik modu bu girişi kullanır. Giriş, Claude'un kendi sayfasında tarayıcıda yapılır; CodePartner şifre ya da token görmez, durumu yalnızca claude auth status ile okur."
        >
          <div className="flex flex-wrap items-center justify-end gap-1.5">
            <span data-testid="claude-auth" className="text-[12px] text-muted">
              {cli?.auth ? (cli.auth.loggedIn ? `Giriş yapılmış: ${authMethodLabel(cli.auth.authMethod)}` : 'Giriş yapılmamış') : '—'}
            </span>
            {cli?.installed && (
              <>
                <Button size="sm" variant={cli.auth?.loggedIn && cli.auth.authMethod === 'claude.ai' ? 'secondary' : 'primary'} data-testid="claude-login-btn" onClick={() => useClaudeLogin.getState().start('claudeai')}>
                  <LogIn /> {cli.auth?.loggedIn ? 'Hesap değiştir' : 'Claude ile giriş yap'}
                </Button>
                {cli.auth?.loggedIn && (
                  <Button size="sm" variant="ghost" data-testid="claude-logout-btn" onClick={() => setLogoutOpen(true)}>
                    Çıkış yap
                  </Button>
                )}
              </>
            )}
          </div>
        </Row>
        <Row
          label="Console girişi (API faturası)"
          desc={
            <>
              Claude Code'u abonelik yerine Claude Console (API) hesabınızla bağlar; kullanım API faturanıza yazılır. <b>Abonelik için kullanmayın.</b>
            </>
          }
        >
          <Button size="sm" variant="secondary" disabled={!cli?.installed} onClick={() => useClaudeLogin.getState().start('console')}>
            <LogIn /> Console ile giriş
          </Button>
        </Row>
        <Row label="Anthropic API anahtarı" desc={st?.hasKey ? 'Anahtar kayıtlı (Windows DPAPI ile şifreli). Değer bir daha gösterilmez.' : 'Claude Console\'dan oluşturduğunuz sk-ant-… anahtarı.'}>
          <div className="flex items-center gap-1.5">
            {st?.hasKey ? (
              <>
                <Badge tone="ok">
                  <KeyRound className="size-3" /> Kayıtlı
                </Badge>
                <Button size="sm" variant="ghost" onClick={() => void call('claudeAgent:clearKey').then(() => load())}>
                  Sil
                </Button>
              </>
            ) : (
              <>
                <Input data-testid="claude-key" type="password" value={key} onChange={(e) => setKey(e.target.value)} placeholder="sk-ant-…" className="h-8 w-56" />
                <Button size="sm" variant="primary" disabled={key.length < 10} onClick={() => void saveKey()}>
                  Kaydet
                </Button>
              </>
            )}
          </div>
        </Row>
      </Card>
      <h3 className="mb-2 mt-6 text-[13px] font-semibold">Alt ajan arka uçları</h3>
      <p className="mb-2 text-[12px] text-muted">
        Örnek: kod ajanı Claude Agent, araştırma ajanı yerel Gemma. İzin köprüsü: Claude Code'un yerleşik araçları (Read, Edit, Write, Bash…) kapalıdır; Claude dosya, terminal ve Git
        işlemlerini yalnızca CodePartner MCP araçlarıyla yapabilir. Her çağrı CodePartner izin motorundan (Onay iste / Otomatik / İzinleri atla, korunan işlemler) geçer; değişiklikler
        ajan kimliği ve SHA-256 özetleriyle değişiklik günlüğüne, komutlar çalışma dizini ve çıkış koduyla komut günlüğüne yazılır ve geri alınabilir. Projenin .claude ayar dosyaları ve
        kancalar yüklenmez. CLI'ın iç alt ajanları raporlanmadıkça ayrı ajan olarak gösterilmez.
      </p>
      <Card>
        {ROLES.map(([role, label]) => (
          <Row key={role} label={label}>
            <div data-testid={`claude-backend-${role}`}>
              <Segmented
                value={cfg.backends[role]}
                options={[
                  { value: 'native', label: 'CodePartner (oturum modeli)' },
                  { value: 'claude-agent', label: 'Claude Agent' }
                ]}
                onChange={(v) => void setBackend(role, v)}
              />
            </div>
          </Row>
        ))}
        <Row label="Model" desc="CLI --model değeri (sonnet, opus, haiku, fable veya tam ad). Boş: CLI varsayılanı.">
          <Input defaultValue={cfg.model} className="h-8 w-40" onBlur={(e) => e.target.value !== cfg.model && void updateSettings({ claudeAgent: { model: e.target.value.trim() } })} />
        </Row>
        <Row
          label="Efor (ana görev)"
          desc="Claude'un ne kadar düşüneceği (CLI --effort). Yüksek efor daha iyi sonuç ama daha çok token/kota harcar. Varsayılan: Claude Code'daki /effort ayarın ya da modelin varsayılanı."
        >
          <EffortSelect testid="claude-effort" value={cfg.effort} supported={st?.cli.supportsEffort} onChange={(v) => void updateSettings({ claudeAgent: { effort: v } })} />
        </Row>
        <Row label="Efor (alt ajanlar ve plan)" desc="Orchestrator alt ajanları, plan görevleri ve plan çıkarma için. Orta, küçük işlerde gereksiz token harcamasını önler.">
          <EffortSelect testid="claude-subagent-effort" value={cfg.subagentEffort} supported={st?.cli.supportsEffort} onChange={(v) => void updateSettings({ claudeAgent: { subagentEffort: v } })} />
        </Row>
        <Row
          label="Yanıtsız kalma sınırı (dk)"
          desc="Claude Code bu kadar dakika hiçbir yanıt vermezse (araç çalışmıyorken) takılmış sayılır, durdurulur ve nedeni yazılır. 30 saniyeden uzun sessizlikler etkinlik satırında gösterilir."
        >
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
        <Row label="En fazla tur" desc="CLI --max-turns">
          <Input type="number" defaultValue={cfg.maxTurns} className="h-8 w-20" onBlur={(e) => Number(e.target.value) !== cfg.maxTurns && void updateSettings({ claudeAgent: { maxTurns: Number(e.target.value) } })} />
        </Row>
      </Card>
      <ConfirmDialog
        open={!!pending}
        onOpenChange={(o) => !o && setPending(null)}
        title="Claude Agent'a veri gönderilsin mi?"
        description="Bu rolün alt ajan görevleri ve okuduğu proje dosyalarının içeriği Anthropic API'sine gönderilir; oturum yerel bir modelle çalışsa bile. API anahtarı modunda kullanım anahtarınızın hesabına ücretlendirilir (maliyet CLI'ın tahminiyle izlenir ve bütçelere dahil edilir); abonelik modunda abonelik kotanızdan düşer."
        confirmLabel="Onaylıyorum"
        onConfirm={() => {
          if (pending) void setBackend(pending.role, pending.value, true)
          setPending(null)
        }}
      />
    </>
  )
}

const EFFORT_LABEL: Record<ClaudeEffort, string> = {
  default: 'Varsayılan (Claude Code ayarı)',
  low: 'Düşük',
  medium: 'Orta',
  high: 'Yüksek',
  xhigh: 'Çok yüksek (xhigh)',
  max: 'En yüksek (max)'
}

function EffortSelect({ value, onChange, supported, testid }: { value: ClaudeEffort; onChange: (v: ClaudeEffort) => void; supported?: boolean; testid: string }) {
  return (
    <div className="flex flex-col items-end gap-1">
      <select data-testid={testid} className="h-8 rounded-md border border-border bg-panel px-2 text-[12.5px]" value={value} onChange={(e) => onChange(e.target.value as ClaudeEffort)}>
        {(Object.keys(EFFORT_LABEL) as ClaudeEffort[]).map((k) => (
          <option key={k} value={k}>
            {EFFORT_LABEL[k]}
          </option>
        ))}
      </select>
      {supported === false && <span className="text-[11px] text-warning">Kurulu Claude CLI efor seçimini desteklemiyor; güncelleyin.</span>}
    </div>
  )
}
