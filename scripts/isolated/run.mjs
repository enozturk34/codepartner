// Bir komutu ayrı, görünmeyen bir Windows masaüstünde çalıştırır; çıktıyı bu terminale aktarır, çıkış kodunu korur.
//   npm run isolated -- npm run test:e2e
//   npm run isolated -- npx vitest run tests/uia.test.ts
// Pencere açan testler (Electron E2E, WinForms test uygulaması, Edge) böylece kullanıcının ekranında belirmez.
// Ctrl+C veya bu sürecin sonlanması: Job Object sayesinde görünmeyen masaüstündeki tüm süreç ağacı kapanır.
import { spawn } from 'node:child_process'
import { closeSync, mkdtempSync, openSync, readSync, rmSync, statSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

if (process.platform !== 'win32') {
  console.error('isolated: yalnızca Windows')
  process.exit(2)
}
const args = process.argv.slice(2)
if (!args.length) {
  console.error('Kullanım: npm run isolated -- <komut> [argümanlar]')
  process.exit(2)
}
const here = path.dirname(fileURLToPath(import.meta.url))
const cwd = path.resolve(here, '../..')
const desktop = process.env.CP_ISOLATED_DESKTOP ?? 'CodePartnerTest'
const tmp = mkdtempSync(path.join(os.tmpdir(), 'cp-isolated-'))
const log = path.join(tmp, 'output.log')
writeFileSync(log, '')

// cmd /s /c "…": dış tırnaklar kaldırılır, komut olduğu gibi çalışır; stdout+stderr günlük dosyasına
const quote = (a) => (/[\s"&|<>^]/.test(a) ? `"${a.replace(/"/g, '\\"')}"` : a)
const command = args.map(quote).join(' ')
const cmdLine = `cmd.exe /d /s /c "${command} > "${log}" 2>&1"`

// PowerShell yalnızca C# yardımcısını derleyip çağırmak için kullanılır (-EncodedCommand: betik dosyası değil,
// çalıştırma ilkesine dokunulmaz). Parametreler ortam değişkeniyle geçer — tırnaklama sorunu olmaz.
const ps = [
  "$ErrorActionPreference = 'Stop'; $ProgressPreference = 'SilentlyContinue'",
  'Add-Type -TypeDefinition ([IO.File]::ReadAllText($env:CP_ISO_CS))',
  'try { exit [CpHiddenDesktop]::Run($env:CP_ISO_DESKTOP, $env:CP_ISO_CMD, $env:CP_ISO_CWD) }',
  'catch { [Console]::Error.WriteLine("isolated: " + $_.Exception.InnerException.Message + $_.Exception.Message); exit 125 }'
].join('\n')
const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(ps, 'utf16le').toString('base64')], {
  cwd,
  windowsHide: true,
  stdio: ['ignore', 'inherit', 'inherit'],
  env: { ...process.env, CP_ISO_CS: path.join(here, 'hidden-desktop.cs'), CP_ISO_DESKTOP: desktop, CP_ISO_CMD: cmdLine, CP_ISO_CWD: cwd }
})
console.log(`[isolated] "${command}" görünmeyen masaüstünde çalışıyor (WinSta0\\${desktop})`)

// Günlük dosyasını izleyip yeni baytları bu terminale yaz
let offset = 0
const buf = Buffer.alloc(64 * 1024)
function pump() {
  let size
  try {
    size = statSync(log).size
  } catch {
    return
  }
  if (size <= offset) return
  const fd = openSync(log, 'r')
  try {
    while (offset < size) {
      const n = readSync(fd, buf, 0, Math.min(buf.length, size - offset), offset)
      if (n <= 0) break
      process.stdout.write(buf.subarray(0, n))
      offset += n
    }
  } finally {
    closeSync(fd)
  }
}
const timer = setInterval(pump, 200)

const stop = () => child.kill()
process.on('SIGINT', stop)
process.on('SIGTERM', stop)
child.on('exit', (code, signal) => {
  clearInterval(timer)
  pump()
  try {
    rmSync(tmp, { recursive: true, force: true })
  } catch {
    /* günlük hâlâ kilitliyse geçici klasörde kalır */
  }
  process.exit(code ?? (signal ? 130 : 0))
})
