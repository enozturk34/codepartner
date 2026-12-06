// 2.1.1: art arda gelen araç çağrıları Claude'daki gibi tek, katlanabilir bir özet satırında toplanır
// ("2 komut çalıştırdı, 5 dosyayı düzenledi ›"). Kullanıcının dikkatini gerektiren kartlar (onay bekleyen, reddedilen,
// soru, alt ajan) grubun dışında, her zaman açık gösterilir. Çalışırken satırda o an yapılan iş görünür.
import { useState } from 'react'
import { ChevronRight, Loader2 } from 'lucide-react'
import type { ToolCallRef, ToolCallView } from '@shared/types'
import { cn } from '../../lib/utils'
import { useT } from '../../lib/i18n'
import { ToolCallCard } from './ToolCallCard'

type Kind = 'cmd' | 'read' | 'edit' | 'search' | 'web' | 'other'

const KIND: Record<string, Kind> = {
  run_command: 'cmd',
  start_terminal_session: 'cmd',
  send_terminal_input: 'cmd',
  read_terminal_output: 'cmd',
  stop_process: 'cmd',
  list_processes: 'cmd',
  read_file: 'read',
  inspect_file: 'read',
  list_files: 'read',
  search_files: 'search',
  search_in_files: 'search',
  create_file: 'edit',
  write_file: 'edit',
  append_file: 'edit',
  edit_file: 'edit',
  apply_patch: 'edit',
  delete_file: 'edit',
  rename_file: 'edit',
  move_file: 'edit',
  create_directory: 'edit',
  web_search: 'web',
  web_fetch: 'web'
}

/** Grubun dışında, açık gösterilmesi gereken çağrılar */
export function standalone(c: ToolCallRef, v?: ToolCallView): boolean {
  if (c.name === 'ask_user' || c.name === 'spawn_subagent') return true
  return v?.status === 'pending_approval' || v?.status === 'denied'
}

export function ToolRun({ calls, tools }: { calls: ToolCallRef[]; tools?: Record<string, ToolCallView> }) {
  const t = useT()
  const [open, setOpen] = useState(false)
  const views = calls.map((c) => tools?.[c.id])
  const counts: Partial<Record<Kind, number>> = {}
  for (const c of calls) {
    const k = KIND[c.name] ?? 'other'
    counts[k] = (counts[k] ?? 0) + 1
  }
  const order: Kind[] = ['cmd', 'read', 'search', 'edit', 'web', 'other']
  const parts = order.filter((k) => counts[k]).map((k) => t(`chat1.ToolRun.${k}`, { n: counts[k]! }))
  const running = views.findIndex((v) => v?.status === 'running')
  const errors = views.filter((v) => v?.status === 'error' || v?.isError).length
  return (
    <div data-testid="tool-run" className="text-[13px]">
      <button
        type="button"
        data-testid="tool-run-toggle"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className="flex max-w-full items-center gap-1.5 py-0.5 text-left text-subtle hover:text-fg"
      >
        {running >= 0 && <Loader2 className="size-3.5 shrink-0 animate-spin text-accent" />}
        <span className="truncate">
          {running >= 0 ? views[running]?.summary ?? parts.join(', ') : parts.join(', ')}
          {running < 0 && errors > 0 && <span className="text-danger"> · {t('chat1.ToolRun.errors', { n: errors })}</span>}
        </span>
        <ChevronRight className={cn('size-3.5 shrink-0 transition-transform', open && 'rotate-90')} />
      </button>
      {open && (
        <div className="mt-1.5 flex flex-col gap-1.5">
          {calls.map((c) => (
            <ToolCallCard key={c.id} callRef={c} view={tools?.[c.id]} />
          ))}
        </div>
      )}
    </div>
  )
}
