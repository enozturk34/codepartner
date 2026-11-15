// Aşama 10.2 — Gerçek kurulum: CodePartner'ın kendi kurulum modülüyle ComfyUI + Z-Image Turbo (≈16 GB indirme).
// Yalnızca açıkça istenince çalışır: CP_COMFY_INSTALL=1 npx vitest run -c vitest.live.config.mts tests/live/comfy-install.live.test.ts
import { describe, it, expect, afterAll } from 'vitest'
import { writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { comfyPaths, installComfyRuntime, modelsInstalled } from '../../src/main/image/comfy-install'
import { minimalEnv } from '../../src/main/local-ai/env'

const runtimeDir = process.env.CP_COMFY_RUNTIME ?? path.join(process.env.APPDATA ?? os.homedir(), 'CodePartner', 'runtimes', 'comfyui')
const log: string[] = []
const t0 = Date.now()

afterAll(() => {
  writeFileSync(path.join(import.meta.dirname, 'last-comfy-install.json'), JSON.stringify({ at: new Date().toISOString(), runtimeDir, minutes: (Date.now() - t0) / 60000, tail: log.slice(-80) }, null, 2))
})

describe.runIf(process.env.CP_COMFY_INSTALL === '1')('Gerçek ComfyUI + Z-Image Turbo kurulumu', () => {
  it('uygulamanın kurulum modülüyle kurar, modelleri SHA-256 ile doğrular', async () => {
    let lastPct = -1
    await installComfyRuntime(
      runtimeDir,
      minimalEnv(),
      (l) => {
        log.push(l)
        if (l.startsWith('▶') || l.startsWith('✔') || /zaten|doğrulandı|ERROR|error/i.test(l)) console.log(l)
      },
      (name, done, total) => {
        const pct = Math.floor((done / total) * 10) * 10
        if (pct !== lastPct) {
          lastPct = pct
          console.log(`  ${name}: %${pct}`)
        }
        if (done === total) lastPct = -1
      }
    )
    expect(modelsInstalled(runtimeDir)).toBe(true)
    expect(log.at(-1)).toMatch(/kuruldu/)
    console.log('python:', comfyPaths(runtimeDir).python)
  }, 4 * 60 * 60_000)
})
