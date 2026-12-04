import { app, BrowserWindow, session, shell, type IpcMainEvent, type IpcMainInvokeEvent } from 'electron'
import path from 'node:path'
import { existsSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { createLogger } from './logger'

const log = createLogger('window')

// Paketli uygulamada geliştirme sunucusu adresi yok sayılır: bir ortam değişkeni pencereyi (ve preload API'sini)
// başka bir sayfaya yönlendirememeli. Ayrıca yalnızca localhost http adresleri kabul edilir.
function devUrl(): string | null {
  const u = process.env.ELECTRON_RENDERER_URL
  if (!u || app.isPackaged) return null
  return /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?(\/|$)/.test(u) ? u : null
}
export const DEV_URL = devUrl()
const RENDERER_HTML = path.join(__dirname, '../renderer/index.html')
const RENDERER_DIR_URL = pathToFileURL(path.dirname(RENDERER_HTML)).href + '/'

let mainWindow: BrowserWindow | null = null

export const getMainWindow = (): BrowserWindow | null => (mainWindow && !mainWindow.isDestroyed() ? mainWindow : null)

function isAppUrl(url: string): boolean {
  if (DEV_URL) return url.startsWith(new URL(DEV_URL).origin + '/')
  return url.startsWith(RENDERER_DIR_URL)
}

/** IPC gönderen doğrulaması: yalnızca ana pencerenin ana frame'i ve uygulamanın kendi adresi. */
export function isTrustedSender(e: IpcMainEvent | IpcMainInvokeEvent): boolean {
  const win = getMainWindow()
  if (!win || e.sender !== win.webContents) return false
  const frame = e.senderFrame
  if (!frame || frame !== e.sender.mainFrame) return false
  return isAppUrl(frame.url)
}

function hardenSession(): void {
  const ses = session.defaultSession
  // Kamera, bildirim vb. hiçbir izin verilmez. Tek istisna (1.0.2 sesli mesaj): ana pencerenin uygulama sayfası
  // YALNIZCA mikrofon (ses) isteyebilir; kamera/ekran yakalama yine reddedilir.
  const audioOnly = (wc: Electron.WebContents | null, perm: string, mediaTypes: string[] | undefined, url: string): boolean =>
    perm === 'media' && !!wc && wc === getMainWindow()?.webContents && isAppUrl(url) && !!mediaTypes?.length && mediaTypes.every((t) => t === 'audio')
  // Panoya YAZMA (kod bloğu "Kopyala" düğmesi, terminal seçimi) yalnızca ana pencerenin uygulama sayfasına açıktır.
  // Panodan okuma ('clipboard-read') yine reddedilir.
  // file:// kökenli sayfada istek adresi yalnızca "file://" olabileceğinden pencerenin kendi adresi de kabul edilir.
  const clipboardWrite = (wc: Electron.WebContents | null, perm: string, url: string): boolean =>
    perm === 'clipboard-sanitized-write' && !!wc && wc === getMainWindow()?.webContents && (isAppUrl(url) || isAppUrl(wc.getURL()))
  ses.setPermissionRequestHandler((wc, perm, cb, details) => {
    const d = details as { mediaTypes?: string[]; requestingUrl?: string }
    const url = d.requestingUrl ?? ''
    cb(audioOnly(wc, perm, d.mediaTypes, url) || clipboardWrite(wc, perm, url))
  })
  ses.setPermissionCheckHandler((wc, perm, origin, details) => {
    const d = details as { mediaType?: string; requestingUrl?: string }
    const url = d.requestingUrl ?? origin
    return audioOnly(wc, perm, d.mediaType ? [d.mediaType] : undefined, url) || clipboardWrite(wc, perm, url)
  })
  if (DEV_URL) {
    // Geliştirmede Vite HMR için inline script ve websocket gerekir. Üretim CSP'si index.html'e build sırasında eklenir.
    ses.webRequest.onHeadersReceived((details, cb) => {
      cb({
        responseHeaders: {
          ...details.responseHeaders,
          'Content-Security-Policy': [
            "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob:; font-src 'self' data:; connect-src 'self' ws://localhost:* http://localhost:*; object-src 'none'; base-uri 'none'; frame-src 'none'"
          ]
        }
      })
    })
  }
}

/** Geliştirmede uygulama simgesi (out/main → proje kökü/build/icon.ico); paketlenmişte exe'nin simgesi kullanılır */
function devIcon(): string | null {
  if (app.isPackaged) return null
  const p = path.resolve(__dirname, '../../build/icon.ico')
  return existsSync(p) ? p : null
}

export function createMainWindow(): BrowserWindow {
  hardenSession()
  const win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 960,
    minHeight: 600,
    show: false,
    title: 'CodePartner',
    // Görev çubuğu/pencere simgesi: paketlenmiş exe zaten CodePartner simgesini taşır; geliştirmede (npm start) Electron simgesi yerine
    ...(devIcon() ? { icon: devIcon()! } : {}),
    backgroundColor: '#0d0f12',
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: '#0d0f12', symbolColor: '#9aa3ae', height: 44 },
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      allowRunningInsecureContent: false,
      webviewTag: false,
      spellcheck: false,
      // Sesli okuma: otomatik okuma kullanıcı tıklaması olmadan da çalabilsin
      autoplayPolicy: 'no-user-gesture-required'
    }
  })
  mainWindow = win

  win.once('ready-to-show', () => win.show())

  // Uygulama dışına gezinmeyi engelle; https bağlantıları varsayılan tarayıcıda aç.
  win.webContents.on('will-navigate', (e, url) => {
    if (!isAppUrl(url)) {
      e.preventDefault()
      log.warn(`gezinme engellendi: ${url}`)
    }
  })
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https:\/\//i.test(url)) void shell.openExternal(url)
    return { action: 'deny' }
  })
  win.webContents.on('will-attach-webview', (e) => e.preventDefault())

  if (DEV_URL) void win.loadURL(DEV_URL)
  else void win.loadFile(RENDERER_HTML)

  win.on('closed', () => {
    mainWindow = null
  })
  return win
}
