import { useEffect, useRef, useState } from 'react'
import { ArrowUp, Square, Info, Pause, Play } from 'lucide-react'
import type { ModelRef, PermissionMode } from '@shared/types'
import { Button } from '../ui/button'
import { ModelPicker } from './ModelPicker'
import { ModeSwitcher } from '../modes/ModeSwitcher'
import { ModePicker, useCyclePermissionMode } from '../permissions/ModePicker'
import { McpButton } from './McpDialog'
import { RouterHint } from './RouterHint'
import { SlashMenu, useSlashMenu } from './SlashMenu'
import type { CommandView } from '@shared/types'

export function Composer(props: {
  streaming: boolean
  paused: boolean
  step: number
  maxSteps: number
  model: ModelRef | null
  toolsEnabled: boolean
  mode: PermissionMode
  onSend(text: string): Promise<boolean>
  onStop(): void
  onPause(): void
  onResume(): void
  /** Model yönlendirici önerisi için (9.5) */
  sessionId?: string
}) {
  const [text, setText] = useState('')
  const ref = useRef<HTMLTextAreaElement>(null)
  const cyclePermission = useCyclePermissionMode()

  useEffect(() => {
    const el = ref.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, 260)}px`
  }, [text])

  useEffect(() => {
    ref.current?.focus()
  }, [])

  // Ajan çalışırken de mesaj gönderilebilir: görev sırasında araya girme olarak iletilir.
  // Yerleşik / komutları (ör. /mcp) model seçilmeden de çalışır.
  const slash = useSlashMenu(text)
  const isBuiltin = /^\/(mcp|compact|yeni|skills)\s*$/i.test(text.trim())
  const canSend = !!text.trim() && (!!props.model || isBuiltin)

  const submit = async (override?: string): Promise<void> => {
    const value = override ?? text
    if (!value.trim() || (!props.model && !/^\/(mcp|compact|yeni|skills)\s*$/i.test(value.trim()))) return
    setText('')
    const ok = await props.onSend(value.trim())
    if (!ok) setText(value)
  }

  /** Menüden seçim: argümansız komut hemen çalışır; argüman bekleyen komut "/ad " olarak tamamlanır */
  const pick = (c: CommandView): void => {
    if (c.scope === 'builtin' || !c.argumentHint) void submit(`/${c.name}`)
    else {
      setText(`/${c.name} `)
      ref.current?.focus()
    }
  }

  return (
    <div className="mx-auto w-full max-w-3xl px-6 pb-4">
      {props.sessionId && <RouterHint sessionId={props.sessionId} text={text} streaming={props.streaming} />}
      {slash.open && <SlashMenu items={slash.items} sel={slash.sel} onPick={pick} onHover={slash.setSel} />}
      <div className="rounded-xl border border-border bg-panel shadow-lg focus-within:border-border-strong">
        <textarea
          ref={ref}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (slash.open) {
              if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                e.preventDefault()
                slash.setSel((slash.sel + (e.key === 'ArrowDown' ? 1 : slash.items.length - 1)) % slash.items.length)
                return
              }
              if ((e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) || e.key === 'Tab') {
                e.preventDefault()
                const c = slash.items[slash.sel]
                if (c) pick(c)
                return
              }
              if (e.key === 'Escape') {
                e.preventDefault()
                slash.dismiss()
                return
              }
            }
            // Shift+Tab: izin modu Onay iste ↔ Otomatik ("İzinleri atla" kısayolla seçilmez)
            if (e.key === 'Tab' && e.shiftKey && props.toolsEnabled) {
              e.preventDefault()
              cyclePermission()
              return
            }
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault()
              void submit()
            } else if (e.key === 'Escape' && props.streaming) {
              props.onStop()
            }
          }}
          rows={1}
          placeholder={
            !props.model
              ? 'Mesaj göndermek için önce bir model seçin'
              : props.streaming
                ? 'Ajan çalışıyor — yönlendirme eklemek için yazın (bir sonraki adımda dikkate alınır)'
                : "CodePartner'a bir görev verin…"
          }
          title="Enter: gönder · Shift+Enter: yeni satır · Shift+Tab: izin modu (Onay iste ↔ Otomatik) · /: komutlar"
          className="block max-h-[260px] w-full resize-none bg-transparent px-4 pt-3.5 pb-2 text-[14px] leading-relaxed text-fg placeholder:text-subtle focus:outline-none"
        />
        <div className="flex items-end gap-2 px-2.5 pb-2.5">
          {/* Dar pencerede seçiciler alt satıra kayar; gönder/durdur düğmeleri her zaman sağ altta kalır */}
          <div data-testid="composer-controls" className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
            <ModelPicker compact current={props.model} />
            {/* Çalışma modu ve izin modu bir sonraki mesajın nasıl çalışacağını belirler: gönder düğmesinin yanında */}
            <ModeSwitcher />
            {props.toolsEnabled ? (
              <ModePicker />
            ) : (
              <span className="flex items-center gap-1 text-[11px] text-subtle" title="Araçlar Ayarlar → Agent ayarları'ndan kapatılmış.">
                <Info className="size-3" /> Yalnızca sohbet · araçlar kapalı
              </span>
            )}
            <McpButton />
            {props.streaming && props.maxSteps > 0 && (
              <span className="text-[11px] text-subtle">
                Adım {props.step}/{props.maxSteps}
              </span>
            )}
          </div>
          <div className="flex shrink-0 items-center gap-2">
          {props.streaming && (
            <>
              {props.paused ? (
                <Button variant="secondary" size="icon" onClick={props.onResume} title="Devam ettir" aria-label="Devam ettir">
                  <Play />
                </Button>
              ) : (
                <Button variant="secondary" size="icon" onClick={props.onPause} title="Duraklat (mevcut adım bitince)" aria-label="Duraklat">
                  <Pause />
                </Button>
              )}
              <Button variant="secondary" size="icon" onClick={props.onStop} title="Durdur (Esc)" aria-label="Durdur">
                <Square className="fill-current" />
              </Button>
            </>
          )}
          <Button
            variant="primary"
            size="icon"
            onClick={() => void submit()}
            disabled={!canSend}
            title={props.streaming ? 'Göreve yönlendirme gönder' : 'Gönder (Enter)'}
            aria-label="Gönder"
          >
            <ArrowUp />
          </Button>
          </div>
        </div>
      </div>
    </div>
  )
}
