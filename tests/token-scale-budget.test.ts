// Gerçek istem token'ı tahmini aşınca bağlam bütçesi küçülür (qwen4:35b-a3b: tahmin ~%35 eksikti, 32K pencere tamamen
// doluyor, yanıta yer kalmıyordu → boş yanıt / çıktı sınırında kesilme). Gerçek AgentRuntime + SQLite, betiklenmiş model.
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, readFileSync, realpathSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { openDatabase } from '../src/main/persistence/db'
import { createRepos } from '../src/main/persistence/repositories'
import { SettingsService } from '../src/main/settings'
import { SecretStore, type Cipher } from '../src/main/security/secrets'
import { ProviderRegistry } from '../src/main/providers/registry'
import { AgentRuntime, type StreamFn } from '../src/main/agent/runtime'
import { createDefaultRegistry } from '../src/main/tools/registry'
import { PermissionEngine } from '../src/main/permissions/permission-engine'
import { PtyManager } from '../src/main/terminal/pty-manager'
import { BackupStore } from '../src/main/changes/revert'
import type { ModelCatalog } from '../src/main/providers/catalog'
import type { ModelInfo, ProviderStatus } from '../src/shared/types'
import { estimateTextTokens } from '../src/shared/token-estimate'
import { mt } from '../src/main/agent/orchestrator/i18n'

const cipher: Cipher = { isEncryptionAvailable: () => true, encryptString: (s) => Buffer.from(s).reverse(), decryptString: (b) => Buffer.from(b).reverse().toString() }

let base: string
let ptys: PtyManager
beforeEach(() => {
  base = realpathSync.native(mkdtempSync(path.join(os.tmpdir(), 'cp-tscale-')))
  ptys = new PtyManager({ onData: () => {}, onExit: () => {} })
})
afterEach(() => {
  ptys.disposeAll()
  rmSync(base, { recursive: true, force: true })
})

function setup(modelId: string, factor: number, script?: (call: number) => Array<Record<string, unknown>>) {
  const model: ModelInfo = { providerId: 'ollama', id: modelId, displayName: modelId, capabilities: { text: true, tools: 'yes', streaming: 'yes', vision: 'no', reasoning: 'no', contextLength: 8192 } }
  const root = path.join(base, 'proj')
  mkdirSync(root, { recursive: true })
  writeFileSync(path.join(root, 'README.md'), '# demo\n')
  const { db } = openDatabase(':memory:')
  const repos = createRepos(db)
  const settings = new SettingsService(repos.kv)
  settings.update({ permissions: { defaultMode: 'auto' }, agent: { toolsEnabled: false, localContext: 8192, autoCompactRatio: 0 } })
  const sentTokens: number[] = []
  const efforts: Array<string | undefined> = []
  const stream: StreamFn = async function* (opts) {
    const est = opts.messages.reduce((a, m) => a + estimateTextTokens(typeof m.content === 'string' ? m.content : JSON.stringify(m.content ?? '')), 0)
    sentTokens.push(est)
    efforts.push((opts.extraBody as { reasoning_effort?: string } | undefined)?.reasoning_effort)
    if (script) {
      for (const e of script(sentTokens.length)) {
        if (e.type === 'throw') throw new Error(String(e.message))
        yield e as never
      }
      return
    }
    yield { type: 'text', delta: 'tamam' }
    // Sağlayıcı gerçek istem token'ını tahminin `factor` katı bildirir
    yield { type: 'usage', promptTokens: Math.round(est * factor), completionTokens: 2 }
    yield { type: 'done', finishReason: 'stop' }
  }
  const statuses: ProviderStatus[] = [{ providerId: 'ollama', kind: 'ollama', name: 'Ollama', locality: 'local', enabled: true, baseUrl: 'http://localhost:11434', connected: true, models: [model], checkedAt: Date.now() }]
  const catalog = { find: async () => model, status: async () => statuses, openRouterCatalog: async () => [] } as unknown as ModelCatalog
  const agent = new AgentRuntime({
    repos, settings, catalog, registry: createDefaultRegistry(), permissions: new PermissionEngine(), ptys,
    backups: new BackupStore(path.join(base, 'b')), providers: new ProviderRegistry(settings, new SecretStore(db, cipher), repos.customProviders), stream, emit: () => {}
  })
  const p = repos.projects.upsert('proj', root)
  const s = repos.sessions.create(p.id, 'Sohbet', 'ollama', modelId)
  // Pencereyi aşan uzun geçmiş: bütçe ne kadar geçmişin gönderileceğini belirler
  const filler = 'Bu bir önceki konuşma satırıdır; dosya yapısı, testler ve hata ayıklama ayrıntıları içerir. '.repeat(8)
  for (let i = 0; i < 80; i++) repos.messages.add(s.id, i % 2 ? 'assistant' : 'user', `${i}: ${filler}`)
  const run = async (task: string) => { await agent.send(s.id, task).done }
  const messages = () => repos.messages.list(s.id)
  return { sentTokens, run, messages, efforts }
}

describe('gerçek istem token oranına göre bağlam bütçesi', () => {
  it('gerçek token tahminin 1,6 katıysa sonraki istekte geçmiş o oranda kısalır', async () => {
    const e = setup('qwen4:35b-a3b-q4_K_M', 1.6)
    await e.run('ilk görev')
    await e.run('ikinci görev')
    const [first = 0, second = 0] = e.sentTokens
    expect(first).toBeGreaterThan(4000) // ilk istek: tahmine göre ~%75 pencere
    // 2. istek: gerçek token (tahmin × 1,6) pencerenin %75'ini aşmamalı
    expect(second * 1.6).toBeLessThanOrEqual(8192 * 0.75 + 200)
    expect(second).toBeLessThan(first * 0.7)
  })

  it('gerçek token tahminle uyumluysa bütçe değişmez', async () => {
    const e = setup('gemma4:12b-scale-test', 1.0)
    await e.run('ilk görev')
    await e.run('ikinci görev')
    const [first = 0, second = 0] = e.sentTokens
    expect(Math.abs(second - first)).toBeLessThan(first * 0.1)
  })

  it('yerel model yalnızca düşünüp pencere sonunda kesilirse: boş yanıt kaydedilmez, yanıt payı büyütülüp yeniden denenir', async () => {
    const e = setup('qwen4:35b-a3b-q4_K_M', 1.0, (call) =>
      call === 1
        ? [{ type: 'reasoning', delta: 'uzun uzun düşünüyorum…' }, { type: 'usage', promptTokens: 6000, completionTokens: 2192 }, { type: 'done', finishReason: 'length' }]
        : [{ type: 'text', delta: 'Görev tamam.' }, { type: 'usage', promptTokens: 4000, completionTokens: 5 }, { type: 'done', finishReason: 'stop' }]
    )
    await e.run('görevi yap')
    const [first = 0, second = 0] = e.sentTokens
    expect(e.sentTokens.length).toBe(2)
    expect(second).toBeLessThan(first * 0.85) // yanıta daha çok yer bırakıldı
    const assistants = e.messages().filter((m) => m.role === 'assistant')
    expect(assistants.at(-1)?.content).toBe('Görev tamam.')
    expect(assistants.some((m) => !m.content.trim() && !m.meta?.toolCalls?.length)).toBe(false) // boş yanıt yok
    expect(e.messages().some((m) => m.meta?.autoNote)).toBe(false) // "parçalara böl" notu eklenmedi
  })

  it('pencere sonunda üst üste kesilme sınırlıdır (sonsuz döngü yok)', async () => {
    const e = setup('qwen4:35b-a3b-q4_K_M', 1.0, () => [{ type: 'reasoning', delta: 'düşünce' }, { type: 'done', finishReason: 'length' }])
    await e.run('görevi yap')
    expect(e.sentTokens.length).toBeLessThanOrEqual(1 + 3 + 3) // 3 yeniden deneme + mevcut en fazla 2 yönlendirme + son
  })

  it('model boş yanıt dönerse (stop, metin/araç yok) boş yanıt kaydedilmez, adım yeniden denenir', async () => {
    const e = setup('qwen4:35b-a3b-q4_K_M', 1.0, (call) =>
      call === 1
        ? [{ type: 'reasoning', delta: 'düşündüm' }, { type: 'usage', promptTokens: 4000, completionTokens: 30 }, { type: 'done', finishReason: 'stop' }]
        : [{ type: 'text', delta: 'Bitti.' }, { type: 'done', finishReason: 'stop' }]
    )
    await e.run('görevi yap')
    expect(e.sentTokens.length).toBe(2)
    const all = e.messages()
    const start = all.findIndex((m) => m.role === 'user' && m.content === 'görevi yap')
    expect(all.slice(start).filter((m) => m.role === 'assistant').map((m) => m.content)).toEqual(['Bitti.'])
  })

  it('sürekli boş yanıtta yeniden deneme sınırlıdır; ikinci denemede modele devam notu gider', async () => {
    const e = setup('qwen4:35b-a3b-q4_K_M', 1.0, () => [{ type: 'done', finishReason: 'stop' }])
    await e.run('görevi yap')
    expect(e.sentTokens.length).toBe(3) // ilk + 2 yeniden deneme
    expect(e.messages().filter((m) => m.meta?.autoNote).length).toBe(1)
  })

  it('düşünme döngüsünde görev durmaz: adım düşük düşünme eforuyla yeniden denenir, başarıdan sonra efor geri döner', async () => {
    const e = setup('qwen4:35b-a3b-q4_K_M', 1.0, (call) =>
      call === 1
        ? [{ type: 'reasoning', delta: '228, 230, 231…' }, { type: 'throw', message: mt('mm5.prov.thinkLoop') }]
        : call === 2
          ? [{ type: 'tool_call', id: 'c1', name: 'list_files', args: '{}' }, { type: 'done', finishReason: 'tool_calls' }]
          : [{ type: 'text', delta: 'Bitti.' }, { type: 'done', finishReason: 'stop' }]
    )
    await e.run('görevi yap')
    expect(e.efforts).toEqual([undefined, 'low', undefined])
    const all = e.messages()
    const start = all.findIndex((m) => m.role === 'user' && m.content === 'görevi yap')
    expect(all.slice(start).filter((m) => m.role === 'assistant').at(-1)?.content).toBe('Bitti.')
  })

  it('aynı dosyayı yazmadan tekrar tekrar okuyan ajan: 3 ilerleme notu, sonra açık mesajla durur (saatlerce dönmez)', async () => {
    const e = setup('qwen4:35b-a3b-q4_K_M', 1.0, (call) => [{ type: 'tool_call', id: `r${call}`, name: 'read_file', args: '{"path":"README.md"}' }, { type: 'done', finishReason: 'tool_calls' }])
    await e.run('runner.ts metodlarını yaz')
    expect(e.sentTokens.length).toBeLessThanOrEqual(40)
    const all = e.messages()
    expect(all.filter((m) => m.meta?.autoNote && /İlerleme notu|Son ilerleme uyarısı/.test(m.content)).length).toBe(3)
    const last = all.at(-1)!
    expect(last.role).toBe('assistant')
    expect(last.content).toMatch(/Görev durduruldu/)
    expect(last.meta?.finishReason).toBe('stalled')
  })

  it('yerel akış donarsa (180 sn veri yok) görev durmaz, adım yeniden denenir; sürekli donmada deneme sınırlıdır', async () => {
    const e = setup('qwen4:35b-a3b-q4_K_M', 1.0, (call) =>
      call === 1 ? [{ type: 'throw', message: 'Ollama akışı 180 sn boyunca veri göndermedi' }] : [{ type: 'text', delta: 'Bitti.' }, { type: 'done', finishReason: 'stop' }]
    )
    await e.run('görevi yap')
    expect(e.sentTokens.length).toBe(2)
    expect(e.messages().at(-1)?.content).toBe('Bitti.')
    const f = setup('qwen4:35b-a3b-q4_K_M', 1.0, () => [{ type: 'throw', message: 'Ollama akışı 180 sn boyunca veri göndermedi' }])
    await f.run('görevi yap')
    expect(f.sentTokens.length).toBe(3) // ilk + 2 yeniden deneme, sonra hata
  })

  it('model kırpılmış çıktıdaki kısaltma notunu dosyaya yazmaya kalkarsa yazma reddedilir, dosya bozulmaz', async () => {
    const bad = 'export const a = 1\n… (araç çıktısı bağlam sınırı nedeniyle kısaltıldı)\n'
    const e = setup('qwen4:35b-a3b-q4_K_M', 1.0, (call) =>
      call === 1
        ? [{ type: 'tool_call', id: 'w1', name: 'write_file', args: JSON.stringify({ path: 'README.md', content: bad }) }, { type: 'done', finishReason: 'tool_calls' }]
        : [{ type: 'text', delta: 'Tamam.' }, { type: 'done', finishReason: 'stop' }]
    )
    await e.run('dosyayı yaz')
    const tool = e.messages().find((m) => m.role === 'tool' && m.meta?.toolName === 'write_file')
    expect(tool?.meta?.isError).toBe(true)
    expect(tool?.content).toMatch(/kırpma.araç notunu içeriyor/)
    expect(readFileSync(path.join(base, 'proj', 'README.md'), 'utf8')).toBe('# demo\n')
  })

  it('düşünme pencereyi doldurursa yeniden denemede efor da düşer', async () => {
    const e = setup('qwen4:35b-a3b-q4_K_M', 1.0, (call) =>
      call === 1
        ? [{ type: 'reasoning', delta: 'x'.repeat(5000) }, { type: 'done', finishReason: 'length' }]
        : [{ type: 'text', delta: 'Tamam.' }, { type: 'done', finishReason: 'stop' }]
    )
    await e.run('görevi yap')
    expect(e.efforts).toEqual([undefined, 'low'])
  })
})
