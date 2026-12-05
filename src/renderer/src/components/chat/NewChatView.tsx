// 1.0.10 — Yeni sohbet ekranı: menü/soru yok. Kullanıcı isterse bir çalışma klasörü seçer (son kullanılanlardan ya da
// "Klasör seç…" ile); seçmeden yazarsa sohbet klasörsüz başlar (uygulamanın genel çalışma klasörü). Oturum ilk mesajla
// oluşturulur — boş "Yeni sohbet" kayıtları birikmez.
import { useMemo } from 'react'
import { FolderOpen, FolderPlus, MessageSquarePlus, X } from 'lucide-react'
import type { ModelRef } from '@shared/types'
import { useApp } from '../../stores/app'
import { useChat } from '../../stores/chat'
import { useT } from '../../lib/i18n'
import { effectiveMode } from '../../lib/permissions'
import { cn } from '../../lib/utils'
import { Button } from '../ui/button'
import { Composer } from './Composer'
import { EnvironmentPicker } from './EnvironmentPicker'

const GENERAL_PROJECT = 'Genel sohbetler'

export function NewChatView() {
  const t = useT()
  const app = useApp()
  const draft = useApp((s) => s.draft)
  const projects = useApp((s) => s.projects)
  const chosen = projects.find((p) => p.id === draft?.projectId) ?? null
  const recent = useMemo(() => projects.filter((p) => !p.missing && p.name !== GENERAL_PROJECT).sort((a, b) => b.lastOpenedAt - a.lastOpenedAt).slice(0, 6), [projects])
  const model: ModelRef | null = app.settings?.defaultModel ?? null

  const send = async (text: string, attachments: string[] = []): Promise<boolean> => {
    const s = chosen ? await app.newSessionIn(chosen.id) : await app.newGeneralSession()
    if (!s) return false
    const chat = useChat.getState()
    await chat.load(s.id)
    return chat.send(s.id, text, attachments)
  }

  return (
    <div data-testid="new-chat-view" className="flex min-h-0 flex-1 flex-col">
      <div className="flex min-h-0 flex-1 items-center justify-center overflow-y-auto px-6">
        <div className="w-full max-w-2xl">
          <div className="mb-5 flex items-center gap-2.5">
            <MessageSquarePlus className="size-6 text-accent" />
            <h1 className="text-xl font-semibold tracking-tight">{t('chat2.NewChatView.title')}</h1>
          </div>
          <div className="rounded-xl border border-border bg-panel px-4 py-3">
            <div className="mb-2 text-[11.5px] font-medium uppercase tracking-wide text-subtle">{t('chat2.NewChatView.folderLabel')}</div>
            {chosen ? (
              <div data-testid="new-chat-chosen" className="flex items-center gap-2 rounded-lg border border-accent/40 bg-accent/5 px-3 py-2">
                <FolderOpen className="size-4 shrink-0 text-accent" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[13px] font-medium">{chosen.name}</span>
                  <span className="block truncate text-[11px] text-subtle">{chosen.path}</span>
                </span>
                <Button size="sm" variant="ghost" data-testid="new-chat-clear-folder" onClick={() => app.setDraftProject(null)} title={t('chat2.NewChatView.removeTitle')}>
                  <X /> {t('chat2.NewChatView.remove')}
                </Button>
              </div>
            ) : (
              <p data-testid="new-chat-no-folder" className="text-[12.5px] text-muted">
                {t('chat2.NewChatView.noFolder')}
              </p>
            )}
            <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
              <Button size="sm" variant="secondary" data-testid="new-chat-pick-folder" onClick={() => void app.pickDraftFolder()}>
                <FolderPlus /> {t('chat2.NewChatView.pickFolder')}
              </Button>
              {recent.map((p) => (
                <button
                  key={p.id}
                  data-testid="new-chat-recent"
                  title={p.path}
                  onClick={() => app.setDraftProject(p.id)}
                  className={cn(
                    'flex max-w-[200px] items-center gap-1.5 rounded-md border px-2 py-1 text-[12px]',
                    p.id === chosen?.id ? 'border-accent/50 bg-accent/10 text-fg' : 'border-border text-muted hover:bg-hover hover:text-fg'
                  )}
                >
                  <FolderOpen className="size-3.5 shrink-0" />
                  <span className="truncate">{p.name}</span>
                </button>
              ))}
            </div>
            <EnvironmentPicker />
          </div>
        </div>
      </div>
      <Composer
        streaming={false}
        paused={false}
        step={0}
        maxSteps={0}
        model={model}
        toolsEnabled={app.settings?.agent.toolsEnabled ?? false}
        mode={effectiveMode(null, chosen, app.settings).mode}
        onSend={send}
        onStop={() => {}}
        onPause={() => {}}
        onResume={() => {}}
      />
    </div>
  )
}
