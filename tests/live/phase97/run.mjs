// Aşama 9.7 gerçek sağlayıcı testleri çalıştırıcısı. Anahtar sırası: ortam değişkeni → uygulamanın şifreli deposu
// (Ayarlar → OpenRouter'da kaydedilen anahtar; DPAPI, scripts/app-secret.cjs) → gizli soru. Anahtar hiçbir yere yazılmaz.
//   OPENROUTER_API_KEY  (openrouter, cache, router, free)      ANTHROPIC_API_KEY  (anthropic, claude)
// Örnekler (PowerShell: $env:OPENROUTER_API_KEY = "...")
//   npm run test:real -- openrouter --model openai/gpt-4.1-nano --max-usd 0.02
//   npm run test:real -- cache --model anthropic/claude-haiku-4.5 --max-usd 0.03
//   npm run test:real -- anthropic --model claude-haiku-5-5 --max-usd 0.05
//   npm run test:real -- claude --max-usd 0.10 [--model sonnet] [--auth subscription]
//   npm run test:real -- router --max-usd 0.02   (Aşama 10.5: yönlendirici; Ollama + OpenRouter)
//   npm run test:real -- all --model <openrouter model> --max-usd 0.05
// Sonuçlar: tests/live/phase97/results/<suite>.json (anahtar içermez; yazılmadan önce denetlenir).
import { spawnSync } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(here, '../../..')
const args = process.argv.slice(2)
const suite = args[0] ?? 'all'
const opt = (name) => {
  const i = args.indexOf(`--${name}`)
  return i >= 0 ? args[i + 1] : undefined
}
const FILES = {
  openrouter: 'openrouter.live.test.ts',
  cache: 'cache.live.test.ts',
  anthropic: 'anthropic.live.test.ts',
  claude: 'claude-code.live.test.ts',
  router: 'router.live.test.ts',
  // Aşama 10.6 Free Mode (yalnızca $0 modeller) ve 10.4 Orchestrator gerçek testleri
  free: '../free-mode.live.test.ts',
  orchestrator: '../orchestrator.live.test.ts',
  // Fiyat/performans: aynı web sitesi görevi sırayla birden çok modelde (CP_SITE_MODELS)
  site: '../site-fp.live.test.ts'
}
const list = suite === 'all' ? ['openrouter', 'cache', 'anthropic', 'claude', 'router'].map((k) => FILES[k]) : [FILES[suite]]
if (list.some((f) => !f)) {
  console.error(`Bilinmeyen paket: ${suite} (openrouter | cache | anthropic | claude | router | free | orchestrator | all)`)
  process.exit(2)
}
const model = opt('model')
const env = { ...process.env }
if (opt('max-usd')) env.CP_MAX_USD = opt('max-usd')
if (model) {
  if (suite === 'anthropic') env.CP_ANTHROPIC_MODEL = model
  else if (suite === 'claude') env.CP_CLAUDE_MODEL = model
  else env.CP_OR_MODEL = model
}
if (opt('auth')) env.CP_CLAUDE_AUTH = opt('auth')

/** Anahtarı ekranda göstermeden sorar (yalnızca bu çalıştırma için; hiçbir yere yazılmaz) */
function askHidden(question) {
  return new Promise((resolve) => {
    const stdin = process.stdin
    process.stdout.write(question)
    stdin.setRawMode(true)
    stdin.resume()
    stdin.setEncoding('utf8')
    let value = ''
    const onData = (chunk) => {
      for (const c of chunk) {
        if (c === '\r' || c === '\n') {
          stdin.setRawMode(false)
          stdin.pause()
          stdin.off('data', onData)
          process.stdout.write('\n')
          return resolve(value.trim())
        }
        if (c === '\u0003') {
          process.stdout.write('\n')
          process.exit(130)
        }
        if (c === '\u007f' || c === '\b') value = value.slice(0, -1)
        else value += c
      }
    }
    stdin.on('data', onData)
  })
}

/** Yapıştırmada gelen tırnak, <>, boşluk ve satır sonlarını temizler */
const clean = (k) => k.replace(/[\s"'<>`]/g, '')
/** Anahtarı göstermeden biçimini tanılar; sorun varsa temizler veya yeniden sorulmak üzere siler */
function checkKey(name, prefix) {
  const value = env[name]
  if (!value) return
  const problems = []
  if (!value.startsWith(prefix)) problems.push(`"${prefix}" ile başlamıyor`)
  if (/\s/.test(value)) problems.push('boşluk veya satır sonu içeriyor')
  if (/[<>"'`]/.test(value)) problems.push('tırnak veya <> işareti içeriyor')
  if (/anahtar/i.test(value)) problems.push('yer tutucu metin gibi görünüyor')
  if (!problems.length) return
  const msg = `Ortamdaki ${name} geçerli anahtar biçiminde değil (${problems.join(', ')}; ${value.length} karakter).`
  const fixed = clean(value)
  if (fixed.startsWith(prefix) && !/anahtar/i.test(fixed)) {
    console.log(`${msg} Fazla karakterler temizlendi (${fixed.length} karakter).`)
    env[name] = fixed
  } else {
    console.log(`${msg} Yeni anahtar sorulacak.`)
    delete env[name]
  }
}
checkKey('OPENROUTER_API_KEY', 'sk-or-')
checkKey('ANTHROPIC_API_KEY', 'sk-ant-')

const needsOr = ['openrouter', 'cache', 'router', 'free', 'orchestrator', 'site', 'all'].includes(suite)

/** Uygulamanın şifreli deposundan anahtar (Electron safeStorage gerekir); yoksa null. Değer yalnızca bellekte kalır. */
function appSecret(name, prefix) {
  try {
    const electron = path.join(root, 'node_modules', 'electron', 'dist', process.platform === 'win32' ? 'electron.exe' : 'electron')
    const r = spawnSync(electron, [path.join(root, 'scripts', 'app-secret.cjs'), name], { encoding: 'utf8', windowsHide: true, timeout: 30_000 })
    const v = (r.stdout ?? '').trim()
    return r.status === 0 && v.startsWith(prefix) ? v : null
  } catch {
    return null
  }
}
if (needsOr && !env.OPENROUTER_API_KEY) {
  const k = appSecret('provider:openrouter', 'sk-or-')
  if (k) {
    env.OPENROUTER_API_KEY = k
    console.log(`OpenRouter anahtarı uygulamanın şifreli deposundan alındı (${k.length} karakter).`)
  }
}
// Abonelik modunda Claude Code testi API anahtarı kullanmaz (alt süreç ortamından da temizlenir)
const needsAnthropic = suite === 'anthropic' || suite === 'all' || (suite === 'claude' && env.CP_CLAUDE_AUTH !== 'subscription')
if (needsAnthropic && !env.ANTHROPIC_API_KEY) {
  const k = appSecret('provider:anthropic', 'sk-ant-')
  if (k) {
    env.ANTHROPIC_API_KEY = k
    console.log(`Anthropic anahtarı uygulamanın şifreli deposundan alındı (${k.length} karakter).`)
  }
}
if (process.stdin.isTTY) {
  if (needsOr && !env.OPENROUTER_API_KEY) {
    const k = clean(await askHidden('OpenRouter API anahtarını yapıştırıp Enter\'a basın (ekranda görünmez, kaydedilmez; atlamak için boş Enter): '))
    if (k) {
      env.OPENROUTER_API_KEY = k
      console.log(k.startsWith('sk-or-') ? `Anahtar alındı (${k.length} karakter).` : 'Uyarı: anahtar "sk-or-" ile başlamıyor; yine de denenecek.')
    }
  }
  if (needsAnthropic && !env.ANTHROPIC_API_KEY) {
    const k = clean(await askHidden('Anthropic API anahtarını yapıştırıp Enter\'a basın (ekranda görünmez, kaydedilmez; atlamak için boş Enter): '))
    if (k) {
      env.ANTHROPIC_API_KEY = k
      console.log(k.startsWith('sk-ant-') ? `Anahtar alındı (${k.length} karakter).` : 'Uyarı: anahtar "sk-ant-" ile başlamıyor; yine de denenecek.')
    }
  }
}
console.log(`Paket: ${suite} · bütçe: $${env.CP_MAX_USD ?? 'varsayılan'} · anahtarlar: OpenRouter ${env.OPENROUTER_API_KEY ? 'var' : 'yok'}, Anthropic ${env.ANTHROPIC_API_KEY ? 'var' : 'yok'}`)
const r = spawnSync(process.execPath, [path.join(root, 'node_modules/vitest/vitest.mjs'), 'run', '-c', 'vitest.live.config.mts', ...list.map((f) => `tests/live/phase97/${f}`), ...(opt('grep') ? ['-t', opt('grep')] : [])], { cwd: root, env, stdio: 'inherit' })
process.exit(r.status ?? 1)
