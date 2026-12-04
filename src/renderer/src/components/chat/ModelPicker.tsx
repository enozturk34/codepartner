import { Check, ChevronDown, Cloud, Cpu, Eye, RefreshCw, Settings2, Wrench, Brain, AlertCircle, Library, AlertTriangle } from 'lucide-react'
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { CLAUDE_CODE_PROVIDER, CLAUDE_EFFORTS, REASONING_EFFORTS, localSupportsEffort, type ReasoningEffort, type ClaudeAgentStatus, type ClaudeEffort, type ModelInfo, type ModelRef, type ProviderStatus } from '@shared/types'
import { claudeChoices, claudeLabel } from '@shared/claude-models'
import { call, errorMessage } from '../../lib/api'
import { toast } from '../../stores/toast'
import { useModels, findModel, formatPrice } from '../../stores/models'
import { useApp } from '../../stores/app'
import { cn, formatBytes, formatTokens } from '../../lib/utils'
import { Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger } from '../ui/primitives'

export function CapabilityIcons({ m }: { m: ModelInfo }) {
  const c = m.capabilities
  return (
    <span className="flex items-center gap-1 text-subtle">
      {c.tools === 'yes' && <Wrench className="size-3" aria-label="Araç çağırma" />}
      {c.vision === 'yes' && <Eye className="size-3" aria-label="Görsel anlama" />}
      {c.reasoning === 'yes' && <Brain className="size-3" aria-label="Akıl yürütme" />}
    </span>
  )
}

function meta(m: ModelInfo): string {
  if (m.providerId === 'openrouter') {
    return [m.capabilities.contextLength ? formatTokens(m.capabilities.contextLength) : null, m.free ? null : m.pricing ? `${formatPrice(m.pricing.prompt)}/M` : null].filter(Boolean).join(' · ')
  }
  return [m.parameterSize, m.capabilities.contextLength ? formatTokens(m.capabilities.contextLength) : null, formatBytes(m.sizeBytes)].filter(Boolean).join(' · ')
}

/** Bölüm başlığı: ad + rozet (Ücretsiz / Ücretli / Bulut) + açıklama */
function Section({ title, badge, tone, note, testId, children }: { title: string; badge: string; tone: 'free' | 'paid' | 'cloud'; note?: ReactNode; testId?: string; children: ReactNode }) {
  return (
    <div data-testid={testId} className="pb-1">
      <div className="flex items-center gap-2 px-2 pb-1 pt-2">
        <span className="text-[11px] font-semibold uppercase tracking-wide text-muted">{title}</span>
        <span className={cn('rounded px-1.5 py-px text-[10px] font-semibold', tone === 'free' ? 'bg-ok/15 text-ok' : tone === 'paid' ? 'bg-warning/15 text-warning' : 'bg-accent/15 text-accent')}>{badge}</span>
      </div>
      {note && <div className="px-2 pb-1 text-[11px] leading-snug text-subtle">{note}</div>}
      {children}
    </div>
  )
}

function ProviderLine({ s }: { s: ProviderStatus }) {
  const down = /ulaşılamadı/.test(s.error ?? '')
  return (
    <div className="flex items-center gap-2 px-2 pb-0.5 pt-1 text-[11px] text-subtle">
      <span className={cn('size-1.5 rounded-full', s.connected ? 'bg-ok' : !s.enabled || down ? 'bg-subtle' : 'bg-danger')} />
      <span className="font-medium text-muted">{s.name}</span>
      <span>{!s.enabled ? 'devre dışı' : s.connected || s.kind === 'custom' ? `${s.models.length} model` : down ? 'çalışmıyor' : 'bağlı değil'}</span>
    </div>
  )
}

function Item({ selected, label, right, onSelect, testId, warn }: { selected: boolean; label: string; right?: ReactNode; onSelect(): void; testId?: string; warn?: string | null }) {
  return (
    <MenuItem testId={testId} onSelect={onSelect}>
      <Check className={cn(selected ? 'text-accent' : 'invisible')} />
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {warn && (
        <span title={warn} className="flex">
          <AlertTriangle className="size-3.5 text-warning" />
        </span>
      )}
      {right}
    </MenuItem>
  )
}

/**
 * Claude Code kimlik doğrulaması için tek tık geçiş: Abonelik (varsayılan, uygunsa) ↔ API anahtarı.
 * Abonelik seçeneği yalnızca uygunluk kontrolleri (resmi CLI, Claude hesabıyla giriş, kayıtlı beyanlar) geçtiyse etkindir;
 * son karar ana süreçte yeniden denetlenir.
 */
function ClaudeAuthToggle({ st, onChanged }: { st: ClaudeAgentStatus; onChanged(next: ClaudeAgentStatus): void }) {
  const setSettings = useApp((s) => s.setSettings)
  const [busy, setBusy] = useState(false)
  const subOk = st.subscription.allowed
  const pick = async (mode: 'api_key' | 'subscription'): Promise<void> => {
    if (mode === st.authMode || busy) return
    setBusy(true)
    try {
      setSettings(await call('claudeAgent:setAuthMode', { mode }))
      onChanged(await call('claudeAgent:status', {}))
      toast.success(mode === 'subscription' ? 'Claude modelleri aboneliğinizle çalışacak.' : 'Claude modelleri API anahtarınızla (ücretli) çalışacak.')
    } catch (err) {
      toast.error(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }
  const opt = (mode: 'api_key' | 'subscription', text: string, disabled: boolean, title: string) => (
    <button
      type="button"
      data-testid={`claude-auth-${mode}`}
      data-active={st.authMode === mode}
      disabled={disabled || busy}
      title={title}
      onClick={() => void pick(mode)}
      className={cn(
        'rounded px-2 py-0.5 text-[11px] font-medium disabled:cursor-not-allowed disabled:opacity-45',
        st.authMode === mode ? 'bg-accent text-accent-fg' : 'text-muted hover:text-fg'
      )}
    >
      {text}
    </button>
  )
  return (
    <div data-testid="claude-auth-toggle" className="flex items-center gap-2 px-2 pb-1 text-[11px] text-subtle">
      <span>Çalışma şekli:</span>
      <div className="flex rounded-md border border-border bg-panel-2 p-0.5">
        {opt('subscription', 'Abonelik', !subOk, subOk ? 'Claude aboneliğinizin kotasından düşer' : 'Abonelik henüz hazır değil: Ayarlar → Claude Agent')}
        {opt('api_key', 'API', false, 'Kayıtlı Anthropic API anahtarınızla; token başına ücretli')}
      </div>
    </div>
  )
}

const EFFORT_SHORT: Record<ClaudeEffort, string> = { default: 'Varsayılan', low: 'Düşük', medium: 'Orta', high: 'Yüksek', xhigh: 'Çok yüksek', max: 'En yüksek' }

/**
 * Claude Agent efor seçici (CLI --effort). Yalnızca Claude modeli seçiliyken ve kurulu CLI destekliyorsa görünür.
 * Seçim ayara yazılır; bir sonraki mesajdan itibaren ana ajana ve alt ajanlara uygulanır.
 */
export function EffortPicker({ current, compact }: { current: ModelRef | null; compact?: boolean }) {
  if (current?.providerId === 'openrouter') return <OpenRouterEffortPicker current={current} compact={compact} />
  if (current?.providerId === 'ollama' || current?.providerId === 'lmstudio') return <LocalEffortPicker current={current} compact={compact} />
  return <ClaudeEffortPicker current={current} compact={compact} />
}

const REASONING_SHORT: Record<ReasoningEffort, string> = { default: 'Varsayılan', low: 'Düşük', medium: 'Orta', high: 'Yüksek' }

/** OpenRouter efor seçici (reasoning.effort). Yalnızca katalogda akıl yürütme destekleyen modellerde görünür; alt ajanlar da aynı değeri kullanır. */
function OpenRouterEffortPicker({ current, compact }: { current: ModelRef; compact?: boolean }) {
  const effort = useApp((s) => s.settings?.agent.reasoningEffort ?? 'default')
  const updateSettings = useApp((s) => s.updateSettings)
  const { statuses, orCatalog, loadCatalog } = useModels()
  useEffect(() => {
    if (!orCatalog) void loadCatalog(false)
  }, [orCatalog, loadCatalog])
  const model = findModel(statuses, current, orCatalog)
  if (model?.capabilities.reasoning !== 'yes' && !/^anthropic\/claude/i.test(current.modelId)) return null
  return (
    <Menu>
      <MenuTrigger asChild>
        <button
          data-testid="effort-picker"
          className={cn('flex items-center gap-1.5 rounded-md border border-border bg-panel-2 px-2 text-[12px] hover:border-border-strong', compact ? 'h-7' : 'h-8')}
          title="Akıl yürütme eforu (OpenRouter reasoning.effort) — bir sonraki mesajdan itibaren geçerli; alt ajanlar da aynı eforu kullanır. Yüksek efor daha çok çıktı token'ı harcar."
        >
          <Brain className="size-3.5 shrink-0 text-accent" />
          <span>{REASONING_SHORT[effort]}</span>
          <ChevronDown className="size-3.5 shrink-0 text-subtle" />
        </button>
      </MenuTrigger>
      <MenuContent align="end" className="w-[200px]">
        {REASONING_EFFORTS.map((k) => (
          <Item key={k} testId={`effort-${k}`} selected={effort === k} label={REASONING_SHORT[k]} onSelect={() => void updateSettings({ agent: { reasoningEffort: k } })} />
        ))}
      </MenuContent>
    </Menu>
  )
}

/** Yerel model efor seçici (reasoning_effort). Yalnızca akıl yürütme destekleyen yerel modelde görünür; ayar OpenRouter ile ortaktır. */
function LocalEffortPicker({ current, compact }: { current: ModelRef; compact?: boolean }) {
  const effort = useApp((s) => s.settings?.agent.reasoningEffort ?? 'default')
  const updateSettings = useApp((s) => s.updateSettings)
  const { statuses } = useModels()
  const model = findModel(statuses, current)
  if (!localSupportsEffort(model, current.modelId)) {
    return (
      <button
        type="button"
        disabled
        data-testid="effort-picker"
        className={cn('flex items-center gap-1.5 rounded-md border border-border bg-panel-2 px-2 text-[12px] opacity-50 cursor-not-allowed', compact ? 'h-7' : 'h-8')}
        title="Bu yerel model akıl yürütme eforunu desteklemiyor (örn. gemma2). Efor yalnızca düşünme (thinking) destekleyen modellerde ayarlanabilir."
      >
        <Brain className="size-3.5 shrink-0 text-subtle" />
        <span>Efor yok</span>
      </button>
    )
  }
  return (
    <Menu>
      <MenuTrigger asChild>
        <button
          data-testid="effort-picker"
          className={cn('flex items-center gap-1.5 rounded-md border border-border bg-panel-2 px-2 text-[12px] hover:border-border-strong', compact ? 'h-7' : 'h-8')}
          title="Akıl yürütme eforu (reasoning_effort) — bir sonraki mesajdan itibaren geçerli. Kademeli efor en iyi gpt-oss gibi modellerde çalışır; diğer düşünen modellerde yalnızca düşünmeyi etkiler. Yüksek efor yanıtı yavaşlatır."
        >
          <Brain className="size-3.5 shrink-0 text-accent" />
          <span>{REASONING_SHORT[effort]}</span>
          <ChevronDown className="size-3.5 shrink-0 text-subtle" />
        </button>
      </MenuTrigger>
      <MenuContent align="end" className="w-[200px]">
        {REASONING_EFFORTS.map((k) => (
          <Item key={k} testId={`effort-${k}`} selected={effort === k} label={REASONING_SHORT[k]} onSelect={() => void updateSettings({ agent: { reasoningEffort: k } })} />
        ))}
      </MenuContent>
    </Menu>
  )
}

function ClaudeEffortPicker({ current, compact }: { current: ModelRef | null; compact?: boolean }) {
  const effort = useApp((s) => s.settings?.claudeAgent.effort ?? 'default')
  const updateSettings = useApp((s) => s.updateSettings)
  const isClaude = current?.providerId === CLAUDE_CODE_PROVIDER
  const [supported, setSupported] = useState(false)
  useEffect(() => {
    if (!isClaude) return
    let alive = true
    void call('claudeAgent:status', {})
      .then((s) => alive && setSupported(!!s.cli.installed && s.cli.supportsEffort === true))
      .catch(() => alive && setSupported(false))
    return () => {
      alive = false
    }
  }, [isClaude])
  if (!isClaude) return null
  return (
    <Menu>
      <MenuTrigger asChild>
        <button
          data-testid="effort-picker"
          className={cn('flex items-center gap-1.5 rounded-md border border-border bg-panel-2 px-2 text-[12px] hover:border-border-strong', compact ? 'h-7' : 'h-8')}
          title={supported ? 'Efor (düşünme derinliği) — bir sonraki mesajdan itibaren geçerli; alt ajanlar da aynı eforu kullanır' : 'Efor (düşünme derinliği) — kurulu Claude CLI sürümü --effort desteğini bildirmiyor; ayar uygulanmayabilir'}
        >
          <Brain className="size-3.5 shrink-0 text-accent" />
          <span>{EFFORT_SHORT[effort]}</span>
          <ChevronDown className="size-3.5 shrink-0 text-subtle" />
        </button>
      </MenuTrigger>
      <MenuContent align="end" className="w-[200px]">
        {CLAUDE_EFFORTS.map((k) => (
          <Item key={k} testId={`effort-${k}`} selected={effort === k} label={EFFORT_SHORT[k]} onSelect={() => void updateSettings({ claudeAgent: { effort: k } })} />
        ))}
      </MenuContent>
    </Menu>
  )
}

/**
 * Model seçici. Seçim `onSelect` yerine her zaman app.requestModel üzerinden yapılır;
 * böylece bulut modeline geçişte gizlilik onayı atlanamaz.
 * Sıra: ücretsiz/yerel modeller → Claude Code (ücretli) → OpenRouter (son kullanılan 5 model + katalog) → diğer bulut.
 */
export function ModelPicker({ current, compact }: { current: ModelRef | null; compact?: boolean }) {
  const { statuses, loading, refresh, loaded, orCatalog, loadCatalog, setBrowserOpen } = useModels()
  const openSettings = useApp((s) => s.openSettings)
  const requestModel = useApp((s) => s.requestModel)
  const recent = useApp((s) => s.settings?.recentModels)
  const settingsModel = useApp((s) => s.settings?.claudeAgent.model ?? '')
  const [claude, setClaude] = useState<ClaudeAgentStatus | null>(null)
  const [freeBlocked, setFreeBlocked] = useState<string | null>(null)

  const choices = useMemo(() => claudeChoices(orCatalog ? orCatalog.map((m) => m.id) : null), [orCatalog])
  const model = findModel(statuses, current, orCatalog)
  const isClaude = current?.providerId === CLAUDE_CODE_PROVIDER
  const label = isClaude ? claudeLabel(current!.modelId, choices, settingsModel) : (model?.displayName ?? current?.modelId ?? 'Model seç')
  const cloud = statuses.find((s) => s.providerId === current?.providerId)?.locality === 'cloud' || current?.providerId === 'openrouter' || isClaude
  const missing = current && loaded && !model && current.providerId !== 'openrouter' && !isClaude

  const local = statuses.filter((s) => s.locality === 'local')
  const or = statuses.find((s) => s.kind === 'openrouter') ?? null
  const otherCloud = statuses.filter((s) => s.locality === 'cloud' && s.kind !== 'openrouter')

  // OpenRouter: son kullanılan 5 model (seçili model her zaman listede)
  const orRecent = useMemo(() => {
    const refs = [
      ...(current?.providerId === 'openrouter' ? [current] : []),
      ...(recent ?? []).filter((r) => r.providerId === 'openrouter'),
      ...(or?.models ?? []).map((m) => ({ providerId: 'openrouter', modelId: m.id }))
    ]
    const seen = new Set<string>()
    const out: ModelInfo[] = []
    for (const r of refs) {
      if (seen.has(r.modelId) || out.length >= 5) continue
      seen.add(r.modelId)
      const info = orCatalog?.find((m) => m.id === r.modelId) ?? or?.models.find((m) => m.id === r.modelId)
      if (info) out.push(info)
    }
    return out
  }, [current, recent, or, orCatalog])

  return (
    <Menu
      onOpenChange={(o) => {
        if (!o) return
        if (!loaded) void refresh(false)
        void call('claudeAgent:status', {}).then(setClaude).catch(() => setClaude(null))
        void call('providers:accountBlocks').then((b) => setFreeBlocked(b.openrouterFree)).catch(() => setFreeBlocked(null))
        // Claude sürüm adları ve son kullanılan OpenRouter modelleri için katalog (herkese açık, önbellekli)
        if (!orCatalog) void loadCatalog(false)
      }}
    >
      <MenuTrigger asChild>
        <button
          data-testid="model-picker"
          className={cn('flex max-w-[280px] items-center gap-1.5 rounded-md border border-border bg-panel-2 px-2 text-[12px] hover:border-border-strong', compact ? 'h-7' : 'h-8')}
          title={missing ? 'Seçili model şu an sağlayıcıda bulunamadı' : cloud ? 'Bulut modeli — istekler bilgisayarınızdan çıkar' : 'Modeli değiştir'}
        >
          {missing ? <AlertCircle className="size-3.5 shrink-0 text-warning" /> : cloud ? <Cloud className="size-3.5 shrink-0 text-warning" /> : <Cpu className="size-3.5 shrink-0 text-accent" />}
          <span className={cn('truncate', !current && 'text-muted')}>{label}</span>
          <ChevronDown className="size-3.5 shrink-0 text-subtle" />
        </button>
      </MenuTrigger>
      <MenuContent align="end" className="max-h-[75vh] w-[380px] overflow-y-auto">
        {statuses.length === 0 && <div className="px-2 py-3 text-xs text-muted">{loading ? 'Sağlayıcılar kontrol ediliyor…' : 'Henüz kontrol edilmedi.'}</div>}

        {/* 1) Ücretsiz · yerel modeller */}
        {local.length > 0 && (
          <Section title="Yerel modeller" badge="Ücretsiz" tone="free" note="Bilgisayarınızda çalışır; veri dışarı çıkmaz." testId="picker-local">
            {local.map((s) => (
              <div key={s.providerId}>
                <ProviderLine s={s} />
                {s.connected && s.models.length === 0 && <div className="px-2 pb-1 pl-6 text-[11px] text-subtle">Kurulu/yüklü model yok.</div>}
                {s.models.map((m) => (
                  <Item
                    key={m.id}
                    selected={current?.providerId === m.providerId && current.modelId === m.id}
                    label={m.displayName}
                    onSelect={() => requestModel({ providerId: m.providerId, modelId: m.id })}
                    right={
                      <>
                        <CapabilityIcons m={m} />
                        <span className="shrink-0 text-[11px] text-subtle">{meta(m)}</span>
                      </>
                    }
                  />
                ))}
              </div>
            ))}
          </Section>
        )}

        {/* 2) Claude Code · ücretli */}
        <MenuSeparator />
        <Section
          title="Claude Code"
          badge={claude?.authMode === 'subscription' ? 'Abonelik' : 'Ücretli'}
          tone={claude?.authMode === 'subscription' ? 'cloud' : 'paid'}
          testId="claude-code-section"
          note={
            !claude ? (
              'kontrol ediliyor…'
            ) : !claude.cli.installed ? (
              'Claude Code CLI bulunamadı (Ayarlar → Claude Agent).'
            ) : (
              <>
                CLI {claude.cli.version ?? ''} · {claude.authMode === 'subscription' ? 'aboneliğinizin kotasından düşer' : 'API anahtarınızdan ücretlendirilir'} ·{' '}
                <button className="text-accent hover:underline" onClick={() => openSettings('claude')}>
                  Giriş ve ayarlar
                </button>
              </>
            )
          }
        >
          {claude?.cli.installed && <ClaudeAuthToggle st={claude} onChanged={setClaude} />}
          {claude?.cli.installed && (
            <>
              {choices.map((c) => (
                <Item
                  key={c.id}
                  testId={`claude-code-${c.family}`}
                  selected={isClaude && current!.modelId === c.id}
                  label={c.label}
                  onSelect={() => requestModel({ providerId: CLAUDE_CODE_PROVIDER, modelId: c.id })}
                  right={<span className="shrink-0 font-mono text-[10.5px] text-subtle">{c.id}</span>}
                />
              ))}
              <Item
                testId="claude-code-default"
                selected={isClaude && current!.modelId === 'default'}
                label="Ayardaki model"
                onSelect={() => requestModel({ providerId: CLAUDE_CODE_PROVIDER, modelId: 'default' })}
                right={<span className="shrink-0 text-[11px] text-subtle">{settingsModel || 'CLI varsayılanı'}</span>}
              />
            </>
          )}
        </Section>

        {/* 3) OpenRouter · bulut (son kullanılan 5 model) */}
        {or && or.enabled && (
          <>
            <MenuSeparator />
            <Section
              title="OpenRouter"
              badge="Bulut"
              tone="cloud"
              testId="picker-openrouter"
              note={
                <>
                  {or.catalogSize ?? 0} model · ücretsiz olanlar işaretli.
                  {freeBlocked && <span className="text-warning"> Hesap ayarınız ücretsiz modelleri engelliyor.</span>}
                </>
              }
            >
              {orRecent.length > 0 && <div className="px-2 pb-0.5 pt-1 text-[11px] font-medium text-muted">Son kullanılanlar</div>}
              {orRecent.map((m) => (
                <Item
                  key={m.id}
                  testId="picker-or-recent"
                  selected={current?.providerId === 'openrouter' && current.modelId === m.id}
                  label={m.displayName}
                  warn={m.free && freeBlocked ? `${freeBlocked}. openrouter.ai/settings/privacy adresinden değiştirebilirsiniz.` : null}
                  onSelect={() => requestModel({ providerId: 'openrouter', modelId: m.id })}
                  right={
                    <>
                      <CapabilityIcons m={m} />
                      {m.free ? <span className="shrink-0 rounded bg-ok/15 px-1 text-[10px] font-semibold text-ok">Ücretsiz</span> : null}
                      <span className="shrink-0 text-[11px] text-subtle">{meta(m)}</span>
                    </>
                  }
                />
              ))}
              <MenuItem onSelect={() => (or.hasKey ? setBrowserOpen(true) : openSettings('openrouter'))}>
                <Library className="text-accent" />
                {or.hasKey ? 'OpenRouter kataloğunda ara…' : 'OpenRouter API anahtarı ekle…'}
              </MenuItem>
            </Section>
          </>
        )}

        {/* 4) Diğer bulut sağlayıcıları (özel OpenAI uyumlu) */}
        {otherCloud.length > 0 && (
          <>
            <MenuSeparator />
            <Section title="Diğer bulut sağlayıcıları" badge="Bulut" tone="cloud">
              {otherCloud.map((s) => (
                <div key={s.providerId}>
                  <ProviderLine s={s} />
                  {s.models.map((m) => (
                    <Item key={m.id} selected={current?.providerId === m.providerId && current.modelId === m.id} label={m.displayName} onSelect={() => requestModel({ providerId: m.providerId, modelId: m.id })} right={<span className="shrink-0 text-[11px] text-subtle">{meta(m)}</span>} />
                  ))}
                </div>
              ))}
            </Section>
          </>
        )}

        <MenuSeparator />
        <MenuItem onSelect={() => void refresh(true)} disabled={loading}>
          <RefreshCw className={cn(loading && 'animate-spin')} /> Sağlayıcıları yenile
        </MenuItem>
        <MenuItem onSelect={() => openSettings('providers')}>
          <Settings2 /> Sağlayıcı ayarları
        </MenuItem>
      </MenuContent>
    </Menu>
  )
}
