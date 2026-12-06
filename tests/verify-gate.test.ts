import { describe, expect, it } from 'vitest'
import { VerifyGate } from '../src/main/agent/verify-gate'

const j = (o: unknown): string => JSON.stringify(o)

describe('görev sonu doğrulama kapısı', () => {
  it('kod değişip doğrulama yapılmadıysa bir kez durdurur, ikinci kez bırakır', () => {
    const g = new VerifyGate()
    g.onTool('edit_file', j({ path: 'src/app.ts' }), false)
    expect(g.shouldNudge()).toBe(true)
    expect(g.shouldNudge()).toBe(false)
  })

  it('değişiklikten sonra test/derleme/tip denetimi çalıştırıldıysa durdurmaz', () => {
    for (const command of ['npx tsc --noEmit', 'pnpm test', 'npx playwright test', 'npm run build', 'pytest -q', 'cargo check', 'npx vitest run']) {
      const g = new VerifyGate()
      g.onTool('write_file', j({ path: 'a.tsx' }), false)
      g.onTool('run_command', j({ command }), false)
      expect(g.shouldNudge(), command).toBe(false)
    }
  })

  it('doğrulamadan SONRA yeni kod değişikliği olursa yine durdurur', () => {
    const g = new VerifyGate()
    g.onTool('edit_file', j({ path: 'a.ts' }), false)
    g.onTool('run_command', j({ command: 'npm test' }), false)
    g.onTool('edit_file', j({ path: 'b.ts' }), false)
    expect(g.shouldNudge()).toBe(true)
  })

  it('yalnızca belge/metin değişikliği, başarısız yazma, ilgisiz komut ve sunucu başlatma doğrulama sayılmaz / tetiklemez', () => {
    const docs = new VerifyGate()
    docs.onTool('write_file', j({ path: 'README.md' }), false)
    docs.onTool('create_file', j({ path: 'notes/todo.txt' }), false)
    docs.onTool('edit_file', j({ path: 'src/x.ts' }), true)
    expect(docs.shouldNudge()).toBe(false)
    const g = new VerifyGate()
    g.onTool('edit_file', j({ path: 'src/x.ts' }), false)
    g.onTool('run_command', j({ command: 'ls -la src' }), false)
    g.onTool('run_command', j({ command: 'npm run dev' }), false)
    expect(g.shouldNudge()).toBe(true)
  })

  it('yazılan programı çalıştırmak doğrulama sayılır (node/python/go run…)', () => {
    for (const command of ['node src/greet.ts', 'python app.py', 'go run .', 'npx tsx src/a.ts', 'cd api && node server.js']) {
      const g = new VerifyGate()
      g.onTool('create_file', j({ path: 'src/greet.ts' }), false)
      g.onTool('run_command', j({ command }), false)
      expect(g.shouldNudge(), command).toBe(false)
    }
  })

  it('apply_patch yamasındaki dosya yolları okunur', () => {
    const g = new VerifyGate()
    g.onTool('apply_patch', j({ patch: '--- a/src/a.ts\n+++ b/src/a.ts\n@@\n-x\n+y\n' }), false)
    expect(g.shouldNudge()).toBe(true)
  })
})
