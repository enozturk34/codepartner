// Aşama 10.8: Koddan film/hareketli grafik kütüphaneleri (mg-styles-15, Lemo-Opuscar) için ortak adaptör.
// Ajan (model) tasarımı proje içinde bir HTML sayfası olarak yazar; bu adaptör kütüphanenin KENDİ oluşturucusunu
// (headless Chrome → kare → FFmpeg) çalıştırarak sabit kareler (PNG/JPG) ya da MP4 üretir ve çıktıları projeye kopyalar.
// Kurulum/indirme yapılmaz: kütüphane, node_modules ve tarayıcı yoksa yetenek "bağımlılık eksik" olarak kalır.
import { copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { z } from 'zod'
import type { CreativeStyle } from '@shared/creative-types'
import { isWithin, resolveWithinRoot } from '../../security/paths'
import { ffmpegCached } from '../../video/ffmpeg'
import { CreativeError, procError, runProcess, type AdapterInfo, type AdapterResult, type AdapterRunContext, type CreativeAdapter, type Discovery } from '../adapter'
import { dep, dirSize, fileDep, findChrome, findNode, findPlaywrightShell, homeDir, nodeMajor, readLicense } from '../env'

const SIZE = /^(\d{2,4})x(\d{2,4})$/
/** CP_CREATIVE_SOFTWARE_GL=1: headless Chrome yazılım GL'si (SwiftShader) ile çalışır; GPU kullanılmaz (yavaş 3B) */
const softwareGl = (): boolean => process.env.CP_CREATIVE_SOFTWARE_GL === '1'
const MAX_FILM_BYTES = 300 * 1024 * 1024
/** En uzun iş (video 30 dk) sınırının üstü: bundan eski hazırlık klasörü yarıda kalmış bir işe aittir */
export const STALE_STAGING_MS = 45 * 60_000

/**
 * Uygulama bir oluşturma sürerken kapanırsa (finally çalışmaz) hazırlık klasörü kalır. Her yeni hazırlıktan önce
 * yalnızca CodePartner'ın kendi önekiyle açtığı ve STALE_STAGING_MS'den eski klasörler silinir.
 */
export function cleanStaleStaging(area: string, now = Date.now()): string[] {
  const removed: string[] = []
  let names: string[] = []
  try {
    names = readdirSync(area)
  } catch {
    return removed
  }
  for (const n of names) {
    if (!/^cp-creative-[\w-]+$/.test(n)) continue
    const p = path.join(area, n)
    try {
      if (now - statSync(p).mtimeMs > STALE_STAGING_MS) {
        rmSync(p, { recursive: true, force: true })
        removed.push(n)
      }
    } catch {
      /* başka süreç sildi */
    }
  }
  return removed
}

export const filmInput = z
  .object({
    film: z.string().min(1).max(400).describe('Proje köküne göre, index.html içeren film/tasarım klasörü'),
    mode: z.enum(['stills', 'video']),
    times: z.array(z.number().min(0).max(600)).min(1).max(12).optional().describe('stills: saniye cinsinden kare zamanları'),
    output: z.string().min(1).max(400).describe('stills: proje içinde YENİ klasör; video: proje içinde YENİ .mp4 yolu'),
    size: z.string().regex(SIZE, 'WxH biçiminde olmalı, ör. 1080x1080').optional()
  })
  .strict()
  .superRefine((v, c) => {
    if (v.mode === 'stills' && !v.times?.length) c.addIssue({ code: 'custom', message: 'stills için times gerekli' })
    if (v.mode === 'video' && !/\.mp4$/i.test(v.output)) c.addIssue({ code: 'custom', message: 'video çıktısı .mp4 olmalı' })
    if (v.size) {
      const [w, h] = SIZE.exec(v.size)!.slice(1).map(Number) as [number, number]
      if (w < 64 || h < 64 || w > 4096 || h > 4096 || w % 2 || h % 2) c.addIssue({ code: 'custom', message: 'size 64–4096 arası çift sayılar olmalı' })
    }
  })
export type FilmInput = z.infer<typeof filmInput>

interface LibSpec {
  info: AdapterInfo
  /** Aday kütüphane klasörleri (ilk bulunan) */
  candidates(): string[]
  /** Kütüphaneyi tanıtan dosya (yoksa klasör bu kütüphane değildir) */
  marker: string
  renderScript: (still: boolean) => string
  styles(dir: string): CreativeStyle[]
  extraDeps(dir: string): ReturnType<typeof dep>[]
  /** Sayfa sözleşmesi (modele gösterilir) */
  contract: string
  /** Oluşturucu argümanları ve ortam */
  command(o: { lib: string; film: string; still: boolean; times: number[]; outDir: string; outMp4: string; w: number | null; h: number | null }): { args: string[]; env: NodeJS.ProcessEnv }
  /** Film klasörü kütüphane kökünün içinde olmalı mı (mg-styles: evet → kendi hazırlık alanına kopyalanır) */
  stageInsideLib: boolean
  /** Oluşturucunun stills çıktısını bulduğu yer */
  stillsDir(o: { film: string; outDir: string }): string
  videoFile(o: { film: string; outMp4: string }): string
  deepPage: string
}

function headingOf(file: string): string | null {
  try {
    const head = readFileSync(file, 'utf8').slice(0, 600)
    return /^#\s+(.+)$/m.exec(head)?.[1]?.trim() ?? null
  } catch {
    return null
  }
}

function listFiles(dir: string, re: RegExp): string[] {
  try {
    return readdirSync(dir).filter((n) => re.test(n)).sort()
  } catch {
    return []
  }
}

class CodeFilmAdapter implements CreativeAdapter<typeof filmInput> {
  readonly schema = filmInput
  readonly inputHelp: string
  constructor(private readonly spec: LibSpec) {
    this.inputHelp = [
      '{ film: "<proje içi klasör, index.html içerir>", mode: "stills" | "video", times?: [saniye…] (stills), output: "<stills: yeni klasör | video: yeni .mp4>", size?: "1080x1080" }',
      spec.contract
    ].join('\n')
  }
  get info(): AdapterInfo {
    return this.spec.info
  }

  discover(): Discovery {
    const lib = this.spec.candidates().find((c) => existsSync(path.join(c, this.spec.marker))) ?? null
    const node = findNode()
    const ff = ffmpegCached()
    const deps = [
      dep('library', 'Kütüphane klasörü', !!lib, lib ?? `bulunamadı (aranan: ${this.spec.candidates().join(', ')})`, true, `kütüphaneyi şu klasörlerden birine kurun: ${this.spec.candidates().join(' | ')} (ya da CP_LEMO_DIR / CP_MG_STYLES_DIR ortam değişkeniyle yolunu verin)`),
      dep('node', 'Node.js 20+', !!node && nodeMajor(node.version) >= 20, node ? `${node.version} (${node.exe})` : 'PATH\'te node yok', true, 'nodejs.org adresinden Node.js 20+ (LTS) kurun ve uygulamayı yeniden başlatın')
    ]
    if (lib) {
      deps.push(fileDep('renderer', 'Oluşturucu betiği', path.join(lib, this.spec.renderScript(false)), true, 'kütüphane eksik/bozuk: yeniden klonlayın veya güncelleyin'))
      deps.push(...this.spec.extraDeps(lib))
    }
    deps.push(dep('ffmpeg', 'FFmpeg (video kodlama)', !!ff, ff ? `${ff.version} (${ff.ffmpeg})` : 'bulunamadı — yalnızca sabit kareler üretilebilir', false))
    return { location: lib, license: readLicense(lib), dependencies: deps, styles: lib ? this.spec.styles(lib) : [] }
  }

  risk(a: FilmInput, root: string, d: Discovery): import('@shared/types').ToolRisk {
    const film = resolveWithinRoot(root, a.film)
    const out = resolveWithinRoot(root, a.output)
    const lib = d.location ?? '<kütüphane>'
    const script = path.join(lib, this.spec.renderScript(a.mode === 'stills'))
    return {
      kind: 'exec',
      scope: 'project',
      // Bilinen, sabit oluşturucu betiği; yan etkisi proje içindeki yeni çıktı ve kütüphanenin geçici hazırlık alanı ile sınırlı
      safe: true,
      command: `node ${script} ${a.film} ${a.mode === 'stills' ? `stills ${a.times?.join(',')}` : 'video'} → ${a.output}`,
      paths: [film, out]
    }
  }

  private needReady(d: Discovery, video: boolean): void {
    const missing = d.dependencies.filter((x) => !x.ok && (x.required || (video && x.id === 'ffmpeg')))
    if (missing.length) throw new CreativeError(`${this.info.name} hazır değil: ${missing.map((m) => `${m.label} (${m.detail})`).join('; ')}`, 'unavailable')
  }

  async run(a: FilmInput, ctx: AdapterRunContext, d: Discovery): Promise<AdapterResult> {
    this.needReady(d, a.mode === 'video')
    const lib = d.location!
    const filmAbs = resolveWithinRoot(ctx.projectRoot, a.film)
    if (!existsSync(path.join(filmAbs, 'index.html'))) throw new CreativeError(`${a.film} içinde index.html yok`, 'invalid_input')
    const outAbs = resolveWithinRoot(ctx.projectRoot, a.output)
    if (existsSync(outAbs)) throw new CreativeError(`${a.output} zaten var; farklı bir ad seçin (üzerine yazılmaz)`, 'invalid_input')
    if (dirSize(filmAbs, MAX_FILM_BYTES) > MAX_FILM_BYTES) throw new CreativeError('Film klasörü 300 MB sınırını aşıyor', 'invalid_input')
    const [w, h]: [number | null, number | null] = a.size ? (SIZE.exec(a.size)!.slice(1).map(Number) as [number, number]) : [null, null]
    const still = a.mode === 'stills'
    // Geçici çalışma alanı: çıktılar önce burada oluşur, sonra projeye kopyalanır (yarım dosya projeye düşmez)
    const work = mkdtempSync(path.join(os.tmpdir(), `cp-creative-${this.info.id}-`))
    let staged: string | null = null
    try {
      let film = filmAbs
      if (this.spec.stageInsideLib) {
        // Kütüphane yalnızca kendi kökünü sunar → film CodePartner'ın hazırlık klasörüne kopyalanır, iş bitince silinir.
        // Kütüphanenin diğer dosyalarına dokunulmaz.
        const area = path.join(lib, 'films', '_codepartner')
        staged = path.join(area, path.basename(work))
        if (!isWithin(lib, staged)) throw new CreativeError('Hazırlık alanı kütüphane dışında', 'failed')
        mkdirSync(area, { recursive: true })
        const stale = cleanStaleStaging(area)
        if (stale.length) ctx.progress(`Yarıda kalmış ${stale.length} eski hazırlık klasörü temizlendi`)
        cpSync(filmAbs, staged, { recursive: true, filter: (src) => !/[\\/](node_modules|\.git|out)$/.test(src) })
        film = staged
      }
      const outDir = path.join(work, 'stills')
      const outMp4 = path.join(work, 'video.mp4')
      const { args, env } = this.spec.command({ lib, film, still, times: a.times ?? [], outDir, outMp4, w, h })
      const node = findNode()!
      ctx.progress(`${this.info.name}: ${still ? `${a.times!.length} kare` : 'video'} oluşturuluyor…`)
      const r = await runProcess(node.exe, args, { cwd: lib, env, signal: ctx.signal, timeoutMs: (still ? 5 : 30) * 60_000, onLine: (l) => ctx.progress(l.slice(0, 300)) })
      if (r.cancelled) throw new CreativeError(`${this.info.name} oluşturma iptal edildi`, 'cancelled')
      if (r.code !== 0) throw new CreativeError(procError(r, `${this.info.name} oluşturucusu`), 'failed')
      const outputs: string[] = []
      const rel = (abs: string): string => path.relative(ctx.projectRoot, abs).split(path.sep).join('/')
      if (still) {
        const src = this.spec.stillsDir({ film, outDir })
        const files = listFiles(src, /\.(png|jpe?g)$/i)
        if (!files.length) throw new CreativeError('Oluşturucu kare üretmedi', 'failed')
        mkdirSync(outAbs, { recursive: true })
        for (const f of files) {
          const dst = path.join(outAbs, f)
          copyFileSync(path.join(src, f), dst)
          outputs.push(rel(dst))
        }
      } else {
        const src = this.spec.videoFile({ film, outMp4 })
        if (!existsSync(src) || statSync(src).size < 1024) throw new CreativeError('Oluşturucu video üretmedi', 'failed')
        mkdirSync(path.dirname(outAbs), { recursive: true })
        copyFileSync(src, outAbs)
        outputs.push(rel(outAbs))
      }
      const size = outputs.reduce((s, o) => s + statSync(path.join(ctx.projectRoot, o)).size, 0)
      return {
        output: `${this.info.name}: ${still ? `${outputs.length} kare` : 'video'} oluşturuldu → ${a.output} (${(size / 1024).toFixed(0)} KB${w ? `, ${w}×${h}` : ''}). Yerel, ücretsiz.`,
        outputs,
        costUsd: 0
      }
    } finally {
      rmSync(work, { recursive: true, force: true })
      if (staged) rmSync(staged, { recursive: true, force: true })
    }
  }

  async deepCheck(d: Discovery, signal: AbortSignal): Promise<string> {
    this.needReady(d, false)
    const root = mkdtempSync(path.join(os.tmpdir(), `cp-creative-health-${this.info.id}-`))
    try {
      mkdirSync(path.join(root, 'film'))
      writeFileSync(path.join(root, 'film', 'index.html'), this.spec.deepPage)
      const r = await this.run({ film: 'film', mode: 'stills', times: [0.5], output: 'out', size: '320x180' }, { projectRoot: root, signal, progress: () => {} }, d)
      return `gerçek oluşturma: 1 kare (${r.outputs[0]?.split('/').pop()})`
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  }

  readStyle(d: Discovery, styleId: string): string | null {
    if (!d.location) return null
    const s = d.styles.find((x) => x.id === styleId)
    if (!s) return null
    const abs = path.resolve(d.location, s.file)
    if (!isWithin(d.location, abs) || !existsSync(abs)) return null
    return readFileSync(abs, 'utf8')
  }
}

const TEST_PAGE_MG = `<!doctype html><html><head><meta charset="utf-8"><style>html,body{margin:0;background:#101820}#b{position:absolute;width:80px;height:80px;background:#f2aa4c;top:50px}</style></head>
<body><div id="b"></div><script>window.DEMO={width:320,height:180,fps:10,duration:1};window.renderAt=async(t)=>{document.getElementById('b').style.left=(20+t*200)+'px'};window.__ready=true</script></body></html>`

const TEST_PAGE_LEMO = `<!doctype html><html><head><meta charset="utf-8"><style>html,body{margin:0;background:#101820}#b{position:absolute;width:80px;height:80px;background:#f2aa4c;top:50px}</style></head>
<body><div id="b"></div><script>window.DUR=1;window.render=(t)=>{document.getElementById('b').style.left=(20+t*200)+'px'};window.READY=true</script></body></html>`

export function mgStylesAdapter(): CreativeAdapter {
  return new CodeFilmAdapter({
    info: {
      id: 'mg-styles',
      name: 'mg-styles-15 (motion design)',
      description: 'Hareketli tasarım stilleri (flat vector, aurora/glass, Bauhaus, izometrik, synthwave, HUD…). Sayfa koddan yazılır, kütüphanenin headless Chrome oluşturucusu ile sabit kare (PNG) ya da 10–20 sn MP4 üretilir.',
      category: 'design_styling',
      categories: ['design_styling', 'marketing_creatives', 'brand_design'],
      tasks: ['design_styling', 'motion_design', 'ad_creative', 'social_visual', 'brand_design'],
      models: ['headless Chrome (puppeteer-core)', 'FFmpeg'],
      execMode: 'local',
      cost: 'free',
      internet: false,
      resources: { gpu: true, vramMB: 600, basis: 'tahmin: headless Chrome WebGL/GPU süreci (ölçülmedi)', typicalSec: 60 },
      quality: { motion_design: 0.85, design_styling: 0.8, social_visual: 0.75, ad_creative: 0.7, brand_design: 0.7 }
    },
    candidates: () => [process.env.CP_MG_STYLES_DIR, path.join(homeDir(), 'mg-styles-15')].filter((x): x is string => !!x),
    marker: path.join('harness', 'render.mjs'),
    renderScript: () => path.join('harness', 'render.mjs'),
    styles: (dir) => listFiles(path.join(dir, 'prompts'), /^\d+-.+\.md$/).map((f) => ({ id: f.replace(/\.md$/, ''), name: headingOf(path.join(dir, 'prompts', f)) ?? f.replace(/\.md$/, ''), file: `prompts/${f}` })),
    extraDeps: (dir) => {
      const chrome = findChrome()
      return [
        fileDep('puppeteer', 'puppeteer-core (node_modules)', path.join(dir, 'node_modules', 'puppeteer-core', 'package.json'), true, `${dir} klasöründe şunu çalıştırın: npm install`),
        dep('chrome', 'Google Chrome (MG_CHROME)', !!chrome, chrome ?? 'Chrome bulunamadı', true, 'Google Chrome kurun ya da MG_CHROME ortam değişkenine chrome.exe yolunu verin'),
        fileDep('prompts', 'Stil istemleri (prompts/)', path.join(dir, 'prompts')),
        fileDep('rubric', 'İnceleme ölçütü (rubric.md)', path.join(dir, 'rubric.md'), false)
      ]
    },
    contract:
      'Sayfa sözleşmesi (mg-styles): index.html; window.DEMO = {width, height, fps, duration}; window.renderAt = async (t) => {…} (tüm hareket t\'nin saf fonksiyonu); hazır olunca window.__ready = true. Betik klasik <script>: üst düzeyde await KULLANMA (sayfa hatası olursa __ready hiç gelmez ve oluşturucu dakikalarca bekleyip başarısız olur). ' +
      'Kütüphane dosyalarına mutlak URL: /node_modules/…, /lib/…. Türkçe metin için Latin Extended içeren yazı tipini film klasörüne koy (assets/fonts/fonts.css kullanma: dosyaları yok). Stil kılavuzu: creative_catalog style.',
    command: ({ lib, film, still, times, w, h }) => {
      const rel = path.relative(lib, film).split(path.sep).join('/')
      const args = [path.join(lib, 'harness', 'render.mjs'), rel]
      if (still) args.push('--stills', times.join(','))
      if (w && h) args.push('--w', String(w), '--h', String(h))
      if (!still) args.push('--noaudio')
      const ff = ffmpegCached()
      const env: NodeJS.ProcessEnv = { ...process.env, MG_CHROME: findChrome() ?? '', PATH: ff ? `${path.dirname(ff.ffmpeg)}${path.delimiter}${process.env.PATH ?? ''}` : process.env.PATH }
      // GPU başka bir uygulamayla meşgulken (ör. Unreal) yazılım GL'si: GPU belleğine dokunmaz, 2B sayfalarda çıktı aynıdır
      if (softwareGl()) env.MG_GPU_ARGS = '--use-gl=angle --use-angle=swiftshader --no-sandbox'
      return { args, env }
    },
    stageInsideLib: true,
    stillsDir: ({ film }) => path.join(film, 'out', 'stills'),
    videoFile: ({ film }) => path.join(film, 'out', 'video.mp4'),
    deepPage: TEST_PAGE_MG
  })
}

export function lemoOpuscarAdapter(): CreativeAdapter {
  return new CodeFilmAdapter({
    info: {
      id: 'lemo-opuscar',
      name: 'Lemo-Opuscar (film stilleri)',
      description: 'Koddan film stilleri (dark keynote, swiss motion, glass product, ukiyo-e, watercolor…). Sayfa koddan yazılır, kütüphanenin oluşturucusu (Playwright headless Chrome) ile sabit kare (JPG) ya da sessiz MP4 üretilir.',
      category: 'design_styling',
      categories: ['design_styling', 'marketing_creatives', 'brand_design'],
      tasks: ['design_styling', 'motion_design', 'ad_creative', 'social_visual', 'brand_design'],
      models: ['headless Chrome (playwright-core)', 'FFmpeg'],
      execMode: 'local',
      cost: 'free',
      internet: false,
      resources: { gpu: true, vramMB: 600, basis: 'tahmin: headless Chrome WebGL/GPU süreci (ölçülmedi)', typicalSec: 90 },
      quality: { design_styling: 0.85, motion_design: 0.8, ad_creative: 0.75, brand_design: 0.75, social_visual: 0.7 }
    },
    candidates: () =>
      [process.env.CP_LEMO_DIR, path.join(homeDir(), 'lemo-opuscar'), path.join(homeDir(), '.claude', 'plugins', 'marketplaces', 'lemolab')].filter((x): x is string => !!x),
    marker: path.join('core', 'render', 'still.mjs'),
    renderScript: (still) => path.join('core', 'render', still ? 'still.mjs' : 'video.mjs'),
    styles: (dir) =>
      listFiles(path.join(dir, 'styles'), /^[a-z0-9][a-z0-9-]*$/)
        .filter((s) => existsSync(path.join(dir, 'styles', s, 'STYLE.md')))
        .map((s) => ({ id: s, name: headingOf(path.join(dir, 'styles', s, 'STYLE.md')) ?? s, file: `styles/${s}/STYLE.md` })),
    extraDeps: (dir) => {
      const shell = findPlaywrightShell()
      const kokoro = path.join(dir, 'core', 'tts', 'kokoro-v1.0.onnx')
      return [
        fileDep('playwright', 'playwright-core (node_modules)', path.join(dir, 'node_modules', 'playwright-core', 'package.json'), true, `${dir} klasöründe şunu çalıştırın: npm install`),
        dep('headless-shell', 'Playwright headless Chrome', !!shell, shell ?? 'ms-playwright/chromium_headless_shell bulunamadı', true, `${dir} klasöründe (önce npm install) şunu çalıştırın: npx playwright install chromium-headless-shell — ya da PLAYWRIGHT_CHROME ortam değişkenine headless_shell yolunu verin`),
        dep('voice', 'Kokoro ses modeli (anlatım katmanı)', existsSync(kokoro), existsSync(kokoro) ? kokoro : 'kurulu değil — kütüphanenin İngilizce anlatımı kullanılamaz (Türkçe anlatım için CodePartner TTS)', false),
        fileDep('venv', 'Python .venv (ses/miks araçları)', path.join(dir, '.venv'), false)
      ]
    },
    contract:
      'Sayfa sözleşmesi (Lemo-Opuscar): index.html; window.DUR = saniye; window.render = (t) => {…} (deterministik); yazı tipleri/görseller yüklenince window.READY = true. Klasik <script> içinde üst düzeyde await KULLANMA (sayfa hatası işi durdurur). ' +
      'Kütüphane dosyalarına mutlak URL: /core/lib.js, /node_modules/three/…. Film klasörü projede kalır (/@film/ altında sunulur). Ses karışımı bu entegrasyonda yok: video sessizdir. Stil kılavuzu: creative_catalog style.',
    command: ({ lib, film, still, times, outDir, outMp4, w, h }) => {
      const size = w && h ? ['--size', `${w}x${h}`] : []
      const args = still
        ? [path.join(lib, 'core', 'render', 'still.mjs'), film, ...times.map((t) => t.toFixed(2)), '--out', outDir, ...size]
        : [path.join(lib, 'core', 'render', 'video.mjs'), film, '--out', outMp4, ...size]
      const ff = ffmpegCached()
      const env: NodeJS.ProcessEnv = { ...process.env, PATH: ff ? `${path.dirname(ff.ffmpeg)}${path.delimiter}${process.env.PATH ?? ''}` : process.env.PATH }
      if (softwareGl()) env.LEMO_ANGLE = 'swiftshader'
      return { args, env }
    },
    stageInsideLib: false,
    stillsDir: ({ outDir }) => outDir,
    videoFile: ({ outMp4 }) => outMp4,
    deepPage: TEST_PAGE_LEMO
  })
}
