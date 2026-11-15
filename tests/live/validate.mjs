// Gerçek model doğrulamasını başlatır; sağlayıcı ve model komut satırından seçilir.
//   npm run test:validate                                          → LM Studio (http://localhost:1234/v1)
//   npm run test:validate -- --provider ollama --model gemma4:12b  → Ollama (http://localhost:11434)
//   Ek: --url <adres>  --out <json yolu>
import { spawn } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const usage = 'Kullanım: npm run test:validate -- [--provider lmstudio|ollama] [--model <id>] [--url <adres>] [--out <dosya.json>]'
const opts = {}
const argv = process.argv.slice(2)
for (let i = 0; i < argv.length; i++) {
  const m = /^--(provider|model|url|out)(?:=(.*))?$/.exec(argv[i])
  if (!m) {
    if (argv[i] === '--help' || argv[i] === '-h') {
      console.log(usage)
      process.exit(0)
    }
    console.error(`Bilinmeyen argüman: ${argv[i]}\n${usage}`)
    process.exit(2)
  }
  const v = m[2] ?? argv[++i]
  if (!v || v.startsWith('--')) {
    console.error(`--${m[1]} için değer gerekli\n${usage}`)
    process.exit(2)
  }
  opts[m[1]] = v
}
const provider = opts.provider ?? 'lmstudio'
if (!['lmstudio', 'ollama'].includes(provider)) {
  console.error(`Geçersiz sağlayıcı: ${provider}\n${usage}`)
  process.exit(2)
}

const env = { ...process.env, CP_VALIDATE_PROVIDER: provider }
if (opts.model) env.CP_LIVE_MODEL = opts.model
if (opts.url) env.CP_VALIDATE_URL = opts.url
if (opts.out) env.CP_VALIDATION_OUT = path.resolve(opts.out)
console.log(`[doğrulama] sağlayıcı: ${provider}${opts.model ? `, model: ${opts.model}` : ''}${opts.url ? `, adres: ${opts.url}` : ''}`)

const child = spawn(
  process.execPath,
  [path.join(root, 'node_modules', 'vitest', 'vitest.mjs'), 'run', '-c', 'vitest.live.config.mts', 'tests/live/real-model-validation.test.ts'],
  { cwd: root, env, stdio: 'inherit' }
)
child.on('exit', (code, signal) => process.exit(code ?? (signal ? 1 : 0)))
