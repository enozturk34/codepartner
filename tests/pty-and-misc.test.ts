import { describe, it, expect, afterAll } from 'vitest'
import os from 'node:os'
import { PtyManager } from '../src/main/terminal/pty-manager'
import { listShells } from '../src/main/terminal/shells'
import { redact } from '../src/main/logger'
import { invokeSchemas } from '../src/main/ipc/schemas'
import { INVOKE_CHANNELS } from '../src/shared/ipc'

function makeManager() {
  const output = new Map<string, string>()
  const exits = new Map<string, number>()
  const mgr = new PtyManager({
    onData: (id, d) => output.set(id, (output.get(id) ?? '') + d),
    onExit: (id, code) => exits.set(id, code)
  })
  return { mgr, output, exits }
}

async function waitFor(cond: () => boolean, timeoutMs = 15000): Promise<void> {
  const start = Date.now()
  while (!cond()) {
    if (Date.now() - start > timeoutMs) throw new Error('zaman aşımı')
    await new Promise((r) => setTimeout(r, 50))
  }
}

describe.runIf(process.platform === 'win32')('terminal (node-pty / ConPTY)', () => {
  const { mgr, output, exits } = makeManager()
  afterAll(() => mgr.disposeAll())

  it('PowerShell ve CMD algılanır', () => {
    const shells = listShells()
    expect(shells.find((s) => s.id === 'powershell')?.available).toBe(true)
    expect(shells.find((s) => s.id === 'cmd')?.available).toBe(true)
  })

  it('komut çalıştırır ve çıktıyı gerçek zamanlı iletir', async () => {
    const t = mgr.create('cmd', os.tmpdir(), 120, 30)
    mgr.write(t.id, 'echo codepartner-%NUMBER_OF_PROCESSORS%-ok\r')
    await waitFor(() => /codepartner-\d+-ok/.test(output.get(t.id) ?? ''))
    mgr.write(t.id, 'exit 3\r')
    await waitFor(() => exits.has(t.id))
    expect(exits.get(t.id)).toBe(3)
  }, 20000)

  it('uzun çalışan süreci durdurabilir (kabul testi 12)', async () => {
    const t = mgr.create('powershell', os.tmpdir(), 120, 30)
    mgr.write(t.id, 'Write-Output "basladi"; Start-Sleep -Seconds 600\r')
    await waitFor(() => (output.get(t.id) ?? '').includes('basladi'))
    const started = Date.now()
    mgr.kill(t.id)
    await waitFor(() => exits.has(t.id), 10000)
    expect(Date.now() - started).toBeLessThan(10000)
    expect(mgr.info(t.id)?.exitCode).not.toBeNull()
    // Ajanın sonradan okuyabilmesi için çıktı tamponu korunur
    expect(mgr.read(t.id).text).toContain('basladi')
  }, 30000)
})

describe('logger maskeleme', () => {
  it('API anahtarlarını ve Authorization başlıklarını maskeler', () => {
    const s = redact('Authorization: Bearer sk-or-v1-0123456789abcdef {"apiKey":"abc123secret"} ghp_aaaaaaaaaaaaaaaaaaaa')
    expect(s).not.toContain('0123456789abcdef')
    expect(s).not.toContain('abc123secret')
    expect(s).not.toContain('ghp_aaaaaaaa')
  })
})

describe('IPC şemaları', () => {
  it('her invoke kanalının bir şeması var', () => {
    for (const ch of INVOKE_CHANNELS) expect(invokeSchemas[ch]).toBeDefined()
  })

  it('geçersiz girdileri reddeder', () => {
    expect(invokeSchemas['projects:open'].safeParse({ id: '../../etc' }).success).toBe(false)
    expect(invokeSchemas['terminal:create'].safeParse({ shell: 'bash -c rm', projectId: null, cols: 80, rows: 24 }).success).toBe(false)
    expect(invokeSchemas['settings:update'].safeParse({ hacker: true }).success).toBe(false)
    expect(invokeSchemas['app:info'].safeParse({ x: 1 }).success).toBe(false)
    expect(invokeSchemas['chat:send'].safeParse({ sessionId: crypto.randomUUID(), content: '   ' }).success).toBe(false)
  })

  it('terminal çalışma dizinini yol olarak kabul etmez (yalnızca proje kimliği)', () => {
    const r = invokeSchemas['terminal:create'].safeParse({ shell: 'cmd', projectId: 'C:\\Windows', cols: 80, rows: 24 })
    expect(r.success).toBe(false)
  })
})
