import { useEffect, useRef, useState } from 'react'
import { ChevronDown, Plus, SquareTerminal, Trash2, X, OctagonX } from 'lucide-react'
import type { ShellId } from '@shared/types'
import { useApp } from '../../stores/app'
import { useTerminals } from '../../stores/terminal'
import { cn } from '../../lib/utils'
import { Button } from '../ui/button'
import { Menu, MenuContent, MenuItem, MenuLabel, MenuTrigger } from '../ui/primitives'
import { TerminalView } from './TerminalView'

const MIN_H = 140

export function TerminalPanel() {
  const { activeProjectId, settings, toggleTerminal } = useApp()
  const { tabs, activeId, shells, create, close, kill, select } = useTerminals()
  const [height, setHeight] = useState(280)
  const dragRef = useRef<{ y: number; h: number } | null>(null)

  const defaultShell: ShellId = settings?.terminal.defaultShell ?? 'powershell'
  const fontSize = settings?.terminal.fontSize ?? 13

  // Panel ilk açıldığında hiç terminal yoksa varsayılan kabukla bir tane aç.
  // (ref koruması: StrictMode'daki çift efekt çağrısında iki terminal açılmasın)
  const autoOpened = useRef(false)
  useEffect(() => {
    if (autoOpened.current) return
    autoOpened.current = true
    if (useTerminals.getState().tabs.length === 0) void create(defaultShell, activeProjectId)
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  const active = tabs.find((t) => t.id === activeId)

  return (
    <div className="relative flex shrink-0 flex-col border-t border-border bg-bg" style={{ height }}>
      <div
        className="absolute -top-1 left-0 right-0 z-10 h-2 cursor-row-resize"
        onPointerDown={(e) => {
          dragRef.current = { y: e.clientY, h: height }
          e.currentTarget.setPointerCapture(e.pointerId)
        }}
        onPointerMove={(e) => {
          const d = dragRef.current
          if (!d) return
          const max = window.innerHeight - 200
          setHeight(Math.max(MIN_H, Math.min(max, d.h + (d.y - e.clientY))))
        }}
        onPointerUp={() => (dragRef.current = null)}
      />
      <div className="flex h-9 shrink-0 items-center gap-1 border-b border-border px-2">
        <SquareTerminal className="ml-1 mr-1 size-4 text-subtle" />
        <div className="flex min-w-0 flex-1 items-center gap-0.5 overflow-x-auto">
          {tabs.map((t, i) => (
            <div
              key={t.id}
              className={cn(
                'group flex h-7 shrink-0 items-center gap-1.5 rounded-md pl-2.5 pr-1 text-[12px]',
                t.id === activeId ? 'bg-elevated text-fg' : 'text-muted hover:bg-hover'
              )}
            >
              <button className="flex items-center gap-1.5" onClick={() => select(t.id)}>
                <span className={cn('size-1.5 rounded-full', t.exitCode === null ? 'bg-ok' : 'bg-subtle')} />
                {i + 1}: {t.title}
                {t.exitCode !== null && <span className="text-subtle">(çıkış {t.exitCode})</span>}
              </button>
              <button className="rounded p-0.5 opacity-60 hover:bg-hover hover:opacity-100" onClick={() => void close(t.id)} title="Sekmeyi kapat">
                <X className="size-3" />
              </button>
            </div>
          ))}
        </div>
        <div className="flex items-center">
          <Button variant="ghost" size="icon-sm" onClick={() => void create(defaultShell, activeProjectId)} title="Yeni terminal">
            <Plus />
          </Button>
          <Menu>
            <MenuTrigger asChild>
              <Button variant="ghost" size="icon-sm" title="Kabuk seç">
                <ChevronDown />
              </Button>
            </MenuTrigger>
            <MenuContent align="end">
              <MenuLabel>Yeni terminal</MenuLabel>
              {shells.map((s) => (
                <MenuItem key={s.id} disabled={!s.available} onSelect={() => void create(s.id, activeProjectId)}>
                  {s.label}
                  {!s.available && <span className="ml-auto text-[11px] text-subtle">bulunamadı</span>}
                </MenuItem>
              ))}
            </MenuContent>
          </Menu>
          <Button
            variant="ghost"
            size="icon-sm"
            disabled={!active || active.exitCode !== null}
            onClick={() => active && void kill(active.id)}
            title="Süreci sonlandır (alt süreçlerle birlikte)"
          >
            <OctagonX />
          </Button>
          <Button variant="ghost" size="icon-sm" disabled={!active} onClick={() => active && void close(active.id)} title="Terminali kapat">
            <Trash2 />
          </Button>
          <Button variant="ghost" size="icon-sm" onClick={() => toggleTerminal(false)} title="Paneli gizle (Ctrl+`)">
            <X />
          </Button>
        </div>
      </div>
      <div className="relative min-h-0 flex-1">
        {tabs.map((t) => (
          <TerminalView key={t.id} id={t.id} active={t.id === activeId} fontSize={fontSize} />
        ))}
        {tabs.length === 0 && (
          <div className="flex h-full items-center justify-center text-[12px] text-subtle">Açık terminal yok. "+" ile yeni bir terminal açın.</div>
        )}
      </div>
    </div>
  )
}
