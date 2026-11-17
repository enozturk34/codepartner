// Medya araçları (Aşama 10.1): Türkçe metinden konuşma (yerel TTS). Çıktı yalnızca proje içinde yeni bir .wav dosyası olabilir.
import { existsSync, mkdirSync, statSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { z } from 'zod'
import { resolveWithinRoot } from '../security/paths'
import { defineTool, ToolError, type ToolDefinition } from './types'
import { TTS_STYLE_LABEL } from '@shared/types'

const STYLES = ['neutral', 'angry', 'calm', 'cheerful', 'empathetic', 'sad', 'surprised'] as const

export const textToSpeech = defineTool({
  name: 'text_to_speech',
  description:
    'Türkçe metni yerel ses modeliyle (EMA Lightning veya Ahenk Cep) seslendirir ve proje içinde YENİ bir .wav dosyasına yazar. ' +
    'Ses tamamen bu bilgisayarda üretilir. engine verilmezse kullanıcının ayarı kullanılır. style yalnızca ahenk-cep motorunda geçerlidir ' +
    '(neutral, calm, cheerful, empathetic, sad, surprised, angry). Var olan dosyanın üzerine yazmaz.',
  category: 'media',
  schema: z.object({
    text: z.string().trim().min(1).max(5000).describe('Seslendirilecek Türkçe metin (sayılar, tarihler, para birimleri otomatik okunur)'),
    path: z
      .string()
      .min(5)
      .max(500)
      .regex(/\.wav$/i, 'Çıktı .wav uzantılı olmalı')
      .describe('Proje köküne göre çıktı yolu, ör. "ses/tanitim.wav"'),
    engine: z.enum(['ema', 'ahenk-cep']).optional(),
    style: z.enum(STYLES).optional(),
    speed: z.number().min(0.5).max(2).optional()
  }),
  risk: (a, c) => ({ kind: 'write', scope: 'project', paths: [resolveWithinRoot(c.projectRoot, a.path)] }),
  summarize: (a) => `Seslendir → ${a.path}${a.style ? ` (${TTS_STYLE_LABEL[a.style]})` : ''}: ${a.text.replace(/\s+/g, ' ').slice(0, 60)}`,
  async execute(a, ctx) {
    if (!ctx.voice) throw new ToolError('Türkçe ses özelliği kapalı veya kurulu değil (Ayarlar → Ses).')
    const abs = resolveWithinRoot(ctx.projectRoot, a.path)
    if (existsSync(abs)) throw new ToolError(`${a.path} zaten var; farklı bir dosya adı seçin.`)
    const s = ctx.voice.settings
    const engine = a.engine ?? s.engine
    if (a.style && engine !== 'ahenk-cep') throw new ToolError('Duygu stili yalnızca ahenk-cep motorunda kullanılabilir.')
    const r = await ctx.voice.speak({
      text: a.text,
      absPath: abs,
      engine,
      style: engine === 'ahenk-cep' ? (a.style ?? s.style) : undefined,
      speed: a.speed ?? s.speed,
      steps: s.steps
    })
    const bytes = statSync(abs).size
    const change = ctx.recordChange({ path: a.path, op: 'create', before: null, after: null })
    return {
      output: `Ses dosyası oluşturuldu: ${a.path} (${r.durationSec.toFixed(1)} sn, ${r.sampleRate / 1000} kHz, ${(bytes / 1024).toFixed(0)} KB; motor ${engine}${r.style ? `, stil ${r.style}` : ''}; üretim ${r.elapsedSec.toFixed(1)} sn)`,
      fileChangeId: change.id
    }
  }
}) as ToolDefinition

export const generateImage = defineTool({
  name: 'generate_image',
  description:
    'Metin isteminden yerel görsel modeliyle (Z-Image Turbo, ComfyUI) PNG görsel üretir ve proje içinde YENİ bir .png dosyasına yazar. ' +
    'Görsel tamamen bu bilgisayarda üretilir. İstem ayrıntılı olmalı (konu, kompozisyon, ışık, stil); İngilizce istemler genelde daha iyi sonuç verir. ' +
    'Görsel içindeki yazılar için Türkçe karakterler bozulabilir. Var olan dosyanın üzerine yazmaz.',
  category: 'media',
  schema: z.object({
    prompt: z.string().trim().min(3).max(4000).describe('Görsel istemi'),
    path: z
      .string()
      .min(5)
      .max(500)
      .regex(/\.png$/i, 'Çıktı .png uzantılı olmalı')
      .describe('Proje köküne göre çıktı yolu, ör. "assets/kapak.png"'),
    width: z.number().int().min(256).max(2048).multipleOf(16).optional(),
    height: z.number().int().min(256).max(2048).multipleOf(16).optional(),
    seed: z.number().int().min(0).max(2 ** 48).optional()
  }),
  risk: (a, c) => ({ kind: 'write', scope: 'project', paths: [resolveWithinRoot(c.projectRoot, a.path)] }),
  summarize: (a) => `Görsel üret → ${a.path}: ${a.prompt.replace(/\s+/g, ' ').slice(0, 70)}`,
  async execute(a, ctx) {
    if (!ctx.image) throw new ToolError('Görsel üretimi kapalı veya kurulu değil (Ayarlar → Görsel üretimi).')
    const abs = resolveWithinRoot(ctx.projectRoot, a.path)
    if (existsSync(abs)) throw new ToolError(`${a.path} zaten var; farklı bir dosya adı seçin.`)
    const s = ctx.image.settings
    const { png, result } = await ctx.image.generate({ prompt: a.prompt, width: a.width ?? s.width, height: a.height ?? s.height, steps: s.steps, seed: a.seed }, ctx.signal)
    if (png.subarray(1, 4).toString('latin1') !== 'PNG') throw new ToolError('Üretilen dosya geçerli bir PNG değil')
    mkdirSync(path.dirname(abs), { recursive: true })
    writeFileSync(abs, png, { flag: 'wx' })
    const change = ctx.recordChange({ path: a.path, op: 'create', before: null, after: null })
    return {
      output: `Görsel oluşturuldu: ${a.path} (${result.width}×${result.height}, ${(png.length / 1024).toFixed(0)} KB, ${result.model}, ${result.steps} adım, seed ${result.seed}; üretim ${result.elapsedSec.toFixed(1)} sn)`,
      fileChangeId: change.id
    }
  }
}) as ToolDefinition

const IMAGE_EXT = /\.(png|jpe?g|webp)$/i

export const createVideo = defineTool({
  name: 'create_video',
  description:
    'Sahnelerden Türkçe anlatımlı bir MP4 video oluşturur: her sahnede bir görsel (imagePrompt ile yerel Z-Image üretimi VEYA projedeki ' +
    'var olan bir görsel), anlatım yerel Türkçe sesle seslendirilir, altyazı ve yavaş kamera hareketi eklenir. Tamamen bu bilgisayarda üretilir; ' +
    'birkaç dakika sürebilir. Sahne başına anlatım 1–3 cümle olmalı. imagePrompt İngilizce ve ayrıntılı olursa daha iyi sonuç verir. ' +
    'Çıktı proje içinde YENİ bir .mp4 dosyasıdır (altyazı varsa aynı adla .srt de yazılır).',
  category: 'media',
  timeoutSec: 30 * 60,
  schema: z.object({
    path: z.string().min(5).max(500).regex(/\.mp4$/i, 'Çıktı .mp4 uzantılı olmalı').describe('Proje köküne göre çıktı yolu, ör. "video/tanitim.mp4"'),
    scenes: z
      .array(
        z.object({
          narration: z.string().trim().max(1500).optional().describe('Bu sahnede seslendirilecek Türkçe metin'),
          imagePrompt: z.string().trim().min(3).max(4000).optional().describe('Üretilecek görselin istemi'),
          image: z.string().min(1).max(500).regex(IMAGE_EXT, 'Görsel png/jpg/webp olmalı').optional().describe('Projedeki var olan görselin yolu'),
          style: z.enum(STYLES).optional().describe('Ahenk Cep motorunda anlatımın duygusu')
        })
      )
      .min(1)
      .max(12),
    format: z.enum(['16:9', '9:16', '1:1']).optional(),
    subtitles: z.boolean().optional()
  }),
  risk: (a, c) => {
    const out = resolveWithinRoot(c.projectRoot, a.path)
    // Girdi görselleri de proje içinde olmalı (okuma). Denetim run-1: risk yollarına eklenir → yasaklı yol/dizin kuralları uygulanır
    const inputs = a.scenes.filter((s) => s.image).map((s) => resolveWithinRoot(c.projectRoot, s.image!))
    return { kind: 'write', scope: 'project', paths: [out, out.replace(/\.mp4$/i, '.srt'), ...inputs] }
  },
  summarize: (a) => {
    const imgs = a.scenes.filter((s) => s.image).map((s) => s.image)
    return `Video oluştur → ${a.path} (${a.scenes.length} sahne${a.format ? `, ${a.format}` : ''})${imgs.length ? ` ← ${imgs.join(', ')}` : ''}`
  },
  async execute(a, ctx) {
    if (!ctx.video) throw new ToolError('Video üretimi kapalı veya hazır değil (Ayarlar → Video üretimi: FFmpeg ve Türkçe ses gerekir).')
    const abs = resolveWithinRoot(ctx.projectRoot, a.path)
    if (existsSync(abs)) throw new ToolError(`${a.path} zaten var; farklı bir dosya adı seçin.`)
    const scenes = a.scenes.map((s, i) => {
      if (s.image && s.imagePrompt) throw new ToolError(`Sahne ${i + 1}: image ve imagePrompt birlikte verilemez`)
      const image = s.image ? resolveWithinRoot(ctx.projectRoot, s.image) : undefined
      if (image && !existsSync(image)) throw new ToolError(`Sahne ${i + 1}: ${s.image} bulunamadı`)
      return { narration: s.narration, imagePrompt: s.imagePrompt, image, style: s.style }
    })
    const v = ctx.video.settings
    mkdirSync(path.dirname(abs), { recursive: true })
    const r = await ctx.video.create({ scenes, format: a.format ?? v.format, subtitles: a.subtitles ?? v.subtitles, motion: v.motion }, abs, ctx.signal)
    const change = ctx.recordChange({ path: a.path, op: 'create', before: null, after: null })
    if (r.srtPath) {
      const rel = path.relative(ctx.projectRoot, r.srtPath).split(path.sep).join('/')
      ctx.recordChange({ path: rel, op: 'create', before: null, after: null })
    }
    return {
      output: `Video oluşturuldu: ${a.path} (${r.durationSec.toFixed(1)} sn, ${r.width}×${r.height}, ${r.scenes} sahne, ${(r.sizeBytes / 1048576).toFixed(1)} MB; üretim ${r.elapsedSec.toFixed(0)} sn)${r.srtPath ? ' + altyazı .srt' : ''}`,
      fileChangeId: change.id
    }
  }
}) as ToolDefinition

export const MEDIA_TOOLS: ToolDefinition[] = [textToSpeech, generateImage, createVideo]
