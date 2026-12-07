import { create } from 'zustand'
import type { AppInfo, AppSettings, ModelRef, PermissionMode, Project, ProjectSettings, Session } from '@shared/types'
import type { DeepPartial } from '@shared/ipc'
import { ApiError, call, errorMessage, subscribe } from '../lib/api'
import { MODE_LABEL } from '../lib/permissions'
import { toast } from './toast'
import { isCloudProvider, useModels } from './models'
import { useChat } from './chat'
import { t } from '../lib/i18n'

export type SettingsSection =
  | 'general'
  | 'appearance'
  | 'providers'
  | 'models'
  | 'openrouter'
  | 'claude'
  | 'caching'
  | 'router'
  | 'orchestrator'
  | 'routing'
  | 'agent'
  | 'computer'
  | 'mcp'
  | 'memory'
  | 'projectMemory'
  | 'permissions'
  | 'project'
  | 'terminal'
  | 'shortcuts'
  | 'updates'
  | 'voice'
  | 'image'
  | 'video'
  | 'resources'
  | 'notifications'
  | 'skills'

/** Ana görünüm: sohbet, ayarlar, Ajan Yönetim Merkezi (9.0), Model Performansı (9.1) */
export type AppView = 'chat' | 'settings' | 'agents' | 'performance' | 'resources' | 'creative' | 'usage' | 'setup' | 'memory'

const LAST_PROJECT_KEY = 'cp.lastProject'
const SCOPE_KEY = 'cp.sidebarScope'

function readLocal(key: string): string | null {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}
function writeLocal(key: string, value: string | null): void {
  try {
    if (value === null) localStorage.removeItem(key)
    else localStorage.setItem(key, value)
  } catch {
    /* yoksay */
  }
}

interface AppState {
  ready: boolean
  info: AppInfo | null
  settings: AppSettings | null
  projects: Project[]
  activeProjectId: string | null
  sessions: Session[]
  activeSessionId: string | null
  view: AppView
  settingsSection: SettingsSection
  terminalOpen: boolean

  init(): Promise<void>
  updateSettings(patch: DeepPartial<AppSettings>): Promise<AppSettings | null>
  pickProject(): Promise<void>
  openProject(id: string): Promise<void>
  closeProject(): void
  setPinned(id: string, pinned: boolean): Promise<void>
  removeProject(id: string): Promise<void>
  /** Proje listesini yeniden okur (klasörü silinmiş projeler "missing" olarak işaretlenir) */
  refreshProjects(): Promise<void>
  revealProject(id: string): Promise<void>
  refreshSessions(): Promise<void>
  /** model verilirse yeni sohbet o modelle açılır (/clear: aynı modelle boş bağlam) */
  newSession(model?: ModelRef | null): Promise<Session | null>
  /** Yeni sohbet: seçilen klasörde (gerekirse o projeye geçilir) */
  newSessionIn(projectId: string): Promise<Session | null>
  /** Yeni sohbet: klasör seçme penceresiyle yeni klasör ekleyip orada */
  newSessionInNewFolder(): Promise<Session | null>
  /** 1.0.9: klasör seçmeden yeni sohbet (genel çalışma klasörü) */
  newGeneralSession(): Promise<Session | null>
  /** "Yeni sohbet" klasör menüsü açık mı (Ctrl+N ile de açılır) */
  newChatOpen: boolean
  setNewChatOpen(open: boolean): void
  /** 1.0.10: yeni sohbet ekranı (oturum ilk mesajla oluşur); projectId null → klasörsüz */
  draft: { projectId: string | null } | null
  startNewChat(): void
  setDraftProject(id: string | null): void
  pickDraftFolder(): Promise<void>
  /** Kenar çubuğu: yalnızca açık klasörün oturumları ya da tüm klasörler (klasör seçili değilse her zaman tümü) */
  sidebarScope: 'project' | 'all'
  allSessions: Session[]
  setSidebarScope(scope: 'project' | 'all'): void
  refreshAllSessions(): Promise<void>
  /** Herhangi bir klasördeki oturumu açar (gerekirse klasöre geçer) */
  openSessionAnywhere(projectId: string, sessionId: string): Promise<void>
  selectSession(id: string | null): void
  renameSession(id: string, title: string): Promise<void>
  deleteSession(id: string): Promise<void>
  /** Dallandırma onay penceresini açar (messageId yoksa oturumun tamamı) */
  requestFork(sessionId: string, messageId?: string | null): void
  pendingFork: { sessionId: string; messageId: string | null } | null
  resolveFork(confirm: boolean): Promise<void>
  setSessionPinned(id: string, pinned: boolean): Promise<void>
  setSessionArchived(id: string, archived: boolean): Promise<void>
  setSessionModel(ref: ModelRef, cloudAck?: boolean): Promise<void>
  /** Model seçimi: bulut geçişinde önce onay diyaloğu gösterir */
  requestModel(ref: ModelRef): void
  resolveCloudModel(confirm: boolean): void
  pendingCloudModel: ModelRef | null
  setSessionMode(mode: PermissionMode | null, acknowledged?: boolean): Promise<void>
  setDefaultMode(mode: PermissionMode, acknowledged?: boolean): Promise<void>
  updateProjectSettings(patch: Partial<ProjectSettings>, acknowledged?: boolean): Promise<void>
  setSettings(s: AppSettings): void
  patchSession(s: Session): void
  openSettings(section?: SettingsSection): void
  closeSettings(): void
  openView(view: AppView): void
  toggleTerminal(open?: boolean): void
}

export const useApp = create<AppState>((set, get) => ({
  ready: false,
  info: null,
  settings: null,
  projects: [],
  activeProjectId: null,
  sessions: [],
  activeSessionId: null,
  view: 'chat',
  settingsSection: 'general',
  terminalOpen: false,
  pendingCloudModel: null,
  pendingFork: null,
  newChatOpen: false,
  draft: null,
  sidebarScope: readLocal(SCOPE_KEY) === 'all' ? 'all' : 'project',
  allSessions: [],

  setSidebarScope(scope) {
    set({ sidebarScope: scope })
    writeLocal(SCOPE_KEY, scope)
    if (scope === 'all') void get().refreshAllSessions()
  },

  async refreshAllSessions() {
    try {
      set({ allSessions: await call('sessions:listAll') })
    } catch (err) {
      toast.error(errorMessage(err))
    }
  },

  async openSessionAnywhere(projectId, sessionId) {
    if (get().activeProjectId !== projectId) await get().openProject(projectId)
    if (get().activeProjectId === projectId) get().selectSession(sessionId)
  },

  setNewChatOpen(open) {
    // 1.0.10: "Yeni sohbet" menü yerine yeni sohbet ekranını açar (Ctrl+N, /yeni)
    if (open) get().startNewChat()
  },

  startNewChat() {
    set({ draft: { projectId: null }, activeSessionId: null, view: 'chat' })
  },

  setDraftProject(id) {
    set({ draft: { projectId: id } })
  },

  async pickDraftFolder() {
    try {
      const p = await call('projects:pickAndAdd')
      if (!p) return
      set({ projects: await call('projects:list'), draft: { projectId: p.id } })
    } catch (err) {
      toast.error(errorMessage(err))
    }
  },

  async newSessionIn(projectId) {
    if (get().activeProjectId !== projectId) {
      await get().openProject(projectId)
      if (get().activeProjectId !== projectId) return null
    }
    return get().newSession()
  },

  async newGeneralSession() {
    try {
      const p = await call('projects:general')
      set({ projects: await call('projects:list') })
      return get().newSessionIn(p.id)
    } catch (err) {
      toast.error(errorMessage(err))
      return null
    }
  },

  async newSessionInNewFolder() {
    try {
      const p = await call('projects:pickAndAdd')
      if (!p) return null
      set({ projects: await call('projects:list') })
      return get().newSessionIn(p.id)
    } catch (err) {
      toast.error(errorMessage(err))
      return null
    }
  },

  async init() {
    try {
      const [info, settings, projects] = await Promise.all([
        call('app:info'),
        call('settings:get'),
        call('projects:list')
      ])
      set({ info, settings, projects })
      // "CodePartner ile aç": uygulama açıkken gelen klasör istekleri (ikinci başlatma)
      // Bildirime tıklandı: ilgili projeye geçilir ve sohbet açılır
      subscribe('app:openSession', ({ projectId, sessionId }) => {
        void (async () => {
          if (get().activeProjectId !== projectId) await get().openProject(projectId)
          if (get().sessions.some((x) => x.id === sessionId)) get().selectSession(sessionId)
        })()
      })
      subscribe('app:openFolder', ({ projectId }) => {
        void call('projects:list')
          .then((list) => set({ projects: list }))
          .then(() => get().newSessionIn(projectId))
      })
      // Uygulama Gezgin'den bir klasörle başlatıldıysa o klasörde yeni sohbet; değilse son proje
      const pending = await call('app:takePendingFolder').catch(() => null)
      if (pending) {
        set({ projects: await call('projects:list') })
        await get().newSessionIn(pending.projectId)
      } else {
        const last = readLocal(LAST_PROJECT_KEY)
        // Klasörü silinmiş/taşınmış son proje açılmaz (hata göstermek yerine hoş geldin ekranı)
        if (last && projects.some((p) => p.id === last && !p.missing)) await get().openProject(last)
      }
    } catch (err) {
      toast.error(t('shell.appStore.startupError', { error: errorMessage(err) }))
    } finally {
      set({ ready: true })
    }
  },

  async updateSettings(patch) {
    try {
      const settings = await call('settings:update', patch)
      set({ settings })
      return settings
    } catch (err) {
      toast.error(errorMessage(err))
      return null
    }
  },

  async pickProject() {
    try {
      const p = await call('projects:pickAndAdd')
      if (!p) return
      set({ projects: await call('projects:list') })
      await get().openProject(p.id)
    } catch (err) {
      toast.error(errorMessage(err))
    }
  },

  async openProject(id) {
    try {
      const project = await call('projects:open', { id })
      const sessions = await call('sessions:list', { projectId: id })
      set((s) => ({
        projects: s.projects.map((p) => (p.id === id ? project : p)),
        activeProjectId: id,
        sessions,
        activeSessionId: sessions[0]?.id ?? null,
        view: 'chat',
        draft: null
      }))
      writeLocal(LAST_PROJECT_KEY, id)
    } catch (err) {
      toast.error(errorMessage(err))
    }
  },

  closeProject() {
    set({ activeProjectId: null, sessions: [], activeSessionId: null, view: 'chat' })
    writeLocal(LAST_PROJECT_KEY, null)
  },

  async setPinned(id, pinned) {
    try {
      await call('projects:setPinned', { id, pinned })
      set({ projects: await call('projects:list') })
    } catch (err) {
      toast.error(errorMessage(err))
    }
  },

  async refreshProjects() {
    try {
      set({ projects: await call('projects:list') })
    } catch {
      // liste yenilenemezse eldeki liste kalır
    }
  },

  async removeProject(id) {
    try {
      await call('projects:remove', { id })
      if (get().activeProjectId === id) get().closeProject()
      set({ projects: await call('projects:list') })
      if (get().sidebarScope === 'all') void get().refreshAllSessions()
      toast.info(t('shell.appStore.projectRemoved'))
    } catch (err) {
      toast.error(errorMessage(err))
    }
  },

  async revealProject(id) {
    try {
      await call('projects:reveal', { id })
    } catch (err) {
      toast.error(errorMessage(err))
    }
  },

  async refreshSessions() {
    const projectId = get().activeProjectId
    if (!projectId) return
    try {
      set({ sessions: await call('sessions:list', { projectId }) })
    } catch (err) {
      toast.error(errorMessage(err))
    }
  },

  async newSession(model) {
    const projectId = get().activeProjectId
    // Açık proje yoksa klasör sorulmaz: genel çalışma klasöründe sohbet açılır
    if (!projectId) return get().newGeneralSession()
    try {
      const s = await call('sessions:create', { projectId, ...(model ? { model } : {}) })
      set((st) => ({ sessions: [s, ...st.sessions], allSessions: [s, ...st.allSessions], activeSessionId: s.id, view: 'chat', draft: null }))
      return s
    } catch (err) {
      toast.error(errorMessage(err))
      return null
    }
  },

  selectSession(id) {
    set({ activeSessionId: id, view: 'chat', draft: null })
    // Açılan oturumun "tamamlandı" işareti kalkar
    if (id) useChat.getState().markRead(id)
  },

  async renameSession(id, title) {
    try {
      get().patchSession(await call('sessions:rename', { id, title }))
    } catch (err) {
      toast.error(errorMessage(err))
    }
  },

  requestFork(sessionId, messageId = null) {
    set({ pendingFork: { sessionId, messageId } })
  },

  async resolveFork(confirm) {
    const req = get().pendingFork
    set({ pendingFork: null })
    if (!confirm || !req) return
    try {
      const r = await call('sessions:fork', { id: req.sessionId, messageId: req.messageId })
      set((st) => ({ allSessions: [r.session, ...st.allSessions] }))
      if (r.session.projectId && r.session.projectId !== get().activeProjectId) {
        // "Tümü" görünümünde başka klasörün oturumu dallandırıldı: o klasöre geçilir, dal açılır
        await get().openSessionAnywhere(r.session.projectId, r.session.id)
      } else {
        set((st) => ({ sessions: [r.session, ...st.sessions], activeSessionId: r.session.id, view: 'chat' }))
      }
      toast.success(t('shell.appStore.forkCreated', { n: r.copied }))
    } catch (err) {
      toast.error(errorMessage(err))
    }
  },

  async setSessionPinned(id, pinned) {
    try {
      get().patchSession(await call('sessions:setPinned', { id, pinned }))
    } catch (err) {
      toast.error(errorMessage(err))
    }
  },

  async setSessionArchived(id, archived) {
    try {
      get().patchSession(await call('sessions:setArchived', { id, archived }))
    } catch (err) {
      toast.error(errorMessage(err))
    }
  },

  async deleteSession(id) {
    try {
      await call('sessions:delete', { id })
      set((st) => {
        const sessions = st.sessions.filter((s) => s.id !== id)
        return {
          sessions,
          allSessions: st.allSessions.filter((s) => s.id !== id),
          activeSessionId: st.activeSessionId === id ? (sessions[0]?.id ?? null) : st.activeSessionId
        }
      })
    } catch (err) {
      toast.error(errorMessage(err))
    }
  },

  async setSessionModel(ref, cloudAck) {
    const id = get().activeSessionId
    if (id) {
      try {
        get().patchSession(await call('sessions:setModel', { id, model: ref, cloudAck }))
      } catch (err) {
        if (err instanceof ApiError && err.code === 'CLOUD_ACK_REQUIRED') {
          set({ pendingCloudModel: ref })
          return
        }
        toast.error(errorMessage(err))
        return
      }
    }
    // Son seçilen model yeni oturumlar için varsayılan olur.
    await get().updateSettings({ defaultModel: ref })
  },

  requestModel(ref) {
    const statuses = useModels.getState().statuses
    const session = selectActiveSession(get())
    const currentProvider = session?.providerId ?? get().settings?.defaultModel?.providerId ?? null
    // Yerel → bulut (veya başka bir bulut sağlayıcısı) geçişinde önce gizlilik onayı
    if (isCloudProvider(statuses, ref.providerId) && currentProvider !== ref.providerId) {
      set({ pendingCloudModel: ref })
      return
    }
    void get().setSessionModel(ref)
  },

  resolveCloudModel(confirm) {
    const ref = get().pendingCloudModel
    set({ pendingCloudModel: null })
    if (!confirm || !ref) return
    void (async () => {
      // Claude Code için bulut onayı aynı zamanda Claude'a veri gönderme onayıdır (açık sohbet olmasa da kaydedilir)
      if (ref.providerId === 'claude-agent' && !get().settings?.claudeAgent.dataAck) {
        try {
          get().setSettings(await call('claudeAgent:setDataAck', { enabled: true, ack: true }))
        } catch (err) {
          toast.error(errorMessage(err))
          return
        }
      }
      await get().setSessionModel(ref, true)
    })()
  },

  async setSessionMode(mode, acknowledged) {
    const id = get().activeSessionId
    if (!id) return
    try {
      get().patchSession(await call('sessions:setMode', { id, mode, acknowledged }))
      toast.info(mode ? t('shell.appStore.sessionMode', { mode: MODE_LABEL[mode] }) : t('shell.appStore.sessionModeDefault'))
    } catch (err) {
      toast.error(errorMessage(err))
    }
  },

  async setDefaultMode(mode, acknowledged) {
    try {
      set({ settings: await call('permissions:setDefaultMode', { mode, acknowledged }) })
    } catch (err) {
      toast.error(errorMessage(err))
    }
  },

  async updateProjectSettings(patch, acknowledged) {
    const id = get().activeProjectId
    if (!id) return
    try {
      const p = await call('projects:updateSettings', { id, patch, acknowledged })
      set((st) => ({ projects: st.projects.map((x) => (x.id === id ? p : x)) }))
    } catch (err) {
      toast.error(errorMessage(err))
    }
  },

  setSettings(s) {
    set({ settings: s })
  },

  patchSession(s) {
    // Oturum iki listede tutulur: etkin klasörün oturumları ve "Tümü" görünümü — değişiklik ikisine birden yazılır
    set((st) => ({ sessions: st.sessions.map((x) => (x.id === s.id ? s : x)), allSessions: st.allSessions.map((x) => (x.id === s.id ? s : x)) }))
  },

  openSettings(section) {
    set((s) => ({ view: 'settings', settingsSection: section ?? s.settingsSection }))
  },
  closeSettings() {
    set({ view: 'chat' })
  },
  openView(view) {
    set({ view })
  },
  toggleTerminal(open) {
    set((s) => ({ terminalOpen: open ?? !s.terminalOpen }))
  }
}))

export const selectActiveProject = (s: AppState): Project | null =>
  s.projects.find((p) => p.id === s.activeProjectId) ?? null
export const selectActiveSession = (s: AppState): Session | null =>
  s.sessions.find((x) => x.id === s.activeSessionId) ?? null
