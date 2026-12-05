import { useEffect, useState, type ReactNode } from 'react'
import {
  ArrowLeft,
  Bot,
  BookMarked,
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
  Download,
  PackagePlus
} from 'lucide-react'
import { UpdateSection } from './UpdateSection'
import type { LocalProviderId, ProviderStatus, ShellId } from '@shared/types'
import { toast } from '../../stores/toast'
import { useApp, type SettingsSection } from '../../stores/app'
import { useModels } from '../../stores/models'
import { useTerminals } from '../../stores/terminal'
import { call, errorMessage } from '../../lib/api'
import { t } from '../../lib/i18n'
import { LANG_LABELS, LANGS, isLang, type Lang, type MessageKey } from '@shared/i18n'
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
import { ProjectMemorySection } from './ProjectMemorySection'

interface NavItem {
  id: SettingsSection | string
  label: MessageKey
  icon: ReactNode
  phase?: number
}

const NAV: NavItem[] = [
  // Sık kullanılanlar
  { id: 'general', label: 'nav.general', icon: <SlidersHorizontal /> },
  { id: 'appearance', label: 'nav.appearance', icon: <Palette /> },
  { id: 'providers', label: 'nav.providers', icon: <Server /> },
  { id: 'models', label: 'nav.models', icon: <Cpu /> },
  { id: 'claude', label: 'nav.claude', icon: <Sparkles /> },
  { id: 'openrouter', label: 'nav.openrouter', icon: <Cloud /> },
  { id: 'agent', label: 'nav.agent', icon: <Bot /> },
  { id: 'permissions', label: 'nav.permissions', icon: <Shield /> },
  { id: 'project', label: 'nav.project', icon: <FolderCog /> },
  { id: 'mcp', label: 'nav.mcp', icon: <Plug /> },
  { id: 'skills', label: 'nav.skills', icon: <ScrollText /> },
  { id: 'memory', label: 'nav.memory', icon: <Brain /> },
  { id: 'projectMemory', label: 'nav.projectMemory', icon: <BookMarked /> },
  { id: 'terminal', label: 'nav.terminal', icon: <SquareTerminal /> },
  // Model yönlendirme ve orchestrator
  { id: 'orchestrator', label: 'nav.orchestrator', icon: <Network /> },
  { id: 'routing', label: 'nav.routing', icon: <Route /> },
  { id: 'router', label: 'nav.router', icon: <Route /> },
  // Medya ve kaynaklar
  { id: 'voice', label: 'nav.voice', icon: <AudioLines /> },
  { id: 'image', label: 'nav.image', icon: <ImageIcon /> },
  { id: 'video', label: 'nav.video', icon: <Clapperboard /> },
  { id: 'creative', label: 'nav.creative', icon: <Palette /> },
  { id: 'computer', label: 'nav.computer', icon: <Monitor /> },
  { id: 'resources', label: 'nav.resources', icon: <MemoryStick /> },
  { id: 'caching', label: 'nav.caching', icon: <Database /> },
  // Seyrek kullanılanlar
  { id: 'notifications', label: 'nav.notifications', icon: <Bell /> },
  { id: 'shortcuts', label: 'nav.shortcuts', icon: <Keyboard /> },
  { id: 'setup', label: 'nav.setup', icon: <PackagePlus /> },
  { id: 'updates', label: 'nav.updates', icon: <Download /> }
]

export function SettingsView() {
  const { settingsSection, openSettings, closeSettings, openView } = useApp()
  return (
    <div className="flex min-h-0 flex-1">
      <nav className="w-[220px] shrink-0 overflow-y-auto border-r border-border p-2">
        <Button variant="ghost" size="sm" className="mb-2" onClick={closeSettings}>
          <ArrowLeft /> {t('settings.backToChat')}
        </Button>
        {NAV.map((n) => (
          <button
            key={n.id}
            disabled={!!n.phase}
            onClick={() => (n.id === 'setup' || n.id === 'creative' ? openView(n.id) : openSettings(n.id as SettingsSection))}
            title={n.phase ? t('settings.nav.phaseTitle', { phase: n.phase }) : undefined}
            className={cn(
              'flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-[13px] [&_svg]:size-4',
              settingsSection === n.id ? 'bg-hover text-fg' : 'text-muted hover:bg-hover hover:text-fg',
              n.phase && 'cursor-not-allowed opacity-50 hover:bg-transparent hover:text-muted'
            )}
          >
            {n.icon}
            <span className="flex-1">{t(n.label)}</span>
            {n.phase && <span className="text-[10px] text-subtle">{t('settings.nav.phase', { phase: n.phase })}</span>}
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
          {settingsSection === 'projectMemory' && <ProjectMemorySection />}
          {settingsSection === 'agent' && <AgentSection />}
          {settingsSection === 'permissions' && <PermissionsSection />}
          {settingsSection === 'project' && <ProjectSection />}
          {settingsSection === 'terminal' && <TerminalSection />}
          {settingsSection === 'shortcuts' && <ShortcutsSection />}
        </div>
      </div>
    </div>
  )
}

// ---------------- Genel ----------------
function GeneralSection() {
  const info = useApp((s) => s.info)
  const language = useApp((s) => s.settings?.ui.language ?? 'tr')
  const update = useApp((s) => s.updateSettings)
  return (
    <>
      <Title desc={t('settings.general.desc')}>{t('nav.general')}</Title>
      <Card>
        <Row label={t('settings.language.label')} desc={t('settings.language.desc')}>
          <Segmented<Lang>
            value={language}
            options={LANGS.map((l) => ({ value: l, label: LANG_LABELS[l] }))}
            onChange={(v) => {
              if (isLang(v)) void update({ ui: { language: v } })
            }}
          />
        </Row>
        <Row label={t('settings.general.userData')} desc={<span className="font-mono">{info?.userDataPath}</span>}>
          <Button size="sm" onClick={() => void call('app:openUserData')}>
            {t('settings.general.openFolder')}
          </Button>
        </Row>
        <ExplorerMenuRow />
        <Row label={t('settings.general.encryption')} desc={t('settings.general.encryptionDesc')}>
          {info?.encryptionAvailable ? <Badge tone="ok">{t('settings.general.available')}</Badge> : <Badge tone="danger">{t('settings.general.unavailable')}</Badge>}
        </Row>
        <Row label={t('settings.general.version')}>
          <span className="font-mono text-[12px] text-muted">
            CodePartner {info?.version} · Electron {info?.electron} · Node {info?.node} · SQLite {info?.sqlite}
          </span>
        </Row>
        <Row label={t('settings.general.developer')}>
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
      toast.success(enable ? t('settings.explorer.added') : t('settings.explorer.removed'))
    } catch (err) {
      toast.error(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }
  return (
    <Row
      label={t('settings.explorer.label')}
      desc={
        st?.enabled && !st.current
          ? t('settings.explorer.staleDesc')
          : t('settings.explorer.desc')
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
      <Title desc={t('settings.notifications.desc')}>{t('nav.notifications')}</Title>
      <Card>
        <Row label={t('settings.notifications.enabled')} desc={t('settings.notifications.enabledDesc')}>
          <Switch checked={n.enabled} onCheckedChange={(v) => set({ enabled: v })} />
        </Row>
        <Row label={t('settings.notifications.completed')} desc={t('settings.notifications.completedDesc')}>
          <Switch checked={n.completed} disabled={!n.enabled} onCheckedChange={(v) => set({ completed: v })} />
        </Row>
        <Row label={t('settings.notifications.approval')} desc={t('settings.notifications.approvalDesc')}>
          <Switch checked={n.approval} disabled={!n.enabled} onCheckedChange={(v) => set({ approval: v })} />
        </Row>
        <Row label={t('settings.notifications.question')} desc={t('settings.notifications.questionDesc')}>
          <Switch checked={n.question} disabled={!n.enabled} onCheckedChange={(v) => set({ question: v })} />
        </Row>
        <Row label={t('settings.notifications.onlyUnfocused')} desc={t('settings.notifications.onlyUnfocusedDesc')}>
          <Switch checked={n.onlyWhenUnfocused} disabled={!n.enabled} onCheckedChange={(v) => set({ onlyWhenUnfocused: v })} />
        </Row>
        <Row label={t('settings.notifications.test')} desc={t('settings.notifications.testDesc')}>
          <Button
            size="sm"
            data-testid="notify-test"
            onClick={() =>
              void call('app:testNotification')
                .then((r) => (r.supported ? toast.info(t('settings.notifications.testSent')) : toast.error(t('settings.notifications.unsupported'))))
                .catch((e) => toast.error(errorMessage(e)))
            }
          >
            {t('settings.notifications.testButton')}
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
      <Title desc={t('settings.appearance.desc')}>{t('nav.appearance')}</Title>
      <Card>
        <Row label={t('settings.appearance.theme')}>
          <Badge>{t('settings.appearance.dark')}</Badge>
        </Row>
        <Row label={t('settings.appearance.fontSize')}>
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
      <Title desc={t('settings.providers.desc')}>
        {t('nav.providers')}
      </Title>
      <div className="flex flex-col gap-4">
        <ProviderCard id="ollama" title="Ollama" hint={t('settings.providers.defaultHint', { url: 'http://localhost:11434' })} status={statuses.find((s) => s.providerId === 'ollama')} />
        <ProviderCard id="lmstudio" title="LM Studio" hint={t('settings.providers.defaultHint', { url: 'http://localhost:1234/v1' })} status={statuses.find((s) => s.providerId === 'lmstudio')} />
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
  const notRunning = !!shown && !shown.connected && /ulaşılamadı|unreachable/i.test(shown.error ?? '')

  return (
    <div className="rounded-lg border border-border bg-panel p-4">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <span className="text-[14px] font-semibold">{title}</span>
          <Badge tone="accent">{t('settings.providers.local')}</Badge>
          {shown && conf.enabled && (shown.connected ? <Badge tone="ok">{t('settings.providers.connected')}{shown.version ? ` · v${shown.version}` : ''}</Badge> : notRunning ? <Badge tone="warn">{t('settings.providers.notRunning')}</Badge> : <Badge tone="danger">{t('settings.providers.disconnected')}</Badge>)}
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
          <RefreshCw className={cn(testing && 'animate-spin')} /> {t('settings.providers.test')}
        </Button>
        <Button variant="primary" onClick={() => void save()} disabled={!dirty || !conf.enabled}>
          {t('common.save')}
        </Button>
      </div>
      <p className="mt-1.5 text-[11px] text-subtle">{hint}</p>
      {shown && conf.enabled && (
        <div className={cn('mt-3 rounded-md px-3 py-2 text-[12px]', shown.connected ? 'bg-ok/10 text-ok' : notRunning ? 'bg-panel-2 text-muted' : 'bg-danger/10 text-danger')}>
          {shown.connected ? t('settings.providers.success', { count: shown.models.length }) : notRunning ? t('settings.providers.notRunningHint', { error: shown.error ?? '' }) : shown.error}
        </div>
      )}
    </div>
  )
}

// ---------------- Yerel modeller ----------------
function capText(v: string): string {
  return v === 'yes' ? t('settings.models.cap.yes') : v === 'no' ? t('settings.models.cap.no') : t('settings.models.cap.unverified')
}

function ModelsSection() {
  const { statuses, loading, refresh } = useModels()
  const settings = useApp((s) => s.settings)
  const update = useApp((s) => s.updateSettings)
  const def = settings?.defaultModel
  return (
    <>
      <Title desc={t('settings.models.desc')}>
        {t('nav.models')}
      </Title>
      <LocalModelManager />
      <div className="mb-3 flex justify-end">
        <Button size="sm" onClick={() => void refresh(true)} disabled={loading}>
          <RefreshCw className={cn(loading && 'animate-spin')} /> {t('common.refresh')}
        </Button>
      </div>
      {statuses.filter((s) => s.kind === 'ollama' || s.kind === 'lmstudio').map((s) => (
        <div key={s.providerId} className="mb-5">
          <h3 className="mb-2 flex items-center gap-2 text-[13px] font-semibold">
            {s.name}
            <span className="font-normal text-subtle">{s.connected ? t('settings.models.count', { count: s.models.length }) : s.enabled ? t('settings.models.notConnected') : t('settings.models.disabled')}</span>
          </h3>
          {s.models.length === 0 ? (
            <div className="rounded-lg border border-border bg-panel px-4 py-3 text-[12px] text-muted">
              {s.connected ? t('settings.models.none') : (s.error ?? t('settings.models.providerDisabled'))}
              {s.providerId === 'ollama' && s.connected && (
                <span className="block pt-1 text-subtle">
                  {t('settings.models.gemmaHint', { model: 'gemma4:12b' })}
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
                        {[m.family, m.parameterSize, m.quantization, formatBytes(m.sizeBytes), m.capabilities.contextLength ? t('settings.models.context', { tokens: formatTokens(m.capabilities.contextLength) }) : t('settings.models.contextUnknown')]
                          .filter(Boolean)
                          .join(' · ')}
                      </div>
                      <div className="mt-0.5 text-[11px] text-subtle">
                        {t('settings.models.capsLine', { tools: capText(m.capabilities.tools), vision: capText(m.capabilities.vision), reasoning: capText(m.capabilities.reasoning) })}
                      </div>
                    </div>
                    {isDefault ? (
                      <Badge tone="accent">
                        <Check className="size-3" /> {t('common.default')}
                      </Badge>
                    ) : (
                      <Button size="sm" variant="ghost" onClick={() => void update({ defaultModel: { providerId: m.providerId, modelId: m.id } })}>
                        {t('settings.models.makeDefault')}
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
      <Title desc={t('settings.agent.desc')}>
        {t('nav.agent')}
      </Title>
      <Card>
        <Row label={t('settings.agent.tools')} desc={t('settings.agent.toolsDesc')}>
          <Switch checked={a.toolsEnabled} onCheckedChange={(v) => void update({ agent: { toolsEnabled: v } })} />
        </Row>
        <Row label={t('settings.agent.toolTimeout')} desc={t('settings.agent.toolTimeoutDesc')}>
          <NumberField value={a.toolTimeoutSec} min={5} max={3600} suffix={t('common.secondsShort')} onCommit={(v) => void update({ agent: { toolTimeoutSec: v } })} />
        </Row>
        <Row label={t('settings.agent.cmdTimeout')} desc={t('settings.agent.cmdTimeoutDesc')}>
          <NumberField value={a.commandTimeoutSec} min={5} max={3600} suffix={t('common.secondsShort')} onCommit={(v) => void update({ agent: { commandTimeoutSec: v } })} />
        </Row>
        <Row
          label={t('settings.agent.protocol')}
          desc={t('settings.agent.protocolDesc')}
        >
          <Segmented
            value={a.protocol}
            options={[
              { value: 'auto', label: t('common.auto') },
              { value: 'native', label: t('settings.agent.protocol.native') },
              { value: 'text', label: t('settings.agent.protocol.text') }
            ]}
            onChange={(v) => void update({ agent: { protocol: v } })}
          />
        </Row>
        <Row label={t('settings.agent.subagents')} desc={t('settings.agent.subagentsDesc')}>
          <Switch checked={a.subagents} onCheckedChange={(v) => void update({ agent: { subagents: v } })} />
        </Row>
        <Row label={t('settings.agent.compact')} desc={t('settings.agent.compactDesc')}>
          <Segmented
            value={a.autoCompactRatio}
            options={[
              { value: 0, label: t('common.off') },
              { value: 0.5, label: '%50' },
              { value: 0.7, label: '%70' },
              { value: 0.85, label: '%85' }
            ]}
            onChange={(v) => void update({ agent: { autoCompactRatio: v } })}
          />
        </Row>
        <Row
          label={t('settings.agent.cloudMax')}
          desc={t('settings.agent.cloudMaxDesc')}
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
                { value: 0, label: t('common.unlimited') }
              ]}
              onChange={(v) => void update({ agent: { cloudMaxOutputTokens: v } })}
            />
          </div>
        </Row>
        <Row label={t('settings.agent.temperature')} desc={t('settings.agent.temperatureDesc')}>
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
        toast.error(t('settings.terminal.wslCheckFailed', { error: errorMessage(e) }))
      } finally {
        setCheckingWsl(false)
      }
    }
    checkWsl()
  }, [])

  if (!settings) return null
  return (
    <>
      <Title desc={t('settings.terminal.desc')}>{t('nav.terminal')}</Title>
      <Card>
        <Row label={t('settings.terminal.shell')} desc={t('settings.terminal.shellDesc')}>
          <Segmented<ShellId>
            value={settings.terminal.defaultShell}
            options={shells.map((s) => ({ value: s.id, label: s.label.replace('Komut İstemi (CMD)', 'CMD'), disabled: !s.available }))}
            onChange={(v) => void update({ terminal: { defaultShell: v } })}
          />
        </Row>
        <Row label={t('settings.terminal.fontSize')}>
          <Segmented
            value={settings.terminal.fontSize}
            options={[12, 13, 14, 15].map((v) => ({ value: v, label: `${v}px` }))}
            onChange={(v) => void update({ terminal: { fontSize: v } })}
          />
        </Row>
        <Row
          label={t('settings.terminal.env')}
          desc={t('settings.terminal.envDesc')}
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
              {checkingWsl ? t('settings.terminal.wslChecking') : wslStatus?.available ? t('settings.terminal.wslReady', { distro: wslStatus.defaultDistro ?? '' }) : t('settings.terminal.wslMissing')}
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
                    {d.name} {d.name === wslStatus.defaultDistro ? t('settings.terminal.defaultParen') : ''}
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
const SHORTCUTS: [string, MessageKey][] = [
  ['Ctrl + N', 'shortcut.newChat'],
  ['Ctrl + O', 'shortcut.openProject'],
  ['Ctrl + `', 'shortcut.terminal'],
  ['Ctrl + ,', 'shortcut.settings'],
  ['Ctrl + Shift + Q', 'shortcut.emergencyStop'],
  ['Ctrl + B', 'shortcut.rightPanel'],
  ['Ctrl + S', 'shortcut.saveFile'],
  ['Enter', 'shortcut.send'],
  ['Shift + Enter', 'shortcut.newLine'],
  ['Esc', 'shortcut.stop']
]

function ShortcutsSection() {
  return (
    <>
      <Title desc={t('settings.shortcuts.desc')}>{t('nav.shortcuts')}</Title>
      <Card>
        {SHORTCUTS.map(([k, d]) => (
          <Row key={k} label={t(d)}>
            <kbd className="rounded border border-border bg-panel-2 px-2 py-0.5 font-mono text-[12px] text-muted">{k}</kbd>
          </Row>
        ))}
      </Card>
    </>
  )
}

