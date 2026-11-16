// Aşama 10.8: Yaratıcı Yetenek Kaydı (Creative Capability Registry) — birim ve entegrasyon testleri.
// MOCK: skill kütüphaneleri geçici bir "ev dizininde" sahte dosyalarla kurulur; oluşturucu betikleri gerçek Node süreçleri
// olarak ÇALIŞIR (dosya yazar, hata verir, uzun sürer) ama gerçek tarayıcı/GPU kullanmaz. Gerçek kütüphanelerle
// çalıştırma tests/live/creative.live.test.ts'tedir.
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { z } from 'zod'
import { mgStylesAdapter, lemoOpuscarAdapter, cleanStaleStaging, STALE_STAGING_MS } from '../src/main/creative/adapters/code-film'
import { compositionAdapter, zImageAdapter } from '../src/main/creative/adapters/local-media'
import { CreativeError, runProcess, type CreativeAdapter, type Discovery } from '../src/main/creative/adapter'
import { CreativeRegistry } from '../src/main/creative/registry'
import { discoveredCapabilities } from '../src/main/creative/discovered'
import { routeCreative, freeEligible } from '../src/main/creative/select'
import { readLicense } from '../src/main/creative/env'
import { creativeRun, setCreativeRegistry } from '../src/main/creative/tools'
import { PermissionEngine } from '../src/main/permissions/permission-engine'
import { capabilityStatus } from '../src/main/agent/orchestrator/capabilities'
import { heuristicAnalysis, matchCategories } from '../src/main/agent/orchestrator/classify'
import { FreeModeBlockedError, FreeModeGuard } from '../src/main/modes/free-guard'
import { DEFAULT_SETTINGS } from '../src/main/settings'
import type { CreativeCapability, CreativeSettings } from '../src/shared/creative-types'
import { openDatabase } from '../src/main/persistence/db'
import { createRepos } from '../src/main/persistence/repositories'
import { SettingsService } from '../src/main/settings'
import { SecretStore, type Cipher } from '../src/main/security/secrets'
import { ProviderRegistry } from '../src/main/providers/registry'
import { AgentRuntime, type StreamFn } from '../src/main/agent/runtime'
import { createDefaultRegistry } from '../src/main/tools/registry'
import { PtyManager } from '../src/main/terminal/pty-manager'
import { BackupStore } from '../src/main/changes/revert'
import type { ModelCatalog } from '../src/main/providers/catalog'
import type { ProviderChatEvent } from '../src/main/providers/openai-compatible'
import type { ModelInfo, ProviderStatus } from '../src/shared/types'

let home: string
const saved: Record<string, string | undefined> = {}
const ENV = ['CP_CREATIVE_HOME', 'MG_CHROME', 'PLAYWRIGHT_CHROME', 'CP_MG_STYLES_DIR', 'CP_LEMO_DIR']

beforeEach(() => {
  for (const k of ENV) saved[k] = process.env[k]
  home = realpathSync.native(mkdtempSync(path.join(os.tmpdir(), 'cp-creative-')))
  process.env.CP_CREATIVE_HOME = home
  delete process.env.CP_MG_STYLES_DIR
  delete process.env.CP_LEMO_DIR
  const chrome = path.join(home, 'fake-chrome.exe')
  writeFileSync(chrome, '')
  process.env.MG_CHROME = chrome
  process.env.PLAYWRIGHT_CHROME = chrome
})
afterEach(() => {
  for (const k of ENV) {
    if (saved[k] === undefined) delete process.env[k]
    else process.env[k] = saved[k]
  }
  setCreativeRegistry(null)
  rmSync(home, { recursive: true, force: true })
})

const MIT = 'MIT License\n\nCopyright (c) 2026 Test\n\nPermission is hereby granted, free of charge, to any person obtaining a copy\n'

// Sahte mg-styles oluşturucusu: argümanları kaydeder, kare/video dosyası yazar; index.html "FAIL" içeriyorsa hata verir
const FAKE_MG_RENDER = `import fs from 'node:fs'; import path from 'node:path';
const a = process.argv.slice(2); const dir = path.resolve(a[0]);
fs.writeFileSync(path.join(process.cwd(), 'last-args.json'), JSON.stringify({ args: a, cwd: process.cwd(), dirExists: fs.existsSync(path.join(dir, 'index.html')) }));
if (fs.readFileSync(path.join(dir, 'index.html'), 'utf8').includes('FAIL')) { console.error('[page error] boom: kasıtlı hata'); process.exit(3) }
if (fs.readFileSync(path.join(dir, 'index.html'), 'utf8').includes('SLOW')) { setTimeout(() => {}, 60000); }
else {
const out = path.join(dir, 'out'); fs.mkdirSync(path.join(out, 'stills'), { recursive: true });
const i = a.indexOf('--stills');
if (i >= 0) for (const t of a[i + 1].split(',')) fs.writeFileSync(path.join(out, 'stills', 'frame_' + t + '.png'), Buffer.from('\\x89PNG-sahte'));
else fs.writeFileSync(path.join(out, 'video.mp4'), Buffer.alloc(4096));
console.log('done');
}
`

// Sahte lemo still.mjs: --out klasörüne t_<t>.jpg yazar
const FAKE_LEMO_STILL = `import fs from 'node:fs'; import path from 'node:path';
const a = process.argv.slice(2); const o = a.indexOf('--out'); const out = a[o + 1];
fs.mkdirSync(out, { recursive: true });
for (const t of a.slice(1, o)) fs.writeFileSync(path.join(out, 't_' + t + '.jpg'), Buffer.from('jpg'));
fs.writeFileSync(path.join(process.cwd(), 'last-args.json'), JSON.stringify(a));
`

function fakeMg(): string {
  const lib = path.join(home, 'mg-styles-15')
  mkdirSync(path.join(lib, 'harness'), { recursive: true })
  mkdirSync(path.join(lib, 'prompts'), { recursive: true })
  mkdirSync(path.join(lib, 'node_modules', 'puppeteer-core'), { recursive: true })
  writeFileSync(path.join(lib, 'node_modules', 'puppeteer-core', 'package.json'), '{}')
  writeFileSync(path.join(lib, 'harness', 'render.mjs'), FAKE_MG_RENDER)
  writeFileSync(path.join(lib, 'prompts', '01-flat-vector.md'), '# Flat Vector\n\n```text\nprompt\n```\n')
  writeFileSync(path.join(lib, 'prompts', '09-bauhaus.md'), '# Bauhaus\n')
  writeFileSync(path.join(lib, 'LICENSE'), MIT)
  return lib
}

function fakeLemo(): string {
  const lib = path.join(home, 'lemo-opuscar')
  mkdirSync(path.join(lib, 'core', 'render'), { recursive: true })
  mkdirSync(path.join(lib, 'styles', 'dark-keynote'), { recursive: true })
  mkdirSync(path.join(lib, 'styles', '_template'), { recursive: true })
  mkdirSync(path.join(lib, 'node_modules', 'playwright-core'), { recursive: true })
  writeFileSync(path.join(lib, 'node_modules', 'playwright-core', 'package.json'), '{}')
  writeFileSync(path.join(lib, 'core', 'render', 'still.mjs'), FAKE_LEMO_STILL)
  writeFileSync(path.join(lib, 'core', 'render', 'video.mjs'), FAKE_LEMO_STILL)
  writeFileSync(path.join(lib, 'styles', 'dark-keynote', 'STYLE.md'), '# Dark Keynote\nsahne kuralları\n')
  writeFileSync(path.join(lib, 'styles', '_template', 'STYLE.md'), '# Şablon\n')
  writeFileSync(path.join(lib, 'LICENSE'), MIT)
  return lib
}

function project(): string {
  const root = path.join(home, 'proj')
  mkdirSync(path.join(root, 'film'), { recursive: true })
  writeFileSync(path.join(root, 'film', 'index.html'), '<html>ok</html>')
  return root
}

const settingsOf = (s: Partial<CreativeSettings> = {}): (() => CreativeSettings) => () => ({ disabled: [], manual: {}, ...s })
const ctxOf = (root: string, signal = new AbortController().signal, progress: string[] = []) => ({ projectRoot: root, signal, progress: (l: string) => progress.push(l) })

/** Sahte adaptör: davranış parametreleriyle (başarılı / hata / ücretli / GPU) */
function fakeAdapter(o: { id: string; cost?: 'free' | 'paid' | 'unknown'; exec?: 'local' | 'cloud' | 'hybrid'; gpu?: boolean; fail?: string; discoverThrows?: boolean; tasks?: CreativeCapability['tasks']; quality?: number; vram?: number }): CreativeAdapter & { runs: number } {
  const schema = z.object({ text: z.string().min(1) }).strict()
  const a = {
    runs: 0,
    info: {
      id: o.id,
      name: `Sahte ${o.id}`,
      description: 'test',
      category: 'design_styling' as const,
      categories: ['design_styling' as const],
      tasks: o.tasks ?? ['design_styling', 'ad_creative'],
      models: ['sahte'],
      execMode: o.exec ?? 'local',
      cost: o.cost ?? 'free',
      internet: false,
      resources: { gpu: !!o.gpu, vramMB: o.vram ?? (o.gpu ? 600 : 0), basis: 'test', typicalSec: 10 },
      quality: Object.fromEntries((o.tasks ?? ['design_styling', 'ad_creative']).map((t) => [t, o.quality ?? 0.7]))
    },
    schema,
    inputHelp: '{ text }',
    discover(): Discovery {
      if (o.discoverThrows) throw new Error('keşif patladı')
      return { location: null, license: { id: 'MIT', commercial: 'allowed', note: '', source: null }, dependencies: [], styles: [] }
    },
    risk: () => ({ kind: 'none' as const, scope: 'project' as const }),
    async run(input: { text: string }) {
      a.runs++
      if (o.fail) throw new Error(o.fail)
      return { output: `ok ${input.text}`, outputs: [], costUsd: 0 }
    }
  }
  return a as unknown as CreativeAdapter & { runs: number }
}

// ============================================================================================
describe('1) Keşif ve envanter (mock dosya sistemi)', () => {
  it('lisans dosyası okunur: MIT, Apache-2.0, tanınmayan, yok', () => {
    const d = path.join(home, 'l')
    mkdirSync(d)
    expect(readLicense(null).commercial).toBe('unknown')
    expect(readLicense(d)).toMatchObject({ id: 'bilinmiyor', source: null })
    writeFileSync(path.join(d, 'LICENSE'), MIT)
    expect(readLicense(d)).toMatchObject({ id: 'MIT', commercial: 'allowed' })
    writeFileSync(path.join(d, 'LICENSE'), '                                 Apache License\n                           Version 2.0, January 2004\n')
    expect(readLicense(d)).toMatchObject({ id: 'Apache-2.0', commercial: 'allowed' })
    writeFileSync(path.join(d, 'LICENSE'), 'Tüm hakları saklıdır.')
    expect(readLicense(d)).toMatchObject({ id: 'tanınmadı', commercial: 'unknown' })
  })

  it('mg-styles: kütüphane, oluşturucu, bağımlılıklar, stiller ve lisans bulunur', () => {
    const lib = fakeMg()
    const d = mgStylesAdapter().discover()
    expect(d.location).toBe(lib)
    expect(d.license.id).toBe('MIT')
    expect(d.styles.map((s) => s.id)).toEqual(['01-flat-vector', '09-bauhaus'])
    expect(d.styles[0]!.name).toBe('Flat Vector')
    const dd = (id: string) => d.dependencies.find((x) => x.id === id)!
    expect(dd('library').ok).toBe(true)
    expect(dd('renderer').ok).toBe(true)
    expect(dd('puppeteer').ok).toBe(true)
    expect(dd('chrome').ok).toBe(true)
    expect(dd('node').ok).toBe(true) // gerçek sistem Node'u (≥20)
    expect(dd('rubric').required).toBe(false)
  })

  it('kütüphane yoksa yetenek "bağımlılık eksik" olur ve neden yazılır (tahmin yürütülmez)', () => {
    const reg = new CreativeRegistry({ adapters: [mgStylesAdapter()], settings: settingsOf() })
    const c = reg.capability('mg-styles')
    expect(c.availability).toBe('missing_deps')
    expect(c.reason).toContain('Kütüphane klasörü')
    expect(c.license.commercial).toBe('unknown')
    expect(reg.taskStatus('motion_design').available).toBe(false)
  })

  it('lemo-opuscar: stiller (_template hariç), Playwright tarayıcısı, isteğe bağlı ses katmanı', () => {
    fakeLemo()
    const d = lemoOpuscarAdapter().discover()
    expect(d.styles).toEqual([{ id: 'dark-keynote', name: 'Dark Keynote', file: 'styles/dark-keynote/STYLE.md' }])
    const voice = d.dependencies.find((x) => x.id === 'voice')!
    expect(voice).toMatchObject({ ok: false, required: false })
    const reg = new CreativeRegistry({ adapters: [lemoOpuscarAdapter()], settings: settingsOf() })
    expect(reg.capability('lemo-opuscar').availability).toBe('available')
    expect(reg.readStyle('lemo-opuscar', 'dark-keynote')).toContain('sahne kuralları')
    expect(reg.readStyle('lemo-opuscar', '../../LICENSE')).toBeNull()
  })

  it('entegre EDİLMEYEN skill\'ler nedenleriyle listelenir (kukumavnet-video: ücretli bulut TTS + dış .env anahtarı)', () => {
    const k = path.join(home, '.claude', 'skills', 'kukumavnet-video')
    mkdirSync(path.join(k, 'engine'), { recursive: true })
    writeFileSync(path.join(k, 'SKILL.md'), '---\nname: kukumavnet-video\n---\n')
    writeFileSync(path.join(k, 'engine', 'tts.py'), "KUVIK_ENV = r'x'\nreq = 'https://openrouter.ai/api/v1/audio/speech'\n")
    mkdirSync(path.join(home, '.claude', 'skills', 'apple-design'), { recursive: true })
    writeFileSync(path.join(home, '.claude', 'skills', 'apple-design', 'SKILL.md'), 'x')
    const caps = discoveredCapabilities()
    const kk = caps.find((c) => c.id === 'kukumavnet-video')!
    expect(kk).toMatchObject({ integration: 'discovered', availability: 'not_integrated', cost: 'paid', execMode: 'hybrid', internet: true, enabled: false })
    expect(kk.reason).toContain('ücretli bulut TTS')
    expect(kk.reason).toContain('.env')
    expect(caps.find((c) => c.id === 'apple-design')!.reason).toContain('rehber')
    // SKILL.md'si olmayan (li-carousel) listelenmez
    expect(caps.find((c) => c.id === 'li-carousel')).toBeUndefined()
  })
})

// ============================================================================================
describe('2) Adapter mimarisi ve kayıt (registry)', () => {
  it('etkinleştir/devre dışı bırak; keşfi patlayan adaptör yalnızca kendini etkiler', () => {
    const ok = fakeAdapter({ id: 'a' })
    const bad = fakeAdapter({ id: 'b', discoverThrows: true })
    let s: CreativeSettings = { disabled: [], manual: {} }
    const reg = new CreativeRegistry({ adapters: [ok, bad], settings: () => s })
    expect(reg.capability('a').availability).toBe('available')
    expect(reg.capability('b').availability).toBe('missing_deps')
    expect(reg.capability('b').reason).toContain('keşif patladı')
    s = { disabled: ['a'], manual: {} }
    expect(reg.capability('a')).toMatchObject({ availability: 'disabled', enabled: false })
  })

  it('girdi doğrulama, devre dışı yetenek, desteklenmeyen görev ve bilinmeyen yetenek reddedilir; adaptör hiç çağrılmaz', async () => {
    const a = fakeAdapter({ id: 'a' })
    const reg = new CreativeRegistry({ adapters: [a], settings: settingsOf() })
    const root = project()
    await expect(reg.execute('a', { text: '' }, ctxOf(root), { task: null, sessionId: null })).rejects.toMatchObject({ code: 'invalid_input' })
    await expect(reg.execute('a', { text: 'x', fazla: 1 }, ctxOf(root), { task: null, sessionId: null })).rejects.toMatchObject({ code: 'invalid_input' })
    await expect(reg.execute('a', { text: 'x' }, ctxOf(root), { task: 'composition_analysis', sessionId: null })).rejects.toMatchObject({ code: 'invalid_input' })
    await expect(reg.execute('yok', { text: 'x' }, ctxOf(root), { task: null, sessionId: null })).rejects.toMatchObject({ code: 'not_found' })
    const off = new CreativeRegistry({ adapters: [a], settings: settingsOf({ disabled: ['a'] }) })
    await expect(off.execute('a', { text: 'x' }, ctxOf(root), { task: null, sessionId: null })).rejects.toMatchObject({ code: 'disabled' })
    expect(a.runs).toBe(0)
  })

  it('bir skill başarısız olunca diğerleri çalışmaya devam eder; hata ve istatistik kaydedilir, kalıcıdır', async () => {
    const kv = new Map<string, unknown>()
    const store = { get: <T>(k: string) => kv.get(k) as T | undefined, set: (k: string, v: unknown) => void kv.set(k, v) }
    const bad = fakeAdapter({ id: 'bad', fail: 'model çöktü' })
    const good = fakeAdapter({ id: 'good' })
    const reg = new CreativeRegistry({ adapters: [bad, good], settings: settingsOf(), kv: store })
    const root = project()
    await expect(reg.execute('bad', { text: 'x' }, ctxOf(root), { task: null, sessionId: 's1' })).rejects.toThrow(/model çöktü/)
    const r = await reg.execute('good', { text: 'y' }, ctxOf(root), { task: null, sessionId: 's1' })
    expect(r.output).toBe('ok y')
    expect(reg.capability('bad').stats).toMatchObject({ runs: 1, failures: 1, activeJobs: 0, lastError: expect.stringContaining('model çöktü') })
    expect(reg.capability('good').stats).toMatchObject({ runs: 1, failures: 0, lastError: null })
    expect(reg.status().recent.map((x) => [x.capabilityId, x.status])).toEqual([
      ['good', 'ok'],
      ['bad', 'error']
    ])
    // Kalıcılık: yeni kayıt aynı istatistikleri okur (aktif iş 0'dan başlar)
    const reg2 = new CreativeRegistry({ adapters: [bad, good], settings: settingsOf(), kv: store })
    expect(reg2.capability('bad').stats.failures).toBe(1)
  })

  it('GPU kullanan adaptör kaynak kapısından geçer, kapı sonuçla serbest bırakılır; kendi kapısı olan (selfGated) geçmez', async () => {
    const gates: Array<{ label: string; needMB: number; released?: string }> = []
    const gate = async (m: { label: string; gpu: boolean; needMB: number }) => {
      const g: { label: string; needMB: number; released?: string } = { label: m.label, needMB: m.needMB }
      gates.push(g)
      return { release: (o?: string) => void (g.released = o) }
    }
    const gpu = fakeAdapter({ id: 'gpu', gpu: true, vram: 900 })
    const gpuFail = fakeAdapter({ id: 'gpufail', gpu: true, fail: 'oom' })
    const z = zImageAdapter({ installed: () => true, enabled: () => true, measuredMB: () => 8106 })
    const reg = new CreativeRegistry({ adapters: [gpu, gpuFail, z], settings: settingsOf(), gate })
    const root = project()
    await reg.execute('gpu', { text: 'x' }, ctxOf(root), { task: null, sessionId: null })
    await expect(reg.execute('gpufail', { text: 'x' }, ctxOf(root), { task: null, sessionId: null })).rejects.toThrow()
    expect(gates).toEqual([
      { label: 'Sahte gpu', needMB: 900, released: 'ok' },
      { label: 'Sahte gpufail', needMB: 600, released: 'failed' }
    ])
    // Z-Image ComfyUI'nin kendi kapısını kullanır; ölçülen VRAM kayda yansır
    expect(reg.capability('z-image').resources).toMatchObject({ vramMB: 8106, basis: 'Kaynak yöneticisi ölçümü' })
    const png = Buffer.concat([Buffer.from([0x89]), Buffer.from('PNG'), Buffer.alloc(8)])
    const image = { settings: { width: 512, height: 512, steps: 8 }, generate: async () => ({ png, result: { width: 512, height: 512, model: 'z', steps: 8, seed: 1, elapsedSec: 0.1 } }) }
    await reg.execute('z-image', { prompt: 'kırmızı kupa', output: 'img/a.png' }, { ...ctxOf(root), image }, { task: 'image_generation', sessionId: null })
    expect(gates).toHaveLength(2)
    expect(existsSync(path.join(root, 'img', 'a.png'))).toBe(true)
  })

  it('iptal: çalışan dış süreç (ağaç) sonlandırılır, iş "iptal" kaydedilir, hata sayılmaz', async () => {
    const schema = z.object({}).strict()
    const slow: CreativeAdapter = {
      ...fakeAdapter({ id: 'slow' }),
      schema,
      async run(_i, ctx) {
        const r = await runProcess(process.execPath, ['-e', 'setTimeout(()=>{}, 60000)'], { cwd: os.tmpdir(), signal: ctx.signal, timeoutMs: 120_000 })
        if (r.cancelled) throw new CreativeError('iptal edildi', 'cancelled')
        return { output: 'bitti', outputs: [], costUsd: 0 }
      }
    } as CreativeAdapter
    const reg = new CreativeRegistry({ adapters: [slow], settings: settingsOf() })
    const ac = new AbortController()
    const t0 = Date.now()
    const p = reg.execute('slow', {}, ctxOf(project(), ac.signal), { task: null, sessionId: null })
    setTimeout(() => ac.abort(), 300)
    await expect(p).rejects.toMatchObject({ code: 'cancelled' })
    expect(Date.now() - t0).toBeLessThan(15_000)
    expect(reg.capability('slow').stats).toMatchObject({ failures: 0, activeJobs: 0 })
    expect(reg.status().recent[0]!.status).toBe('cancelled')
  })

  it('kayıttan iptal (cancel(runId)) çalışan işi durdurur', async () => {
    const slow = { ...fakeAdapter({ id: 'slow2' }), schema: z.object({}).strict(), run: (_i: unknown, ctx: { signal: AbortSignal }) => new Promise((_r, rej) => ctx.signal.addEventListener('abort', () => rej(new CreativeError('iptal', 'cancelled')))) } as unknown as CreativeAdapter
    const reg = new CreativeRegistry({ adapters: [slow], settings: settingsOf() })
    const p = reg.execute('slow2', {}, ctxOf(project()), { task: null, sessionId: null })
    await new Promise((r) => setTimeout(r, 20))
    const run = reg.status().recent[0]!
    expect(run.status).toBe('running')
    expect(reg.capability('slow2').stats.activeJobs).toBe(1)
    expect(reg.cancel(run.id)).toBe(true)
    await expect(p).rejects.toMatchObject({ code: 'cancelled' })
    expect(reg.cancel(run.id)).toBe(false)
  })

  it('kapanışta cancelAll: çalışan iş ve süren derin sağlık kontrolü birlikte iptal edilir (1.0.0)', async () => {
    const waitAbort = (signal: AbortSignal): Promise<never> => new Promise((_r, rej) => signal.addEventListener('abort', () => rej(new CreativeError('iptal', 'cancelled'))))
    const slow = { ...fakeAdapter({ id: 'slow3' }), schema: z.object({}).strict(), run: (_i: unknown, ctx: { signal: AbortSignal }) => waitAbort(ctx.signal), deepCheck: (_d: unknown, signal: AbortSignal) => waitAbort(signal) } as unknown as CreativeAdapter
    const reg = new CreativeRegistry({ adapters: [slow], settings: settingsOf() })
    const p = reg.execute('slow3', {}, ctxOf(project()), { task: null, sessionId: null })
    const c = reg.check('slow3', true)
    await new Promise((r) => setTimeout(r, 20))
    expect(reg.cancelAll()).toBe(2)
    await expect(p).rejects.toMatchObject({ code: 'cancelled' })
    const h = await c
    expect(h.ok).toBe(false)
    expect(h.level).toBe('deep')
    expect(reg.cancelAll()).toBe(0)
  })
})

// ============================================================================================
describe('3) Koddan film adaptörleri (sahte oluşturucu betikleriyle gerçek süreç)', () => {
  it('mg-styles: film kütüphanenin hazırlık alanına kopyalanır, kareler projeye alınır, hazırlık alanı silinir', async () => {
    const lib = fakeMg()
    const root = project()
    const reg = new CreativeRegistry({ adapters: [mgStylesAdapter()], settings: settingsOf() })
    const progress: string[] = []
    const r = await reg.execute('mg-styles', { film: 'film', mode: 'stills', times: [0.5, 2], output: 'kareler', size: '1080x1080' }, ctxOf(root, undefined, progress), { task: 'social_visual', sessionId: null })
    expect(r.outputs).toEqual(['kareler/frame_0.5.png', 'kareler/frame_2.png'])
    expect(r.costUsd).toBe(0)
    const args = JSON.parse(readFileSync(path.join(lib, 'last-args.json'), 'utf8'))
    expect(args.cwd).toBe(lib)
    expect(args.args[0]).toMatch(/^films\/_codepartner\/cp-creative-mg-styles-/)
    expect(args.args).toEqual(expect.arrayContaining(['--stills', '0.5,2', '--w', '1080', '--h', '1080']))
    expect(args.dirExists).toBe(true)
    // Hazırlık alanı boşaltıldı; kütüphanenin başka dosyasına dokunulmadı; proje film klasöründe out/ oluşmadı
    expect(readdirSync(path.join(lib, 'films', '_codepartner'))).toEqual([])
    expect(existsSync(path.join(root, 'film', 'out'))).toBe(false)
    expect(progress.some((l) => l.includes('done'))).toBe(true)
  })

  it('üzerine yazmaz; index.html yoksa, oluşturucu hata verirse anlamlı hata ve temizlik', async () => {
    const lib = fakeMg()
    const root = project()
    const reg = new CreativeRegistry({ adapters: [mgStylesAdapter()], settings: settingsOf() })
    mkdirSync(path.join(root, 'var'))
    await expect(reg.execute('mg-styles', { film: 'film', mode: 'stills', times: [1], output: 'var' }, ctxOf(root), { task: null, sessionId: null })).rejects.toThrow(/zaten var/)
    mkdirSync(path.join(root, 'bos'))
    await expect(reg.execute('mg-styles', { film: 'bos', mode: 'stills', times: [1], output: 'k1' }, ctxOf(root), { task: null, sessionId: null })).rejects.toThrow(/index.html yok/)
    writeFileSync(path.join(root, 'film', 'index.html'), 'FAIL')
    await expect(reg.execute('mg-styles', { film: 'film', mode: 'stills', times: [1], output: 'k2' }, ctxOf(root), { task: null, sessionId: null })).rejects.toThrow(/çıkış kodu 3.*kasıtlı hata/)
    expect(existsSync(path.join(root, 'k2'))).toBe(false)
    expect(readdirSync(path.join(lib, 'films', '_codepartner'))).toEqual([])
    expect(reg.capability('mg-styles').stats.failures).toBe(1)
  })

  it('mg-styles iptal: sahte oluşturucu süreci sonlandırılır ve hazırlık alanı silinir', async () => {
    const lib = fakeMg()
    const root = project()
    writeFileSync(path.join(root, 'film', 'index.html'), 'SLOW')
    const reg = new CreativeRegistry({ adapters: [mgStylesAdapter()], settings: settingsOf() })
    const ac = new AbortController()
    const p = reg.execute('mg-styles', { film: 'film', mode: 'stills', times: [1], output: 'k' }, ctxOf(root, ac.signal), { task: null, sessionId: null })
    setTimeout(() => ac.abort(), 1500)
    await expect(p).rejects.toMatchObject({ code: 'cancelled' })
    expect(readdirSync(path.join(lib, 'films', '_codepartner'))).toEqual([])
  })

  it('uygulama oluşturma sırasında kapanırsa kalan eski hazırlık klasörü sonraki işte temizlenir; yeni ve yabancı klasörlere dokunulmaz', async () => {
    const lib = fakeMg()
    const area = path.join(lib, 'films', '_codepartner')
    mkdirSync(path.join(area, 'cp-creative-mg-styles-eski'), { recursive: true })
    mkdirSync(path.join(area, 'cp-creative-mg-styles-yeni'), { recursive: true })
    mkdirSync(path.join(area, 'kullanicinin-klasoru'), { recursive: true })
    const old = (Date.now() - STALE_STAGING_MS - 60_000) / 1000
    utimesSync(path.join(area, 'cp-creative-mg-styles-eski'), old, old)
    utimesSync(path.join(area, 'kullanicinin-klasoru'), old, old)
    expect(cleanStaleStaging(area)).toEqual(['cp-creative-mg-styles-eski'])
    utimesSync(path.join(area, 'cp-creative-mg-styles-yeni'), old, old)
    const progress: string[] = []
    const reg = new CreativeRegistry({ adapters: [mgStylesAdapter()], settings: settingsOf() })
    await reg.execute('mg-styles', { film: 'film', mode: 'stills', times: [1], output: 'k' }, ctxOf(project(), undefined, progress), { task: null, sessionId: null })
    expect(readdirSync(area)).toEqual(['kullanicinin-klasoru'])
    expect(progress.some((l) => l.includes('eski hazırlık'))).toBe(true)
  })

  it('lemo-opuscar: film projede kalır (mutlak yol), kareler geçici klasörden projeye alınır', async () => {
    const lib = fakeLemo()
    const root = project()
    const reg = new CreativeRegistry({ adapters: [lemoOpuscarAdapter()], settings: settingsOf() })
    const r = await reg.execute('lemo-opuscar', { film: 'film', mode: 'stills', times: [1.5], output: 'lemo-kare' }, ctxOf(root), { task: 'design_styling', sessionId: null })
    expect(r.outputs).toEqual(['lemo-kare/t_1.50.jpg'])
    const args = JSON.parse(readFileSync(path.join(lib, 'last-args.json'), 'utf8')) as string[]
    expect(args[0]).toBe(path.join(root, 'film'))
    expect(existsSync(path.join(lib, 'films'))).toBe(false)
  })

  it('video için FFmpeg zorunlu; yoksa çalıştırılmaz (yalnızca kareler)', async () => {
    fakeMg()
    const a = mgStylesAdapter()
    const d = a.discover()
    const ff = d.dependencies.find((x) => x.id === 'ffmpeg')!
    expect(ff.required).toBe(false)
    if (!ff.ok) {
      const reg = new CreativeRegistry({ adapters: [a], settings: settingsOf() })
      await expect(reg.execute('mg-styles', { film: 'film', mode: 'video', output: 'v.mp4' }, ctxOf(project()), { task: null, sessionId: null })).rejects.toMatchObject({ code: 'unavailable' })
    }
  })

  it('izin motoru: oluşturma "exec" (bilinen komut) — Onay iste modunda onay, Otomatik modda izinli, ret kuralı ve proje dışı yol reddedilir', () => {
    fakeMg()
    const root = project()
    const reg = new CreativeRegistry({ adapters: [mgStylesAdapter()], settings: settingsOf() })
    setCreativeRegistry(reg)
    const risk = creativeRun.risk({ capability: 'mg-styles', input: { film: 'film', mode: 'stills', times: [1], output: 'k' } }, { projectRoot: root, allowedDirs: [] })
    expect(risk).toMatchObject({ kind: 'exec', scope: 'project', safe: true })
    expect(risk.command).toContain('render.mjs')
    const eng = new PermissionEngine()
    expect(eng.decide({ tool: 'creative_run', risk, mode: 'ask', rules: [], projectRoot: root }).decision).toBe('ask')
    expect(eng.decide({ tool: 'creative_run', risk, mode: 'auto', rules: [], projectRoot: root }).decision).toBe('allow')
    expect(eng.decide({ tool: 'creative_run', risk, mode: 'auto', rules: [{ id: 'r', scope: 'global', tool: 'creative_run', effect: 'deny', pattern: null, createdAt: 0 } as never], projectRoot: root }).decision).toBe('deny')
    expect(() => creativeRun.risk({ capability: 'mg-styles', input: { film: '../../dışarı', mode: 'stills', times: [1], output: 'k' } }, { projectRoot: root, allowedDirs: [] })).toThrow(/Proje dışı/)
    expect(() => creativeRun.risk({ capability: 'mg-styles', input: { film: 'film', mode: 'video', output: 'v.gif' } }, { projectRoot: root, allowedDirs: [] })).toThrow(/mp4/)
    // Kompozisyon analizi yalnızca proje içi okuma
    const reg2 = new CreativeRegistry({ adapters: [compositionAdapter()], settings: settingsOf() })
    setCreativeRegistry(reg2)
    expect(creativeRun.risk({ capability: 'composition-analysis', input: { image: 'a.png' } }, { projectRoot: root, allowedDirs: [] })).toMatchObject({ kind: 'read', scope: 'project' })
  })

  it('kompozisyon analizi: vision yoksa çalışmaz; varsa görsel ek olarak ve ölçütlerle döner', async () => {
    const root = project()
    const png = Buffer.concat([Buffer.from([0x89]), Buffer.from('PNG'), Buffer.alloc(32)])
    writeFileSync(path.join(root, 'afis.png'), png)
    const reg = new CreativeRegistry({ adapters: [compositionAdapter()], settings: settingsOf() })
    await expect(reg.execute('composition-analysis', { image: 'afis.png' }, { ...ctxOf(root), vision: 'no' }, { task: 'composition_analysis', sessionId: null })).rejects.toThrow(/görsel girdi desteklemiyor/)
    const saved: Buffer[] = []
    const r = await reg.execute('composition-analysis', { image: 'afis.png', focus: 'marka renkleri' }, { ...ctxOf(root), vision: 'yes', saveImage: (b: Buffer) => (saved.push(b), 'att-1') }, { task: 'composition_analysis', sessionId: null })
    expect(r.attachments).toEqual(['att-1'])
    expect(saved[0]!.equals(png)).toBe(true)
    expect(r.output).toContain('Görsel hiyerarşi')
    expect(r.output).toContain('marka renkleri')
  })
})

// ============================================================================================
describe('4) Yönlendirici (Manual / Intelligent / Free, GPU/VRAM, maliyet)', () => {
  const cap = (id: string, o: Partial<CreativeCapability> = {}): CreativeCapability => ({
    id,
    name: id,
    description: '',
    category: 'design_styling',
    categories: ['design_styling'],
    tasks: ['ad_creative', 'design_styling'],
    quality: { ad_creative: 0.7, design_styling: 0.7 },
    integration: 'adapter',
    models: [],
    dependencies: [],
    execMode: 'local',
    cost: 'free',
    internet: false,
    license: { id: 'MIT', commercial: 'allowed', note: '', source: null },
    resources: { gpu: false, vramMB: 0, basis: '', typicalSec: 10 },
    location: null,
    enabled: true,
    availability: 'available',
    reason: null,
    health: null,
    stats: { activeJobs: 0, runs: 0, failures: 0, lastRunAt: null, lastDurationMs: null, lastError: null, lastErrorAt: null },
    styles: null,
    ...o
  })
  const caps = [
    cap('best-paid', { cost: 'paid', execMode: 'cloud', quality: { ad_creative: 0.99 } }),
    cap('unknown-cost', { cost: 'unknown', quality: { ad_creative: 0.95 } }),
    cap('gpu-heavy', { quality: { ad_creative: 0.9 }, resources: { gpu: true, vramMB: 9000, basis: '', typicalSec: 30 } }),
    cap('local-ok', { quality: { ad_creative: 0.75 } }),
    cap('off', { availability: 'disabled', quality: { ad_creative: 1 } })
  ]

  it('Intelligent: kalite + maliyet + VRAM ile en iyi uygun aday; devre dışı aday seçilmez', () => {
    const d = routeCreative({ task: 'ad_creative', mode: 'intelligent', caps, manual: {}, freeVramMB: 4000 })
    expect(d.source).toBe('auto')
    // ücretli bulut 0.99-0.2, bilinmeyen 0.95-0.3, GPU 0.9-0.3 (VRAM yetersiz), yerel 0.75
    expect(d.chosen).toBe('best-paid')
    expect(d.candidates.find((c) => c.id === 'off')!.eligible).toBe(false)
    expect(d.candidates.find((c) => c.id === 'gpu-heavy')!.reasons.join(' ')).toContain('VRAM yetersiz')
    // VRAM yetiyorsa GPU adayı öne geçer (ücretli olandan iyi değil ama bilinmeyenden iyi)
    const d2 = routeCreative({ task: 'ad_creative', mode: 'intelligent', caps, manual: {}, freeVramMB: 12000 })
    expect(d2.candidates.findIndex((c) => c.id === 'gpu-heavy')).toBeLessThan(d2.candidates.findIndex((c) => c.id === 'unknown-cost'))
  })

  it('Free: ücretli, fiyatı bilinmeyen ve bulut/hibrit yetenek ASLA aday olamaz', () => {
    const d = routeCreative({ task: 'ad_creative', mode: 'free', caps, manual: {}, freeVramMB: 4000 })
    expect(d.chosen).toBe('local-ok')
    for (const id of ['best-paid', 'unknown-cost']) {
      const c = d.candidates.find((x) => x.id === id)!
      expect(c.eligible).toBe(false)
      expect(c.reasons.join(' ')).toContain('Free Mode')
    }
    expect(freeEligible({ cost: 'free', execMode: 'hybrid' })).toBe(false)
    const none = routeCreative({ task: 'ad_creative', mode: 'free', caps: [caps[0]!, caps[1]!], manual: {}, freeVramMB: null })
    expect(none).toMatchObject({ chosen: null, source: 'none' })
  })

  it('Manual: kullanıcının seçimi değişmez; seçim kullanılamıyorsa başka yeteneğe geçilmez; seçim yoksa otomatik seçim yapılmaz', () => {
    expect(routeCreative({ task: 'ad_creative', mode: 'manual', caps, manual: { ad_creative: 'local-ok' }, freeVramMB: null })).toMatchObject({ chosen: 'local-ok', source: 'manual_pin' })
    const off = routeCreative({ task: 'ad_creative', mode: 'manual', caps, manual: { ad_creative: 'off' }, freeVramMB: null })
    expect(off).toMatchObject({ chosen: null, source: 'manual_pin' })
    expect(off.note).toContain('kendiliğinden geçilmez')
    expect(routeCreative({ task: 'ad_creative', mode: 'manual', caps, manual: {}, freeVramMB: null })).toMatchObject({ chosen: null, source: 'none' })
  })

  it('desteklenmeyen görev (görsel düzenleme, stil dönüştürme) varsayılmaz: neden yazılı "seçim yok"', () => {
    const d = routeCreative({ task: 'image_editing', mode: 'intelligent', caps, manual: {}, freeVramMB: null })
    expect(d).toMatchObject({ chosen: null, source: 'none' })
    expect(d.note).toContain('img2img')
    expect(routeCreative({ task: 'style_transfer', mode: 'intelligent', caps, manual: {}, freeVramMB: null }).note).toContain('stil dönüştürme')
  })

  it('son çalıştırması hatayla biten aday puan kaybeder', () => {
    const now = 1_000_000
    const a = cap('a', { quality: { ad_creative: 0.8 }, stats: { activeJobs: 0, runs: 1, failures: 1, lastRunAt: now - 1000, lastDurationMs: 1, lastError: 'x', lastErrorAt: now - 1000 } })
    const b = cap('b', { quality: { ad_creative: 0.75 } })
    expect(routeCreative({ task: 'ad_creative', mode: 'intelligent', caps: [a, b], manual: {}, freeVramMB: null, now }).chosen).toBe('b')
  })
})

// ============================================================================================
describe('5) Free Mode güvenlik katmanı (backend) ve orchestrator yetenek kaydı', () => {
  it('assertCreative: ücretsiz+yerel geçer; ücretli, bilinmeyen ve hibrit engellenir ve kaydedilir', () => {
    const events: Array<{ verdict: string; reason: string }> = []
    const guard = new FreeModeGuard({ settings: () => structuredClone(DEFAULT_SETTINGS), record: (e: { verdict: string; reason: string }) => events.push(e) } as never)
    const ctx = { requestId: 'r', sessionId: 's', agentId: null, stage: 'media' as const }
    expect(() => guard.assertCreative({ id: 'mg', name: 'mg', cost: 'free', execMode: 'local' }, ctx)).not.toThrow()
    expect(() => guard.assertCreative({ id: 'k', name: 'Kukumav', cost: 'paid', execMode: 'hybrid' }, ctx)).toThrow(FreeModeBlockedError)
    expect(() => guard.assertCreative({ id: 'u', name: 'U', cost: 'unknown', execMode: 'local' }, ctx)).toThrow(/doğrulanmamış/)
    expect(() => guard.assertCreative({ id: 'h', name: 'H', cost: 'free', execMode: 'cloud' }, ctx)).toThrow(/yerel değil/)
    expect(events.filter((e) => e.verdict === 'blocked')).toHaveLength(3)
  })

  it('yaratıcı görevler doğru kategoriye ve yeteneğe sınıflandırılır', () => {
    expect(matchCategories('Yeni kampanya için reklam kreatifi hazırla')[0]).toBe('ad_creative')
    expect(matchCategories('Instagram gönderi görseli tasarla')[0]).toBe('social_visual')
    expect(matchCategories('Marka kimliğimize uygun bir kapak tasarla')[0]).toBe('brand_design')
    expect(matchCategories('Bu afişi incele, kompozisyonu değerlendir')[0]).toBe('creative_analysis')
    expect(matchCategories('Fotoğrafın arka planını kaldır')[0]).toBe('image_editing')
    expect(matchCategories('Bu görseli ukiyo-e tarzına çevir')[0]).toBe('style_transfer')
    expect(matchCategories('15 saniyelik motion design klibi')[0]).toBe('motion_design')
    // Var olan kurallar korunur
    expect(matchCategories('Ürün için görsel üret')[0]).toBe('image_generation')
    expect(matchCategories('Login hatasını düzelt')[0]).toBe('debugging')
  })

  it('orchestrator yetenek durumu kayıttan gelir; entegre olmayan görev "desteklenmiyor" olarak plana girer', () => {
    fakeMg()
    const reg = new CreativeRegistry({ adapters: [mgStylesAdapter(), zImageAdapter({ installed: () => false, enabled: () => false, measuredMB: () => null })], settings: settingsOf() })
    const caps = capabilityStatus({ toolEnabled: () => true, vision: 'no', creative: (t) => reg.taskStatus(t) })
    const by = Object.fromEntries(caps.map((c) => [c.id, c])) as Record<string, (typeof caps)[number]>
    for (const id of ['motion_design', 'design_styling', 'ad_creative', 'social_visual', 'brand_design']) expect(by[id]!.available).toBe(true)
    expect(by.motion_design!.tools).toEqual(['creative_catalog', 'creative_run'])
    expect(by.motion_design!.role).toBe('creative')
    expect(by.image_editing!).toMatchObject({ available: false })
    expect(by.image_editing!.reason).toContain('img2img')
    expect(by.creative_analysis!.available).toBe(false) // kayıtta analiz adaptörü yok
    // Kayıt yoksa (eski kurulum) yaratıcı yetenekler kullanılamaz
    const none = capabilityStatus({ toolEnabled: () => true, vision: 'no' })
    expect(none.find((c) => c.id === 'motion_design')!.available).toBe(false)
    const a = heuristicAnalysis({ task: 'Fotoğrafın arka planını kaldır', historyTokens: 0, capabilities: caps, preferLocal: true, centralLocal: true })
    expect(a.taskType).toBe('image_editing')
    expect(a.unsupported).toEqual(['image_editing'])
    const b = heuristicAnalysis({ task: 'Instagram gönderi görseli tasarla', historyTokens: 0, capabilities: caps, preferLocal: true, centralLocal: true })
    expect(b.unsupported).toEqual([])
    expect(b.requiredTools).toEqual(['creative_catalog', 'creative_run'])
  })
})

// ============================================================================================
// 6) Gerçek AgentRuntime: araç sunumu, Free Mode engeli, Manual seçim koruması (model yanıtları betikli — MOCK)

describe('6) AgentRuntime entegrasyonu (mock LLM)', () => {
  const cipher: Cipher = { isEncryptionAvailable: () => true, encryptString: (s) => Buffer.from(s), decryptString: (b) => b.toString() }
  const say = (t: string): ProviderChatEvent[] => [{ type: 'text', delta: t }, { type: 'usage', promptTokens: 10, completionTokens: 5 }, { type: 'done', finishReason: 'stop' }]
  const call = (name: string, args: unknown, id: string): ProviderChatEvent[] => [{ type: 'tool_call', id, name, args: JSON.stringify(args) }, { type: 'done', finishReason: 'tool_calls' }]
  const model: ModelInfo = { providerId: 'ollama', id: 'gemma4:12b', displayName: 'gemma4:12b', parameterSize: '12B', capabilities: { text: true, tools: 'yes', streaming: 'yes', vision: 'no', reasoning: 'no', contextLength: 64_000 } }

  function setup(mode: 'manual' | 'intelligent' | 'free', calls: Array<{ name: string; args: unknown }>, manual: CreativeSettings['manual'] = {}) {
    const ptys = new PtyManager({ onData: () => {}, onExit: () => {} })
    const root = project()
    const db = openDatabase(':memory:').db
    const repos = createRepos(db)
    const settings = new SettingsService(repos.kv)
    settings.update({ permissions: { defaultMode: 'auto' }, modes: { default: mode } })
    settings.setCreative({ disabled: [], manual })
    const free = fakeAdapter({ id: 'free-local', tasks: ['ad_creative', 'design_styling'] })
    const paid = fakeAdapter({ id: 'paid-cloud', cost: 'paid', exec: 'cloud', tasks: ['ad_creative'] })
    const creative = new CreativeRegistry({ adapters: [free, paid], settings: () => settings.get().creative })
    setCreativeRegistry(creative)
    let n = 0
    const stream: StreamFn = async function* () {
      const c = calls[n]
      const evs = c ? call(c.name, c.args, `c${n}`) : say('bitti')
      n++
      for (const e of evs) yield e
    }
    const statuses: ProviderStatus[] = [{ providerId: 'ollama', kind: 'ollama', name: 'Ollama', locality: 'local', enabled: true, baseUrl: 'http://localhost:11434', connected: true, models: [model], checkedAt: Date.now() }]
    const catalog = { find: async () => model, status: async () => statuses, openRouterCatalog: async () => [] } as unknown as ModelCatalog
    const agent = new AgentRuntime({
      repos,
      settings,
      catalog,
      registry: createDefaultRegistry(),
      permissions: new PermissionEngine(),
      ptys,
      backups: new BackupStore(path.join(home, 'backups')),
      providers: new ProviderRegistry(settings, new SecretStore(db, cipher), repos.customProviders),
      stream,
      creative,
      emit: () => {}
    })
    const p = repos.projects.upsert('proj', root)
    const s = repos.sessions.create(p.id, 'Yeni sohbet', 'ollama', 'gemma4:12b')
    const run = async (task: string) => {
      await agent.send(s.id, task).done
      return repos.toolCalls.listBySession(s.id)
    }
    return { agent, repos, settings, run, free, paid, sessionId: s.id, dispose: () => ptys.disposeAll() }
  }

  it('Free: ücretli yaratıcı yetenek backend\'de engellenir (adaptör çağrılmaz, ihlal kaydı); ücretsiz yerel çalışır', async () => {
    const e = setup('free', [
      { name: 'creative_run', args: { capability: 'paid-cloud', task: 'ad_creative', input: { text: 'reklam' } } },
      { name: 'creative_run', args: { capability: 'free-local', task: 'ad_creative', input: { text: 'reklam' } } }
    ])
    const tools = await e.run('Reklam kreatifi hazırla')
    expect(e.paid.runs).toBe(0)
    expect(e.free.runs).toBe(1)
    expect(tools.map((t) => [t.tool, t.status])).toEqual([
      ['creative_run', 'error'],
      ['creative_run', 'done']
    ])
    expect(tools[0]!.output).toContain('Free Mode')
    const ev = e.repos.modes.guardEvents({ sessionId: e.sessionId })
    expect(ev.some((g) => g.kind === 'media' && g.verdict === 'blocked' && g.reason.includes('Sahte paid-cloud'))).toBe(true)
    e.dispose()
  })

  it('Manual: kullanıcının görev için seçtiği yetenek dışındaki çalıştırılmaz; seçilen çalışır', async () => {
    const e = setup(
      'manual',
      [
        { name: 'creative_run', args: { capability: 'paid-cloud', task: 'ad_creative', input: { text: 'x' } } },
        { name: 'creative_run', args: { capability: 'free-local', task: 'ad_creative', input: { text: 'x' } } }
      ],
      { ad_creative: 'free-local' }
    )
    const tools = await e.run('Reklam kreatifi hazırla')
    expect(e.paid.runs).toBe(0)
    expect(e.free.runs).toBe(1)
    expect(tools[0]!.output).toContain('Manual mod')
    expect(tools[1]!.status).toBe('done')
    e.dispose()
  })

  it('Intelligent: creative_catalog route en iyi uygun yeteneği ve girdi biçimini döndürür', async () => {
    const e = setup('intelligent', [{ name: 'creative_catalog', args: { action: 'route', task: 'ad_creative' } }])
    const tools = await e.run('Reklam kreatifi hazırla')
    const out = tools[0]!.output ?? ''
    expect(out).toMatch(/Reklam kreatifi → (free-local|paid-cloud)/)
    expect(out).toContain('creative_run input biçimi')
    e.dispose()
  })

  it('araçlar: kayıt varken yaratıcı içerik ajanı ve ana ajan görür; diğer roller görmez', async () => {
    const e = setup('intelligent', [])
    const t = { name: 'creative_run', category: 'media' }
    expect(e.agent.toolAvailable(t, null)).toBe(true)
    expect(e.agent.toolAvailable(t, 'creative')).toBe(true)
    for (const r of ['research', 'code', 'test', 'review'] as const) expect(e.agent.toolAvailable(t, r)).toBe(false)
    const caps = await e.agent.capabilities()
    expect(caps.find((c) => c.id === 'ad_creative')!.available).toBe(true)
    expect(caps.find((c) => c.id === 'image_editing')!.available).toBe(false)
    e.dispose()
  })
})
