// "Yeni sohbet": önce hangi klasörde çalışılacağı sorulur — arama, son kullanılan klasörler, yeni klasör aç.
import { useMemo, useRef, useState } from 'react'
import { Check, FolderOpen, FolderPlus, MessageSquarePlus, Plus, Search } from 'lucide-react'
import type { Project } from '@shared/types'
import { useApp } from '../../stores/app'
import { cn } from '../../lib/utils'
import { Button } from '../ui/button'
import { Menu, MenuContent, MenuItem, MenuLabel, MenuSeparator, MenuTrigger } from '../ui/primitives'

/** Uzun yolu kısaltır: C:\Users\ad\Desktop\proje → …\Desktop\proje */
function shortPath(p: string): string {
  const parts = p.split(/[\\/]/).filter(Boolean)
  return parts.length > 3 ? `…\\${parts.slice(-2).join('\\')}` : p
}

export function NewChatMenu() {
  const projects = useApp((s) => s.projects)
  const activeId = useApp((s) => s.activeProjectId)
  const open = useApp((s) => s.newChatOpen)
  const setOpen = useApp((s) => s.setNewChatOpen)
  const newSessionIn = useApp((s) => s.newSessionIn)
  const newSessionInNewFolder = useApp((s) => s.newSessionInNewFolder)
  const newGeneralSession = useApp((s) => s.newGeneralSession)
  const [q, setQ] = useState('')
  const inputRef = useRef<HTMLInputElement>(null)

  // Son kullanılanlar: en son açılan önce (sabitlenenler aynı sırada yer alır)
  const list = useMemo(() => {
    const needle = q.trim().toLocaleLowerCase('tr-TR')
    // Klasörü silinmiş/taşınmış projelerde yeni sohbet başlatılamaz; listeden kaldırma proje seçicide
    return projects
      .filter((p) => !p.missing)
      .sort((a, b) => b.lastOpenedAt - a.lastOpenedAt)
      .filter((p) => !needle || p.name.toLocaleLowerCase('tr-TR').includes(needle) || p.path.toLocaleLowerCase('tr-TR').includes(needle))
      .slice(0, 12)
  }, [projects, q])

  const pick = (p: Project): void => {
    setOpen(false)
    void newSessionIn(p.id)
  }

  return (
    <Menu
      open={open}
      onOpenChange={(v) => {
        setOpen(v)
        if (v) {
          setQ('')
          setTimeout(() => inputRef.current?.focus(), 0)
        }
      }}
    >
      <MenuTrigger asChild>
        <Button variant="primary" className="w-full justify-start" data-testid="new-chat" title="Yeni sohbet (Ctrl+N) — klasör seçin">
          <Plus /> Yeni sohbet
        </Button>
      </MenuTrigger>
      <MenuContent className="w-[260px] p-1.5">
        <div className="flex items-center gap-2 border-b border-border px-2 pb-2 pt-1">
          <Search className="size-3.5 shrink-0 text-subtle" />
          <input
            ref={inputRef}
            data-testid="new-chat-search"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            // Menü tuş gezinmesi aramayı ele geçirmesin; Enter ilk sonucu seçer
            onKeyDown={(e) => {
              if (e.key === 'Enter' && list[0]) {
                e.preventDefault()
                pick(list[0])
              } else if (e.key !== 'Escape' && e.key !== 'ArrowDown' && e.key !== 'ArrowUp') e.stopPropagation()
            }}
            placeholder="Klasör arayın…"
            className="min-w-0 flex-1 bg-transparent text-[13px] outline-none placeholder:text-subtle"
          />
        </div>
        {!q && (
          <MenuItem
            testId="new-chat-general"
            onSelect={() => {
              setOpen(false)
              void newGeneralSession()
            }}
          >
            <MessageSquarePlus className="text-accent" />
            <span className="min-w-0 flex-1">
              <span className="block truncate">Klasörsüz sohbet</span>
              <span className="block truncate text-[11px] text-subtle">Proje seçmeden sor, yazdır, araştır</span>
            </span>
          </MenuItem>
        )}
        {projects.length > 0 && <MenuLabel>{q ? 'Eşleşen klasörler' : 'Son kullanılanlar'}</MenuLabel>}
        <div className="max-h-[320px] overflow-y-auto">
          {list.map((p) => (
            <MenuItem key={p.id} testId="new-chat-folder" onSelect={() => pick(p)}>
              <FolderOpen className={cn(p.id === activeId ? 'text-accent' : 'text-subtle')} />
              <span className="min-w-0 flex-1">
                <span className="block truncate">{p.name}</span>
                <span className="block truncate text-[11px] text-subtle" title={p.path}>
                  {shortPath(p.path)}
                </span>
              </span>
              {p.id === activeId && <Check className="text-accent" />}
            </MenuItem>
          ))}
          {projects.length > 0 && list.length === 0 && <div className="px-2 py-2 text-[12px] text-subtle">Eşleşen klasör yok.</div>}
        </div>
        <MenuSeparator />
        <MenuItem
          testId="new-chat-open-folder"
          onSelect={() => {
            setOpen(false)
            void newSessionInNewFolder()
          }}
        >
          <FolderPlus /> Klasör aç…
        </MenuItem>
      </MenuContent>
    </Menu>
  )
}
