// Aşama 10.8: CodePartner'ın kendi yerel servislerine bağlanan yaratıcı adaptörler.
// - zimage: mevcut Z-Image Turbo (ComfyUI) görsel üretimi; yeniden yazılmadı, ToolContext'teki Free Mode sarmalı
//   ve ComfyUI'nin kendi kaynak kapısı (gateImage) aynen kullanılır.
// - composition: görsel kompozisyon analizi. Görsel, oturum modeline (vision) ek olarak verilir; analiz LLM'in tek
//   geçiş noktasından (modelStream) geçer, yani model maliyeti ve Free Mode denetimi orada yapılır.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { z } from 'zod'
import { resolveWithinRoot } from '../../security/paths'
import { ffmpegCached } from '../../video/ffmpeg'
import { CreativeError, procError, runProcess, type AdapterRunContext, type CreativeAdapter, type Discovery } from '../adapter'
import { dep, homeDir } from '../env'

export interface ZImageDeps {
  installed(): boolean
  enabled(): boolean
  /** Ölçülmüş VRAM (Kaynak yöneticisi); yoksa null */
  measuredMB(): number | null
}

const zInput = z
  .object({
    prompt: z.string().trim().min(3).max(4000),
    output: z.string().min(5).max(400).regex(/\.png$/i, 'Çıktı .png olmalı'),
    width: z.number().int().min(256).max(2048).multipleOf(16).optional(),
    height: z.number().int().min(256).max(2048).multipleOf(16).optional(),
    seed: z.number().int().min(0).max(2 ** 48).optional()
  })
  .strict()

export function zImageAdapter(d: ZImageDeps): CreativeAdapter<typeof zInput> {
  return {
    info: {
      id: 'z-image',
      name: 'Z-Image Turbo (ComfyUI)',
      description: 'Metinden fotogerçekçi/illüstratif görsel üretimi (yerel ComfyUI). Sosyal medya ve reklam görselleri için boyut seçilebilir; görsel içi yazılarda Türkçe karakterler bozulabilir.',
      category: 'image_generation',
      categories: ['image_generation', 'marketing_creatives'],
      tasks: ['image_generation', 'social_visual', 'ad_creative'],
      models: ['Z-Image Turbo (int8 difüzyon + fp8 metin kodlayıcı)', 'ComfyUI 127.0.0.1'],
      execMode: 'local',
      cost: 'free',
      internet: false,
      get resources() {
        const m = d.measuredMB()
        return { gpu: true, vramMB: m ?? 7500, basis: m ? 'Kaynak yöneticisi ölçümü' : 'tahmin (COMFY_EST_MB, henüz ölçülmedi)', typicalSec: 30 }
      },
      quality: { image_generation: 0.9, social_visual: 0.7, ad_creative: 0.6 },
      selfGated: true
    },
    schema: zInput,
    inputHelp: '{ prompt: "<ayrıntılı, tercihen İngilizce istem>", output: "<proje içi yeni .png>", width?: 256–2048 (16\'nın katı), height?, seed? }',
    discover(): Discovery {
      const installed = d.installed()
      return {
        location: installed ? path.join(process.env.APPDATA || path.join(homeDir(), 'AppData', 'Roaming'), 'CodePartner', 'runtimes', 'comfyui') : null,
        license: {
          id: 'Apache-2.0',
          commercial: 'allowed',
          note: 'Z-Image Turbo modeli Apache-2.0 (CodePartner kurulum kaydı, Aşama 10.2); ComfyUI GPL-3.0 — ayrı süreç olarak çalışır, CodePartner ile birlikte dağıtılmaz. Üretilen görsellerin ticari kullanımı model lisansınca kısıtlanmaz; içerikteki marka/kişi hakları kullanıcıya aittir.',
          source: 'src/main/image/comfy-install.ts'
        },
        dependencies: [
          dep('comfyui', 'ComfyUI + Z-Image Turbo kurulumu', installed, installed ? 'kurulu' : 'kurulu değil (karttaki Kur düğmesiyle, kullanıcı onayıyla)'),
          dep('setting', 'Görsel üretimi ayarı', d.enabled(), d.enabled() ? 'açık' : 'kapalı (karttaki "Görsel üretimini aç" düğmesiyle)')
        ],
        styles: []
      }
    },
    risk: (a, root) => ({ kind: 'write', scope: 'project', paths: [resolveWithinRoot(root, a.output)] }),
    precheck: (ctx) => (ctx.image ? null : 'Görsel üretimi bu oturumda kapalı ya da kurulu değil'),
    async run(a, ctx) {
      if (!ctx.image) throw new CreativeError('Görsel üretimi kapalı veya kurulu değil', 'unavailable')
      const abs = resolveWithinRoot(ctx.projectRoot, a.output)
      if (existsSync(abs)) throw new CreativeError(`${a.output} zaten var; farklı bir ad seçin`, 'invalid_input')
      const s = ctx.image.settings
      ctx.progress('Z-Image Turbo: görsel üretiliyor…')
      const { png, result } = await ctx.image.generate({ prompt: a.prompt, width: a.width ?? s.width, height: a.height ?? s.height, steps: s.steps, seed: a.seed }, ctx.signal)
      if (png.subarray(1, 4).toString('latin1') !== 'PNG') throw new CreativeError('Üretilen dosya geçerli bir PNG değil', 'failed')
      mkdirSync(path.dirname(abs), { recursive: true })
      writeFileSync(abs, png, { flag: 'wx' })
      return {
        output: `Görsel oluşturuldu: ${a.output} (${result.width}×${result.height}, ${result.model}, ${result.steps} adım, seed ${result.seed}; ${result.elapsedSec.toFixed(1)} sn). Yerel, ücretsiz.`,
        outputs: [a.output],
        costUsd: 0
      }
    }
  }
}

const aInput = z
  .object({
    image: z.string().min(1).max(400).regex(/\.(png|jpe?g|webp)$/i, 'png/jpg/webp olmalı'),
    focus: z.string().trim().max(500).optional().describe('Özellikle bakılacak nokta (ör. "marka renkleri", "okunabilirlik")')
  })
  .strict()

/** Kompozisyon ölçütleri (CodePartner'ın kendi listesi; mg-styles rubric.md'den alıntı değildir) */
const RUBRIC = [
  'Görsel hiyerarşi: göz önce nereye gidiyor, ana mesaj ilk bakışta okunuyor mu?',
  'Kompozisyon: denge, hizalama ızgarası, üçler kuralı / merkez, kenar boşlukları ve nefes alanı',
  'Tipografi: okunabilirlik (küçük ekranda da), yazı tipi uyumu, satır uzunluğu, Türkçe karakterlerin doğru çizimi',
  'Renk: kontrast (WCAG ~4.5:1 metin için), palet tutarlılığı, marka renkleri verildiyse uyum',
  'Odak ve sadelik: gereksiz öğe, dağınıklık; tek bir çağrı (CTA) net mi?',
  'Platforma uygunluk: en-boy oranı, güvenli alan (Reels/Story arayüz örtüşmesi), küçük önizlemede okunurluk',
  'Teknik kusurlar: bozuk metin, yapay zekâ artefaktları, kırpılmış öğeler, düşük çözünürlük'
]

export function compositionAdapter(): CreativeAdapter<typeof aInput> {
  return {
    info: {
      id: 'composition-analysis',
      name: 'Görsel kompozisyon analizi',
      description: 'Projedeki bir görseli (üretilmiş kare, afiş, sosyal medya görseli) oturum modeline vision girdisi olarak verir ve kompozisyon/tipografi/renk/platform ölçütleriyle incelettirir. Oturum modelinin görsel girdi desteği gerekir.',
      category: 'creative_analysis',
      categories: ['creative_analysis'],
      tasks: ['composition_analysis'],
      models: ['Oturumun vision destekli modeli'],
      execMode: 'local',
      cost: 'free',
      internet: false,
      resources: { gpu: false, vramMB: 0, basis: 'ek model yüklemez; analiz oturum modeliyle yapılır', typicalSec: 15 },
      quality: { composition_analysis: 0.8 }
    },
    schema: aInput,
    inputHelp: '{ image: "<proje içi .png/.jpg/.webp>", focus?: "<bakılacak nokta>" } — sonuç görsel ek olarak sana döner; ölçütlere göre sen değerlendirirsin.',
    discover(): Discovery {
      const ff = ffmpegCached()
      return {
        location: null,
        license: { id: 'CodePartner', commercial: 'allowed', note: 'Ek bileşen yok; değerlendirme oturum modeliyle yapılır (modelin kendi lisansı geçerli).', source: null },
        dependencies: [dep('ffmpeg', 'FFmpeg (jpg/webp → png dönüştürme)', !!ff, ff ? ff.version : 'bulunamadı — yalnızca .png incelenebilir', false)],
        styles: []
      }
    },
    risk: (a, root) => ({ kind: 'read', scope: 'project', paths: [resolveWithinRoot(root, a.image)] }),
    precheck: (ctx) => (ctx.vision === 'yes' ? null : ctx.vision === 'no' ? 'Oturum modeli görsel girdi desteklemiyor' : 'Oturum modelinin vision desteği bilinmiyor'),
    async run(a, ctx) {
      if (!ctx.saveImage) throw new CreativeError('Görsel eki bu bağlamda kullanılamıyor', 'unavailable')
      const abs = resolveWithinRoot(ctx.projectRoot, a.image)
      if (!existsSync(abs)) throw new CreativeError(`${a.image} bulunamadı`, 'invalid_input')
      if (statSync(abs).size > 25 * 1024 * 1024) throw new CreativeError('Görsel 25 MB sınırını aşıyor', 'invalid_input')
      let png = /\.png$/i.test(abs) ? readFileSync(abs) : null
      // Büyük ya da png olmayan görsel: FFmpeg ile en fazla 1568 px PNG'ye çevrilir (eklerin tek biçimi PNG)
      if (!png || png.length > 6 * 1024 * 1024) {
        const ff = ffmpegCached()
        if (!ff) throw new CreativeError('png dışı/büyük görsel için FFmpeg gerekli', 'unavailable')
        const tmp = mkdtempSync(path.join(os.tmpdir(), 'cp-analysis-'))
        try {
          const out = path.join(tmp, 'a.png')
          const r = await runProcess(ff.ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', '-i', abs, '-vf', "scale='min(1568,iw)':-2", '-frames:v', '1', out], { cwd: tmp, signal: ctx.signal, timeoutMs: 60_000 })
          if (r.code !== 0 || !existsSync(out)) throw new CreativeError(procError(r, 'Görsel dönüştürme'), r.cancelled ? 'cancelled' : 'failed')
          png = readFileSync(out)
        } finally {
          rmSync(tmp, { recursive: true, force: true })
        }
      }
      const id = ctx.saveImage(png)
      return {
        output: [
          `Görsel ek olarak verildi: ${a.image}. Aşağıdaki ölçütlerle değerlendir; her madde için gözlem + somut düzeltme öner, sonunda 1–10 genel puan ver.`,
          ...RUBRIC.map((r, i) => `${i + 1}. ${r}`),
          a.focus ? `Özel odak: ${a.focus}` : ''
        ]
          .filter(Boolean)
          .join('\n'),
        outputs: [],
        attachments: [id],
        costUsd: 0
      }
    }
  }
}
