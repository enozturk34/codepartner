import { app, BrowserWindow, dialog, safeStorage } from 'electron'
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
import { IpcRouter } from './ipc/router'
import { registerIpc } from './ipc/register'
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
    const catalog = new ModelCatalog(settings, providers, repos.customProviders, repos.kv)
    const registry = createDefaultRegistry()
    agent = new AgentRuntime({
      repos,
      settings,
      catalog,
      registry,
      permissions: new PermissionEngine(),
      ptys,
      backups: new BackupStore(path.join(app.getPath('userData'), 'backups')),
      providers,
      emit: (ev) => emit('chat:event', ev)
    })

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

    createMainWindow()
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
    ptys?.disposeAll()
  })

  app.on('will-quit', () => {
    try {
      db?.close()
    } catch (err) {
      log.warn('veritabanı kapatılamadı', err)
    }
  })
}
