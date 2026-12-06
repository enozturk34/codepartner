// 2.1.1: tek seferlik komutlar için akıllı süre. Model timeout_sec vermeyi çoğunlukla unutur; test, derleme ve kurulum
// komutları varsayılan 180 sn'yi aşıp yarıda kesiliyordu. Sunucu/izleme komutları ise hiç bitmez: run_command ile
// çalıştırılmaz, start_terminal_session + wait_for'a yönlendirilir.

// Komut zincirindeki parçalar ayrı ayrı değerlendirilir (cd x && npm test | tail)
const parts = (cmd: string): string[] => cmd.split(/&&|\|\||;|\|/).map((p) => p.trim()).filter(Boolean)

const E2E = /\b(playwright\s+test|cypress\s+run|e2e|wdio|testcafe|detox)\b/i
const HEAVY = /\b(test|tests|vitest|jest|mocha|pytest|phpunit|rspec|build|tsc|typecheck|lint|eslint|install|ci|add|restore|compile|bundle|webpack|vite\s+build|next\s+build|docker\s+(build|compose)|cargo\s+(build|test|check|clippy)|go\s+(build|test|vet)|mvn|gradle|dotnet\s+(build|test|restore)|pip\s+install|poetry\s+install|bundle\s+install|composer\s+install|npx\s+playwright\s+install)\b/i

// Bitmeyen süreçler: geliştirme sunucusu, izleme modu, önizleme sunucusu
const SERVER = [
  /\b(npm|pnpm|yarn|bun)\s+(run\s+)?(dev|start|serve|preview|watch)\b/i,
  /\b(vite|next|nuxt|astro|remix)\s*(dev|start|preview)?\s*$/i,
  /\b(next|nuxt|astro)\s+(dev|start)\b/i,
  /\b(nodemon|live-server|http-server|serve)\b/i,
  /\bpython3?\s+-m\s+http\.server\b/i,
  /\b(uvicorn|gunicorn|flask\s+run|rails\s+s(erver)?|php\s+-S|manage\.py\s+runserver)\b/i,
  /(^|\s)--watch(?!=(false|0)\b)(?=\s|=|$)/i,
  /\bdocker\s+compose\s+up\b(?![^]*\s-d\b)/i
]

export type CommandKind = 'server' | 'e2e' | 'heavy' | 'normal'

export function commandKind(command: string): CommandKind {
  const ps = parts(command)
  if (ps.some((p) => SERVER.some((re) => re.test(p)))) return 'server'
  if (ps.some((p) => E2E.test(p))) return 'e2e'
  if (ps.some((p) => HEAVY.test(p))) return 'heavy'
  return 'normal'
}

/** Model süre vermediyse komut türüne göre süre (sn); ayardaki varsayılan daha uzunsa o kullanılır */
export function autoTimeoutSec(command: string, defaultSec: number): number {
  const k = commandKind(command)
  const want = k === 'e2e' ? 900 : k === 'heavy' ? 600 : defaultSec
  return Math.max(want, defaultSec)
}
