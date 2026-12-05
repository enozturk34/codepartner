// Mesaj kutusunda "/" yazınca açılan komut menüsü: yerleşik komutlar + proje/kullanıcı özel komutları (.md şablonlar).
import { useEffect, useMemo, useState } from 'react'
import type { CommandView } from '@shared/types'
import { call } from '../../lib/api'
import { selectActiveProject, useApp } from '../../stores/app'
import { cn } from '../../lib/utils'
import { t, useLang, useT, type MessageKey } from '../../lib/i18n'

/** Yerleşik komutlar; açıklamalar çağrı anındaki dile göre çözülür */
export function getBuiltinCommands(): CommandView[] {
  return [
    { name: 'mcp', description: t('chat2.SlashMenu.cmd.mcp'), argumentHint: null, scope: 'builtin', compat: false },
    { name: 'compact', description: t('chat2.SlashMenu.cmd.compact'), argumentHint: null, scope: 'builtin', compat: false },
    { name: 'yeni', description: t('chat2.SlashMenu.cmd.yeni'), argumentHint: null, scope: 'builtin', compat: false },
    { name: 'skills', description: t('chat2.SlashMenu.cmd.skills'), argumentHint: null, scope: 'builtin', compat: false }
  ]
}

const SCOPE_KEY: Record<CommandView['scope'], MessageKey> = {
  builtin: 'chat2.SlashMenu.scope.builtin',
  project: 'chat2.SlashMenu.scope.project',
  user: 'chat2.SlashMenu.scope.user'
}

/** Menü durumu: metin "/ad" biçimindeyken (henüz boşluk yokken) eşleşen komutlar */
export function useSlashMenu(text: string) {
  const lang = useLang((s) => s.lang)
  const project = useApp(selectActiveProject)
  const [custom, setCustom] = useState<CommandView[]>([])
  const [sel, setSel] = useState(0)
  const [dismissed, setDismissed] = useState<string | null>(null)
  const active = /^\/[\p{L}\p{N}._-]*$/u.test(text) && dismissed !== text
  useEffect(() => {
    if (!active) return
    void call('commands:list', project ? { projectId: project.id } : {})
      .then(setCustom)
      .catch(() => setCustom([]))
  }, [active && text === '/', project?.id]) // eslint-disable-line react-hooks/exhaustive-deps
  const items = useMemo(() => {
    if (!active) return []
    const loc = lang === 'en' ? 'en-US' : 'tr-TR'
    const q = text.slice(1).toLocaleLowerCase(loc)
    const builtin = getBuiltinCommands()
    const all = [...builtin, ...custom.filter((c) => !builtin.some((b) => b.name === c.name))]
    return all.filter((c) => c.name.toLocaleLowerCase(loc).startsWith(q) || (q.length > 1 && c.description.toLocaleLowerCase(loc).includes(q))).slice(0, 12)
  }, [active, text, custom, lang])
  useEffect(() => setSel(0), [text])
  return { items, sel: Math.min(sel, Math.max(0, items.length - 1)), setSel, open: items.length > 0, dismiss: () => setDismissed(text) }
}

export function SlashMenu({ items, sel, onPick, onHover }: { items: CommandView[]; sel: number; onPick(c: CommandView): void; onHover(i: number): void }) {
  const tr = useT()
  return (
    <div data-testid="slash-menu" className="cp-fade-in mb-2 overflow-hidden rounded-xl border border-border bg-panel shadow-2xl">
      <div className="max-h-72 overflow-y-auto p-1">
        {items.map((c, i) => (
          <button
            key={`${c.scope}-${c.name}`}
            data-testid="slash-item"
            onMouseDown={(e) => {
              e.preventDefault()
              onPick(c)
            }}
            onMouseEnter={() => onHover(i)}
            className={cn('flex w-full items-center gap-3 rounded-lg px-2.5 py-1.5 text-left', i === sel ? 'bg-hover' : '')}
          >
            <span className="shrink-0 font-mono text-[13px] text-fg">
              /{c.name}
              {c.argumentHint && <span className="text-subtle"> {c.argumentHint}</span>}
            </span>
            <span className="min-w-0 flex-1 truncate text-[12.5px] text-muted">{c.description}</span>
            <span className="shrink-0 rounded border border-border px-1.5 py-px text-[10.5px] text-subtle">
              {tr(SCOPE_KEY[c.scope])}
              {c.compat ? ' · Claude' : ''}
            </span>
          </button>
        ))}
      </div>
      <div className="border-t border-border px-3 py-1.5 text-[11px] text-subtle">{tr('chat2.SlashMenu.footer')}</div>
    </div>
  )
}
