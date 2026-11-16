import { Check, ChevronDown, Cloud, Cpu, Eye, RefreshCw, Settings2, Wrench, Brain, AlertCircle, Library } from 'lucide-react'
import { useState } from 'react'
import { CLAUDE_CODE_MODELS, CLAUDE_CODE_PROVIDER, type ClaudeAgentStatus, type ModelInfo, type ModelRef } from '@shared/types'
import { call } from '../../lib/api'
import { useModels, findModel, formatPrice } from '../../stores/models'
import { useApp } from '../../stores/app'
import { cn, formatBytes, formatTokens } from '../../lib/utils'
import { Menu, MenuContent, MenuItem, MenuLabel, MenuSeparator, MenuTrigger } from '../ui/primitives'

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
    return [m.capabilities.contextLength ? formatTokens(m.capabilities.contextLength) : null, m.free ? 'ücretsiz' : m.pricing ? `${formatPrice(m.pricing.prompt)}/M` : null]
      .filter(Boolean)
      .join(' · ')
  }
  return [m.parameterSize, m.capabilities.contextLength ? formatTokens(m.capabilities.contextLength) : null, formatBytes(m.sizeBytes)].filter(Boolean).join(' · ')
}

/**
 * Model seçici. Seçim `onSelect` yerine her zaman app.requestModel üzerinden yapılır;
 * böylece bulut modeline geçişte gizlilik onayı atlanamaz.
 */
export function ModelPicker({ current, compact }: { current: ModelRef | null; compact?: boolean }) {
  const { statuses, loading, refresh, loaded, orCatalog, setBrowserOpen } = useModels()
  const openSettings = useApp((s) => s.openSettings)
  const requestModel = useApp((s) => s.requestModel)
  const model = findModel(statuses, current, orCatalog)
  const claudeCurrent = current?.providerId === CLAUDE_CODE_PROVIDER ? (CLAUDE_CODE_MODELS.find((m) => m.id === current.modelId) ?? null) : null
  const label = claudeCurrent?.label ?? model?.displayName ?? current?.modelId ?? 'Model seç'
  const cloud = statuses.find((s) => s.providerId === current?.providerId)?.locality === 'cloud' || current?.providerId === 'openrouter' || !!claudeCurrent
  const missing = current && loaded && !model && current.providerId !== 'openrouter' && !claudeCurrent
  // Claude Code CLI durumu (menü açılınca okunur)
  const [claude, setClaude] = useState<ClaudeAgentStatus | null>(null)
  const settingsModel = useApp((s) => s.settings?.claudeAgent.model ?? '')
  const loadClaude = (): void => void call('claudeAgent:status', {}).then(setClaude).catch(() => setClaude(null))

  return (
    <Menu
      onOpenChange={(o) => {
        if (!o) return
        if (!loaded) void refresh(false)
        loadClaude()
      }}
    >
      <MenuTrigger asChild>
        <button
          data-testid="model-picker"
          className={cn(
            'flex max-w-[280px] items-center gap-1.5 rounded-md border border-border bg-panel-2 px-2 text-[12px] hover:border-border-strong',
            compact ? 'h-7' : 'h-8'
          )}
          title={missing ? 'Seçili model şu an sağlayıcıda bulunamadı' : cloud ? 'Bulut modeli — istekler bilgisayarınızdan çıkar' : 'Modeli değiştir'}
        >
          {missing ? (
            <AlertCircle className="size-3.5 shrink-0 text-warning" />
          ) : cloud ? (
            <Cloud className="size-3.5 shrink-0 text-warning" />
          ) : (
            <Cpu className="size-3.5 shrink-0 text-accent" />
          )}
          <span className={cn('truncate', !current && 'text-muted')}>{label}</span>
          <ChevronDown className="size-3.5 shrink-0 text-subtle" />
        </button>
      </MenuTrigger>
      <MenuContent align="end" className="max-h-[70vh] w-[360px] overflow-y-auto">
        {statuses.length === 0 && <div className="px-2 py-3 text-xs text-muted">{loading ? 'Sağlayıcılar kontrol ediliyor…' : 'Henüz kontrol edilmedi.'}</div>}
        {statuses.map((s) => (
          <div key={s.providerId}>
            <MenuLabel>
              <span className="flex items-center gap-2">
                <span className={cn('size-1.5 rounded-full', s.connected ? 'bg-ok' : !s.enabled || /ulaşılamadı/.test(s.error ?? '') ? 'bg-subtle' : 'bg-danger')} />
                {s.name}
                <span className="font-normal normal-case tracking-normal text-subtle">
                  {!s.enabled
                    ? 'devre dışı'
                    : s.kind === 'openrouter'
                      ? `${s.catalogSize ?? 0} model · bulut`
                      : s.connected || s.kind === 'custom'
                        ? `${s.models.length} model · ${s.locality === 'local' ? 'yerel' : 'bulut'}`
                        : /ulaşılamadı/.test(s.error ?? '')
                          ? 'çalışmıyor'
                          : 'bağlı değil'}
                </span>
              </span>
            </MenuLabel>
            {s.enabled && s.error && <div className="px-2 pb-2 text-[11px] leading-snug text-subtle">{s.error}</div>}
            {s.connected && s.models.length === 0 && s.kind !== 'openrouter' && <div className="px-2 pb-2 text-[11px] text-subtle">Kurulu/yüklü model yok.</div>}
            {s.models.map((m) => {
              const selected = current?.providerId === m.providerId && current.modelId === m.id
              return (
                <MenuItem key={m.id} onSelect={() => requestModel({ providerId: m.providerId, modelId: m.id })}>
                  <Check className={cn(selected ? 'text-accent' : 'invisible')} />
                  <span className="min-w-0 flex-1 truncate">{m.displayName}</span>
                  <CapabilityIcons m={m} />
                  <span className="shrink-0 text-[11px] text-subtle">{meta(m)}</span>
                </MenuItem>
              )
            })}
            {s.kind === 'openrouter' && s.enabled && (
              <MenuItem onSelect={() => (s.hasKey ? setBrowserOpen(true) : openSettings('openrouter'))}>
                <Library className="text-accent" />
                {s.hasKey ? 'OpenRouter kataloğunda ara…' : 'OpenRouter API anahtarı ekle…'}
              </MenuItem>
            )}
          </div>
        ))}
        <div data-testid="claude-code-section">
          <MenuLabel>
            <span className="flex items-center gap-2">
              <span className={cn('size-1.5 rounded-full', claude?.cli.installed ? 'bg-ok' : 'bg-subtle')} />
              Claude Code
              <span className="font-normal normal-case tracking-normal text-subtle">
                {!claude ? 'kontrol ediliyor…' : !claude.cli.installed ? 'CLI kurulu değil' : `CLI ${claude.cli.version ?? ''} · ${claude.authMode === 'subscription' ? 'abonelik' : 'API anahtarı'} · bulut`}
              </span>
            </span>
          </MenuLabel>
          {claude?.cli.installed ? (
            CLAUDE_CODE_MODELS.map((m) => {
              const selected = current?.providerId === CLAUDE_CODE_PROVIDER && current.modelId === m.id
              return (
                <MenuItem key={m.id} testId={`claude-code-${m.id}`} onSelect={() => requestModel({ providerId: CLAUDE_CODE_PROVIDER, modelId: m.id })}>
                  <Check className={cn(selected ? 'text-accent' : 'invisible')} />
                  <span className="min-w-0 flex-1 truncate">{m.label}</span>
                  <Wrench className="size-3.5 text-subtle" />
                  <span className="shrink-0 text-[11px] text-subtle">{m.id === 'default' ? (settingsModel || 'CLI varsayılanı') : m.id}</span>
                </MenuItem>
              )
            })
          ) : (
            <div className="px-2 pb-2 text-[11px] leading-snug text-subtle">{claude ? 'Claude Code CLI bulunamadı. Ayarlar → Claude Agent bölümünden kurulum bağlantısına ulaşabilirsiniz.' : ''}</div>
          )}
          {claude?.cli.installed && (
            <div className="px-2 pb-2 text-[11px] leading-snug text-subtle">
              Görevler Claude Code CLI'da, CodePartner'ın araç köprüsü ve izin motoruyla çalışır.{' '}
              <button className="text-accent hover:underline" onClick={() => openSettings('claude')}>
                Giriş ve ayarlar
              </button>
            </div>
          )}
        </div>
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
