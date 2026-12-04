import { useEffect, useState, type ReactNode } from 'react'
import {
  ArrowLeft,
  Bot,
  Brain,
  Cloud,
  Cpu,
  FolderCog,
  Keyboard,
  Monitor,
  Palette,
  Bell,
  ScrollText,
  Plug,
  RefreshCw,
  Server,
  Shield,
  SlidersHorizontal,
  SquareTerminal,
  Sparkles,
  Database,
  Route,
  Check,
  AudioLines,
  Image as ImageIcon,
  Clapperboard,
  MemoryStick,
  Network,
  Download
} from 'lucide-react'
import { Code2 } from 'lucide-react'
import { UpdateSection } from './UpdateSection'
import { PatchNotesSection, DeveloperSection } from './AboutSections'
import type { LocalProviderId, ProviderStatus, ShellId } from '@shared/types'
import { toast } from '../../stores/toast'
import { useApp, type SettingsSection } from '../../stores/app'
import { useModels } from '../../stores/models'
import { useTerminals } from '../../stores/terminal'
import { call, errorMessage } from '../../lib/api'
import { cn, formatBytes, formatTokens } from '../../lib/utils'
import { Button } from '../ui/button'
import { Badge, Input, Switch } from '../ui/primitives'
import { CapabilityIcons } from '../chat/ModelPicker'
import { Card, Row, Segmented, Title } from './parts'
import { PermissionsSection, ProjectSection } from './PermissionsSections'
import { CustomProvidersPanel, OpenRouterSection } from './CloudSections'
import { ComputerSection } from './ComputerSection'
import { McpSection, MemorySection } from './AdvancedSections'
import { ClaudeAgentSection } from './ClaudeAgentSection'
import { CachingSection } from './CachingSection'
import { RouterSection } from './RouterSection'
import { LocalModelManager, VoiceSection } from './LocalAiSections'
import { ImageSection } from './ImageSection'
import { VideoSection } from './VideoSection'
import { ResourcesSection } from './ResourcesSection'
import { SkillsSection } from './SkillsSection'
import { OrchestratorSection } from './OrchestratorSection'
import { RoutingSection } from './RoutingSection'

interface NavItem {
  id: SettingsSection | string
  label: string
  icon: ReactNode
  phase?: number
}

const NAV: NavItem[] = [
  { id: 'general', label: 'Genel', icon: <SlidersHorizontal /> },
  { id: 'updates', label: 'Güncellemeler', icon: <Download /> },
  { id: 'appearance', label: 'Görünüm', icon: <Palette /> },
  { id: 'notifications', label: 'Bildirimler', icon: <Bell /> },
  { id: 'skills', label: 'Skills ve komutlar', icon: <ScrollText /> },
  { id: 'providers', label: 'LLM sağlayıcıları', icon: <Server /> },
  { id: 'models', label: 'Yerel modeller', icon: <Cpu /> },
  { id: 'voice', label: 'Ses (Türkçe)', icon: <AudioLines /> },
  { id: 'image', label: 'Görsel üretimi', icon: <ImageIcon /> },
  { id: 'video', label: 'Video üretimi', icon: <Clapperboard /> },
  { id: 'resources', label: 'Kaynak yönetimi', icon: <MemoryStick /> },
  { id: 'openrouter', label: 'OpenRouter', icon: <Cloud /> },
  { id: 'claude', label: 'Claude Agent', icon: <Sparkles /> },
  { id: 'caching', label: 'Önbellek', icon: <Database /> },
  { id: 'router', label: 'Model yönlendirici', icon: <Route /> },
  { id: 'orchestrator', label: 'Merkezi Orchestrator', icon: <Network /> },
  { id: 'routing', label: 'Uzman model seçimi', icon: <Route /> },
  { id: 'agent', label: 'Agent ayarları', icon: <Bot /> },
  { id: 'permissions', label: 'İzinler', icon: <Shield /> },
  { id: 'computer', label: 'Computer Use', icon: <Monitor /> },
  { id: 'terminal', label: 'Terminal', icon: <SquareTerminal /> },
  { id: 'project', label: 'Proje ayarları', icon: <FolderCog /> },
  { id: 'mcp', label: 'MCP', icon: <Plug /> },
  { id: 'memory', label: 'Hafıza', icon: <Brain /> },
  { id: 'shortcuts', label: 'Kısayollar', icon: <Keyboard /> },
  { id: 'patchnotes', label: 'Yama notları', icon: <ScrollText /> },
  { id: 'developer', label: 'Geliştirici', icon: <Code2 /> }
]

export function SettingsView() {
  const { settingsSection, openSettings, closeSettings } = useApp()
  return (
    <div className="flex min-h-0 flex-1">
      <nav className="w-[220px] shrink-0 overflow-y-auto border-r border-border p-2">
        <Button variant="ghost" size="sm" className="mb-2" onClick={closeSettings}>
          <ArrowLeft /> Sohbete dön
        </Button>
        {NAV.map((n) => (
          <button
            key={n.id}
            disabled={!!n.phase}
            onClick={() => openSettings(n.id as SettingsSection)}
            title={n.phase ? `Bu bölüm Aşama ${n.phase}'te eklenecek` : undefined}
            className={cn(
              'flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-[13px] [&_svg]:size-4',
              settingsSection === n.id ? 'bg-hover text-fg' : 'text-muted hover:bg-hover hover:text-fg',
              n.phase && 'cursor-not-allowed opacity-50 hover:bg-transparent hover:text-muted'
            )}
          >
            {n.icon}
            <span className="flex-1">{n.label}</span>
            {n.phase && <span className="text-[10px] text-subtle">Aşama {n.phase}</span>}
          </button>
        ))}
      </nav>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto max-w-2xl px-8 py-8">
          {settingsSection === 'general' && <GeneralSection />}
          {settingsSection === 'updates' && <UpdateSection />}
          {settingsSection === 'appearance' && <AppearanceSection />}
          {settingsSection === 'notifications' && <NotificationsSection />}
          {settingsSection === 'skills' && <SkillsSection />}
          {settingsSection === 'providers' && <ProvidersSection />}
          {settingsSection === 'models' && <ModelsSection />}
          {settingsSection === 'openrouter' && <OpenRouterSection />}
          {settingsSection === 'claude' && <ClaudeAgentSection />}
          {settingsSection === 'caching' && <CachingSection />}
          {settingsSection === 'router' && <RouterSection />}
          {settingsSection === 'orchestrator' && <OrchestratorSection />}
          {settingsSection === 'routing' && <RoutingSection />}
          {settingsSection === 'voice' && <VoiceSection />}
          {settingsSection === 'image' && <ImageSection />}
          {settingsSection === 'video' && <VideoSection />}
          {settingsSection === 'resources' && <ResourcesSection />}
          {settingsSection === 'computer' && <ComputerSection />}
          {settingsSection === 'mcp' && <McpSection />}
          {settingsSection === 'memory' && <MemorySection />}
          {settingsSection === 'agent' && <AgentSection />}
          {settingsSection === 'permissions' && <PermissionsSection />}
          {settingsSection === 'project' && <ProjectSection />}
          {settingsSection === 'terminal' && <TerminalSection />}
          {settingsSection === 'shortcuts' && <ShortcutsSection />}
          {settingsSection === 'patchnotes' && <PatchNotesSection />}
          {settingsSection === 'developer' && <DeveloperSection />}
        </div>
      </div>
    </div>
  )
}

// ---------------- Genel ----------------
function GeneralSection() {
  const info = useApp((s) => s.info)
  return (
    <>
      <Title desc="Uygulama bilgileri ve veri konumu.">Genel</Title>
      <Card>
        <Row label="Arayüz dili" desc="Teknik çıktılar (log, hata ayrıntısı) orijinal dilinde gösterilir.">
          <Badge>Türkçe</Badge>
        </Row>
        <Row label="Uygulama verisi" desc={<span className="font-mono">{info?.userDataPath}</span>}>
          <Button size="sm" onClick={() => void call('app:openUserData')}>
            Klasörü aç
          </Button>
        </Row>
        <ExplorerMenuRow />
        <Row label="Gizli anahtar şifrelemesi" desc="API anahtarları Windows DPAPI (Electron safeStorage) ile şifrelenir.">
          {info?.encryptionAvailable ? <Badge tone="ok">Kullanılabilir</Badge> : <Badge tone="danger">Kullanılamıyor</Badge>}
        </Row>
        <Row label="Sürüm">
          <span className="font-mono text-[12px] text-muted">
            CodePartner {info?.version} · Electron {info?.electron} · Node {info?.node} · SQLite {info?.sqlite}
          </span>
        </Row>
        <Row label="Geliştirici">
          <a
            href="https://www.kukumav.net/"
            target="_blank"
            rel="noopener noreferrer"
            className="text-[12px] text-muted hover:underline"
          >
            Kukumav.Net
          </a>
        </Row>
      </Card>
    </>
  )
}

/** Gezgin'de klasöre sağ tıklayınca "CodePartner ile aç" (yalnızca bu kullanıcı için, yönetici izni gerekmez) */
function ExplorerMenuRow() {
  const [st, setSt] = useState<{ supported: boolean; enabled: boolean; current: boolean } | null>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    void call('shell:contextMenu', {}).then(setSt).catch(() => setSt(null))
  }, [])
  if (st && !st.supported) return null
  const toggle = async (enable: boolean): Promise<void> => {
    setBusy(true)
    try {
      const r = await call('shell:contextMenu', { enable })
      setSt(r)
      toast.success(enable ? 'Gezgin menüsüne "CodePartner ile aç" eklendi.' : 'Gezgin menüsünden kaldırıldı.')
    } catch (err) {
      toast.error(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }
  return (
    <Row
      label='Gezgin sağ tık menüsü: "CodePartner ile aç"'
      desc={
        st?.enabled && !st.current
          ? 'Kayıtlı menü başka bir kurulumu gösteriyor (uygulama taşınmış ya da başka sürüm). Yeniden açıp kapatarak bu kuruluma bağlayabilirsiniz.'
          : 'Bir klasöre ya da klasörün içindeki boş alana sağ tıklayınca o klasörde yeni sohbet başlatır. Yalnızca bu Windows kullanıcısı için eklenir; yönetici izni gerekmez. Windows 11\'de "Daha fazla seçenek göster" altında görünür.'
      }
    >
      <Switch checked={!!st?.enabled && st.current} disabled={!st || busy} onCheckedChange={(v) => void toggle(v)} />
    </Row>
  )
}

// ---------------- Bildirimler ----------------
function NotificationsSection() {
  const n = useApp((s) => s.settings?.notifications)
  const update = useApp((s) => s.updateSettings)
  if (!n) return null
  const set = (patch: Partial<typeof n>): void => void update({ notifications: patch })
  return (
    <>
      <Title desc="Uzun süren görevlerde CodePartner arka plandayken Windows bildirimiyle haber verir. Bildirime tıklayınca ilgili sohbet açılır.">Bildirimler</Title>
      <Card>
        <Row label="Masaüstü bildirimleri" desc="Tümünü açar veya kapatır.">
          <Switch checked={n.enabled} onCheckedChange={(v) => set({ enabled: v })} />
        </Row>
        <Row label="Tamamlanan görevler" desc="Ajan bir görevi bitirdiğinde ya da görev hata ile sonlandığında.">
          <Switch checked={n.completed} disabled={!n.enabled} onCheckedChange={(v) => set({ completed: v })} />
        </Row>
        <Row label="Onay istekleri" desc="Ajan bir komut ya da dosya işlemi için onayınızı beklediğinde.">
          <Switch checked={n.approval} disabled={!n.enabled} onCheckedChange={(v) => set({ approval: v })} />
        </Row>
        <Row label="Ajanın soruları" desc="Ajan devam etmek için sizden bir seçim istediğinde.">
          <Switch checked={n.question} disabled={!n.enabled} onCheckedChange={(v) => set({ question: v })} />
        </Row>
        <Row label="Yalnızca pencere arka plandayken" desc="Kapalıysa CodePartner'a bakarken de bildirim gösterilir.">
          <Switch checked={n.onlyWhenUnfocused} disabled={!n.enabled} onCheckedChange={(v) => set({ onlyWhenUnfocused: v })} />
        </Row>
        <Row label="Deneme" desc="Windows Odak Yardımı / Rahatsız etmeyin açıksa bildirimler görünmeyebilir.">
          <Button
            size="sm"
            data-testid="notify-test"
            onClick={() =>
              void call('app:testNotification')
                .then((r) => (r.supported ? toast.info('Deneme bildirimi gönderildi.') : toast.error('Bu sistemde masaüstü bildirimleri kullanılamıyor.')))
                .catch((e) => toast.error(errorMessage(e)))
            }
          >
            Deneme bildirimi gönder
          </Button>
        </Row>
      </Card>
    </>
  )
}

// ---------------- Görünüm ----------------
function AppearanceSection() {
  const settings = useApp((s) => s.settings)
  const update = useApp((s) => s.updateSettings)
  if (!settings) return null
  return (
    <>
      <Title desc="CodePartner şu anda yalnızca koyu temayı destekler.">Görünüm</Title>
      <Card>
        <Row label="Tema">
          <Badge>Koyu</Badge>
        </Row>
        <Row label="Arayüz yazı boyutu">
          <Segmented
            value={settings.ui.fontSize}
            options={[13, 14, 15, 16].map((v) => ({ value: v, label: `${v}px` }))}
            onChange={(v) => void update({ ui: { fontSize: v } })}
          />
        </Row>
      </Card>
    </>
  )
}

// ---------------- Sağlayıcılar ----------------
function ProvidersSection() {
  const settings = useApp((s) => s.settings)
  const statuses = useModels((s) => s.statuses)
  if (!settings) return null
  return (
    <>
      <Title desc="Yerel model sunucularının adreslerini yapılandırın. Yerel modeller verinizi bilgisayarınızdan dışarı göndermez.">
        LLM sağlayıcıları
      </Title>
      <div className="flex flex-col gap-4">
        <ProviderCard id="ollama" title="Ollama" hint="Varsayılan: http://localhost:11434" status={statuses.find((s) => s.providerId === 'ollama')} />
        <ProviderCard id="lmstudio" title="LM Studio" hint="Varsayılan: http://localhost:1234/v1" status={statuses.find((s) => s.providerId === 'lmstudio')} />
        <CustomProvidersPanel />
      </div>
    </>
  )
}

function ProviderCard({ id, title, hint, status }: { id: LocalProviderId; title: string; hint: string; status?: ProviderStatus }) {
  const settings = useApp((s) => s.settings)!
  const update = useApp((s) => s.updateSettings)
  const refresh = useModels((s) => s.refresh)
  const conf = settings.providers[id]
  const [url, setUrl] = useState(conf.baseUrl)
  const [testing, setTesting] = useState(false)
  const [result, setResult] = useState<ProviderStatus | null>(null)

  useEffect(() => setUrl(conf.baseUrl), [conf.baseUrl])

  const test = async (): Promise<void> => {
    setTesting(true)
    setResult(null)
    try {
      setResult(await call('providers:test', { providerId: id, baseUrl: url.trim() }))
    } catch (err) {
      setResult({ providerId: id, kind: id, name: title, locality: 'local', enabled: true, baseUrl: url, connected: false, error: errorMessage(err), models: [], checkedAt: Date.now() })
    } finally {
      setTesting(false)
    }
  }

  const save = async (): Promise<void> => {
    const r = await update({ providers: { [id]: { baseUrl: url.trim() } } })
    if (r) void refresh(true)
  }

  const shown = result ?? status
  const dirty = url.trim().replace(/\/+$/, '') !== conf.baseUrl
  // Servis çalışmıyorsa (bağlantı reddedildi) bu bir hata değil, bilgi: uygulama kurulu/açık olmayabilir
  const notRunning = !!shown && !shown.connected && /ulaşılamadı/.test(shown.error ?? '')

  return (
    <div className="rounded-lg border border-border bg-panel p-4">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <span className="text-[14px] font-semibold">{title}</span>
          <Badge tone="accent">Yerel</Badge>
          {shown && conf.enabled && (shown.connected ? <Badge tone="ok">Bağlı{shown.version ? ` · v${shown.version}` : ''}</Badge> : notRunning ? <Badge tone="warn">Çalışmıyor</Badge> : <Badge tone="danger">Bağlı değil</Badge>)}
        </div>
        <Switch
          checked={conf.enabled}
          onCheckedChange={async (v) => {
            const r = await update({ providers: { [id]: { enabled: v } } })
            if (r) void refresh(true)
          }}
        />
      </div>
      <div className="mt-3 flex gap-2">
        <Input value={url} onChange={(e) => setUrl(e.target.value)} placeholder={hint} disabled={!conf.enabled} className="font-mono" />
        <Button onClick={() => void test()} disabled={testing || !conf.enabled}>
          <RefreshCw className={cn(testing && 'animate-spin')} /> Test et
        </Button>
        <Button variant="primary" onClick={() => void save()} disabled={!dirty || !conf.enabled}>
          Kaydet
        </Button>
      </div>
      <p className="mt-1.5 text-[11px] text-subtle">{hint}</p>
      {shown && conf.enabled && (
        <div className={cn('mt-3 rounded-md px-3 py-2 text-[12px]', shown.connected ? 'bg-ok/10 text-ok' : notRunning ? 'bg-panel-2 text-muted' : 'bg-danger/10 text-danger')}>
          {shown.connected ? `Bağlantı başarılı — ${shown.models.length} sohbet modeli bulundu.` : notRunning ? `${shown.error} Kullanmıyorsanız sağ üstteki anahtarla kapatabilirsiniz.` : shown.error}
        </div>
      )}
    </div>
  )
}

// ---------------- Yerel modeller ----------------
function capText(v: string): string {
  return v === 'yes' ? 'Var' : v === 'no' ? 'Yok' : 'Doğrulanmadı'
}

function ModelsSection() {
  const { statuses, loading, refresh } = useModels()
  const settings = useApp((s) => s.settings)
  const update = useApp((s) => s.updateSettings)
  const def = settings?.defaultModel
  return (
    <>
      <Title desc="Sağlayıcılardan okunan kurulu modeller. Yetenekler sağlayıcı API'sinden alınır; doğrulanamayanlar öyle işaretlenir.">
        Yerel modeller
      </Title>
      <LocalModelManager />
      <div className="mb-3 flex justify-end">
        <Button size="sm" onClick={() => void refresh(true)} disabled={loading}>
          <RefreshCw className={cn(loading && 'animate-spin')} /> Yenile
        </Button>
      </div>
      {statuses.filter((s) => s.kind === 'ollama' || s.kind === 'lmstudio').map((s) => (
        <div key={s.providerId} className="mb-5">
          <h3 className="mb-2 flex items-center gap-2 text-[13px] font-semibold">
            {s.name}
            <span className="font-normal text-subtle">{s.connected ? `${s.models.length} model` : s.enabled ? 'bağlı değil' : 'devre dışı'}</span>
          </h3>
          {s.models.length === 0 ? (
            <div className="rounded-lg border border-border bg-panel px-4 py-3 text-[12px] text-muted">
              {s.connected ? 'Kurulu model yok.' : (s.error ?? 'Sağlayıcı devre dışı.')}
              {s.providerId === 'ollama' && s.connected && (
                <span className="block pt-1 text-subtle">
                  Gemma 4 için yukarıdaki model yöneticisinden örn. <code className="font-mono">gemma4:12b</code> indirebilirsiniz.
                </span>
              )}
            </div>
          ) : (
            <div className="overflow-hidden rounded-lg border border-border">
              {s.models.map((m, i) => {
                const isDefault = def?.providerId === m.providerId && def.modelId === m.id
                return (
                  <div key={m.id} className={cn('flex items-center gap-3 bg-panel px-4 py-2.5', i > 0 && 'border-t border-border')}>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2 text-[13px] font-medium">
                        <span className="truncate">{m.displayName}</span>
                        <CapabilityIcons m={m} />
                      </div>
                      <div className="mt-0.5 text-[11px] text-subtle">
                        {[m.family, m.parameterSize, m.quantization, formatBytes(m.sizeBytes), m.capabilities.contextLength ? `${formatTokens(m.capabilities.contextLength)} bağlam` : 'bağlam bilinmiyor']
                          .filter(Boolean)
                          .join(' · ')}
                      </div>
                      <div className="mt-0.5 text-[11px] text-subtle">
                        Araç çağırma: {capText(m.capabilities.tools)} · Görsel: {capText(m.capabilities.vision)} · Akıl yürütme: {capText(m.capabilities.reasoning)}
                      </div>
                    </div>
                    {isDefault ? (
                      <Badge tone="accent">
                        <Check className="size-3" /> Varsayılan
                      </Badge>
                    ) : (
                      <Button size="sm" variant="ghost" onClick={() => void update({ defaultModel: { providerId: m.providerId, modelId: m.id } })}>
                        Varsayılan yap
                      </Button>
                    )}
                  </div>
                )
              })}
            </div>
          )}
        </div>
      ))}
    </>
  )
}

// ---------------- Agent ----------------
function NumberField({ value, min, max, onCommit, suffix }: { value: number; min: number; max: number; onCommit(v: number): void; suffix?: string }) {
  const [v, setV] = useState(String(value))
  useEffect(() => setV(String(value)), [value])
  const commit = (): void => {
    const n = Number(v)
    if (Number.isFinite(n) && n >= min && n <= max && n !== value) onCommit(n)
    else setV(String(value))
  }
  return (
    <div className="flex items-center gap-1.5">
      <Input
        type="number"
        min={min}
        max={max}
        value={v}
        onChange={(e) => setV(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => e.key === 'Enter' && commit()}
        className="w-24 text-right"
      />
      {suffix && <span className="text-[12px] text-subtle">{suffix}</span>}
    </div>
  )
}

function AgentSection() {
  const settings = useApp((s) => s.settings)
  const update = useApp((s) => s.updateSettings)
  if (!settings) return null
  const a = settings.agent
  return (
    <>
      <Title desc="Ajanın araç kullanımı ve çalışma sınırları. İzin modları ve kurallar İzinler bölümünde.">
        Agent ayarları
      </Title>
      <Card>
        <Row label="Araçları kullan" desc="Kapalıyken model yalnızca sohbet eder; dosya ve terminal araçlarına erişemez.">
          <Switch checked={a.toolsEnabled} onCheckedChange={(v) => void update({ agent: { toolsEnabled: v } })} />
        </Row>
        <Row label="Araç zaman aşımı" desc="Tek bir araç çağrısı için üst sınır.">
          <NumberField value={a.toolTimeoutSec} min={5} max={3600} suffix="sn" onCommit={(v) => void update({ agent: { toolTimeoutSec: v } })} />
        </Row>
        <Row label="Komut zaman aşımı" desc="run_command için varsayılan süre; aşılırsa süreç ağacı sonlandırılır.">
          <NumberField value={a.commandTimeoutSec} min={5} max={3600} suffix="sn" onCommit={(v) => void update({ agent: { commandTimeoutSec: v } })} />
        </Row>
        <Row
          label="Araç çağırma protokolü"
          desc="Otomatik: model tool calling destekliyorsa onu, desteklemiyorsa doğrulanmış metin protokolünü kullanır."
        >
          <Segmented
            value={a.protocol}
            options={[
              { value: 'auto', label: 'Otomatik' },
              { value: 'native', label: 'Tool calling' },
              { value: 'text', label: 'Metin protokolü' }
            ]}
            onChange={(v) => void update({ agent: { protocol: v } })}
          />
        </Row>
        <Row label="Alt ajanlar" desc="Ana ajan büyük görevleri araştırma, kod, test ve inceleme alt ajanlarına bölebilir. Alt ajanların her araç çağrısı aynı izin kurallarına tabidir.">
          <Switch checked={a.subagents} onCheckedChange={(v) => void update({ agent: { subagents: v } })} />
        </Row>
        <Row label="Otomatik bağlam sıkıştırma" desc="Konuşma modelin bağlam bütçesinin bu oranını aşınca eski turlar LLM ile özetlenir. Kapalıyken eski araç çıktıları kısaltılır ve en eski turlar çıkarılır.">
          <Segmented
            value={a.autoCompactRatio}
            options={[
              { value: 0, label: 'Kapalı' },
              { value: 0.5, label: '%50' },
              { value: 0.7, label: '%70' },
              { value: 0.85, label: '%85' }
            ]}
            onChange={(v) => void update({ agent: { autoCompactRatio: v } })}
          />
        </Row>
        <Row
          label="Bulut modeli çıktı sınırı"
          desc="Bulut (ücretli olabilen) modellerin tek yanıtta üretebileceği en fazla token. Takılıp çok uzun yanıt üreten bir modelin beklenmedik ücret çıkarmasını önler; modelin kendi sınırı daha küçükse o geçerlidir. Yanıt sınırda kesilirse sohbette uyarı görünür. Yerel modellere uygulanmaz."
        >
          <div data-testid="cloud-max-output">
            <Segmented
              value={a.cloudMaxOutputTokens}
              options={[
                { value: 4096, label: '4K' },
                { value: 8192, label: '8K' },
                { value: 16384, label: '16K' },
                { value: 32768, label: '32K' },
                { value: 65536, label: '64K' },
                { value: 0, label: 'Sınırsız' }
              ]}
              onChange={(v) => void update({ agent: { cloudMaxOutputTokens: v } })}
            />
          </div>
        </Row>
        <Row label="Sıcaklık (temperature)" desc="Düşük değerler daha tutarlı kod üretir.">
          <Segmented
            value={a.temperature}
            options={[0, 0.2, 0.5, 0.8].map((v) => ({ value: v, label: String(v) }))}
            onChange={(v) => void update({ agent: { temperature: v } })}
          />
        </Row>
      </Card>
    </>
  )
}

// ---------------- Terminal ----------------
function TerminalSection() {
  const settings = useApp((s) => s.settings)
  const update = useApp((s) => s.updateSettings)
  const shells = useTerminals((s) => s.shells)
  const [wslStatus, setWslStatus] = useState<{ available: boolean; defaultDistro: string | null; distros: Array<{ name: string; state: string }> } | null>(null)
  const [checkingWsl, setCheckingWsl] = useState(false)

  useEffect(() => {
    const checkWsl = async () => {
      setCheckingWsl(true)
      try {
        const res = await call('wsl:status', { refresh: true })
        setWslStatus(res)
      } catch (e) {
        toast.error(`WSL denetlenemedi: ${errorMessage(e)}`)
      } finally {
        setCheckingWsl(false)
      }
    }
    checkWsl()
  }, [])

  if (!settings) return null
  return (
    <>
      <Title desc="Alt paneldeki etkileşimli terminal (node-pty / ConPTY).">Terminal</Title>
      <Card>
        <Row label="Varsayılan kabuk" desc="Yeni terminal sekmeleri bu kabukla açılır.">
          <Segmented<ShellId>
            value={settings.terminal.defaultShell}
            options={shells.map((s) => ({ value: s.id, label: s.label.replace('Komut İstemi (CMD)', 'CMD'), disabled: !s.available }))}
            onChange={(v) => void update({ terminal: { defaultShell: v } })}
          />
        </Row>
        <Row label="Yazı boyutu">
          <Segmented
            value={settings.terminal.fontSize}
            options={[12, 13, 14, 15].map((v) => ({ value: v, label: `${v}px` }))}
            onChange={(v) => void update({ terminal: { fontSize: v } })}
          />
        </Row>
        <Row
          label="Çalışma ortamı"
          desc="Windows: PowerShell/CMD. WSL: hem terminal sekmeleri hem ajanın komutları seçili Linux dağıtımında (bash) çalışır; proje yolu otomatik /mnt/... olarak çevrilir. Açık terminaller etkilenmez, yeni açılanlar yeni ortamı kullanır."
        >
          <div className="flex items-center gap-3">
            <Segmented<'windows' | 'wsl'>
              value={settings.terminal.environment}
              options={[
                { value: 'windows', label: 'Windows' },
                { value: 'wsl', label: 'WSL', disabled: checkingWsl || !wslStatus?.available }
              ]}
              onChange={(v) => void update({ terminal: { environment: v } })}
            />
            <span className="text-xs text-muted">
              {checkingWsl ? 'WSL kontrol ediliyor…' : wslStatus?.available ? `WSL hazır (${wslStatus.defaultDistro})` : 'WSL bulunamadı'}
            </span>
            {wslStatus?.available && wslStatus.distros.length > 0 && (
              <select
                className="px-2 py-1 rounded border border-border bg-panel-2 text-sm"
                value={settings.terminal.wslDistro || wslStatus.defaultDistro || ''}
                onChange={(e) => void update({ terminal: { wslDistro: e.target.value } })}
                disabled={settings.terminal.environment !== 'wsl'}
              >
                {wslStatus.distros.map((d) => (
                  <option key={d.name} value={d.name}>
                    {d.name} {d.name === wslStatus.defaultDistro ? '(varsayılan)' : ''}
                  </option>
                ))}
              </select>
            )}
          </div>
        </Row>
      </Card>
    </>
  )
}

// ---------------- Kısayollar ----------------
const SHORTCUTS: [string, string][] = [
  ['Ctrl + N', 'Yeni sohbet'],
  ['Ctrl + O', 'Proje klasörü aç'],
  ['Ctrl + `', 'Terminal panelini aç/kapat'],
  ['Ctrl + ,', 'Ayarlar'],
  ['Ctrl + Shift + Q', 'Acil durdurma: tüm ajan görevlerini ve bilgisayar kontrolünü durdur (genel kısayol)'],
  ['Ctrl + B', 'Görev adımları / değişiklikler panelini aç/kapat'],
  ['Ctrl + S', 'Editördeki dosyayı kaydet'],
  ['Enter', 'Mesaj gönder'],
  ['Shift + Enter', 'Yeni satır'],
  ['Esc', 'Yanıt üretimini durdur (composer odaktayken)']
]

function ShortcutsSection() {
  return (
    <>
      <Title desc="Kısayolları özelleştirme sonraki sürümlerde eklenecek.">Kısayollar</Title>
      <Card>
        {SHORTCUTS.map(([k, d]) => (
          <Row key={k} label={d}>
            <kbd className="rounded border border-border bg-panel-2 px-2 py-0.5 font-mono text-[12px] text-muted">{k}</kbd>
          </Row>
        ))}
      </Card>
    </>
  )
}
