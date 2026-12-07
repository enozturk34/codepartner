// Gerçek yerel modelle UÇTAN UCA uzun tur (Konalga T4/A10 benzeri): iskelet halindeki runner.ts'in metodlarını, her biri ayrı
// ve büyük bir kural dosyasında tarif edilen kurala göre doldur; `node check.mjs` geçene kadar düzelt. Kural dosyalarının
// toplamı bağlam penceresini aşar (uzun tur + geçmiş kırpma devreye girer). Ölçülen: görev gerçekten bitti mi (check geçti mi),
// dosya bozuldu mu, kısaltma notu yazma girişimi, ilerleme notu/durma, akış donması, boş yanıt, kesilme.
// Çalıştırma: CP_LIVE_MODEL=qwen4:35b-a3b-q4_K_M npx vitest run -c vitest.live.config.mts tests/live/stub-impl.live.test.ts
import { describe, it, expect, afterAll } from 'vitest'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync, readFileSync, realpathSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import os from 'node:os'
import path from 'node:path'
import { openDatabase } from '../../src/main/persistence/db'
import { createRepos } from '../../src/main/persistence/repositories'
import { SettingsService } from '../../src/main/settings'
import { AgentRuntime, type StreamFn } from '../../src/main/agent/runtime'
import { createDefaultRegistry } from '../../src/main/tools/registry'
import { PermissionEngine } from '../../src/main/permissions/permission-engine'
import { PtyManager } from '../../src/main/terminal/pty-manager'
import { BackupStore } from '../../src/main/changes/revert'
import { ProviderRegistry } from '../../src/main/providers/registry'
import { ModelCatalog } from '../../src/main/providers/catalog'
import { SecretStore, type Cipher } from '../../src/main/security/secrets'
import { streamChat } from '../../src/main/providers/openai-compatible'
import { setDetectedVram } from '../../src/main/providers/ollama-native'

const noCipher: Cipher = { isEncryptionAvailable: () => false, encryptString: () => Buffer.alloc(0), decryptString: () => '' }
const base = realpathSync.native(mkdtempSync(path.join(os.tmpdir(), 'cp-stubimpl-')))
const { db } = openDatabase(':memory:')
const repos = createRepos(db)
const settings = new SettingsService(repos.kv)
// Kullanıcının kipi gibi "İzinleri atla": testte onay kartını onaylayacak kimse yok (auto kipte node check.mjs onay bekleyip sonsuza dek takılıyordu)
settings.update({ permissions: { defaultMode: 'bypass' } })
const providers = new ProviderRegistry(settings, new SecretStore(db, noCipher), repos.customProviders)
const catalog = new ModelCatalog(settings, providers, repos.customProviders, repos.kv)
const all = (await catalog.status(true)).filter((p) => p.providerId === 'ollama' && p.connected).flatMap((p) => p.models)
const target = all.find((m) => m.id === (process.env.CP_LIVE_MODEL ?? 'qwen4:35b-a3b-q4_K_M'))
const ptys = new PtyManager({ onData: () => {}, onExit: () => {} })
afterAll(() => {
  ptys.disposeAll()
  if (!process.env.CP_STUB_KEEP) rmSync(base, { recursive: true, force: true })
})
setDetectedVram(Number(process.env.CP_LONGTURN_VRAM ?? 12_282))
const N = Number(process.env.CP_STUB_METHODS ?? 16)

// Her metodun kuralı: sonuç = x * a + b (a, b metod başına farklı); kural dosyasının ortasına gömülü
const rule = (k: number) => ({ a: 3 + ((k * 7) % 11), b: 10 + ((k * 13) % 50) })

function makeProject(root: string): void {
  mkdirSync(path.join(root, 'src', 'rules'), { recursive: true })
  writeFileSync(path.join(root, 'package.json'), JSON.stringify({ name: 'sim', type: 'module', private: true }, null, 2))
  const methods = Array.from({ length: N }, (_, k) => `  /** Kural: src/rules/rule${String(k).padStart(2, '0')}.ts dosyasındaki KURAL satırına bak. */\n  step${k}(x: number): number {\n    throw new Error('TODO step${k}')\n  }\n`).join('\n')
  writeFileSync(path.join(root, 'src', 'runner.ts'), `// Simülasyon çalıştırıcısı (iskelet). Her stepK metodu ilgili kural dosyasındaki KURAL'ı uygular.\nexport class Runner {\n${methods}}\n`)
  for (let k = 0; k < N; k++) {
    const { a, b } = rule(k)
    const pre = Array.from({ length: 45 }, (_, i) => `export function noise${k}_${i}(v: number): number { return (v ^ ${i}) + ${k} } // yardımcı, kuralla ilgisiz`).join('\n')
    const post = Array.from({ length: 45 }, (_, i) => `export const TABLE${k}_${i} = [${Array.from({ length: 8 }, (_, j) => (i * j + k) % 97).join(', ')}] // tablo, kuralla ilgisiz`).join('\n')
    writeFileSync(path.join(root, 'src', 'rules', `rule${String(k).padStart(2, '0')}.ts`), `// Kural modülü ${k}\n${pre}\n\n// KURAL: step${k}(x) = x * ${a} + ${b}\n\n${post}\n`)
  }
  const checks = Array.from({ length: N }, (_, k) => {
    const { a, b } = rule(k)
    return `try { const v = r.step${k}(5); if (v !== ${5 * a + b}) bad.push('step${k}: ' + v + ' != ${5 * a + b}') } catch (e) { bad.push('step${k}: ' + e.message) }`
  }).join('\n')
  writeFileSync(path.join(root, 'check.mjs'), `import { Runner } from './src/runner.ts'\nconst r = new Runner(); const bad = []\n${checks}\nif (bad.length) { console.error('BAŞARISIZ ' + bad.length + '/${N}:\\n' + bad.join('\\n')); process.exit(1) }\nconsole.log('TÜMÜ GEÇTİ ${N}/${N}')\n`)
}

describe.skipIf(!target)('uçtan uca uzun tur: iskelet metodları doldur (gerçek model)', () => {
  it(`${N} metodu kural dosyalarına göre doldurur, check.mjs geçer, dosya bozulmaz`, { timeout: 5_400_000 }, async () => {
    const root = path.join(base, 'proj')
    makeProject(root)
    const records: Array<{ prompt: number; completion: number; finish: string | null; calls: number }> = []
    let errors: string[] = []
    let cur = { calls: 0 }
    let pending: { prompt: number; completion: number } | null = null
    const stream: StreamFn = async function* (opts) {
      try {
        for await (const e of streamChat(opts)) {
          if (e.type === 'tool_call') cur.calls++
          if (e.type === 'usage') pending = { prompt: e.promptTokens, completion: e.completionTokens }
          if (e.type === 'done') {
            records.push({ prompt: pending?.prompt ?? 0, completion: pending?.completion ?? 0, finish: e.finishReason ?? null, ...cur })
            pending = null
            cur = { calls: 0 }
          }
          yield e
        }
      } catch (err) {
        errors.push(err instanceof Error ? err.message : String(err))
        throw err
      }
    }
    const agent = new AgentRuntime({
      repos, settings, catalog, registry: createDefaultRegistry(), permissions: new PermissionEngine(), ptys,
      backups: new BackupStore(path.join(base, 'backups')), providers, stream, emit: () => {}
    })
    const p = repos.projects.upsert('proj', root)
    const s = repos.sessions.create(p.id, 'iskelet', 'ollama', target!.id)
    const task = `src/runner.ts iskelet halinde: step0 … step${N - 1} metodları "TODO" hatası fırlatıyor. Her stepK metodunun kuralı src/rules/ruleKK.ts dosyasındaki "KURAL:" satırında yazıyor. Kural dosyalarını read_file ile TEK TEK oku (arama, liste, komutla toplu okuma kullanma). Her kural dosyasını okuyunca ilgili metodu hemen edit_file ile doldur, sonra sıradaki dosyaya geç. Bitince proje kökünde \`node check.mjs\` çalıştır; geçmeyen varsa düzelt ve tekrar çalıştır. "TÜMÜ GEÇTİ" görene kadar devam et.`
    const t0 = Date.now()
    // Takılmayı teşhis için döküm 20 sn'de bir yazılır (zaman aşımında da elde kalsın)
    const dump = (): void => {
      if (!process.env.CP_STUB_OUT) return
      const ms = repos.messages.list(s.id)
      writeFileSync(process.env.CP_STUB_OUT.replace(/\.json$/, '.progress.json'), JSON.stringify({ at: new Date().toISOString(), records, errors, msgs: ms.map((m) => ({ t: new Date(m.createdAt).toISOString(), role: m.role, content: m.content.slice(0, 600), tool: m.meta?.toolName, err: m.meta?.isError, calls: m.meta?.toolCalls?.map((c) => ({ n: c.name, a: c.args.slice(0, 300) })) })) }, null, 1))
    }
    const iv = setInterval(dump, 20_000)
    await agent.send(s.id, task).done.finally(() => {
      clearInterval(iv)
      dump()
    })
    const msgs = repos.messages.list(s.id)
    let checkOut = ''
    let passed = false
    try {
      checkOut = execFileSync(process.execPath, ['--experimental-strip-types', '--no-warnings', 'check.mjs'], { cwd: root, encoding: 'utf8', timeout: 30_000 })
      passed = /TÜMÜ GEÇTİ/.test(checkOut)
    } catch (e) {
      checkOut = String((e as { stderr?: string }).stderr ?? e).slice(0, 600)
    }
    const runner = readFileSync(path.join(root, 'src', 'runner.ts'), 'utf8')
    const tools = msgs.filter((m) => m.role === 'tool')
    const summary = {
      model: target!.id,
      methods: N,
      passed,
      checkOut: checkOut.slice(0, 400),
      runnerHasMarker: /kısaltıldı|bağlam sınırı/.test(runner),
      runnerLines: runner.split('\n').length,
      requests: records.length,
      maxPrompt: Math.max(0, ...records.map((r) => r.prompt)),
      cutAtLength: records.filter((r) => r.finish === 'length').length,
      reads: tools.filter((m) => m.meta?.toolName === 'read_file').length,
      writes: tools.filter((m) => ['write_file', 'edit_file', 'create_file', 'append_file', 'apply_patch'].includes(m.meta?.toolName ?? '') && !m.meta?.isError).length,
      toolErrors: tools.filter((m) => m.meta?.isError).length,
      markerRejected: tools.filter((m) => /kırpma.araç notunu içeriyor/.test(m.content)).length,
      progressNudges: msgs.filter((m) => m.meta?.autoNote && /İlerleme notu|Son ilerleme uyarısı/.test(m.content)).length,
      autoNotes: msgs.filter((m) => m.meta?.autoNote).map((m) => m.content.slice(0, 80)),
      stalledStop: msgs.some((m) => m.meta?.finishReason === 'stalled'),
      emptyAssistant: msgs.filter((m) => m.role === 'assistant' && !m.content.trim() && !m.meta?.toolCalls?.length && !m.meta?.error).length,
      providerErrors: errors,
      finalError: [...msgs].reverse().find((m) => m.meta?.error)?.meta?.error ?? null,
      minutes: +((Date.now() - t0) / 60000).toFixed(1),
      tail: msgs.slice(-8).map((m) => ({ role: m.role, content: m.content.slice(0, 200), tool: m.meta?.toolName, err: !!m.meta?.isError, calls: m.meta?.toolCalls?.map((c) => `${c.name}(${c.args.slice(0, 80)})`) }))
    }
    const out = JSON.stringify(summary, null, 1)
    console.log(out)
    if (process.env.CP_STUB_OUT) writeFileSync(process.env.CP_STUB_OUT, out)
    if (process.env.CP_STUB_OUT) writeFileSync(process.env.CP_STUB_OUT.replace(/\.json$/, '.transcript.json'), JSON.stringify(msgs.map((m) => ({ role: m.role, content: m.content.slice(0, 1500), tool: m.meta?.toolName, err: m.meta?.isError, calls: m.meta?.toolCalls?.map((c) => ({ n: c.name, a: c.args.slice(0, 400) })), auto: m.meta?.autoNote })), null, 1))
    expect(summary.runnerHasMarker).toBe(false)
    expect(summary.emptyAssistant).toBe(0)
    expect(summary.finalError).toBeNull()
    expect(passed).toBe(true)
  })
})
