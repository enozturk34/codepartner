import { Check, ChevronDown, Cloud, Cpu, Eye, RefreshCw, Settings2, Wrench, Brain, AlertCircle, Library, AlertTriangle } from 'lucide-react'
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { CLAUDE_CODE_PROVIDER, CLAUDE_EFFORTS, REASONING_EFFORTS, localSupportsEffort, type ReasoningEffort, type ClaudeAgentStatus, type ClaudeEffort, type ModelInfo, type ModelRef, type ProviderStatus } from '@shared/types'
import { claudeChoices, claudeLabel } from '@shared/claude-models'
import { call, errorMessage } from '../../lib/api'
import { useLang, useT } from '../../lib/i18n'
import { toast } from '../../stores/toast'
import { useModels, findModel, formatCost, formatPrice } from '../../stores/models'
import { historyOf, useModelHistory } from '../../lib/model-history'
import { useApp } from '../../stores/app'
import { cn, formatBytes, formatTokens } from '../../lib/utils'
import { Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger } from '../ui/primitives'

export function CapabilityIcons({ m }: { m: ModelInfo }) {
  const t = useT()
  const c = m.capabilities
  return (
    <span className="flex items-center gap-1 text-subtle">
      {c.tools === 'yes' && <Wrench className="size-3" aria-label={t('chat2.ModelPicker.capTools')} />}
      {c.vision === 'yes' && <Eye className="size-3" aria-label={t('chat2.ModelPicker.capVision')} />}
      {c.reasoning === 'yes' && <Brain className="size-3" aria-label={t('chat2.ModelPicker.capReasoning')} />}
    </span>
  )
}

function meta(m: ModelInfo): string {
  if (m.providerId === 'openrouter') {
    // 1.0.14: giriş / çıkış fiyatı birlikte (1M token başına); önceden yalnızca giriş fiyatı etiketsiz gösteriliyordu
    return [m.capabilities.contextLength ? formatTokens(m.capabilities.contextLength) : null, m.free ? null : m.pricing ? `${formatPrice(m.pricing.prompt)} / ${formatPrice(m.pricing.completion)}` : null].filter(Boolean).join(' · ')
  }
  return [m.parameterSize, m.capabilities.contextLength ? formatTokens(m.capabilities.contextLength) : null, formatBytes(m.sizeBytes)].filter(Boolean).join(' · ')
}

function Meta({ m }: { m: ModelInfo }) {
  const t = useT()
  const priced = m.providerId === 'openrouter' && !m.free && !!m.pricing
  // 2.1: bu modelle yapılmış görevler varsa gerçekleşen maliyet (katalog fiyatı yalnızca tahmindir)
  const h = historyOf(useModelHistory(), m.providerId, m.id)
  const real = h && !m.free && m.providerId !== 'ollama' && m.providerId !== 'lmstudio' ? (h.costPerCompletedTask ?? h.avgCostUsd) : null
  const title = [priced ? t('chat2.ModelPicker.priceTitle') : null, h ? t('chat2.ModelPicker.historyTitle', { n: h.tasks, cache: h.cacheHitRate !== null ? `%${Math.round(h.cacheHitRate * 100)}` : '—' }) : null].filter(Boolean).join('\n')
  return (
    <span className="shrink-0 text-[11px] text-subtle" title={title || undefined}>
      {meta(m)}
      {real !== null && <span className="text-accent"> · {t('chat2.ModelPicker.historyCost', { cost: formatCost(real) })}</span>}
    </span>
  )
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
  const t = useT()
  const down = /ulaşılamadı/.test(s.error ?? '')
  return (
    <div className="flex items-center gap-2 px-2 pb-0.5 pt-1 text-[11px] text-subtle">
      <span className={cn('size-1.5 rounded-full', s.connected ? 'bg-ok' : !s.enabled || down ? 'bg-subtle' : 'bg-danger')} />
      <span className="font-medium text-muted">{s.name}</span>
      <span>{!s.enabled ? t('chat2.ModelPicker.disabled') : s.connected || s.kind === 'custom' ? t('chat2.ModelPicker.modelCount', { n: s.models.length }) : down ? t('chat2.ModelPicker.down') : t('chat2.ModelPicker.notConnected')}</span>
    </div>
  )
}

function Item({ selected, label, right, onSelect, testId, warn }: { selected: boolean; label: string; right?: ReactNode; onSelect(): void; testId?: string; warn?: string | null }) {
  return (
    <MenuItem testId={testId} onSelect={onSelect}>
      <Check className={cn(selected ? 'text-accent' : 'invisible')} />
      <span className="min-w-[7rem] flex-1 truncate" title={label}>{label}</span>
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
  const t = useT()
  const setSettings = useApp((s) => s.setSettings)
  const [busy, setBusy] = useState(false)
  const subOk = st.subscription.allowed
  const pick = async (mode: 'api_key' | 'subscription'): Promise<void> => {
    if (mode === st.authMode || busy) return
    setBusy(true)
    try {
      setSettings(await call('claudeAgent:setAuthMode', { mode }))
      onChanged(await call('claudeAgent:status', {}))
      toast.success(mode === 'subscription' ? t('chat2.ModelPicker.toastSub') : t('chat2.ModelPicker.toastApi'))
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
      <span>{t('chat2.ModelPicker.authLabel')}</span>
      <div className="flex rounded-md border border-border bg-panel-2 p-0.5">
        {opt('subscription', t('chat2.ModelPicker.subscription'), !subOk, subOk ? t('chat2.ModelPicker.subOkTitle') : t('chat2.ModelPicker.subNotReadyTitle'))}
        {opt('api_key', t('chat2.ModelPicker.api'), false, t('chat2.ModelPicker.apiTitle'))}
      </div>
    </div>
  )
}

/** Efor kademesinin kısa etiketi (çağrı anındaki dile göre) */
const effortLabel = (t: ReturnType<typeof useT>, k: ClaudeEffort | ReasoningEffort): string => t(`chat2.ModelPicker.effort.${k}`)

/**
 * Claude Agent efor seçici (CLI --effort). Yalnızca Claude modeli seçiliyken ve kurulu CLI destekliyorsa görünür.
 * Seçim ayara yazılır; bir sonraki mesajdan itibaren ana ajana ve alt ajanlara uygulanır.
 */
export function EffortPicker({ current, compact }: { current: ModelRef | null; compact?: boolean }) {
  if (current?.providerId === 'openrouter') return <OpenRouterEffortPicker current={current} compact={compact} />
  if (current?.providerId === 'ollama' || current?.providerId === 'lmstudio') return <LocalEffortPicker current={current} compact={compact} />
  return <ClaudeEffortPicker current={current} compact={compact} />
}

/** OpenRouter efor seçici (reasoning.effort). Yalnızca katalogda akıl yürütme destekleyen modellerde görünür; alt ajanlar da aynı değeri kullanır. */
function OpenRouterEffortPicker({ current, compact }: { current: ModelRef; compact?: boolean }) {
  const t = useT()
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
          className={cn('flex items-center gap-1.5 whitespace-nowrap rounded-md border border-border bg-panel-2 px-2 text-[12px] hover:border-border-strong', compact ? 'h-7' : 'h-8')}
          title={t('chat2.ModelPicker.orEffortTitle')}
        >
          <Brain className="size-3.5 shrink-0 text-accent" />
          <span className={cn(compact && 'hidden @4xl:inline')}>{effortLabel(t, effort)}</span>
          <ChevronDown className="size-3.5 shrink-0 text-subtle" />
        </button>
      </MenuTrigger>
      <MenuContent align="end" className="w-[200px]">
        {REASONING_EFFORTS.map((k) => (
          <Item key={k} testId={`effort-${k}`} selected={effort === k} label={effortLabel(t, k)} onSelect={() => void updateSettings({ agent: { reasoningEffort: k } })} />
        ))}
      </MenuContent>
    </Menu>
  )
}

/** Yerel model efor seçici (reasoning_effort). Yalnızca akıl yürütme destekleyen yerel modelde görünür; ayar OpenRouter ile ortaktır. */
function LocalEffortPicker({ current, compact }: { current: ModelRef; compact?: boolean }) {
  const t = useT()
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
        className={cn('flex items-center gap-1.5 whitespace-nowrap rounded-md border border-border bg-panel-2 px-2 text-[12px] opacity-50 cursor-not-allowed', compact ? 'h-7' : 'h-8')}
        title={t('chat2.ModelPicker.noEffortTitle')}
      >
        <Brain className="size-3.5 shrink-0 text-subtle" />
        <span>{t('chat2.ModelPicker.noEffort')}</span>
      </button>
    )
  }
  return (
    <Menu>
      <MenuTrigger asChild>
        <button
          data-testid="effort-picker"
          className={cn('flex items-center gap-1.5 whitespace-nowrap rounded-md border border-border bg-panel-2 px-2 text-[12px] hover:border-border-strong', compact ? 'h-7' : 'h-8')}
          title={t('chat2.ModelPicker.localEffortTitle')}
        >
          <Brain className="size-3.5 shrink-0 text-accent" />
          <span className={cn(compact && 'hidden @4xl:inline')}>{effortLabel(t, effort)}</span>
          <ChevronDown className="size-3.5 shrink-0 text-subtle" />
        </button>
      </MenuTrigger>
      <MenuContent align="end" className="w-[200px]">
        {REASONING_EFFORTS.map((k) => (
          <Item key={k} testId={`effort-${k}`} selected={effort === k} label={effortLabel(t, k)} onSelect={() => void updateSettings({ agent: { reasoningEffort: k } })} />
        ))}
      </MenuContent>
    </Menu>
  )
}

function ClaudeEffortPicker({ current, compact }: { current: ModelRef | null; compact?: boolean }) {
  const t = useT()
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
          className={cn('flex items-center gap-1.5 whitespace-nowrap rounded-md border border-border bg-panel-2 px-2 text-[12px] hover:border-border-strong', compact ? 'h-7' : 'h-8')}
          title={supported ? t('chat2.ModelPicker.claudeEffortTitle') : t('chat2.ModelPicker.claudeEffortUnsupportedTitle')}
        >
          <Brain className="size-3.5 shrink-0 text-accent" />
          <span className={cn(compact && 'hidden @4xl:inline')}>{effortLabel(t, effort)}</span>
          <ChevronDown className="size-3.5 shrink-0 text-subtle" />
        </button>
      </MenuTrigger>
      <MenuContent align="end" className="w-[200px]">
        {CLAUDE_EFFORTS.map((k) => (
          <Item key={k} testId={`effort-${k}`} selected={effort === k} label={effortLabel(t, k)} onSelect={() => void updateSettings({ claudeAgent: { effort: k } })} />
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
  const t = useT()
  const { statuses, loading, refresh, loaded, orCatalog, loadCatalog, setBrowserOpen } = useModels()
  const openSettings = useApp((s) => s.openSettings)
  const requestModel = useApp((s) => s.requestModel)
  const recent = useApp((s) => s.settings?.recentModels)
  const settingsModel = useApp((s) => s.settings?.claudeAgent.model ?? '')
  const [claude, setClaude] = useState<ClaudeAgentStatus | null>(null)
  const [freeBlocked, setFreeBlocked] = useState<string | null>(null)

  const lang = useLang((s) => s.lang)
  const choices = useMemo(() => claudeChoices(orCatalog ? orCatalog.map((m) => m.id) : null, lang), [orCatalog, lang])
  const model = findModel(statuses, current, orCatalog)
  const isClaude = current?.providerId === CLAUDE_CODE_PROVIDER
  const label = isClaude ? claudeLabel(current!.modelId, choices, settingsModel, lang) : (model?.displayName ?? current?.modelId ?? t('chat2.ModelPicker.selectModel'))
  const cloud = statuses.find((s) => s.providerId === current?.providerId)?.locality === 'cloud' || current?.providerId === 'openrouter' || isClaude
  const missing = current && loaded && !model && current.providerId !== 'openrouter' && !isClaude

  const local = statuses.filter((s) => s.locality === 'local')
  const or = statuses.find((s) => s.kind === 'openrouter') ?? null
  const otherCloud = statuses.filter((s) => s.locality === 'cloud' && s.kind !== 'openrouter')

  // OpenRouter: son kullanılan 10 model (seçili model her zaman listede)
  const orRecent = useMemo(() => {
    const refs = [
      ...(current?.providerId === 'openrouter' ? [current] : []),
      ...(recent ?? []).filter((r) => r.providerId === 'openrouter'),
      ...(or?.models ?? []).map((m) => ({ providerId: 'openrouter', modelId: m.id }))
    ]
    const seen = new Set<string>()
    const out: ModelInfo[] = []
    for (const r of refs) {
      if (seen.has(r.modelId) || out.length >= 10) continue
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
          className={cn('flex items-center gap-1.5 whitespace-nowrap rounded-md border border-border bg-panel-2 px-2 text-[12px] hover:border-border-strong', compact ? 'h-7 min-w-[88px] max-w-[200px] shrink' : 'h-8 max-w-[280px]')}
          title={(current ? `${label}
` : '') + (missing ? t('chat2.ModelPicker.missingTitle') : cloud ? t('chat2.ModelPicker.cloudTitle') : t('chat2.ModelPicker.changeTitle'))}
        >
          {missing ? <AlertCircle className="size-3.5 shrink-0 text-warning" /> : cloud ? <Cloud className="size-3.5 shrink-0 text-warning" /> : <Cpu className="size-3.5 shrink-0 text-accent" />}
          <span className={cn('truncate', !current && 'text-muted')}>{label}</span>
          <ChevronDown className="size-3.5 shrink-0 text-subtle" />
        </button>
      </MenuTrigger>
      <MenuContent align="end" className="max-h-[75vh] w-[min(540px,92vw)] overflow-y-auto">
        {statuses.length === 0 && <div className="px-2 py-3 text-xs text-muted">{loading ? t('chat2.ModelPicker.checking') : t('chat2.ModelPicker.notChecked')}</div>}

        {/* 1) Ücretsiz · yerel modeller */}
        {local.length > 0 && (
          <Section title={t('chat2.ModelPicker.localTitle')} badge={t('chat2.ModelPicker.badgeFree')} tone="free" note={t('chat2.ModelPicker.localNote')} testId="picker-local">
            {local.map((s) => (
              <div key={s.providerId}>
                <ProviderLine s={s} />
                {s.connected && s.models.length === 0 && <div className="px-2 pb-1 pl-6 text-[11px] text-subtle">{t('chat2.ModelPicker.noModels')}</div>}
                {s.models.map((m) => (
                  <Item
                    key={m.id}
                    selected={current?.providerId === m.providerId && current.modelId === m.id}
                    label={m.displayName}
                    onSelect={() => requestModel({ providerId: m.providerId, modelId: m.id })}
                    right={
                      <>
                        <CapabilityIcons m={m} />
                        <Meta m={m} />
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
          badge={claude?.authMode === 'subscription' ? t('chat2.ModelPicker.subscription') : t('chat2.ModelPicker.badgePaid')}
          tone={claude?.authMode === 'subscription' ? 'cloud' : 'paid'}
          testId="claude-code-section"
          note={
            !claude ? (
              t('chat2.ModelPicker.claudeChecking')
            ) : !claude.cli.installed ? (
              t('chat2.ModelPicker.cliMissing')
            ) : (
              <>
                {t('chat2.ModelPicker.cliNote', { version: claude.cli.version ?? '', mode: claude.authMode === 'subscription' ? t('chat2.ModelPicker.modeSub') : t('chat2.ModelPicker.modeApi') })}{' '}
                <button className="text-accent hover:underline" onClick={() => openSettings('claude')}>
                  {t('chat2.ModelPicker.loginSettings')}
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
                label={t('chat2.ModelPicker.settingsModel')}
                onSelect={() => requestModel({ providerId: CLAUDE_CODE_PROVIDER, modelId: 'default' })}
                right={<span className="shrink-0 text-[11px] text-subtle">{settingsModel || t('chat2.ModelPicker.cliDefault')}</span>}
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
              badge={t('chat2.ModelPicker.badgeCloud')}
              tone="cloud"
              testId="picker-openrouter"
              note={
                <>
                  {t('chat2.ModelPicker.orNote', { n: or.catalogSize ?? 0 })}
                  {freeBlocked && <span className="text-warning">{t('chat2.ModelPicker.orFreeBlocked')}</span>}
                </>
              }
            >
              {orRecent.length > 0 && <div className="px-2 pb-0.5 pt-1 text-[11px] font-medium text-muted">{t('chat2.ModelPicker.recent')}</div>}
              {orRecent.map((m) => (
                <Item
                  key={m.id}
                  testId="picker-or-recent"
                  selected={current?.providerId === 'openrouter' && current.modelId === m.id}
                  label={m.displayName}
                  warn={m.free && freeBlocked ? t('chat2.ModelPicker.freeBlockedWarn', { reason: freeBlocked }) : null}
                  onSelect={() => requestModel({ providerId: 'openrouter', modelId: m.id })}
                  right={
                    <>
                      <CapabilityIcons m={m} />
                      {m.free ? <span className="shrink-0 rounded bg-ok/15 px-1 text-[10px] font-semibold text-ok">{t('chat2.ModelPicker.badgeFree')}</span> : null}
                      <Meta m={m} />
                    </>
                  }
                />
              ))}
              <MenuItem onSelect={() => (or.hasKey ? setBrowserOpen(true) : openSettings('openrouter'))}>
                <Library className="text-accent" />
                {or.hasKey ? t('chat2.ModelPicker.orSearch') : t('chat2.ModelPicker.orAddKey')}
              </MenuItem>
            </Section>
          </>
        )}

        {/* 4) Diğer bulut sağlayıcıları (özel OpenAI uyumlu) */}
        {otherCloud.length > 0 && (
          <>
            <MenuSeparator />
            <Section title={t('chat2.ModelPicker.otherCloud')} badge={t('chat2.ModelPicker.badgeCloud')} tone="cloud">
              {otherCloud.map((s) => (
                <div key={s.providerId}>
                  <ProviderLine s={s} />
                  {s.models.map((m) => (
                    <Item key={m.id} selected={current?.providerId === m.providerId && current.modelId === m.id} label={m.displayName} onSelect={() => requestModel({ providerId: m.providerId, modelId: m.id })} right={<Meta m={m} />} />
                  ))}
                </div>
              ))}
            </Section>
          </>
        )}

        <MenuSeparator />
        <MenuItem onSelect={() => void refresh(true)} disabled={loading}>
          <RefreshCw className={cn(loading && 'animate-spin')} /> {t('chat2.ModelPicker.refreshProviders')}
        </MenuItem>
        <MenuItem onSelect={() => openSettings('providers')}>
          <Settings2 /> {t('chat2.ModelPicker.providerSettings')}
        </MenuItem>
      </MenuContent>
    </Menu>
  )
}
