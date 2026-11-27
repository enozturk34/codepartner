import { StrictMode, Component, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import './styles.css'
import { App } from './App'
import { startChatEvents } from './stores/chat'
import { startTerminalEvents } from './stores/terminal'
import { startComputerEvents } from './stores/computer'
import { startAgentLiveEvents } from './stores/agent-live'
import { startUpdateEvents } from './stores/update'
import { startAgentEvents } from './stores/agents'
import { startOrchestratorEvents } from './stores/orchestrator'
import { useSpeech } from './stores/speech'

class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  override state = { error: null as Error | null }
  static getDerivedStateFromError(error: Error) {
    return { error }
  }
  override render() {
    if (this.state.error) {
      return (
        <div className="flex h-full flex-col items-center justify-center gap-3 p-8 text-center">
          <h1 className="text-lg font-semibold">Beklenmeyen bir arayüz hatası oluştu</h1>
          <pre className="selectable max-w-2xl whitespace-pre-wrap rounded-md border border-border bg-panel p-3 text-left font-mono text-xs text-danger">
            {this.state.error.message}
          </pre>
          <button className="rounded-md bg-accent px-4 py-2 text-sm text-accent-fg" onClick={() => location.reload()}>
            Yeniden yükle
          </button>
        </div>
      )
    }
    return this.props.children
  }
}

startChatEvents()
void useSpeech.getState().refreshStatus()
startTerminalEvents()
startComputerEvents()
startAgentEvents()
startOrchestratorEvents()
startAgentLiveEvents()
startUpdateEvents()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </StrictMode>
)
