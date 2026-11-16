// Uygulamanın şifreli deposundan (DPAPI / Electron safeStorage) bir sağlayıcı anahtarını okur — yalnızca gerçek testler için.
// Electron ile çalışır (safeStorage Electron içinde): electron scripts/app-secret.cjs <sır adı>
// Değer YALNIZCA stdout boru hattına yazılır (çağıran süreç belleğinde tutar); ekrana, dosyaya veya loga yazılmaz.
// Kullanıcı verisi: CODEPARTNER_USER_DATA ya da %APPDATA%\CodePartner (uygulamayla aynı yer).
const { app, safeStorage } = require('electron')
const path = require('node:path')
const { DatabaseSync } = require('node:sqlite')

const name = process.argv[process.argv.length - 1]
const userData = process.env.CODEPARTNER_USER_DATA || path.join(process.env.APPDATA || '', 'CodePartner')
app.setPath('userData', userData)
app.disableHardwareAcceleration()

app.whenReady().then(() => {
  let code = 0
  try {
    if (!/^provider:[a-z0-9:_-]+$/.test(name)) throw new Error('geçersiz sır adı')
    const db = new DatabaseSync(path.join(userData, 'codepartner.db'), { readOnly: true })
    const row = db.prepare('SELECT cipher FROM secrets WHERE name = ?').get(name)
    db.close()
    if (!row) code = 3
    else if (!safeStorage.isEncryptionAvailable()) code = 4
    else process.stdout.write(safeStorage.decryptString(Buffer.from(row.cipher, 'base64')))
  } catch (err) {
    process.stderr.write(`hata: ${err && err.message ? err.message : String(err)}\n`)
    code = 5
  }
  app.exit(code)
})
