// Aşama 10.8 — Yaratıcı yetenekler, GERÇEK kütüphanelerle (mock sonuçlarından ayrı raporlanır).
//   npx vitest run -c vitest.live.config.mts tests/live/creative.live.test.ts
// C1: Bu bilgisayardaki gerçek skill/kütüphane keşfi (mg-styles-15, Lemo-Opuscar, Claude skill'leri) ve lisanslar.
// C2–C5: Kütüphanelerin KENDİ oluşturucularıyla gerçek kare/video üretimi (headless Chrome + FFmpeg).
//        CP_CREATIVE_SOFTWARE_GL=1 verilirse Chrome yazılım GL'si (SwiftShader) kullanır: GPU'ya dokunmaz
//        (Unreal/Blender açıkken). Verilmezse donanım GPU'su kullanılır.
// C6: Gerçek oluşturma sırasında iptal: süreç ağacı sonlandırılır, hazırlık alanı silinir.
// C7: Derin sağlık kontrolleri.
// C8: Z-Image Turbo (ComfyUI, GPU) — yalnızca CP_LIVE_COMFY=1 ile; aksi halde NOT TESTED.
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

  it('C8 Z-Image Turbo (ComfyUI, GPU) — yalnızca CP_LIVE_COMFY=1', () => {
    if (process.env.CP_LIVE_COMFY !== '1') {
      add('C8', 'Z-Image üzerinden creative_run', 'NOT TESTED', 'GPU kullanır; CP_LIVE_COMFY=1 verilmedi (Unreal/Blender açıkken kullanıcı onayı gerekir). Aynı servis 10.2/10.7 gerçek testlerinde doğrulandı; adaptör yalnızca mevcut ImageContext\'i çağırır.')
      return
    }
    add('C8', 'Z-Image üzerinden creative_run', 'NOT TESTED', 'bu sürümde canlı ComfyUI yolu ayrıca bağlanmadı (tests/live/image.live.test.ts)')
  })
})
