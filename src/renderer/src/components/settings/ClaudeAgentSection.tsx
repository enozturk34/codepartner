// Claude Agent (Aşama 9.2): resmi Claude Code CLI'ı alt ajan arka ucu olarak, yalnızca Anthropic API anahtarıyla.
// Marka kuralı: CodePartner kendini "Claude Code" olarak sunmaz; arayüzde "Claude Agent" / "Powered by Claude" kullanılır.
import { useEffect, useState } from 'react'
import { AlertTriangle, ExternalLink, KeyRound, LogIn, RefreshCw } from 'lucide-react'
import type { ClaudeAgentStatus, SubagentRole } from '@shared/types'
import { call, errorMessage } from '../../lib/api'
import { toast } from '../../stores/toast'
import { useApp } from '../../stores/app'
import { Button } from '../ui/button'
import { Badge, ConfirmDialog, Input } from '../ui/primitives'
import { Card, Row, Segmented, Title } from './parts'

function AuthModePanel({ st, onChange }: { st: ClaudeAgentStatus | null; onChange(): void }) {
  const [commercial, setCommercial] = useState(false)
  const [own, setOwn] = useState(false)
  const setSettings = useApp((s) => s.setSettings)
  if (!st) return null
  const sub = st.subscription
  const set = async (mode: 'api_key' | 'subscription'): Promise<void> => {
    try {
      setSettings(await call('claudeAgent:setAuthMode', mode === 'subscription' ? { mode, attest: { commercialTerms: commercial, ownAccount: own } } : { mode }))
      toast.success(mode === 'subscription' ? 'Abonelik modu etkin.' : 'API anahtarı modu etkin.')
    } catch (err) {
      toast.error(errorMessage(err))
    }
    onChange()
  }
  return (
    <div className="mb-4 space-y-2">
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
          {st.authMode !== 'subscription' && (
            <div className="space-y-1 text-fg">
              <label className="flex items-start gap-1.5">
                <input type="checkbox" checked={commercial} onChange={(e) => setCommercial(e.target.checked)} className="mt-0.5" />
                CodePartner'ı dağıtan taraf olarak Anthropic Ticari Koşullarını kabul ettiğimi ve "Claude Code'u ürün içinde çalıştırma" koşullarına uyduğumu beyan ederim.
              </label>
              <label className="flex items-start gap-1.5">
                <input type="checkbox" checked={own} onChange={(e) => setOwn(e.target.checked)} className="mt-0.5" />
                Kendi aboneliğimle, kendi bilgisayarımda kullanıyorum; kullanım başkası adına ödenmiyor, satılmıyor veya aracılık edilmiyor.
              </label>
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
  const load = async (refresh = false): Promise<void> => {
    try {
      setSt(await call('claudeAgent:status', { refresh }))
    } catch (err) {
      toast.error(errorMessage(err))
    }
  }
  useEffect(() => {
    void load()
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
      <Title desc="Seçtiğiniz alt ajan rollerini resmi Claude Code CLI'ı ile çalıştırır (Powered by Claude). Görevler yalnızca Anthropic API anahtarınızla yürütülür.">Claude Agent</Title>
      <AuthModePanel st={st} onChange={() => void load(true)} />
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
                <span data-testid="claude-cli">
                  Kurulu değil.{' '}
                  <a className="text-accent underline" href={st!.installUrl} target="_blank" rel="noreferrer">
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
          label="CLI giriş durumu (bilgi)"
          desc="claude auth status çıktısından okunur; token okunmaz/saklanmaz. CodePartner görevleri --bare modunda çalıştırır ve bu mod OAuth girişini hiç kullanmaz."
        >
          <span data-testid="claude-auth" className="text-[12px] text-muted">
            {cli?.auth ? (cli.auth.loggedIn ? `Giriş yapılmış (${cli.auth.authMethod ?? '?'})` : 'Giriş yapılmamış') : '—'}
          </span>
        </Row>
        <Row label="Resmi giriş akışı" desc="Claude Code'un kendi giriş akışını ayrı bir konsolda açar (Anthropic Console / API faturalandırması). CodePartner bu akışa müdahale etmez.">
          <Button size="sm" variant="secondary" disabled={!cli?.installed} onClick={() => void call('claudeAgent:openLogin').catch((e) => toast.error(errorMessage(e)))}>
            <LogIn /> Girişi aç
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
        <Row label="En fazla tur" desc="CLI --max-turns">
          <Input type="number" defaultValue={cfg.maxTurns} className="h-8 w-20" onBlur={(e) => Number(e.target.value) !== cfg.maxTurns && void updateSettings({ claudeAgent: { maxTurns: Number(e.target.value) } })} />
        </Row>
      </Card>
      <ConfirmDialog
        open={!!pending}
        onOpenChange={(o) => !o && setPending(null)}
        title="Claude Agent'a veri gönderilsin mi?"
        description="Bu rolün alt ajan görevleri ve okuduğu proje dosyalarının içeriği Anthropic API'sine gönderilir; oturum yerel bir modelle çalışsa bile. Kullanım API anahtarınızın hesabına ücretlendirilir (maliyet CLI'ın tahminiyle izlenir ve bütçelere dahil edilir)."
        confirmLabel="Onaylıyorum"
        onConfirm={() => {
          if (pending) void setBackend(pending.role, pending.value, true)
          setPending(null)
        }}
      />
    </>
  )
}
