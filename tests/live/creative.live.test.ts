// Aşama 10.8 — Yaratıcı yetenekler, GERÇEK kütüphanelerle (mock sonuçlarından ayrı raporlanır).
//   npx vitest run -c vitest.live.config.mts tests/live/creative.live.test.ts
// C1: Bu bilgisayardaki gerçek skill/kütüphane keşfi (mg-styles-15, Lemo-Opuscar, Claude skill'leri) ve lisanslar.
// C2–C5: Kütüphanelerin KENDİ oluşturucularıyla gerçek kare/video üretimi (headless Chrome + FFmpeg).
//        CP_CREATIVE_SOFTWARE_GL=1 verilirse Chrome yazılım GL'si (SwiftShader) kullanır: GPU'ya dokunmaz
//        (Unreal/Blender açıkken). Verilmezse donanım GPU'su kullanılır.
// C6: Gerçek oluşturma sırasında iptal: süreç ağacı sonlandırılır, hazırlık alanı silinir.
// C7: Derin sağlık kontrolleri.
// C4w: Donanım GPU yolu: Lemo oluşturucusunun kendi "WebGL yazılımda" uyarısı yakalanır (gerçek WebGL sayfasıyla).
// C8: Z-Image Turbo (ComfyUI, GPU) creative_run yolundan — yalnızca CP_LIVE_COMFY=1 ile; aksi halde NOT TESTED.
// C9: Gerçek vision modeli (gemma4:12b, Ollama, GPU) creative_run composition-analysis — yalnızca CP_LIVE_GPU=1.
// C10: Gerçek modelle uçtan uca stilli tasarım (ajan sayfayı yazar + creative_run) — yalnızca CP_LIVE_GPU=1.
// GPU testlerinden sonra Ollama modeli boşaltılır ve ComfyUI süreci kapatılır.
// Sonuç: tests/live/last-creative.json, çıktılar tests/live/creative-out/
import { describe, it, afterAll, beforeAll, expect } from 'vitest'
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync, copyFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import path from 'node:path'
import { CreativeRegistry } from '../../src/main/creative/registry'
import { lemoOpuscarAdapter, mgStylesAdapter } from '../../src/main/creative/adapters/code-film'
import { discoveredCapabilities } from '../../src/main/creative/discovered'
import { findFfmpeg } from '../../src/main/video/ffmpeg'
import type { CreativeSettings } from '../../src/shared/creative-types'
import { zImageAdapter, compositionAdapter } from '../../src/main/creative/adapters/local-media'
import { setCreativeRegistry } from '../../src/main/creative/tools'
import { ComfyService } from '../../src/main/image/comfy-service'
import { readGpus } from '../../src/main/local-ai/gpu'
import { openDatabase } from '../../src/main/persistence/db'
import { createRepos } from '../../src/main/persistence/repositories'
import { SettingsService } from '../../src/main/settings'
import { SecretStore, type Cipher } from '../../src/main/security/secrets'
import { ProviderRegistry } from '../../src/main/providers/registry'
import { ModelCatalog } from '../../src/main/providers/catalog'
import { AgentRuntime } from '../../src/main/agent/runtime'
import { createDefaultRegistry } from '../../src/main/tools/registry'
import { PermissionEngine } from '../../src/main/permissions/permission-engine'
import { PtyManager } from '../../src/main/terminal/pty-manager'
import { BackupStore } from '../../src/main/changes/revert'
import { AttachmentStore } from '../../src/main/computer/attachments'
import type { ChatStreamEvent } from '../../src/shared/types'
import os from 'node:os'

type Verdict = 'PASS' | 'FAIL' | 'NOT TESTED'
const checks: Array<{ id: string; title: string; verdict: Verdict; detail: string }> = []
const add = (id: string, title: string, verdict: Verdict, detail: string): void => {
  checks.push({ id, title, verdict, detail })
  console.log(`  [${verdict}] ${id} ${title} — ${detail}`)
}
const OUT = path.join(__dirname, 'creative-out')
const PROJ = path.join(OUT, 'proj')
const settings = (): CreativeSettings => ({ disabled: [], manual: {} })
const gl = process.env.CP_CREATIVE_SOFTWARE_GL === '1' ? 'yazılım GL (SwiftShader, GPU kullanılmadı)' : 'donanım GPU'
let reg: CreativeRegistry

const MG_PAGE = `<!doctype html><html><head><meta charset="utf-8"><style>
html,body{margin:0;width:100%;height:100%;background:#0f172a;overflow:hidden;font-family:"Segoe UI",Arial,sans-serif}
#c{position:absolute;inset:0}#t{position:absolute;left:8%;top:38%;color:#f8fafc;font-size:72px;font-weight:700;letter-spacing:-1px}
#s{position:absolute;left:8%;top:56%;color:#5eead4;font-size:34px}</style></head><body><canvas id="c"></canvas>
<div id="t">CodePartner Stüdyo</div><div id="s">Çağdaş · Işık · Güç · Öğrenme</div>
<script>
window.DEMO={width:1280,height:720,fps:12,duration:2};
const c=document.getElementById('c'),x=c.getContext('2d');c.width=1280;c.height=720;
window.renderAt=async(t)=>{x.clearRect(0,0,1280,720);for(let i=0;i<6;i++){x.fillStyle=['#2dd4bf','#f59e0b','#6366f1','#ef4444','#22c55e','#e879f9'][i];x.beginPath();x.arc(200+i*170,160+Math.sin(t*3+i)*60,40+i*4,0,Math.PI*2);x.fill()}
document.getElementById('t').style.transform='translateX('+Math.round((1-Math.min(1,t))*-80)+'px)';document.getElementById('t').style.opacity=Math.min(1,t*1.5)};
window.__ready=true;
</script></body></html>`

const LEMO_PAGE = MG_PAGE.replace("window.DEMO={width:1280,height:720,fps:12,duration:2};", 'window.DUR=2;')
  .replace('window.renderAt=async(t)=>{', 'window.render=(t)=>{')
  .replace('window.__ready=true;', 'document.fonts.ready.then(()=>{window.READY=true});')

// Gerçek WebGL çizen Lemo sayfası: oluşturucu WebGL yazılıma düştüyse kendi "[note] WebGL runs on software rendering" uyarısını basar
const LEMO_GL_PAGE = `<!doctype html><html><head><meta charset="utf-8"><style>html,body{margin:0;background:#000}</style></head><body><canvas id="c" width="640" height="360"></canvas><script>
const g=document.getElementById('c').getContext('webgl');window.DUR=1;
window.render=(t)=>{g.clearColor(0.1,0.6+0.3*t,0.5,1);g.clear(g.COLOR_BUFFER_BIT)};window.READY=true;
</script></body></html>`

const LONG_PAGE = MG_PAGE.replace('duration:2', 'duration:40').replace('fps:12', 'fps:30')

function pngSize(file: string): { w: number; h: number } | null {
  const b = readFileSync(file)
  if (b.subarray(1, 4).toString('latin1') !== 'PNG') return null
  return { w: b.readUInt32BE(16), h: b.readUInt32BE(20) }
}
function jpegOk(file: string): boolean {
  const b = readFileSync(file)
  return b[0] === 0xff && b[1] === 0xd8 && b[b.length - 2] === 0xff && b[b.length - 1] === 0xd9
}
function probe(file: string, ffprobe: string): { duration: number; w: number; h: number } {
  const j = JSON.parse(execFileSync(ffprobe, ['-v', 'error', '-show_entries', 'format=duration:stream=width,height', '-of', 'json', file], { encoding: 'utf8' }))
  const v = (j.streams as Array<{ width?: number; height?: number }>).find((s) => s.width)!
  return { duration: Number(j.format.duration), w: v.width!, h: v.height! }
}
const ctx = (signal = new AbortController().signal) => ({ projectRoot: PROJ, signal, progress: () => {} })

beforeAll(async () => {
  rmSync(OUT, { recursive: true, force: true })
  mkdirSync(path.join(PROJ, 'mg'), { recursive: true })
  mkdirSync(path.join(PROJ, 'lemo'), { recursive: true })
  mkdirSync(path.join(PROJ, 'long'), { recursive: true })
  writeFileSync(path.join(PROJ, 'mg', 'index.html'), MG_PAGE)
  writeFileSync(path.join(PROJ, 'lemo', 'index.html'), LEMO_PAGE)
  writeFileSync(path.join(PROJ, 'long', 'index.html'), LONG_PAGE)
  await findFfmpeg(true)
  reg = new CreativeRegistry({ adapters: [mgStylesAdapter(), lemoOpuscarAdapter()], settings })
})

afterAll(() => {
  writeFileSync(path.join(__dirname, 'last-creative.json'), JSON.stringify({ at: new Date().toISOString(), gl, checks }, null, 2))
})

describe('Yaratıcı yetenekler — gerçek kütüphaneler', () => {
  it('C1 gerçek keşif: kütüphaneler, lisanslar, stiller, bağımlılıklar; entegre olmayanlar', () => {
    const caps = [...reg.list()]
    const mg = reg.capability('mg-styles')
    const lemo = reg.capability('lemo-opuscar')
    const disc = discoveredCapabilities()
    const line = (c: typeof mg): string => `${c.id}: ${c.availability}, konum ${c.location}, lisans ${c.license.id}/${c.license.commercial}, ${c.styles ?? 0} stil, eksik: ${c.dependencies.filter((d) => !d.ok).map((d) => d.label).join(', ') || 'yok'}`
    const ok = mg.availability === 'available' && lemo.availability === 'available' && mg.license.id === 'MIT' && lemo.license.id === 'MIT'
    add('C1', 'Gerçek keşif', ok ? 'PASS' : 'FAIL', `${line(mg)} | ${line(lemo)} | entegre olmayan: ${disc.map((d) => `${d.id} (${d.cost}/${d.execMode})`).join(', ')} | toplam ${caps.length}`)
    expect(ok).toBe(true)
  })

  it('C2 mg-styles gerçek kareler (PNG) — kütüphanenin render.mjs oluşturucusu', async () => {
    const t0 = Date.now()
    const r = await reg.execute('mg-styles', { film: 'mg', mode: 'stills', times: [0.2, 1.5], output: 'mg-kareler', size: '1280x720' }, ctx(), { task: 'social_visual', sessionId: null })
    const files = r.outputs.map((o) => path.join(PROJ, o))
    const sizes = files.map(pngSize)
    const differ = files.length === 2 && !readFileSync(files[0]!).equals(readFileSync(files[1]!))
    const ok = files.length === 2 && sizes.every((s) => s?.w === 1280 && s?.h === 720) && differ
    for (const f of files) copyFileSync(f, path.join(OUT, `mg-${path.basename(f)}`))
    const lib = reg.capability('mg-styles').location!
    const stagingLeft = existsSync(path.join(lib, 'films', '_codepartner')) ? readdirSync(path.join(lib, 'films', '_codepartner')).length : 0
    add('C2', 'mg-styles kareler', ok && stagingLeft === 0 ? 'PASS' : 'FAIL', `${files.length} PNG ${sizes.map((s) => `${s?.w}×${s?.h}`).join(', ')}, kareler farklı: ${differ}, ${((Date.now() - t0) / 1000).toFixed(1)} sn, ${gl}; hazırlık alanında kalan: ${stagingLeft}`)
    expect(ok && stagingLeft === 0).toBe(true)
  }, 180_000)

  it('C3 mg-styles gerçek MP4 (2 sn) — FFmpeg ile kodlama', async () => {
    const ff = await findFfmpeg()
    if (!ff) return add('C3', 'mg-styles video', 'NOT TESTED', 'FFmpeg yok')
    const t0 = Date.now()
    const r = await reg.execute('mg-styles', { film: 'mg', mode: 'video', output: 'mg.mp4', size: '640x360' }, ctx(), { task: 'motion_design', sessionId: null })
    const f = path.join(PROJ, r.outputs[0]!)
    const p = probe(f, ff.ffprobe)
    const ok = p.w === 640 && p.h === 360 && p.duration > 1.5 && p.duration < 2.6
    copyFileSync(f, path.join(OUT, 'mg.mp4'))
    add('C3', 'mg-styles video', ok ? 'PASS' : 'FAIL', `${p.w}×${p.h}, ${p.duration.toFixed(2)} sn, ${(statSync(f).size / 1024).toFixed(0)} KB, üretim ${((Date.now() - t0) / 1000).toFixed(1)} sn, ${gl}`)
    expect(ok).toBe(true)
  }, 300_000)

  it('C4 lemo-opuscar gerçek kareler (JPG) — still.mjs, film proje klasöründe', async () => {
    const t0 = Date.now()
    const r = await reg.execute('lemo-opuscar', { film: 'lemo', mode: 'stills', times: [0.2, 1.5], output: 'lemo-kareler', size: '1280x720' }, ctx(), { task: 'design_styling', sessionId: null })
    const files = r.outputs.map((o) => path.join(PROJ, o))
    const ok = files.length === 2 && files.every(jpegOk) && !readFileSync(files[0]!).equals(readFileSync(files[1]!))
    for (const f of files) copyFileSync(f, path.join(OUT, `lemo-${path.basename(f)}`))
    add('C4', 'lemo-opuscar kareler', ok ? 'PASS' : 'FAIL', `${files.length} JPG (${files.map((f) => `${(statSync(f).size / 1024).toFixed(0)} KB`).join(', ')}), ${((Date.now() - t0) / 1000).toFixed(1)} sn, ${gl}`)
    expect(ok).toBe(true)
  }, 180_000)

  it('C4w WebGL oluşturma: donanım GPU mu yazılım mı (Lemo oluşturucusunun kendi denetimi)', async () => {
    mkdirSync(path.join(PROJ, 'gl'), { recursive: true })
    writeFileSync(path.join(PROJ, 'gl', 'index.html'), LEMO_GL_PAGE)
    const lines: string[] = []
    const r = await reg.execute('lemo-opuscar', { film: 'gl', mode: 'stills', times: [0.5], output: 'gl-kare', size: '640x360' }, { ...ctx(), progress: (l: string) => lines.push(l) }, { task: 'design_styling', sessionId: null })
    const software = lines.some((l) => /software rendering/i.test(l))
    const note = lines.find((l) => /software rendering/i.test(l)) ?? ''
    const expectSoftware = process.env.CP_CREATIVE_SOFTWARE_GL === '1'
    const ok = r.outputs.length === 1 && software === expectSoftware
    add('C4w', 'WebGL yolu', ok ? 'PASS' : 'FAIL', `${software ? `yazılım GL (${note.slice(0, 120)})` : 'donanım GPU (oluşturucu yazılım uyarısı vermedi)'}; beklenen: ${expectSoftware ? 'yazılım' : 'donanım'}`)
    expect(ok).toBe(true)
  }, 180_000)

  it('C5 lemo-opuscar gerçek MP4 (sessiz) — video.mjs', async () => {
    const ff = await findFfmpeg()
    if (!ff) return add('C5', 'lemo-opuscar video', 'NOT TESTED', 'FFmpeg yok')
    const t0 = Date.now()
    try {
      const r = await reg.execute('lemo-opuscar', { film: 'lemo', mode: 'video', output: 'lemo.mp4', size: '640x360' }, ctx(), { task: 'motion_design', sessionId: null })
      const f = path.join(PROJ, r.outputs[0]!)
      const p = probe(f, ff.ffprobe)
      const ok = p.w === 640 && p.h === 360 && p.duration > 1.5 && p.duration < 2.6
      copyFileSync(f, path.join(OUT, 'lemo.mp4'))
      add('C5', 'lemo-opuscar video', ok ? 'PASS' : 'FAIL', `${p.w}×${p.h}, ${p.duration.toFixed(2)} sn, üretim ${((Date.now() - t0) / 1000).toFixed(1)} sn, ${gl}`)
      expect(ok).toBe(true)
    } catch (err) {
      add('C5', 'lemo-opuscar video', 'FAIL', err instanceof Error ? err.message : String(err))
      throw err
    }
  }, 300_000)

  it('C6 gerçek oluşturma sırasında iptal: süreç ağacı sonlandırılır, hazırlık alanı ve çıktı kalmaz', async () => {
    const ac = new AbortController()
    const t0 = Date.now()
    const p = reg.execute('mg-styles', { film: 'long', mode: 'video', output: 'iptal.mp4', size: '1280x720' }, ctx(ac.signal), { task: 'motion_design', sessionId: null })
    setTimeout(() => ac.abort(), 6000)
    let code = ''
    try {
      await p
    } catch (err) {
      code = (err as { code?: string }).code ?? String(err)
    }
    const stopMs = Date.now() - t0
    await new Promise((r) => setTimeout(r, 1500))
    const lib = reg.capability('mg-styles').location!
    const left = existsSync(path.join(lib, 'films', '_codepartner')) ? readdirSync(path.join(lib, 'films', '_codepartner')).length : 0
    // Hazırlık klasörü adını içeren tarayıcı/node süreci kalmamalı
    let orphans = 0
    try {
      const out = execFileSync('powershell', ['-NoProfile', '-Command', "Get-CimInstance Win32_Process | Where-Object { $_.ProcessId -ne $PID -and ($_.Name -match 'chrome|node') -and ($_.CommandLine -like '*_codepartner*' -or $_.CommandLine -like '*cp-creative-mg-styles*') } | Measure-Object | Select-Object -ExpandProperty Count"], { encoding: 'utf8' })
      orphans = Number(out.trim()) || 0
    } catch {
      orphans = -1
    }
    const ok = code === 'cancelled' && left === 0 && !existsSync(path.join(PROJ, 'iptal.mp4')) && orphans === 0 && stopMs < 20_000
    add('C6', 'Gerçek iptal', ok ? 'PASS' : 'FAIL', `sonuç ${code}, ${stopMs} ms'de durdu, hazırlık alanında kalan ${left}, artık süreç ${orphans}, ${gl}`)
    expect(ok).toBe(true)
  }, 120_000)

  it('C7 derin sağlık kontrolleri (geçici klasörde 1 kare)', async () => {
    const a = await reg.check('mg-styles', true)
    const b = await reg.check('lemo-opuscar', true)
    const ok = a.ok && b.ok && a.level === 'deep' && b.level === 'deep'
    add('C7', 'Derin sağlık kontrolü', ok ? 'PASS' : 'FAIL', `mg-styles: ${a.detail} (${a.durationMs} ms); lemo-opuscar: ${b.detail} (${b.durationMs} ms)`)
    expect(ok).toBe(true)
  }, 180_000)

  it('C8 Z-Image Turbo creative_run yolundan (gerçek ComfyUI, GPU)', async () => {
    if (process.env.CP_LIVE_COMFY !== '1') return add('C8', 'Z-Image üzerinden creative_run', 'NOT TESTED', 'GPU kullanır; CP_LIVE_COMFY=1 verilmedi')
    const runtimeDir = process.env.CP_COMFY_RUNTIME ?? path.join(process.env.APPDATA ?? os.homedir(), 'CodePartner', 'runtimes', 'comfyui')
    const svc = new ComfyService({ runtimeDir, idleMs: 60_000 })
    if (!svc.installed()) return add('C8', 'Z-Image üzerinden creative_run', 'NOT TESTED', `ComfyUI kurulu değil (${runtimeDir})`)
    try {
      const zreg = new CreativeRegistry({ adapters: [zImageAdapter({ installed: () => svc.installed(), enabled: () => true, measuredMB: () => null })], settings })
      const before = (await readGpus())[0]?.usedMB ?? null
      const t0 = Date.now()
      const image = { settings: { width: 1024, height: 1024, steps: 8 }, generate: (r: Parameters<ComfyService['generate']>[0], sig?: AbortSignal) => svc.generate(r, sig) }
      const r = await zreg.execute('z-image', { prompt: 'Instagram post visual: a steaming cup of Turkish coffee on a teal ceramic plate, flat lay, soft morning light, minimal composition, negative space on the right for text', output: 'zimage/sosyal.png', width: 1024, height: 1024, seed: 2026 }, { ...ctx(), image }, { task: 'social_visual', sessionId: null })
      const during = (await readGpus())[0]?.usedMB ?? null
      const f = path.join(PROJ, r.outputs[0]!)
      const sz = pngSize(f)
      copyFileSync(f, path.join(OUT, 'zimage-sosyal.png'))
      const ok = sz?.w === 1024 && sz?.h === 1024 && statSync(f).size > 100_000
      add('C8', 'Z-Image üzerinden creative_run', ok ? 'PASS' : 'FAIL', `${sz?.w}×${sz?.h}, ${(statSync(f).size / 1024).toFixed(0)} KB, ${((Date.now() - t0) / 1000).toFixed(1)} sn (soğuk başlatma dahil); GPU belleği ${before} → ${during} MB; ${r.output}`)
      expect(ok).toBe(true)
    } finally {
      svc.dispose()
    }
  }, 20 * 60_000)

  describe.skipIf(process.env.CP_LIVE_GPU !== '1')('Gerçek model (gemma4:12b, Ollama)', () => {
    const MODEL = 'gemma4:12b'
    const cipher: Cipher = { isEncryptionAvailable: () => true, encryptString: (x) => Buffer.from(x), decryptString: (b) => b.toString() }
    function agentEnv(name: string) {
      const base = path.join(OUT, name)
      mkdirSync(path.join(base, 'proj'), { recursive: true })
      const root = path.join(base, 'proj')
      const ptys = new PtyManager({ onData: () => {}, onExit: () => {} })
      const db = openDatabase(':memory:').db
      const repos = createRepos(db)
      const st = new SettingsService(repos.kv)
      st.update({ permissions: { defaultMode: 'auto' }, providers: { lmstudio: { enabled: false }, openrouter: { enabled: false } }, modes: { default: 'manual' } })
      const providers = new ProviderRegistry(st, new SecretStore(db, cipher), repos.customProviders)
      const cat = new ModelCatalog(st, providers, repos.customProviders, repos.kv)
      const attachments = new AttachmentStore(path.join(base, 'attachments'))
      const creative = new CreativeRegistry({ adapters: [mgStylesAdapter(), lemoOpuscarAdapter(), compositionAdapter()], settings: () => st.get().creative })
      setCreativeRegistry(creative)
      const events: ChatStreamEvent[] = []
      const agent = new AgentRuntime({
        repos,
        settings: st,
        catalog: cat,
        registry: createDefaultRegistry(),
        permissions: new PermissionEngine(),
        ptys,
        backups: new BackupStore(path.join(base, 'b')),
        providers,
        creative,
        computer: { attachments, uia: undefined as never, browser: undefined as never, ownPids: () => new Set<number>() },
        emit: (e) => events.push(e)
      })
      const p = repos.projects.upsert('p', root)
      const sess = repos.sessions.create(p.id, 's', 'ollama', MODEL)
      return { root, agent, repos, sessionId: sess.id, creative, ptys, events }
    }
    const answer = (e: ReturnType<typeof agentEnv>): string => [...e.repos.messages.list(e.sessionId)].reverse().find((m) => m.role === 'assistant' && m.content)?.content ?? ''
    const tools = (e: ReturnType<typeof agentEnv>) => e.repos.toolCalls.listBySession(e.sessionId)

    afterAll(async () => {
      // GPU'yu temiz bırak: modeli boşalt
      await fetch('http://127.0.0.1:11434/api/generate', { method: 'POST', body: JSON.stringify({ model: MODEL, keep_alive: 0 }) }).catch(() => null)
    })

    it('C9 gerçek vision modeliyle kompozisyon analizi (creative_run composition-analysis)', async () => {
      const e = agentEnv('c9')
      try {
        const src = path.join(OUT, 'mg-t01.50.png')
        copyFileSync(existsSync(src) ? src : path.join(PROJ, 'mg-kareler', 't01.50.png'), path.join(e.root, 'afis.png'))
        const t0 = Date.now()
        await e.agent.send(e.sessionId, 'Projedeki afis.png görselini incele: creative_run aracını capability "composition-analysis", task "composition_analysis", input {"image":"afis.png"} ile çağır. Sonra görselde gördüğün başlık metnini aynen yaz ve kompozisyonu 3 madde ile değerlendir.').done
        const tc = tools(e).filter((t) => t.tool === 'creative_run')
        const text = answer(e)
        const sawText = /CodePartner|Stüdyo|Studyo/i.test(text)
        const ok = tc.some((t) => t.status === 'done') && sawText
        add('C9', 'Gerçek vision analizi (gemma4:12b)', ok ? 'PASS' : 'FAIL', `creative_run: ${tc.map((t) => t.status).join(', ') || 'çağrılmadı'}; görseldeki başlığı okudu: ${sawText}; ${((Date.now() - t0) / 1000).toFixed(0)} sn; yanıt: ${text.replace(/\s+/g, ' ').slice(0, 220)}`)
        expect(ok).toBe(true)
      } finally {
        e.ptys.disposeAll()
      }
    }, 15 * 60_000)

    it('C10 gerçek modelle uçtan uca stilli tasarım: ajan sayfayı yazar, creative_run ile kare üretir', async () => {
      const e = agentEnv('c10')
      try {
        const t0 = Date.now()
        await e.agent.send(
          e.sessionId,
          [
            'mg-styles yeteneğiyle 1080x1080 bir sosyal medya görseli hazırla. Adımlar:',
            '0) creative_catalog aracını action "route", task "social_visual" ile çağır ve mg-styles sayfa sözleşmesini oku.',
            '1) create_file ile "post/index.html" dosyasını bu sözleşmeye UYARAK yaz (1080x1080, 2 sn). Dış dosya/yazı tipi kullanma, yalnızca satır içi CSS ve SVG/canvas.',
            '2) Tasarım: koyu lacivert arka plan, flat vector tarzında geometrik şekiller, ortada büyük "Yaz İndirimi %30" başlığı ve altında "kukumav.net" yazısı.',
            '3) creative_run aracını capability "mg-styles", task "social_visual", input {"film":"post","mode":"stills","times":[1.5],"output":"cikti","size":"1080x1080"} ile çağır.',
            '4) Sonucu kısaca bildir.'
          ].join('\n')
        ).done
        const tc = tools(e)
        const run = tc.filter((t) => t.tool === 'creative_run')
        const outDir = path.join(e.root, 'cikti')
        const files = existsSync(outDir) ? readdirSync(outDir).filter((f) => f.endsWith('.png')) : []
        const sz = files[0] ? pngSize(path.join(outDir, files[0])) : null
        if (files[0]) copyFileSync(path.join(outDir, files[0]), path.join(OUT, 'c10-uctan-uca.png'))
        const ok = run.some((t) => t.status === 'done') && sz?.w === 1080 && sz?.h === 1080
        add('C10', 'Gerçek modelle uçtan uca stilli tasarım', ok ? 'PASS' : 'FAIL', `araçlar: ${tc.map((t) => `${t.tool}:${t.status}`).join(', ')}; kare: ${files.join(', ') || 'yok'} ${sz ? `${sz.w}×${sz.h}` : ''}; ${((Date.now() - t0) / 1000).toFixed(0)} sn; yanıt: ${answer(e).replace(/\s+/g, ' ').slice(0, 160)}`)
        expect(ok).toBe(true)
      } finally {
        e.ptys.disposeAll()
      }
    }, 20 * 60_000)
  })
})
