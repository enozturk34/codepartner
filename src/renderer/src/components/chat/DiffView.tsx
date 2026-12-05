import { useEffect, useMemo, useState } from 'react'
import { createTwoFilesPatch } from 'diff'
import { call } from '../../lib/api'
import { cn } from '../../lib/utils'
import { t, useT } from '../../lib/i18n'

/** Unified diff metnini satır renklendirmesiyle gösterir. */
export function DiffText({ diff, maxLines = 400 }: { diff: string; maxLines?: number }) {
  const t = useT()
  const lines = useMemo(() => diff.split('\n').filter((l) => !l.startsWith('===') && !l.startsWith('Index:')), [diff])
  const shown = lines.slice(0, maxLines)
  return (
    <div className="selectable overflow-x-auto rounded-md border border-border bg-[#0a0c0f] py-1 font-mono text-[12px] leading-[1.55]">
      {shown.map((l, i) => (
        <div
          key={i}
          className={cn(
            'whitespace-pre px-3',
            l.startsWith('+++') || l.startsWith('---')
              ? 'text-subtle'
              : l.startsWith('+')
                ? 'bg-ok/10 text-[#a7f3d0]'
                : l.startsWith('-')
                  ? 'bg-danger/10 text-[#fecaca]'
                  : l.startsWith('@@')
                    ? 'text-[#93c5fd]'
                    : 'text-muted'
          )}
        >
          {l || ' '}
        </div>
      ))}
      {lines.length > maxLines && <div className="px-3 py-1 text-subtle">{t('chat1.DiffView.moreLines', { n: lines.length - maxLines })}</div>}
    </div>
  )
}

/** Diff metni yoksa (uygulama yeniden açıldıysa) değişiklik kaydından üretir. */
export function ChangeDiff({ diff, fileChangeId }: { diff?: string; fileChangeId?: string }) {
  const [text, setText] = useState<string | null>(diff ?? null)
  useEffect(() => {
    if (diff || !fileChangeId) return
    let alive = true
    call('files:change', { id: fileChangeId })
      .then((c) => {
        if (!alive) return
        if (c.op === 'rename') setText(`${c.path} → ${c.newPath}`)
        else if (c.before === null && c.after === null) setText(t('chat1.DiffView.noContentLogged'))
        else setText(createTwoFilesPatch(c.before === null ? '/dev/null' : `a/${c.path}`, c.after === null ? '/dev/null' : `b/${c.path}`, c.before ?? '', c.after ?? '', '', '', { context: 3 }))
      })
      .catch(() => alive && setText(t('chat1.DiffView.changeNotFound')))
    return () => {
      alive = false
    }
  }, [diff, fileChangeId])
  if (!text) return null
  return <DiffText diff={text} />
}
