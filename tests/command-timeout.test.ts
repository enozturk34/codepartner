import { describe, expect, it } from 'vitest'
import { autoTimeoutSec, commandKind } from '../src/main/tools/command-timeout'

describe('komut türü ve akıllı süre', () => {
  it('sunucu/izleme komutları tanınır', () => {
    for (const c of ['npm run dev', 'cd apps/web && pnpm dev', 'yarn start', 'npx vite', 'next dev', 'python -m http.server 8000', 'uvicorn main:app --reload', 'npx tsc --watch', 'docker compose up', 'npx serve dist'])
      expect(commandKind(c), c).toBe('server')
  })

  it('test, derleme, kurulum ve e2e sunucu sayılmaz; süre uzar', () => {
    expect(commandKind('cd apps/web && npx playwright test --project="chromium" 2>&1 | tail -50')).toBe('e2e')
    for (const c of ['npx tsc --noEmit', 'npx vite build', 'pnpm install', 'npm test -- --watch=false', 'pytest -q', 'cargo build --release', 'docker compose up -d'])
      expect(commandKind(c), c).not.toBe('server')
    expect(autoTimeoutSec('npx playwright test', 180)).toBe(900)
    expect(autoTimeoutSec('pnpm install', 180)).toBe(600)
    expect(autoTimeoutSec('npx vite build', 180)).toBe(600)
  })

  it('sıradan komutlar varsayılan süreyi kullanır; ayardaki süre daha uzunsa o geçerli', () => {
    for (const c of ['ls -la', 'grep -w foo src/a.ts', 'git status', 'cat package.json', 'wc -w README.md']) {
      expect(commandKind(c), c).toBe('normal')
      expect(autoTimeoutSec(c, 180)).toBe(180)
    }
    expect(autoTimeoutSec('npm test', 1200)).toBe(1200)
  })
})
