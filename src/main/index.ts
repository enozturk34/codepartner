import { app, BrowserWindow, dialog, globalShortcut, Notification, safeStorage, shell } from 'electron'
import { localContextSetting, setDetectedVram } from './providers/ollama-native'
import os from 'node:os'
import { Notifier } from './notifier'
import path from 'node:path'
import { mkdirSync, readFileSync } from 'node:fs'
import { openDatabase, sqliteVersion, type Db } from './persistence/db'
import { createRepos } from './persistence/repositories'
import { SettingsService } from './settings'
import { SecretStore } from './security/secrets'
import { PtyManager } from './terminal/pty-manager'
import { AgentRuntime } from './agent/runtime'
import { ModelCatalog } from './providers/catalog'
import { ProviderRegistry } from './providers/registry'
import { DescriptionTranslator } from './providers/description-translator'
import { ChatAttachmentStore } from './attachments/chat-attachments'
import { optimizeChatImage } from './attachments/optimize-image'
import { SpeechToText, defaultSttCandidates } from './voice/speech-to-text'
import { createDefaultRegistry } from './tools/registry'
import { PermissionEngine } from './permissions/permission-engine'
import { BackupStore } from './changes/revert'
import { UiaHost } from './computer/uia-host'
import { BrowserManager } from './computer/browser'
import { AttachmentStore } from './computer/attachments'
import { McpManager } from './mcp/manager'
import { claudeCliStatus, currentClaudeWsl, readSignature, type ClaudeCliStatus, type SignatureInfo } from './providers/claude-agent'
import { secretNameFor } from './providers/registry'
import { ProjectMemoryService } from './agent/project-memory'

// Not: Ctrl+Alt kombinasyonları kullanılmamalı. Windows'ta AltGr = Ctrl+Alt olduğundan
// genel kısayol AltGr ile yazılan karakterleri (ör. Türkçe Q klavyede AltGr+Q = @) sistem genelinde yutar.
const STOP_SHORTCUT = 'CommandOrControl+Shift+Q'
const STOP_SHORTCUT_LABEL = 'Ctrl+Shift+Q'
import { IpcRouter } from './ipc/router'
import { registerIpc } from './ipc/register'
import { registerUpdateIpc } from './ipc/update'
import { UpdateService, type UpdaterLike } from './update/update-service'
import { CreativeRegistry } from './creative/registry'
import { setCreativeRegistry } from './creative/tools'
import { lemoOpuscarAdapter, mgStylesAdapter } from './creative/adapters/code-film'
import { compositionAdapter, zImageAdapter } from './creative/adapters/local-media'
import { registerLocalAiIpc } from './ipc/local-ai'
import { registerSetupIpc } from './ipc/setup'
import { SetupService } from './setup/setup-service'
import { installTtsRuntime } from './voice/tts-install'
import { installComfyRuntime } from './image/comfy-install'
import { minimalEnv } from './local-ai/env'
import { readGpus } from './local-ai/gpu'
import { OllamaManager } from './local-ai/ollama-manager'
import { TtsService } from './voice/tts-service'
import { ComfyService } from './image/comfy-service'
import { createVideo } from './video/video-service'
import { addFfmpegDir, ffmpegCached, findFfmpeg, setFfmpegGate } from './video/ffmpeg'
import { videoDeps } from './ipc/local-ai'
import { COMFY_KEY, ResourceManager } from './resources/manager'
import { HardwareMonitor } from './resources/hardware'
import { contextMenuCommand, contextMenuStatus, folderFromArgv, OPEN_FOLDER_FLAG, setContextMenu } from './shell-integration'
import { validateProjectRoot } from './security/paths'
import { invokeSchemas as S } from './ipc/schemas'
import { createMainWindow, getMainWindow, isTrustedSender, DEV_URL } from './window'
import { createLogger } from './logger'
import type { EventChannel, EventMap } from '@shared/ipc'
import { DEFAULT_LANG, translate, type MessageKey, type Params } from '@shared/i18n'
import { setOrchestratorLang } from './agent/orchestrator/i18n'

const log = createLogger('app')

app.setName('CodePartner')
app.setAppUserModelId('com.codepartner.app')
// Uçtan uca testler gerçek kullanıcı verisine dokunmasın diye ayrı veri klasörü kullanabilir.
if (process.env.CODEPARTNER_USER_DATA) app.setPath('userData', process.env.CODEPARTNER_USER_DATA)
// Denetim run-1: süreç Explorer'ın sağ tıklanan klasöründe (ör. güvenilmeyen bir depo) başlatılmış olabilir. Windows, adla
// başlatılan programları (nvidia-smi, winget, py, taskkill…) önce çalışma klasöründe arar → çalışma klasörü güvenilir bir yere alınır.
try {
  mkdirSync(app.getPath('userData'), { recursive: true })
  process.chdir(app.getPath('userData'))
} catch {
  /* değiştirilemezse mevcut klasörde devam */
}

// "CodePartner ile aç": açılacak klasör tek örnek kilidiyle (additionalData) çalışan örneğe de iletilir
if (!app.requestSingleInstanceLock({ openFolder: folderFromArgv(process.argv) })) {
  app.quit()
} else {
  let db: Db | null = null
  let ptys: PtyManager | null = null
  let agent: AgentRuntime | null = null
  let uia: UiaHost | null = null
  let browser: BrowserManager | null = null
  let stopShortcutActive = false
  let mcp: McpManager | null = null
  let tts: TtsService | null = null
  let comfy: ComfyService | null = null
  let resources: ResourceManager | null = null
  let creativeReg: CreativeRegistry | null = null

  const emit = <C extends EventChannel>(channel: C, payload: EventMap[C]): void => {
    const win = getMainWindow()
    if (win && !win.webContents.isDestroyed()) win.webContents.send(channel, payload)
  }

  // "CodePartner ile aç": klasör proje olarak eklenir; pencere hazırsa olayla, değilse açılışta renderer'a verilir
  let pendingFolder: string | null = null
  let openFolderFrom: ((argv: readonly string[]) => void) | null = null

  app.on('second-instance', (_e, argv, _cwd, data) => {
    const win = getMainWindow()
    if (win) {
      if (win.isMinimized()) win.restore()
      win.focus()
    }
    const fromData = data && typeof data === 'object' && typeof (data as { openFolder?: unknown }).openFolder === 'string' ? (data as { openFolder: string }).openFolder : null
    openFolderFrom?.(fromData ? [OPEN_FOLDER_FLAG, fromData] : argv)
  })

  app.whenReady().then(async () => {
    const dbFile = path.join(app.getPath('userData'), 'codepartner.db')
    const opened = openDatabase(dbFile)
    db = opened.db
    const repos = createRepos(db)
    // Önceki çalıştırmada yarıda kalan ajanlar kaybolmasın: "iptal" olarak işaretlenir
    repos.agents.markInterrupted()
    repos.orchestrations.markInterrupted()
    repos.routing.markInterrupted()
    const settings = new SettingsService(repos.kv)
    /** Ana süreçte kullanıcıya gösterilen metinler: Arayüz Dili ayarına göre */
    const mt = (key: MessageKey, params?: Params): string => translate(settings.get().ui.language, key, params)
    // Orchestrator/yönlendirici metinleri de arayüz diline göre üretilir
    setOrchestratorLang(() => settings.get().ui.language)
    // Sağlayıcı API anahtarları: Windows DPAPI (safeStorage) ile şifrelenir
    const secrets = new SecretStore(db, safeStorage)
    ptys = new PtyManager({
      onData: (id, data) => emit('terminal:data', { id, data }),
      onExit: (id, exitCode) => emit('terminal:exit', { id, exitCode }),
      onCreated: (info) => {
        // Kullanıcının açtığı terminal zaten arayüzde; yalnızca ajanınkiler bildirilir.
        if (info.owner === 'agent') emit('terminal:created', info)
      }
    })
    const providers = new ProviderRegistry(settings, secrets, repos.customProviders)
    // Claude Code CLI durumu (kurulum/sürüm/giriş) — 60 sn önbellek
    // Çalışma ortamı WSL ise CLI durumu seçili dağıtımdaki Linux claude'dan okunur; önbellek ortama göre ayrılır
    let cliCache: { at: number; env: string; value: ClaudeCliStatus } | null = null
    const claudeCli = async (refresh = false): Promise<ClaudeCliStatus> => {
      const wsl = currentClaudeWsl()
      const env = wsl ? `wsl:${wsl.distro}` : 'windows'
      if (!refresh && cliCache && cliCache.env === env && Date.now() - cliCache.at < 60_000) return cliCache.value
      cliCache = { at: Date.now(), env, value: await claudeCliStatus(undefined, null, wsl) }
      return cliCache.value
    }
    // İkili dosya imzası (yol değişmedikçe 10 dk önbellek)
    let sigCache: { at: number; path: string; value: SignatureInfo } | null = null
    const claudeSignature = async (p: string): Promise<SignatureInfo> => {
      if (sigCache && sigCache.path === p && Date.now() - sigCache.at < 600_000) return sigCache.value
      sigCache = { at: Date.now(), path: p, value: await readSignature(p) }
      return sigCache.value
    }
    const catalog = new ModelCatalog(settings, providers, repos.customProviders, repos.kv)
    const registry = createDefaultRegistry()
    // Bilgisayar kontrolü: UIA host ve tarayıcı yalnızca ilk kullanımda başlatılır
    uia = new UiaHost()
    browser = new BrowserManager(() => ({
      profileDir: path.join(app.getPath('userData'), 'browser-profile'),
      channel: settings.get().computerUse.browserChannel
    }))
    const attachments = new AttachmentStore(path.join(app.getPath('userData'), 'attachments'))
    // 1.0.2: sohbete eklenen dosyalar ve sesli mesaj (yerel Whisper; indirme yapılmaz)
    // 1.0.6: Kurulum merkezinin kurduğu ortam (userData/runtimes/stt) önce aranır
    const runtimesDir = path.join(app.getPath('userData'), 'runtimes')
    const sttVenv = path.join(runtimesDir, 'stt', 'venv')
    const speech = new SpeechToText({ candidates: () => [path.join(sttVenv, 'Scripts', 'python.exe'), ...defaultSttCandidates()] })
    const ffmpegDir = path.join(runtimesDir, 'ffmpeg', 'bin')
    addFfmpegDir(ffmpegDir)
    const chatAttachments = new ChatAttachmentStore(path.join(app.getPath('userData'), 'chat-attachments'), {
      optimizeImage: optimizeChatImage,
      // Ses ekleri (mp3/wav/m4a/ogg…) yerel Whisper ile yazıya çevrilir; dil otomatik algılanır
      transcribe: async (bytes, mime) => {
        const r = await speech.transcribe(bytes, mime, 'auto')
        return { text: r.text, seconds: r.seconds }
      }
    })
    // MCP sunucularının araçları kayıt defterine dinamik olarak eklenir
    mcp = new McpManager(repos.mcpServers, secrets, attachments, repos.kv, (url) => { void shell.openExternal(url) })
    const mcpRef = mcp
    registry.setDynamicSource(() => mcpRef.toolDefinitions())
    // Türkçe ses (Aşama 10.1): yardımcı süreç yalnızca ilk kullanımda başlar
    // CODEPARTNER_TTS_RUNTIME: testlerde kurulu ses ortamını ayrı kullanıcı verisiyle paylaşmak için
    // Aşama 10.7: kaynak yöneticisi — servisler oluşturulurken kapılar geç bağlanır (döngüsel bağımlılık yok)
    let rm: ResourceManager | null = null
    tts = new TtsService({
      runtimeDir: process.env.CODEPARTNER_TTS_RUNTIME || path.join(app.getPath('userData'), 'runtimes', 'tts'),
      threads: () => settings.get().voice.threads,
      gate: (meta, signal) => rm!.gateCpu('tts', meta, signal)
    })
    const ttsRef = tts
    // Görsel üretimi (Aşama 10.2): ComfyUI yalnızca ilk kullanımda başlar, boşta kapanır.
    // VRAM: önceki "görselden önce tüm LLM'leri boşalt" kancası yerine zamanlayıcı yalnızca BOŞTAKİ modelleri boşaltır.
    // 2.1: ekran kartı belleği → Ollama otomatik bağlam penceresi (16K / 32K)
    void readGpus().then((g) => setDetectedVram(Math.max(0, ...g.map((x) => x.totalMB)))).catch(() => {})
    const ollamaMgr = new OllamaManager(
      () => settings.get().providers.ollama.baseUrl,
      (size, name) => localContextSetting(settings.get().agent.localContext, size, name)
    )
    comfy = new ComfyService({
      runtimeDir: process.env.CODEPARTNER_COMFY_RUNTIME || path.join(app.getPath('userData'), 'runtimes', 'comfyui'),
      gate: (meta, signal) => rm!.gateImage(meta, signal),
      onOom: () => rm!.recoverOom()
    })
    const comfyRef = comfy
    const monitor = new HardwareMonitor({
      diskPaths: () => [
        { label: 'Kullanıcı verisi', path: app.getPath('userData') },
        { label: 'Ollama modelleri', path: process.env.OLLAMA_MODELS || path.join(app.getPath('home'), '.ollama', 'models') }
      ],
      known: () => rm?.knownProcesses() ?? {}
    })
    rm = new ResourceManager({
      settings: () => settings.get().resources,
      imageMayUnloadLlm: () => settings.get().image.autoUnloadLlm,
      ollama: ollamaMgr,
      comfy: comfyRef,
      tts: ttsRef,
      monitor,
      kv: repos.kv,
      emit: (ev) => emit('resources:event', ev)
    })
    resources = rm
    const rmRef = rm
    setFfmpegGate((label, signal) => rmRef.gateCpu('ffmpeg', { label }, signal))
    // Video (Aşama 10.3): FFmpeg açılışta aranır; Ayarlar → Video durumu yeniden arar
    void findFfmpeg()
    // Masaüstü bildirimleri (Ayarlar → Bildirimler); tıklanınca pencere öne gelir ve sohbet açılır
    const liveNotes = new Set<Notification>()
    const notifier = new Notifier({
      settings: () => settings.get().notifications,
      lang: () => settings.get().ui.language,
      focused: () => {
        const w = getMainWindow()
        return !!w && w.isFocused() && !w.isMinimized() && w.isVisible()
      },
      show: (o) => {
        // Uçtan uca testler görünmeyen masaüstünde çalışır; bildirimler kullanıcının gerçek ekranına düşmesin
        if (process.env.CODEPARTNER_DISABLE_NOTIFICATIONS === '1' || !Notification.isSupported()) return
        const n = new Notification({ title: o.title, body: o.body, silent: false })
        liveNotes.add(n)
        const drop = (): void => void liveNotes.delete(n)
        n.on('click', () => {
          drop()
          const w = getMainWindow()
          if (w) {
            if (w.isMinimized()) w.restore()
            w.show()
            w.focus()
          }
          o.onClick()
        })
        n.on('close', drop)
        n.show()
      },
      sessionTitle: (id) => {
        try {
          return repos.sessions.get(id).title
        } catch {
          return null
        }
      },
      isUserSession: (id) => {
        try {
          return !repos.sessions.get(id).title.startsWith('[Benchmark]')
        } catch {
          return false
        }
      },
      openSession: (id) => {
        try {
          const s = repos.sessions.get(id)
          if (s.projectId) emit('app:openSession', { projectId: s.projectId, sessionId: id })
        } catch {
          /* oturum silinmiş */
        }
      }
    })
    // Aşama 10.8: yaratıcı yetenek kaydı (keşif yerel dosya sistemi; kurulum/indirme yapmaz)
    const creative = new CreativeRegistry({
      adapters: [
        zImageAdapter({ installed: () => comfyRef.installed(), enabled: () => settings.get().image.enabled, measuredMB: () => rmRef.measuredMB(COMFY_KEY) }),
        mgStylesAdapter(),
        lemoOpuscarAdapter(),
        compositionAdapter()
      ],
      settings: () => settings.get().creative,
      kv: repos.kv,
      gate: (meta, signal) => rmRef.gateCreative(meta, signal),
      freeVramMB: () => rmRef.availableVramMB(),
      onChange: () => emit('creative:event', { type: 'changed' })
    })
    setCreativeRegistry(creative)
    creativeReg = creative
    // Proje hafızası ve talimat motoru (T3): model çağrısı/ağ yok; tarama önbelleği uygulama veri klasöründe
    const projectMemory = new ProjectMemoryService({
      settings: () => settings.get().projectMemory,
      cacheDir: path.join(app.getPath('userData'), 'project-memory'),
      log: createLogger('project-memory')
    })
    agent = new AgentRuntime({
      projectMemory,
      creative,
      chatAttachments,
      repos,
      settings,
      catalog,
      registry,
      permissions: new PermissionEngine(),
      ptys,
      backups: new BackupStore(path.join(app.getPath('userData'), 'backups')),
      providers,
      resources: rmRef,
      extensionsHome: os.homedir(),
      voice: { installed: () => ttsRef.installed(), speak: (r) => ttsRef.speak(r) },
      image: { installed: () => comfyRef.installed(), generate: (r, signal) => comfyRef.generate(r, signal) },
      video: {
        available: () => !!ffmpegCached() && ttsRef.installed(),
        create: (r, out, signal) => createVideo(r, out, videoDeps({ settings, tts: ttsRef, comfy: comfyRef }), () => {}, signal)
      },
      computer: {
        uia,
        browser,
        attachments,
        ownPids: () => new Set([process.pid, ...app.getAppMetrics().map((m) => m.pid)])
      },
      emit: (ev) => {
        emit('chat:event', ev)
        notifier.handle(ev)
      },
      emitAgent: (ev) => emit('agents:event', ev),
      emitBudget: (ev) => emit('budget:event', ev),
      emitOrchestration: (ev) => emit('orchestrator:event', ev),
      claude: {
        status: () => claudeCli(false),
        apiKey: () => secrets.reveal(secretNameFor('anthropic')),
        env: (): Record<string, string> => (settings.get().caching.mode === 'aggressive' ? { ENABLE_PROMPT_CACHING_1H: '1' } : {}),
        signature: claudeSignature
      }
    })

    // Acil durdurma: CodePartner arka plandayken de çalışan genel kısayol
    const runtime = agent
    if (globalShortcut.register(STOP_SHORTCUT, () => {
      const stopped = runtime.emergencyStop()
      log.warn(`acil durdurma kısayolu: ${stopped} görev durduruldu`)
      emit('computer:stopped', { stopped })
      const win = getMainWindow()
      if (win) {
        if (win.isMinimized()) win.restore()
        win.show()
        win.focus()
      }
    })) {
      stopShortcutActive = true
    } else {
      log.warn(`acil durdurma kısayolu kaydedilemedi (${STOP_SHORTCUT}); başka bir uygulama kullanıyor olabilir`)
    }

    const sqlite = sqliteVersion(db)
    const router = new IpcRouter(isTrustedSender)
    registerIpc(router, {
      projectMemory,
      creative,
      repos,
      settings,
      ptys,
      agent,
      catalog,
      registry,
      providers,
      secrets,
      computer: { browser, attachments, stopShortcut: () => (stopShortcutActive ? STOP_SHORTCUT_LABEL : null) },
      claudeCli,
      claudeSignature,
      mcp,
      chatAttachments,
      speech,
      translator: new DescriptionTranslator({
        kv: repos.kv,
        resolve: (id) => providers.resolve(id),
        // GPU zamanlayıcısı: çeviri arka plan önceliğiyle sıraya girer, etkileşimli görevleri bekletmez
        acquire: (ref, label, signal) => (resources ? resources.acquireLlm(ref, { priority: 'background', label, signal }) : Promise.resolve({ release: () => {} }))
      }),
      getWindow: getMainWindow,
      appInfo: () => ({
        version: app.isPackaged ? app.getVersion() : devPackageVersion(),
        electron: process.versions.electron,
        node: process.versions.node,
        sqlite,
        platform: `${process.platform} ${process.arch}`,
        userDataPath: app.getPath('userData'),
        encryptionAvailable: secrets.available,
        isDev: !!DEV_URL
      })
    })
    // 1.0.6: Kurulum merkezi — eksik yerel bileşenleri indirip kurar (yalnızca kullanıcı isteyince)
    const setup = new SetupService({
      dirs: { runtimes: runtimesDir, downloads: path.join(runtimesDir, '.downloads') },
      env: () => minimalEnv(),
      ollama: ollamaMgr,
      ffmpeg: { find: (refresh) => findFfmpeg(refresh), dir: ffmpegDir },
      stt: { status: (refresh) => speech.status(refresh), venvDir: sttVenv },
      tts: {
        installed: () => ttsRef.installed(),
        install: (onLog, signal, basePython) => {
          ttsRef.dispose()
          return installTtsRuntime(ttsRef.runtimeDir, ttsRef.env(), onLog, signal, basePython)
        }
      },
      image: {
        installed: () => comfyRef.installed(),
        install: (onLog, onDownload, signal, opts) => {
          comfyRef.dispose()
          return installComfyRuntime(comfyRef.runtimeDir, minimalEnv(), onLog, onDownload, signal, opts)
        }
      },
      claude: (refresh) => claudeCli(refresh),
      gpus: () => readGpus(),
      emit: (ev) => emit('setup:event', ev),
      autoStartOllama: true
    })
    // Açılışta Ollama kuruluysa ama kapalıysa arka planda başlat (yeniden başlatma sonrası)
    void setup.status().catch(() => {})
    registerSetupIpc(router, { setup })
    // 1.0.8: uygulama içi güncelleme (herkese açık yayın deposu; indirme ve kurulum kullanıcı onayıyla)
    const updater = await import('electron-updater').then((m) => {
      // CommonJS modülü: autoUpdater tembel getter'la dışa verilir; ESM ad alanında yalnızca default üzerinden görünür
      const mod = m as unknown as { autoUpdater?: UpdaterLike; default?: { autoUpdater?: UpdaterLike } }
      const u = mod.autoUpdater ?? mod.default?.autoUpdater ?? null
      if (!u) log.warn('güncelleyici bulunamadı (electron-updater autoUpdater yok)')
      return u
    }).catch((err: unknown) => {
      log.warn(`güncelleyici yüklenemedi: ${err instanceof Error ? err.message : String(err)}`)
      return null
    })
    const update = new UpdateService({
      updater,
      // Paketlenmemiş çalıştırmada (geliştirme/E2E) app.getVersion() Electron'un sürümünü verir: package.json okunur
      currentVersion: app.isPackaged ? app.getVersion() : devPackageVersion(),
      packaged: app.isPackaged,
      feedUrl: process.env.CODEPARTNER_UPDATE_FEED || null,
      emit: (s) => emit('update:event', s),
      autoCheck: () => settings.get().update.autoCheck
    })
    registerUpdateIpc(router, { update })
    // Yerel besleme (geliştirme/E2E) verildiyse sessiz otomatik denetim yapılmaz (yalnızca düğmeyle)
    if (!process.env.CODEPARTNER_UPDATE_FEED) update.start()
    registerLocalAiIpc(router, {
      settings,
      ollama: ollamaMgr,
      tts: ttsRef,
      comfy: comfyRef,
      resources: rmRef,
      previewDir: path.join(app.getPath('userData'), 'voice-preview'),
      runtimesDir,
      emit: (ev) => emit('localAi:event', ev)
    })

    openFolderFrom = (argv) => {
      const raw = folderFromArgv(argv)
      if (!raw) return
      try {
        const real = validateProjectRoot(raw)
        const p = repos.projects.upsert(path.basename(real), real)
        log.info(`"CodePartner ile aç": ${real}`)
        const win = getMainWindow()
        if (win && !win.webContents.isLoading()) emit('app:openFolder', { projectId: p.id })
        else pendingFolder = p.id
      } catch (err) {
        log.warn(`klasör açılamadı (${raw}): ${err instanceof Error ? err.message : String(err)}`)
        void dialog.showMessageBox({ type: 'warning', title: mt('dialog.folderOpenFailed.title'), message: mt('dialog.folderOpenFailed.message', { path: raw }), detail: err instanceof Error ? err.message : String(err) })
      }
    }
    // Açılış argümanı: pencere henüz yüklenmediği için bekleyen proje olarak saklanır
    {
      const raw = folderFromArgv(process.argv)
      if (raw) {
        try {
          const real = validateProjectRoot(raw)
          pendingFolder = repos.projects.upsert(path.basename(real), real).id
        } catch (err) {
          log.warn(`klasör açılamadı (${raw}): ${err instanceof Error ? err.message : String(err)}`)
        }
      }
    }
    router.handle('app:testNotification', S['app:testNotification'], () => {
      if (process.env.CODEPARTNER_DISABLE_NOTIFICATIONS === '1') return { supported: true }
      if (!Notification.isSupported()) return { supported: false }
      new Notification({ title: 'CodePartner', body: mt('notify.testBody') }).show()
      return { supported: true }
    })
    router.handle('app:takePendingFolder', S['app:takePendingFolder'], () => {
      const id = pendingFolder
      pendingFolder = null
      return id ? { projectId: id } : null
    })
    // Gezgin sağ tık menüsü (yalnızca HKCU; paketlenmiş uygulamada exe, geliştirmede Electron + uygulama klasörü)
    const menuCommand = contextMenuCommand({ execPath: process.execPath, appPath: app.isPackaged ? null : app.getAppPath() })
    const menuIcon = app.isPackaged ? `"${process.execPath}",0` : path.join(app.getAppPath(), 'build', 'icon.ico')
    router.handle('shell:contextMenu', S['shell:contextMenu'], async ({ enable }) => {
      if (enable !== undefined && process.platform === 'win32') await setContextMenu(enable, menuCommand, menuIcon)
      const st = await contextMenuStatus(menuCommand)
      return { supported: st.supported, enabled: st.enabled, current: st.current }
    })

    createMainWindow()
    // MCP sunucularına arka planda bağlan (başlatmayı yavaşlatmaz)
    void mcpRef.connectAll()
    log.info(`CodePartner ${app.getVersion()} başlatıldı (electron ${process.versions.electron}, sqlite ${sqlite})`)

    if (opened.recoveredFrom) {
      await dialog.showMessageBox({
        type: 'warning',
        title: mt('dialog.dbRecovered.title'),
        message: mt('dialog.dbRecovered.message'),
        detail: mt('dialog.dbRecovered.detail', { path: opened.recoveredFrom })
      })
    }

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createMainWindow()
    })
  }).catch((err: unknown) => {
    log.error('başlatma hatası', err)
    dialog.showErrorBox(translate(DEFAULT_LANG, 'dialog.startFailed'), err instanceof Error ? err.message : String(err))
    app.exit(1)
  })

  app.on('window-all-closed', () => {
    app.quit()
  })

  // Aşama 10.7: güvenli kapanış — kaynak yöneticisi bir kez beklenir (en fazla ~3 sn), sonra çıkış sürer
  let resourcesClosed = false
  app.on('before-quit', (e) => {
    if (resources && !resourcesClosed) {
      e.preventDefault()
      resourcesClosed = true
      agent?.cancelAll()
      // Creative Studio'dan başlatılan oluşturma/derin kontrol işleri ajana bağlı değildir: ayrıca iptal edilir
      creativeReg?.cancelAll()
      void resources
        .shutdown()
        .then((r) => log.info(`kaynaklar kapatıldı: ${r.unloaded.length} sabit model boşaltıldı, ${r.ffmpegKilled} FFmpeg süreci sonlandırıldı`))
        .catch((err: unknown) => log.warn('kaynak kapanışı', err))
        .finally(() => app.quit())
      return
    }
    agent?.cancelAll()
    creativeReg?.cancelAll()
    void agent?.bridge.stop()
    ptys?.disposeAll()
    uia?.dispose()
    tts?.dispose()
    comfy?.dispose()
    void browser?.close()
    void mcp?.disposeAll()
    globalShortcut.unregisterAll()
  })

  app.on('will-quit', () => {
    try {
      db?.close()
    } catch (err) {
      log.warn('veritabanı kapatılamadı', err)
    }
  })
}

/** Geliştirme/E2E: derlenmiş out/main/index.js'in iki üstündeki package.json sürümü (okunamazsa Electron sürümü) */
function devPackageVersion(): string {
  try {
    const v = (JSON.parse(readFileSync(path.join(__dirname, '../../package.json'), 'utf8')) as { version?: unknown }).version
    return typeof v === 'string' && /^\d+\.\d+\.\d+/.test(v) ? v : app.getVersion()
  } catch {
    return app.getVersion()
  }
}
