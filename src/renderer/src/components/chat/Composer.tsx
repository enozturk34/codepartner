import { useEffect, useRef, useState } from 'react'
import { ArrowUp, Square, Info, Pause, Play, Paperclip } from 'lucide-react'
import type { ModelRef, PermissionMode } from '@shared/types'
import { Button } from '../ui/button'
import { cn } from '../../lib/utils'
import { EffortPicker, ModelPicker } from './ModelPicker'
import { ModeSwitcher } from '../modes/ModeSwitcher'
import { ModePicker, useCyclePermissionMode } from '../permissions/ModePicker'
import { McpButton } from './McpDialog'
import { RouterHint } from './RouterHint'
import { SlashMenu, useSlashMenu } from './SlashMenu'
import { CLAUDE_CODE_PROVIDER, type ChatAttachmentDraft, type CommandView } from '@shared/types'
import { call, errorMessage } from '../../lib/api'
import { toast } from '../../stores/toast'
import { findModel, useModels } from '../../stores/models'
import { AttachmentChip } from './AttachmentChip'
import { VoiceButton, blobToBase64 } from './VoiceButton'

const MAX_ATTACHMENTS = 10

export function Composer(props: {
  streaming: boolean
  paused: boolean
  step: number
  maxSteps: number
  model: ModelRef | null
  toolsEnabled: boolean
  mode: PermissionMode
  onSend(text: string, attachments?: string[]): Promise<boolean>
  onStop(): void
  onPause(): void
  onResume(): void
  /** Model yönlendirici önerisi için (9.5) */
  sessionId?: string
  /** Maksimum adım sınırına ulaşıldığında "Devam" butonu göster */
  atMaxSteps?: boolean
}) {
  const [text, setText] = useState('')
  const ref = useRef<HTMLTextAreaElement>(null)
  const cyclePermission = useCyclePermissionMode()
  // 1.0.2: ekler (resim, PDF, Word, metin) — eklenince ana süreçte doğrulanır ve metni çıkarılır
  const [atts, setAtts] = useState<ChatAttachmentDraft[]>([])
  const [adding, setAdding] = useState(0)
  const [dragOver, setDragOver] = useState(false)
  const statuses = useModels((s) => s.statuses)
  const orCatalog = useModels((s) => s.orCatalog)
  const modelInfo = findModel(statuses, props.model, orCatalog)
  // Claude Code görselleri okur (stream-json). Görsel okuyamayan modelde resim yerel görsel modelle açıklanıp metin olarak eklenir.
  const isClaudeCode = props.model?.providerId === CLAUDE_CODE_PROVIDER
  const localVision = statuses.some((s) => (s.providerId === 'ollama' || s.providerId === 'lmstudio') && s.connected && s.models.some((m) => m.capabilities.vision === 'yes'))
  const noVision = !isClaudeCode && !!modelInfo && modelInfo.capabilities.vision !== 'yes'
  const imageWarn = noVision && !localVision ? 'Seçili model görsel okuyamıyor; yerel görsel model de yok' : null
  const imageInfo = noVision && localVision ? 'Yerel görsel modelle açıklanıp metin olarak gönderilecek' : null

  const room = (): number => MAX_ATTACHMENTS - atts.length - adding
  const addFiles = async (files: File[]): Promise<void> => {
    const list = files.slice(0, Math.max(0, room()))
    if (files.length > list.length) toast.error(`En fazla ${MAX_ATTACHMENTS} dosya eklenebilir.`)
    for (const f of list) {
      if (f.size > 40 * 1024 * 1024) {
        toast.error(`${f.name}: dosya çok büyük (en fazla 40 MB)`)
        continue
      }
      setAdding((n) => n + 1)
      try {
        const d = await call('attachments:add', { name: f.name || 'yapistirilan-gorsel.png', dataBase64: await blobToBase64(f) })
        setAtts((a) => [...a, d])
      } catch (err) {
        toast.error(errorMessage(err))
      } finally {
        setAdding((n) => n - 1)
      }
    }
  }
  const pickFiles = async (): Promise<void> => {
    try {
      const r = await call('attachments:pick')
      setAtts((a) => [...a, ...r.items].slice(0, MAX_ATTACHMENTS))
      for (const e of r.errors) toast.error(e)
    } catch (err) {
      toast.error(errorMessage(err))
    }
    ref.current?.focus()
  }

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
  const canSend = (!!text.trim() || atts.length > 0) && adding === 0 && (!!props.model || isBuiltin)

  const submit = async (override?: string): Promise<void> => {
    const value = override ?? text
    const sent = override ? [] : atts
    if ((!value.trim() && !sent.length) || adding > 0 || (!props.model && !/^\/(mcp|compact|yeni|skills)\s*$/i.test(value.trim()))) return
    setText('')
    if (sent.length) setAtts([])
    const ok = await props.onSend(value.trim(), sent.map((a) => a.id))
    if (!ok) {
      setText(value)
      if (sent.length) setAtts(sent)
    }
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
      <div
        data-testid="composer"
        className={cn('relative rounded-xl border bg-panel shadow-lg focus-within:border-border-strong', dragOver ? 'border-accent' : 'border-border')}
        onDragOver={(e) => {
          if (!e.dataTransfer.types.includes('Files')) return
          e.preventDefault()
          setDragOver(true)
        }}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragOver(false)
        }}
        onDrop={(e) => {
          if (!e.dataTransfer.files.length) return
          e.preventDefault()
          setDragOver(false)
          void addFiles([...e.dataTransfer.files])
        }}
      >
        {dragOver && (
          <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center rounded-xl bg-accent/10 text-[13px] font-medium text-accent">
            Dosyaları buraya bırakın (resim, PDF, Word, metin)
          </div>
        )}
        {(atts.length > 0 || adding > 0) && (
          <div data-testid="composer-attachments" className="flex flex-wrap gap-2 px-3 pt-3">
            {atts.map((a) => (
              <AttachmentChip
                key={a.id}
                a={a}
                warn={a.kind === 'image' ? imageWarn : null}
                info={a.kind === 'image' ? imageInfo : null}
                onRemove={() => setAtts((x) => x.filter((y) => y.id !== a.id))}
              />
            ))}
            {adding > 0 && <AttachmentChip a={{ id: 'yukleniyor', kind: 'document', name: 'Dosya okunuyor…', mime: '', size: 0 }} pending />}
          </div>
        )}
        <textarea
          ref={ref}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onPaste={(e) => {
            // Panodan resim/dosya yapıştırma (ekran görüntüsü vb.); düz metin normal yapıştırılır
            const files = [...e.clipboardData.files]
            if (!files.length) return
            e.preventDefault()
            void addFiles(files)
          }}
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
            <EffortPicker compact current={props.model} />
            {/* Çalışma modu ve izin modu bir sonraki mesajın nasıl çalışacağını belirler: gönder düğmesinin yanında */}
            <ModeSwitcher />
            {props.toolsEnabled ? (
              <ModePicker />
            ) : (
              <span className="flex items-center gap-1 text-[11px] text-subtle" title="Araçlar Ayarlar → Agent ayarları'ndan kapatılmış.">
                <Info className="size-3" /> Yalnızca sohbet · araçlar kapalı
              </span>
            )}
            <button
              type="button"
              data-testid="attach-button"
              onClick={() => void pickFiles()}
              disabled={room() <= 0}
              title="Dosya ekle: resim, PDF, Word (.docx), ses (mp3, wav, m4a…), metin/kod — sürükleyip bırakabilir veya Ctrl+V ile yapıştırabilirsiniz"
              aria-label="Dosya ekle"
              className="flex h-8 shrink-0 items-center rounded-md px-2 text-muted hover:bg-hover hover:text-fg disabled:opacity-45"
            >
              <Paperclip className="size-4" />
            </button>
            <VoiceButton
              onText={(t) => {
                setText((cur) => (cur.trim() ? `${cur.trimEnd()} ${t}` : t))
                ref.current?.focus()
              }}
            />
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
          {props.atMaxSteps && !props.streaming && (
            <Button variant="primary" size="sm" onClick={() => void props.onSend('devam')} title="Maksimum adım sınırına ulaşıldı — devam etmek için tıklayın">
              Devam
            </Button>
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
