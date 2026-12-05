// Sohbet eki kartı (1.0.2): resimde küçük önizleme, belgede tür/sayfa/boyut. Yazma kutusunda kaldırma düğmesiyle.
import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { AudioLines, FileText, FileType2, Image as ImageIcon, Loader2, X } from 'lucide-react'
import type { ChatAttachment, ChatAttachmentDraft } from '@shared/types'
import { call } from '../../lib/api'
import { cn } from '../../lib/utils'
import { t, useT } from '../../lib/i18n'

export const sizeLabel = (n: number): string => (n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`)

const duration = (s: number): string => `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}`

function detail(a: ChatAttachment): string {
  if (a.kind === 'image') return a.originalSize ? t('chat1.AttachmentChip.downscaled', { size: sizeLabel(a.size), original: sizeLabel(a.originalSize) }) : sizeLabel(a.size)
  if (a.format === 'Ses') return [t('chat1.AttachmentChip.audio'), a.seconds !== undefined ? duration(a.seconds) : null, t('chat1.AttachmentChip.transcribed')].filter(Boolean).join(' · ')
  return [a.format, a.pages ? t('chat1.AttachmentChip.pages', { n: a.pages }) : null, sizeLabel(a.size), a.truncated ? t('chat1.AttachmentChip.truncated') : null].filter(Boolean).join(' · ')
}

export function AttachmentChip({
  a,
  onRemove,
  pending,
  warn,
  info
}: {
  a: ChatAttachment | ChatAttachmentDraft
  onRemove?: () => void
  pending?: boolean
  warn?: string | null
  info?: string | null
}) {
  const t = useT()
  const [url, setUrl] = useState<string | null>(('previewUrl' in a && a.previewUrl) || null)
  const [failed, setFailed] = useState(false)
  const [open, setOpen] = useState(false)
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') setOpen(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open])
  useEffect(() => {
    if (a.kind !== 'image' || url || failed) return
    setFailed(true)
    let alive = true
    void call('attachments:preview', { id: a.id })
      .then((u) => alive && setUrl(u))
      .catch(() => {})
    return () => {
      alive = false
    }
  }, [a.id]) // eslint-disable-line react-hooks/exhaustive-deps
  const Icon = a.kind === 'image' ? ImageIcon : a.format === 'PDF' ? FileType2 : a.format === 'Ses' ? AudioLines : FileText
  return (
    <div
      data-testid="attachment-chip"
      data-kind={a.kind}
      title={`${a.name}${a.truncated ? t('chat1.AttachmentChip.truncatedTitle') : ''}${warn ? ` — ${warn}` : info ? ` — ${info}` : ''}`}
      className={cn('group relative flex max-w-[260px] items-center gap-2 rounded-lg border bg-panel-2 p-1.5 pr-2.5', warn ? 'border-warning/50' : 'border-border')}
    >
      {a.kind === 'image' && url ? (
        // Görüntülenemeyen (bozuk) resimde dosya simgesine düşülür
        <button type="button" aria-label={t('chat1.AttachmentChip.zoom', { name: a.name })} data-testid="attachment-zoom" onClick={() => setOpen(true)} className="shrink-0 cursor-zoom-in rounded">
          <img src={url} alt={a.name} onError={() => setUrl(null)} className="size-10 rounded object-cover" />
        </button>
      ) : (
        <span className="flex size-10 shrink-0 items-center justify-center rounded bg-elevated text-muted">
          {pending ? <Loader2 className="size-4 animate-spin" /> : <Icon className="size-4" />}
        </span>
      )}
      <span className="min-w-0">
        <span className="block truncate text-[12px] font-medium text-fg">{a.name}</span>
        <span className={cn('block truncate text-[10.5px]', warn ? 'text-warning' : info ? 'text-accent' : 'text-subtle')}>{warn ?? info ?? detail(a)}</span>
      </span>
      {onRemove && (
        <button
          type="button"
          aria-label={t('chat1.AttachmentChip.remove', { name: a.name })}
          data-testid="attachment-remove"
          onClick={onRemove}
          className="absolute -right-1.5 -top-1.5 hidden size-5 items-center justify-center rounded-full border border-border bg-panel text-muted hover:text-fg group-hover:flex"
        >
          <X className="size-3" />
        </button>
      )}
      {open &&
        url &&
        createPortal(
          <div
            data-testid="image-lightbox"
            role="dialog"
            aria-label={a.name}
            onClick={() => setOpen(false)}
            className="fixed inset-0 z-[1000] flex cursor-zoom-out flex-col items-center justify-center gap-3 bg-black/80 p-6"
          >
            <button
              type="button"
              aria-label={t('chat1.AttachmentChip.close')}
              onClick={() => setOpen(false)}
              className="absolute right-4 top-4 flex size-9 items-center justify-center rounded-full bg-black/60 text-white hover:bg-black/80"
            >
              <X className="size-5" />
            </button>
            <img src={url} alt={a.name} onClick={(e) => e.stopPropagation()} className="max-h-[85vh] max-w-[90vw] cursor-default rounded-lg object-contain shadow-2xl" />
            <span className="max-w-[90vw] truncate text-[12px] text-white/80">{a.name}</span>
          </div>,
          document.body
        )}
    </div>
  )
}
