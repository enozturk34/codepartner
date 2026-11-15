import { useEffect, useRef } from 'react'
import { Terminal } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import '@xterm/xterm/css/xterm.css'
import { registerWriter } from '../../stores/terminal'
import { send } from '../../lib/api'

const THEME = {
  background: '#0d0f12',
  foreground: '#d7dce2',
  cursor: '#2dd4bf',
  cursorAccent: '#0d0f12',
  selectionBackground: '#2dd4bf44',
  black: '#1d2229',
  red: '#f87171',
  green: '#34d399',
  yellow: '#fbbf24',
  blue: '#60a5fa',
  magenta: '#c084fc',
  cyan: '#2dd4bf',
  white: '#d7dce2',
  brightBlack: '#6b7480',
  brightRed: '#fca5a5',
  brightGreen: '#6ee7b7',
  brightYellow: '#fde68a',
  brightBlue: '#93c5fd',
  brightMagenta: '#d8b4fe',
  brightCyan: '#5eead4',
  brightWhite: '#f4f6f8'
}

export function TerminalView({ id, active, fontSize }: { id: string; active: boolean; fontSize: number }) {
  const hostRef = useRef<HTMLDivElement>(null)
  const termRef = useRef<Terminal | null>(null)
  const fitRef = useRef<FitAddon | null>(null)

  useEffect(() => {
    const host = hostRef.current
    if (!host) return
    const term = new Terminal({
      fontFamily: "'Cascadia Code', 'Cascadia Mono', Consolas, monospace",
      fontSize,
      theme: THEME,
      cursorBlink: true,
      scrollback: 5000,
      allowProposedApi: false,
      windowsPty: { backend: 'conpty' }
    })
    const fit = new FitAddon()
    term.loadAddon(fit)
    term.open(host)
    termRef.current = term
    fitRef.current = fit

    const unregister = registerWriter(id, (d) => term.write(d))
    const disp = term.onData((data) => send('terminal:write', { id, data }))

    // Ctrl+C: seçim varsa kopyala, yoksa SIGINT olarak geçir. Ctrl+V: yapıştır.
    term.attachCustomKeyEventHandler((e) => {
      if (e.type !== 'keydown') return true
      if (e.ctrlKey && e.key === 'c' && term.hasSelection()) {
        void navigator.clipboard.writeText(term.getSelection())
        term.clearSelection()
        return false
      }
      if (e.ctrlKey && e.key === 'v') {
        void navigator.clipboard.readText().then((t) => t && term.paste(t))
        return false
      }
      return true
    })

    const doFit = (): void => {
      if (!host.offsetWidth || !host.offsetHeight) return
      try {
        fit.fit()
        send('terminal:resize', { id, cols: term.cols, rows: term.rows })
      } catch {
        /* görünmezken boyutlandırma yapılamaz */
      }
    }
    const ro = new ResizeObserver(() => requestAnimationFrame(doFit))
    ro.observe(host)
    requestAnimationFrame(doFit)

    return () => {
      ro.disconnect()
      disp.dispose()
      unregister()
      term.dispose()
      termRef.current = null
    }
  }, [id]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const term = termRef.current
    if (!term) return
    term.options.fontSize = fontSize
    requestAnimationFrame(() => {
      try {
        fitRef.current?.fit()
        send('terminal:resize', { id, cols: term.cols, rows: term.rows })
      } catch {
        /* yoksay */
      }
    })
  }, [fontSize, id])

  useEffect(() => {
    if (active) requestAnimationFrame(() => termRef.current?.focus())
  }, [active])

  return <div ref={hostRef} className="xterm-host absolute inset-0" style={{ visibility: active ? 'visible' : 'hidden' }} />
}
