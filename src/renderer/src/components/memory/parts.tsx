// Proje Hafızası paneli: ortak görsel parçalar (diff listesi, sahiplik işaretli içerik, onay diyaloğu).
import { forwardRef, useMemo, type TextareaHTMLAttributes } from 'react'
import { createTwoFilesPatch } from 'diff'
import { Bot, UserPen } from 'lucide-react'
import type { PMFileDiff, PMRisk } from '@shared/project-memory-types'
import { segmentContent } from '@shared/project-memory-view'
import { DiffText } from '../chat/DiffView'
import { Badge, Dialog } from '../ui/primitives'
import { Button } from '../ui/button'
import { cn } from '../../lib/utils'
import { useT } from '../../lib/i18n'
import { usePM } from '../../stores/project-memory'

export const TextArea = forwardRef<HTMLTextAreaElement, TextareaHTMLAttributes<HTMLTextAreaElement>>(({ className, ...props }, ref) => (
  <textarea
    ref={ref}
    className={cn('w-full resize-y rounded-md border border-border bg-panel-2 px-2.5 py-1.5 text-[12.5px] text-fg placeholder:text-subtle focus:border-accent/60 focus:outline-none disabled:opacity-50', className)}
    {...props}
  />
))
TextArea.displayName = 'TextArea'

export function patchOf(f: PMFileDiff): string {
  return createTwoFilesPatch(f.before === null ? '/dev/null' : `a/${f.path}`, f.after === null ? '/dev/null' : `b/${f.path}`, f.before ?? '', f.after ?? '', '', '', { context: 3 })
}

export function FileDiffs({ files, maxLines = 300 }: { files: PMFileDiff[]; maxLines?: number }) {
  const t = useT()
  if (!files.length) return <p className="text-[12px] text-subtle">{t('misc.parts.noDiff')}</p>
  return (
    <div className="flex flex-col gap-2" data-testid="pm-diff">
      {files.map((f) => (
        <div key={f.path}>
          <div className="mb-1 font-mono text-[11.5px] text-muted">
            {f.path}
            {f.before === null && <span className="ml-2 text-ok">{t('misc.parts.newFile')}</span>}
            {f.after === null && <span className="ml-2 text-danger">{t('misc.parts.deleted')}</span>}
          </div>
          <DiffText diff={patchOf(f)} maxLines={maxLines} />
        </div>
      ))}
    </div>
  )
}

export function RiskBadge({ risk }: { risk: PMRisk }) {
  const t = useT()
  const tone = risk.level === 'critical' ? 'danger' : risk.level === 'medium' ? 'warn' : 'ok'
  return (
    <Badge tone={tone} title={risk.reasons.join('\n') || undefined}>
      {t(`misc.PM.risk.${risk.level}`)}
    </Badge>
  )
}

/** İçeriği sahiplik bölümleriyle gösterir: kullanıcının yazdığı kurallar ile CodePartner'ın yönettiği bloklar ayrı işaretlenir */
export function OwnedContent({ content }: { content: string }) {
  const t = useT()
  const segments = useMemo(() => segmentContent(content), [content])
  if (!content.trim()) return <p className="text-[12px] text-subtle">{t('misc.parts.emptyFile')}</p>
  return (
    <div className="flex flex-col gap-2" data-testid="pm-owned-content">
      {segments.map((s, i) => (
        <div
          key={i}
          data-owner={s.owner}
          className={cn('rounded-md border', s.owner === 'user' ? 'border-accent/40 bg-accent/5' : 'border-border bg-panel-2')}
        >
          <div className={cn('flex items-center gap-1.5 border-b px-2.5 py-1 text-[11px] font-medium', s.owner === 'user' ? 'border-accent/30 text-accent' : 'border-border text-subtle')}>
            {s.owner === 'user' ? <UserPen className="size-3.5" /> : <Bot className="size-3.5" />}
            {s.owner === 'user' ? t('misc.parts.userBlock') : t('misc.parts.managedBlock', { kind: s.kind ?? '' })}
            <span className="ml-auto font-mono text-[10.5px] text-subtle">
              {t('misc.parts.lines', { start: s.startLine, end: s.endLine })}
            </span>
          </div>
          <pre className="selectable max-h-[420px] overflow-auto whitespace-pre-wrap px-2.5 py-1.5 font-mono text-[12px] leading-[1.55] text-fg">{s.text}</pre>
        </div>
      ))}
    </div>
  )
}

/** Kritik değişiklik onay diyaloğu (gerekçeler + fark). Mağazadaki `confirm` isteğini gösterir. */
export function PMConfirmDialog() {
  const t = useT()
  const req = usePM((s) => s.confirm)
  const close = usePM((s) => s.closeConfirm)
  return (
    <Dialog
      open={!!req}
      onOpenChange={(v) => !v && close()}
      title={req?.title ?? ''}
      {...(req ? { description: req.message } : {})}
      wide
      footer={
        <>
          <Button variant="ghost" onClick={close}>
            {t('misc.parts.cancel')}
          </Button>
          <Button
            data-testid="pm-confirm"
            variant={req?.danger ? 'danger' : 'primary'}
            onClick={() => {
              const r = req
              close()
              if (r) void r.run()
            }}
          >
            {req?.confirmLabel ?? t('misc.parts.confirm')}
          </Button>
        </>
      }
    >
      {req && (
        <div className="flex w-[720px] max-w-full flex-col gap-3">
          {req.reasons.length > 0 && (
            <ul className="list-disc rounded-md border border-danger/30 bg-danger/5 py-2 pl-7 pr-3 text-[12.5px] text-danger">
              {req.reasons.map((r) => (
                <li key={r}>{r}</li>
              ))}
            </ul>
          )}
          <div className="max-h-[50vh] overflow-y-auto">
            <FileDiffs files={req.diff} />
          </div>
        </div>
      )}
    </Dialog>
  )
}
