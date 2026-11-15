import { app, BrowserWindow, dialog, globalShortcut, safeStorage } from 'electron'
import path from 'node:path'
import { openDatabase, sqliteVersion, type Db } from './persistence/db'
import { createRepos } from './persistence/repositories'
import { SettingsService } from './settings'
import { SecretStore } from './security/secrets'
import { PtyManager } from './terminal/pty-manager'
import { AgentRuntime } from './agent/runtime'
import { ModelCatalog } from './providers/catalog'
import { ProviderRegistry } from './providers/registry'
import { createDefaultRegistry } from './tools/registry'
import { PermissionEngine } from './permissions/permission-engine'
import { BackupStore } from './changes/revert'
import { UiaHost } from './computer/uia-host'
import { BrowserManager } from './computer/browser'
import { AttachmentStore } from './computer/attachments'
import { McpManager } from './mcp/manager'
import { claudeCliStatus, readSignature, type ClaudeCliStatus, type SignatureInfo } from './providers/claude-agent'
import { secretNameFor } from './providers/registry'

const STOP_SHORTCUT = 'CommandOrControl+Alt+Q'
const STOP_SHORTCUT_LABEL = 'Ctrl+Alt+Q'
import { IpcRouter } from './ipc/router'
import { registerIpc } from './ipc/register'
import { registerLocalAiIpc } from './ipc/local-ai'
import { OllamaManager } from './local-ai/ollama-manager'
import { TtsService } from './voice/tts-service'
import { ComfyService } from './image/comfy-service'
import { createVideo } from './video/video-service'
import { ffmpegCached, findFfmpeg } from './video/ffmpeg'
import { videoDeps } from './ipc/local-ai'
import { freeVramFor, readGpus } from './local-ai/gpu'
import { createMainWindow, getMainWindow, isTrustedSender, DEV_URL } from './window'
import { createLogger } from './logger'
import type { EventChannel, EventMap } from '@shared/ipc'

const log = createLogger('app')

app.setName('CodePartner')
app.setAppUserModelId('com.codepartner.app')
// Uçtan uca testler gerçek kullanıcı verisine dokunmasın diye ayrı veri klasörü kullanabilir.
if (process.env.CODEPARTNER_USER_DATA) app.setPath('userData', process.env.CODEPARTNER_USER_DATA)

if (!app.requestSingleInstanceLock()) {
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

  const emit = <C extends EventChannel>(channel: C, payload: EventMap[C]): void => {
    const win = getMainWindow()
    if (win && !win.webContents.isDestroyed()) win.webContents.send(channel, payload)
  }

  app.on('second-instance', () => {
    const win = getMainWindow()
    if (win) {
      if (win.isMinimized()) win.restore()
      win.focus()
    }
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
    let cliCache: { at: number; value: ClaudeCliStatus } | null = null
    const claudeCli = async (refresh = false): Promise<ClaudeCliStatus> => {
      if (!refresh && cliCache && Date.now() - cliCache.at < 60_000) return cliCache.value
      cliCache = { at: Date.now(), value: await claudeCliStatus() }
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
    // MCP sunucularının araçları kayıt defterine dinamik olarak eklenir
    mcp = new McpManager(repos.mcpServers, secrets, attachments)
    const mcpRef = mcp
    registry.setDynamicSource(() => mcpRef.toolDefinitions())
    // Türkçe ses (Aşama 10.1): yardımcı süreç yalnızca ilk kullanımda başlar
    // CODEPARTNER_TTS_RUNTIME: testlerde kurulu ses ortamını ayrı kullanıcı verisiyle paylaşmak için
    tts = new TtsService({ runtimeDir: process.env.CODEPARTNER_TTS_RUNTIME || path.join(app.getPath('userData'), 'runtimes', 'tts'), threads: () => settings.get().voice.threads })
    const ttsRef = tts
    // Görsel üretimi (Aşama 10.2): ComfyUI yalnızca ilk kullanımda başlar, boşta kapanır
    const ollamaMgr = new OllamaManager(() => settings.get().providers.ollama.baseUrl)
    comfy = new ComfyService({
      runtimeDir: process.env.CODEPARTNER_COMFY_RUNTIME || path.join(app.getPath('userData'), 'runtimes', 'comfyui'),
      freeVram: async () => {
        if (!settings.get().image.autoUnloadLlm) return
        const freed = await freeVramFor(7500, {
          gpus: readGpus,
          loadedModels: async () => (await ollamaMgr.list().catch(() => [])).filter((m) => m.loaded).map((m) => m.name),
          unload: (n) => ollamaMgr.unload(n)
        })
        if (freed.length) log.info(`görsel üretimi için VRAM boşaltıldı: ${freed.join(', ')}`)
      }
    })
    const comfyRef = comfy
    // Video (Aşama 10.3): FFmpeg açılışta aranır; Ayarlar → Video durumu yeniden arar
    void findFfmpeg()
    agent = new AgentRuntime({
      repos,
      settings,
      catalog,
      registry,
      permissions: new PermissionEngine(),
      ptys,
      backups: new BackupStore(path.join(app.getPath('userData'), 'backups')),
      providers,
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
      emit: (ev) => emit('chat:event', ev),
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
      getWindow: getMainWindow,
      appInfo: () => ({
        version: app.getVersion(),
        electron: process.versions.electron,
        node: process.versions.node,
        sqlite,
        platform: `${process.platform} ${process.arch}`,
        userDataPath: app.getPath('userData'),
        encryptionAvailable: secrets.available,
        isDev: !!DEV_URL
      })
    })
    registerLocalAiIpc(router, {
      settings,
      ollama: ollamaMgr,
      tts: ttsRef,
      comfy: comfyRef,
      previewDir: path.join(app.getPath('userData'), 'voice-preview'),
      emit: (ev) => emit('localAi:event', ev)
    })

    createMainWindow()
    // MCP sunucularına arka planda bağlan (başlatmayı yavaşlatmaz)
    void mcpRef.connectAll()
    log.info(`CodePartner ${app.getVersion()} başlatıldı (electron ${process.versions.electron}, sqlite ${sqlite})`)

    if (opened.recoveredFrom) {
      await dialog.showMessageBox({
        type: 'warning',
        title: 'Veritabanı kurtarıldı',
        message: 'Veritabanı dosyası bozuk olduğu için yeni bir veritabanı oluşturuldu.',
        detail: `Eski dosya şuraya taşındı:\n${opened.recoveredFrom}`
      })
    }

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createMainWindow()
    })
  }).catch((err: unknown) => {
    log.error('başlatma hatası', err)
    dialog.showErrorBox('CodePartner başlatılamadı', err instanceof Error ? err.message : String(err))
    app.exit(1)
  })

  app.on('window-all-closed', () => {
    app.quit()
  })

  app.on('before-quit', () => {
    agent?.cancelAll()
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
