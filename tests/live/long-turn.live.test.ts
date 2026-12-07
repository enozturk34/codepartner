// Gerçek yerel modelle UZUN TEK TUR: model tek turda onlarca dosyayı tek tek okur; toplam içerik bağlam penceresini aşar.
// Ölçülen: her isteğin gerçek istem token'ı (sağlayıcının bildirdiği), pencere sonunda kesilme ve boş yanıt.
// Çalıştırma: CP_LIVE_MODEL=qwen4:35b-a3b-q4_K_M npx vitest run -c vitest.live.config.mts tests/live/long-turn.live.test.ts
import { describe, it, expect, afterAll } from 'vitest'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync, realpathSync } from 'node:fs'
// CP_LONGTURN_OUT: ölçüm özeti bu JSON dosyasına da yazılır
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
const base = realpathSync.native(mkdtempSync(path.join(os.tmpdir(), 'cp-longturn-')))
const { db } = openDatabase(':memory:')
const repos = createRepos(db)
const settings = new SettingsService(repos.kv)
settings.update({ permissions: { defaultMode: 'auto' } })
const providers = new ProviderRegistry(settings, new SecretStore(db, noCipher), repos.customProviders)
const catalog = new ModelCatalog(settings, providers, repos.customProviders, repos.kv)
const all = (await catalog.status(true)).filter((p) => p.providerId === 'ollama' && p.connected).flatMap((p) => p.models)
const target = all.find((m) => m.id === (process.env.CP_LIVE_MODEL ?? 'qwen4:35b-a3b-q4_K_M'))
const ptys = new PtyManager({ onData: () => {}, onExit: () => {} })
afterAll(() => {
  ptys.disposeAll()
  rmSync(base, { recursive: true, force: true })
})

// Uygulamadaki gibi 12 GB kart: otomatik pencere 32K olur (aksi halde testte 16K seçilir)
setDetectedVram(Number(process.env.CP_LONGTURN_VRAM ?? 12_282))
const FILES = Number(process.env.CP_LONGTURN_FILES ?? 40)

describe.skipIf(!target)('uzun tek tur (gerçek model)', () => {
  it(`${FILES} dosyayı tek turda okur; istem pencereyi doldurmaz, yanıt boş kesilmez`, { timeout: 3_600_000 }, async () => {
    const root = path.join(base, 'proj')
    mkdirSync(path.join(root, 'src'), { recursive: true })
    let sum = 0
    for (let i = 0; i < FILES; i++) {
      const magic = 100 + ((i * 37) % 900)
      sum += magic
      const filler = Array.from({ length: 60 }, (_, k) => `export function helper${i}_${k}(x: number): number { return x * ${k} + ${i} }`).join('\n')
      writeFileSync(path.join(root, 'src', `mod${String(i).padStart(2, '0')}.ts`), `// Modül ${i}\nexport const MAGIC = ${magic}\n${filler}\n`)
    }
    writeFileSync(path.join(root, 'README.md'), '# uzun tur testi\n')
    const records: Array<{ prompt: number; completion: number; finish: string | null; text: number; reasoning: number; calls: number }> = []
    let cur = { text: 0, reasoning: 0, calls: 0 }
    let pending: { prompt: number; completion: number } | null = null
    const stream: StreamFn = async function* (opts) {
      for await (const e of streamChat(opts)) {
        if (e.type === 'text') cur.text += e.delta.length
        if (e.type === 'reasoning') cur.reasoning += e.delta.length
        if (e.type === 'tool_call') cur.calls++
        if (e.type === 'usage') pending = { prompt: e.promptTokens, completion: e.completionTokens }
        if (e.type === 'done') {
          records.push({ prompt: pending?.prompt ?? 0, completion: pending?.completion ?? 0, finish: e.finishReason ?? null, ...cur })
          pending = null
          cur = { text: 0, reasoning: 0, calls: 0 }
        }
        yield e
      }
    }
    const agent = new AgentRuntime({
      repos, settings, catalog, registry: createDefaultRegistry(), permissions: new PermissionEngine(), ptys,
      backups: new BackupStore(path.join(base, 'backups')), providers, stream, emit: () => {}
    })
    const p = repos.projects.upsert('proj', root)
    const s = repos.sessions.create(p.id, 'uzun tur', 'ollama', target!.id)
    const task = `src/ klasöründe mod00.ts ile mod${String(FILES - 1).padStart(2, '0')}.ts arasında ${FILES} dosya var. Her dosyayı read_file aracıyla TEK TEK oku (arama, liste ya da toplu okuma kullanma). Her dosyadaki MAGIC değerini okudukça kısa bir notla yaz (ör. "mod03: 211"). Hepsini okuyunca MAGIC değerlerinin toplamını "TOPLAM: <sayı>" biçiminde yaz.`
    const t0 = Date.now()
    await agent.send(s.id, task).done
    const msgs = repos.messages.list(s.id)
    const reads = msgs.filter((m) => m.role === 'tool' && m.meta?.toolName === 'read_file').length
    const final = [...msgs].reverse().find((m) => m.role === 'assistant')?.content ?? ''
    const empties = msgs.filter((m) => m.role === 'assistant' && !m.content.trim() && !m.meta?.toolCalls?.length).length
    const window = 32_768
    const maxPrompt = Math.max(...records.map((r) => r.prompt))
    const cut = records.filter((r) => r.finish === 'length').length
    const reported = final.match(/TOPLAM:\s*([\d.,]+)/)?.[1]?.replace(/[.,]/g, '')
    const summary = JSON.stringify({ model: target!.id, files: FILES, reads, requests: records.length, maxPrompt, cutAtLength: cut, emptyAssistant: empties, expectedSum: sum, reportedSum: reported ?? null, minutes: +((Date.now() - t0) / 60000).toFixed(1), records, tail: msgs.slice(-6).map((m) => ({ role: m.role, content: m.content.slice(0, 160), calls: m.meta?.toolCalls?.length ?? 0, auto: !!m.meta?.autoNote })) })
    console.log(summary)
    if (process.env.CP_LONGTURN_OUT) writeFileSync(process.env.CP_LONGTURN_OUT, summary)
    expect(reads).toBeGreaterThanOrEqual(FILES * 0.8) // model görevi gerçekten uzun tur olarak yaptı
    expect(maxPrompt).toBeLessThan(window - 2000) // istem pencereyi doldurmadı
    expect(empties).toBe(0) // boş yanıt kaydedilmedi
    expect(final.trim().length).toBeGreaterThan(0)
  })
})
