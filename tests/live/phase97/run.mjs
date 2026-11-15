// Aşama 9.7 gerçek sağlayıcı testleri çalıştırıcısı. Anahtarlar YALNIZCA ortam değişkeninden okunur:
//   OPENROUTER_API_KEY  (openrouter, cache)      ANTHROPIC_API_KEY  (anthropic, claude)
// Örnekler (PowerShell: $env:OPENROUTER_API_KEY = "...")
//   npm run test:real -- openrouter --model openai/gpt-4.1-nano --max-usd 0.02
//   npm run test:real -- cache --model anthropic/claude-haiku-4.5 --max-usd 0.03
//   npm run test:real -- anthropic --model claude-haiku-5-5 --max-usd 0.05
//   npm run test:real -- claude --max-usd 0.10 [--model sonnet] [--auth subscription]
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
const FILES = { openrouter: 'openrouter.live.test.ts', cache: 'cache.live.test.ts', anthropic: 'anthropic.live.test.ts', claude: 'claude-code.live.test.ts' }
const list = suite === 'all' ? Object.values(FILES) : [FILES[suite]]
if (list.some((f) => !f)) {
  console.error(`Bilinmeyen paket: ${suite} (openrouter | cache | anthropic | claude | all)`)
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
console.log(`Paket: ${suite} · bütçe: $${env.CP_MAX_USD ?? 'varsayılan'} · anahtarlar: OpenRouter ${env.OPENROUTER_API_KEY ? 'var' : 'yok'}, Anthropic ${env.ANTHROPIC_API_KEY ? 'var' : 'yok'}`)
const r = spawnSync(process.execPath, [path.join(root, 'node_modules/vitest/vitest.mjs'), 'run', '-c', 'vitest.live.config.mts', ...list.map((f) => `tests/live/phase97/${f}`)], { cwd: root, env, stdio: 'inherit' })
process.exit(r.status ?? 1)
