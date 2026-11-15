import { Check, ChevronDown, Cpu, Eye, RefreshCw, Settings2, Wrench, Brain, AlertCircle } from 'lucide-react'
import type { ModelInfo, ModelRef } from '@shared/types'
import { useModels, findModel } from '../../stores/models'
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

export function ModelPicker({ current, onSelect, compact }: { current: ModelRef | null; onSelect(r: ModelRef): void; compact?: boolean }) {
  const { statuses, loading, refresh, loaded } = useModels()
  const openSettings = useApp((s) => s.openSettings)
  const model = findModel(statuses, current)
  const label = model?.displayName ?? current?.modelId ?? 'Model seç'
  const missing = current && loaded && !model

  return (
    <Menu onOpenChange={(o) => o && !loaded && void refresh(false)}>
      <MenuTrigger asChild>
        <button
          className={cn(
            'flex max-w-[260px] items-center gap-1.5 rounded-md border border-border bg-panel-2 px-2 text-[12px] hover:border-border-strong',
            compact ? 'h-7' : 'h-8'
          )}
          title={missing ? 'Seçili model şu an sağlayıcıda bulunamadı' : 'Modeli değiştir'}
        >
          {missing ? <AlertCircle className="size-3.5 shrink-0 text-warning" /> : <Cpu className="size-3.5 shrink-0 text-accent" />}
          <span className={cn('truncate', !current && 'text-muted')}>{label}</span>
          <ChevronDown className="size-3.5 shrink-0 text-subtle" />
        </button>
      </MenuTrigger>
      <MenuContent align="end" className="max-h-[70vh] w-[340px] overflow-y-auto">
        {statuses.length === 0 && <div className="px-2 py-3 text-xs text-muted">{loading ? 'Sağlayıcılar kontrol ediliyor…' : 'Henüz kontrol edilmedi.'}</div>}
        {statuses.map((s) => (
          <div key={s.providerId}>
            <MenuLabel>
              <span className="flex items-center gap-2">
                <span className={cn('size-1.5 rounded-full', s.connected ? 'bg-ok' : s.enabled ? 'bg-danger' : 'bg-subtle')} />
                {s.name}
                <span className="font-normal normal-case tracking-normal text-subtle">
                  {!s.enabled ? 'devre dışı' : s.connected ? `${s.models.length} model · yerel` : 'bağlı değil'}
                </span>
              </span>
            </MenuLabel>
            {s.enabled && !s.connected && <div className="px-2 pb-2 text-[11px] leading-snug text-subtle">{s.error}</div>}
            {s.connected && s.models.length === 0 && (
              <div className="px-2 pb-2 text-[11px] text-subtle">Kurulu/yüklü model yok.</div>
            )}
            {s.models.map((m) => {
              const selected = current?.providerId === m.providerId && current.modelId === m.id
              return (
                <MenuItem key={m.id} onSelect={() => onSelect({ providerId: m.providerId, modelId: m.id })}>
                  <Check className={cn(selected ? 'text-accent' : 'invisible')} />
                  <span className="min-w-0 flex-1 truncate">{m.displayName}</span>
                  <CapabilityIcons m={m} />
                  <span className="shrink-0 text-[11px] text-subtle">
                    {[m.parameterSize, m.capabilities.contextLength ? formatTokens(m.capabilities.contextLength) : null, formatBytes(m.sizeBytes)]
                      .filter(Boolean)
                      .join(' · ')}
                  </span>
                </MenuItem>
              )
            })}
          </div>
        ))}
        <MenuSeparator />
        <MenuItem onSelect={() => void refresh(true)} disabled={loading}>
          <RefreshCw className={cn(loading && 'animate-spin')} /> Sağlayıcıları yenile
        </MenuItem>
        <MenuItem onSelect={() => openSettings('providers')}>
          <Settings2 /> Sağlayıcı ayarları
        </MenuItem>
        <div className="px-2 py-1.5 text-[11px] text-subtle">Bulut sağlayıcıları (OpenRouter) Aşama 5'te eklenecek.</div>
      </MenuContent>
    </Menu>
  )
}
