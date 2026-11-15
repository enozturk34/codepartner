import { useEffect } from 'react'
import { MonitorOff, ShieldOff, ShieldAlert, Pause, PanelRight, SquareTerminal, Loader2, Circle, Cloud } from 'lucide-react'
import { ModePicker } from '../permissions/ModePicker'
import { useEditor } from '../../stores/editor'
import { selectActiveProject, selectActiveSession, useApp } from '../../stores/app'
import { useChat } from '../../stores/chat'
import { useModels, findModel, formatCost, isCloudProvider, providerOf } from '../../stores/models'
import { cn, estimateTokens, formatTokens } from '../../lib/utils'
import { Button } from '../ui/button'
import { Badge } from '../ui/primitives'
import { ModelPicker } from '../chat/ModelPicker'
import type { ModelRef } from '@shared/types'

export function Header() {
  const project = useApp(selectActiveProject)
  const session = useApp(selectActiveSession)
  const view = useApp((s) => s.view)
  const settings = useApp((s) => s.settings)
  const statuses = useModels((s) => s.statuses)
  const terminalOpen = useApp((s) => s.terminalOpen)
  const toggleTerminal = useApp((s) => s.toggleTerminal)
  const stream = useChat((s) => (session ? s.streams[session.id] : undefined))
  const toolsEnabled = useApp((s) => s.settings?.agent.toolsEnabled ?? false)
  const rightPanel = useEditor((s) => s.rightPanel)
  const toggleRight = useEditor((s) => s.toggleRight)

  const currentRef: ModelRef | null =
    session?.providerId && session.modelId
      ? { providerId: session.providerId as ModelRef['providerId'], modelId: session.modelId }
      : (settings?.defaultModel ?? null)
  const cloudName = isCloudProvider(statuses, currentRef?.providerId)
    ? (providerOf(statuses, currentRef?.providerId)?.name ?? (currentRef?.providerId === 'openrouter' ? 'OpenRouter' : 'bulut'))
    : null

  return (
    <header className="drag flex h-11 shrink-0 items-center gap-3 border-b border-border bg-bg pl-4 pr-[150px]">
      <div className="flex min-w-0 items-center gap-2">
        <span className="truncate text-[13px] font-medium">{view === 'settings' ? 'Ayarlar' : (project?.name ?? 'CodePartner')}</span>
        {view === 'chat' && session && <span className="truncate text-[13px] text-subtle">/ {session.title}</span>}
      </div>

      <div className="flex items-center gap-1.5 text-[12px] text-muted">
        {stream?.state === 'awaiting_approval' ? (
          <>
            <ShieldAlert className="size-3.5 text-warning" /> Onay bekliyor
          </>
        ) : stream?.state === 'paused' ? (
          <>
            <Pause className="size-3.5 text-warning" /> Duraklatıldı
          </>
        ) : stream ? (
          <>
            <Loader2 className="size-3.5 animate-spin text-accent" /> Çalışıyor{stream.maxSteps > 0 ? ` · adım ${stream.step}/${stream.maxSteps}` : ''}
          </>
        ) : (
          <>
            <Circle className="size-2 fill-ok text-ok" /> Hazır
          </>
        )}
      </div>

      <div className="flex-1" />

      {project && view === 'chat' && <ContextMeter currentRef={currentRef} />}

      {toolsEnabled ? (
        project && <ModePicker />
      ) : (
        <Badge tone="neutral" title="Araçlar Ayarlar → Agent ayarları'ndan kapatıldı. Model yalnızca sohbet eder.">
          <ShieldOff className="size-3" /> Araçlar kapalı
        </Badge>
      )}
      <Badge tone="neutral" title="Bilgisayar kontrolü (Computer Use) Aşama 6'da eklenecek. Şu anda kapalı.">
        <MonitorOff className="size-3" /> <span className="hidden 2xl:inline">Bilgisayar kontrolü kapalı</span>
        <span className="sr-only 2xl:hidden">Bilgisayar kontrolü kapalı</span>
      </Badge>

      {project && cloudName && (
        <Badge tone="warn" title={`Aktif model bulutta (${cloudName}). Konuşma ve araç çıktıları bu sağlayıcıya gönderilir.`}>
          <Cloud className="size-3" /> <span className="hidden xl:inline">Bulut: {cloudName}</span>
          <span className="xl:hidden">Bulut</span>
        </Badge>
      )}
      {project && <ModelPicker compact current={currentRef} />}

      <Button
        variant="ghost"
        size="icon-sm"
        className={cn(terminalOpen && 'bg-hover text-fg')}
        onClick={() => toggleTerminal()}
        title="Terminal paneli (Ctrl+`)"
      >
        <SquareTerminal />
      </Button>
      {project && (
        <Button
          variant="ghost"
          size="icon-sm"
          className={cn(rightPanel && 'bg-hover text-fg')}
          onClick={() => toggleRight()}
          title="Görev adımları, değişiklikler ve araçlar paneli (Ctrl+B)"
          aria-label="Sağ panel"
        >
          <PanelRight />
        </Button>
      )}
    </header>
  )
}

function ContextMeter({ currentRef }: { currentRef: ModelRef | null }) {
  const sessionId = useApp((s) => s.activeSessionId)
  const messages = useChat((s) => (sessionId ? s.messages[sessionId] : undefined))
  const stream = useChat((s) => (sessionId ? s.streams[sessionId] : undefined))
  const statuses = useModels((s) => s.statuses)
  const orCatalog = useModels((s) => s.orCatalog)
  const loadCatalog = useModels((s) => s.loadCatalog)
  // Aktif model OpenRouter'daysa bağlam/fiyat bilgisi için kataloğu yükle
  useEffect(() => {
    if (currentRef?.providerId === 'openrouter' && !orCatalog) void loadCatalog(false)
  }, [currentRef?.providerId]) // eslint-disable-line react-hooks/exhaustive-deps
  const model = findModel(statuses, currentRef, orCatalog)
  const used = estimateTokens(messages ?? [], stream?.text ?? '')
  const max = model?.capabilities.contextLength
  const pct = max ? Math.min(100, (used / max) * 100) : 0
  const cost = (messages ?? []).reduce((s, m) => s + (m.meta?.costUsd ?? 0), 0)
  const hasCost = (messages ?? []).some((m) => m.meta?.costUsd !== undefined)
  return (
    <div className="flex shrink-0 items-center gap-2 whitespace-nowrap text-[11px] text-muted">
      <span title={max ? `Tahmini bağlam kullanımı: ~${used} / ${max} token` : 'Tahmini bağlam kullanımı (modelin bağlam penceresi bilinmiyor)'}>
        Bağlam ~{formatTokens(used)}
        {max ? ` / ${formatTokens(max)}` : ''}
      </span>
      {max && (
        <span className="h-1.5 w-16 overflow-hidden rounded-full bg-elevated">
          <span className={cn('block h-full rounded-full', pct > 85 ? 'bg-warning' : 'bg-accent')} style={{ width: `${pct}%` }} />
        </span>
      )}
      {hasCost && (
        <span data-testid="session-cost" title="Bu oturumun tahmini toplam maliyeti (sağlayıcının bildirdiği veya katalog fiyatından hesaplanan)">
          · {formatCost(cost)}
        </span>
      )}
    </div>
  )
}
