import { Fragment, lazy, Suspense, useEffect } from 'react'
import { t, useLang } from './lib/i18n'
import { useEditor } from './stores/editor'
import { RightPanel } from './components/layout/RightPanel'
import { CloudConsentDialog, ModelBrowser } from './components/chat/ModelBrowser'

// Monaco büyük olduğu için editör ilk açıldığında yüklenir.
const EditorPane = lazy(() => import('./components/editor/EditorPane'))
import { CheckCircle2, Info, XCircle } from 'lucide-react'
import { selectActiveProject, useApp } from './stores/app'
import { useModels } from './stores/models'
import { useTerminals } from './stores/terminal'
import { useToasts } from './stores/toast'
import { Sidebar } from './components/layout/Sidebar'
import { Header } from './components/layout/Header'
import { Welcome } from './components/layout/Welcome'
import { NewChatView } from './components/chat/NewChatView'
import { ChatView } from './components/chat/ChatView'
import { SettingsView } from './components/settings/SettingsView'
import { TerminalPanel } from './components/terminal/TerminalPanel'
import { cn } from './lib/utils'
import { AgentsView } from './components/agents/AgentsView'
import { PerformanceView } from './components/performance/PerformanceView'
import { ResourcesView } from './components/resources/ResourcesView'
import { CreativeStudioView } from './components/creative/CreativeStudioView'
import { UsageView } from './components/usage/UsageView'
import { ProjectMemoryView } from './components/memory/ProjectMemoryView'
import { SetupBanner, SetupView } from './components/setup/SetupView'
import { ClaudeLoginDialog } from './components/settings/ClaudeLoginDialog'
import { useSetup, wireSetupEvents } from './stores/setup'

let booted = false

export function App() {
  const ready = useApp((s) => s.ready)
  const lang = useLang((s) => s.lang)
  const view = useApp((s) => s.view)
  const project = useApp(selectActiveProject)
  const draft = useApp((s) => s.draft)
  const terminalOpen = useApp((s) => s.terminalOpen)
  const fontSize = useApp((s) => s.settings?.ui.fontSize ?? 14)
  const editorOpen = useEditor((s) => s.open)
  const rightPanel = useEditor((s) => s.rightPanel)

  useEffect(() => {
    if (booted) return
    booted = true
    void useApp.getState().init()
    void useModels.getState().refresh(true)
    // 1.0.6: eksik yerel bileşenler (uyarı şeridi ve Kurulum rozeti)
    wireSetupEvents()
    void useSetup.getState().refresh()
    void useTerminals.getState().loadShells()
  }, [])

  useEffect(() => {
    document.documentElement.style.setProperty('--ui-font-size', `${fontSize}px`)
  }, [fontSize])

  // Genel klavye kısayolları
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (!e.ctrlKey || e.altKey) return
      const app = useApp.getState()
      if (e.key === '`' || e.code === 'Backquote') {
        e.preventDefault()
        app.toggleTerminal()
      } else if (e.key === ',') {
        e.preventDefault()
        if (app.view === 'settings') app.closeSettings()
        else app.openSettings()
      } else if (e.key.toLowerCase() === 'n' && !e.shiftKey) {
        // Yeni sohbet: önce klasör sorulur (menüde mevcut klasör işaretli, Enter ile seçilir)
        e.preventDefault()
        app.setNewChatOpen(true)
      } else if (e.key.toLowerCase() === 'b' && !e.shiftKey) {
        e.preventDefault()
        useEditor.getState().toggleRight()
      } else if (e.key.toLowerCase() === 'o' && !e.shiftKey) {
        e.preventDefault()
        void app.pickProject()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  if (!ready) return <div className="h-full bg-bg" />

  return (
    <div className="flex h-full">
      {/* Dil değişince metinler anında yenilensin diye anahtar dil: alt ağaç yeniden kurulur (terminal paneli hariç) */}
      <Fragment key={`sidebar-${lang}`}>
        <Sidebar />
      </Fragment>
      <main className="flex min-w-0 flex-1 flex-col">
        <Fragment key={lang}>
        <Header />
        {view !== 'setup' && <SetupBanner />}
        {view === 'settings' ? (
          <SettingsView />
        ) : view === 'agents' ? (
          <AgentsView />
        ) : view === 'performance' ? (
          <PerformanceView />
        ) : view === 'resources' ? (
          <ResourcesView />
        ) : view === 'creative' ? (
          <CreativeStudioView />
        ) : view === 'usage' ? (
          <UsageView />
        ) : view === 'setup' ? (
          <SetupView />
        ) : view === 'memory' ? (
          <ProjectMemoryView />
        ) : draft ? (
          <NewChatView />
        ) : project ? (
          <div className="flex min-h-0 flex-1">
            <ChatView />
            {editorOpen && (
              <Suspense fallback={<div className="flex flex-1 items-center justify-center border-l border-border text-[12px] text-subtle">{t('app.editorLoading')}</div>}>
                <EditorPane />
              </Suspense>
            )}
            {rightPanel && <RightPanel />}
          </div>
        ) : (
          <Welcome />
        )}
        </Fragment>
        {terminalOpen && <TerminalPanel />}
      </main>
      <Fragment key={`dialogs-${lang}`}>
        <ClaudeLoginDialog />
        <Toasts />
        <ModelBrowser />
        <CloudConsentDialog />
      </Fragment>
    </div>
  )
}

function Toasts() {
  const { toasts, dismiss } = useToasts()
  return (
    <div className="pointer-events-none fixed bottom-4 right-4 z-[60] flex w-[360px] flex-col gap-2">
      {toasts.map((t) => (
        <button
          key={t.id}
          onClick={() => dismiss(t.id)}
          className={cn(
            'pointer-events-auto flex items-start gap-2 rounded-lg border bg-panel px-3 py-2.5 text-left text-[12.5px] shadow-2xl',
            t.kind === 'error' ? 'border-danger/40' : t.kind === 'success' ? 'border-ok/40' : 'border-border'
          )}
        >
          {t.kind === 'error' ? (
            <XCircle className="mt-0.5 size-4 shrink-0 text-danger" />
          ) : t.kind === 'success' ? (
            <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-ok" />
          ) : (
            <Info className="mt-0.5 size-4 shrink-0 text-accent" />
          )}
          <span className="selectable break-words">{t.text}</span>
        </button>
      ))}
    </div>
  )
}
