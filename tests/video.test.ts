// Aşama 10.3: anlatımlı video — FFmpeg argümanları, altyazı, sahne doğrulama, hat düzenlemesi (FFmpeg varsa gerçek,
// model yerine sentetik görsel/ses), create_video aracı ve IPC şeması.
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { buildSrt, concatArgs, concatList, CUE_CHARS, sceneClipArgs, sceneCues, srtTime } from '../src/main/video/compose'
import { createVideo, validateScenes, type VideoDeps } from '../src/main/video/video-service'
import { findFfmpeg, probe, type FfmpegInfo } from '../src/main/video/ffmpeg'
import { createDefaultRegistry } from '../src/main/tools/registry'
import { ProjectFiles } from '../src/main/tools/project-files'
import { PtyManager } from '../src/main/terminal/pty-manager'
import { DEFAULT_SETTINGS } from '../src/main/settings'
import { invokeSchemas } from '../src/main/ipc/schemas'
import type { ToolContext, VideoContext } from '../src/main/tools/types'

/** 16-bit mono PCM WAV (sinüs) */
function wav(seconds: number, sr = 48000): Buffer {
  const n = Math.round(seconds * sr)
  const b = Buffer.alloc(44 + n * 2)
  b.write('RIFF', 0)
  b.writeUInt32LE(36 + n * 2, 4)
  b.write('WAVEfmt ', 8)
  b.writeUInt32LE(16, 16)
  b.writeUInt16LE(1, 20)
  b.writeUInt16LE(1, 22)
  b.writeUInt32LE(sr, 24)
  b.writeUInt32LE(sr * 2, 28)
  b.writeUInt16LE(2, 32)
  b.writeUInt16LE(16, 34)
  b.write('data', 36)
  b.writeUInt32LE(n * 2, 40)
  for (let i = 0; i < n; i++) b.writeInt16LE(Math.round(Math.sin((i / sr) * 2 * Math.PI * 440) * 8000), 44 + i * 2)
  return b
}

describe('FFmpeg argümanları ve altyazı', () => {
  it('kamera hareketli sahne: zoompan, kare sayısı, solma, ses dolgusu, H.264/AAC', () => {
    const a = sceneClipArgs({ image: 'i.png', audio: 'v.wav', durationSec: 2.5, width: 1920, height: 1080, motion: true, zoomIn: true, out: 'c.mp4' })
    const fc = a[a.indexOf('-filter_complex') + 1]!
    expect(fc).toContain('zoompan=z=\'min(1+0.10*on/75,1.10)\'')
    expect(fc).toContain('d=75:s=1920x1080:fps=30')
    expect(fc).toContain('fade=t=out:st=2.2:d=0.3')
    expect(fc).toContain('[1:a]aresample=48000,aformat=channel_layouts=stereo,apad[a]')
    expect(a.slice(a.indexOf('-t'), a.indexOf('-t') + 2)).toEqual(['-t', '2.5'])
    expect(a).toEqual(expect.arrayContaining(['libx264', 'aac', '-ar', '48000', '-ac', '2']))
    expect(a.at(-1)).toBe('c.mp4')
    // Uzaklaşma ve hareketsiz/sessiz sahne
    expect(sceneClipArgs({ image: 'i.png', audio: null, durationSec: 3, width: 1080, height: 1920, motion: true, zoomIn: false, out: 'o' }).join(' ')).toContain('max(1.10-0.10*on/90,1.0)')
    const still = sceneClipArgs({ image: 'i.png', audio: null, durationSec: 3, width: 1080, height: 1080, motion: false, zoomIn: true, out: 'o' })
    expect(still.slice(0, 2)).toEqual(['-loop', '1'])
    expect(still).toContain('anullsrc=r=48000:cl=stereo')
    expect(still.join(' ')).not.toContain('zoompan')
  })

  it('birleştirme: altyazı göreli dosyadan yakılır, yoksa akış kopyalanır', () => {
    const burn = concatArgs('list.txt', 'out.mp4', true, 1080)
    expect(burn.join(' ')).toMatch(/subtitles=subs\.srt:force_style='FontName=Segoe UI,FontSize=16,[^']*MarginV=24'/)
    expect(burn).toEqual(expect.arrayContaining(['-c:a', 'copy', '-movflags', '+faststart']))
    expect(concatArgs('list.txt', 'o.mp4', true, 1920).join(' ')).toContain('FontSize=11')
    const copy = concatArgs('list.txt', 'o.mp4', false, 1080)
    expect(copy).toEqual(expect.arrayContaining(['-c', 'copy']))
    expect(copy.join(' ')).not.toContain('subtitles')
    expect(concatList(['C:\\a b\\c.mp4', "d'e.mp4"])).toBe("file 'C:/a b/c.mp4'\nfile 'd'\\''e.mp4'\n")
  })

  it('SRT zamanı ve sahne altyazıları (uzunlukla orantılı süre, iki satır, karakter sınırı)', () => {
    expect(srtTime(0)).toBe('00:00:00,000')
    expect(srtTime(3723.4567)).toBe('01:02:03,457')
    const text = 'İstanbul’un tarihi tramvayı, akşam ışıkları altında Taksim’den Tünel’e doğru ilerliyor. Yolcular pencereden Beyoğlu’nu izliyor.'
    const cues = sceneCues(text, 10, 8, CUE_CHARS['16:9'])
    expect(cues.length).toBeGreaterThan(1)
    expect(cues[0]!.start).toBe(10)
    expect(cues.at(-1)!.end).toBeCloseTo(18, 5)
    for (const c of cues) {
      expect(c.text.replace('\n', ' ').length).toBeLessThanOrEqual(84 + 20)
      expect(c.text.split('\n').length).toBeLessThanOrEqual(2)
    }
    expect(cues.map((c) => c.text.replace('\n', ' ')).join(' ')).toBe(text)
    // Dikey biçimde satırlar daha kısa
    expect(Math.max(...sceneCues(text, 0, 8, CUE_CHARS['9:16']).flatMap((c) => c.text.split('\n').map((l) => l.length)))).toBeLessThanOrEqual(40)
    expect(sceneCues('', 0, 3)).toEqual([])
    expect(buildSrt([{ start: 0, end: 1.5, text: 'Merhaba' }, { start: 1.5, end: 3, text: 'İkinci\nsatır' }])).toBe('1\n00:00:00,000 --> 00:00:01,500\nMerhaba\n\n2\n00:00:01,500 --> 00:00:03,000\nİkinci\nsatır\n')
  })

  it('sahne doğrulaması', () => {
    expect(() => validateScenes([])).toThrow(/En az bir sahne/)
    expect(() => validateScenes(Array.from({ length: 13 }, () => ({ imagePrompt: 'abc' })))).toThrow(/En fazla 12/)
    expect(() => validateScenes([{ narration: 'x' }])).toThrow(/görsel/)
    expect(() => validateScenes([{ image: 'a.png', imagePrompt: 'abc' }])).toThrow(/birlikte/)
    expect(() => validateScenes([{ image: 'a.png' }, { imagePrompt: 'abc', narration: 'x' }])).not.toThrow()
  })
})

describe('Video hattı düzenlemesi', () => {
  const base: VideoDeps = { voice: { engine: 'ema', style: 'neutral', speed: 1, steps: 16 }, imageSteps: 8 }
  it('eksik bağımlılıklarda anlaşılır hata', async () => {
    const ff = async (): Promise<FfmpegInfo> => ({ ffmpeg: 'x', ffprobe: 'y', version: '9' })
    await expect(createVideo({ scenes: [{ imagePrompt: 'abc' }] }, 'o.mp4', { ...base, ffmpeg: async () => null })).rejects.toMatchObject({ code: 'NO_FFMPEG' })
    await expect(createVideo({ scenes: [{ imagePrompt: 'abc', narration: 'merhaba' }] }, 'o.mp4', { ...base, ffmpeg: ff })).rejects.toMatchObject({ code: 'NO_VOICE' })
    await expect(createVideo({ scenes: [{ imagePrompt: 'abc' }] }, 'o.mp4', { ...base, ffmpeg: ff, speak: async () => ({}) as never })).rejects.toMatchObject({ code: 'NO_IMAGE_GEN' })
  })

  let ff: FfmpegInfo | null = null
  let dir: string
  beforeAll(async () => {
    ff = await findFfmpeg()
    dir = mkdtempSync(path.join(os.tmpdir(), 'cp-video-unit-'))
  })
  afterAll(() => rmSync(dir, { recursive: true, force: true }))

  it('gerçek FFmpeg ile: üretilen görsel + sentetik ses + var olan görsel → MP4 + SRT, ilerleme sırası, iptal (FFmpeg yoksa atlanır)', async (t) => {
    if (!ff) return t.skip()
    // 1×1 PNG'yi büyütmek yerine FFmpeg ile 320×180 test görseli üret
    const { runFfmpeg } = await import('../src/main/video/ffmpeg')
    const pngPath = path.join(dir, 'var.png')
    await runFfmpeg(ff.ffmpeg, ['-f', 'lavfi', '-i', 'testsrc2=s=640x360', '-frames:v', '1', pngPath])
    const png = readFileSync(pngPath)
    const stages: string[] = []
    const out = path.join(dir, 'v.mp4')
    const r = await createVideo(
      {
        scenes: [
          { imagePrompt: 'test pattern', narration: 'Birinci sahne anlatımı.' },
          { image: pngPath, narration: 'İkinci sahne, var olan görselle.' },
          { image: pngPath }
        ],
        format: '1:1',
        subtitles: true,
        motion: false
      },
      out,
      {
        ...base,
        ffmpeg: async () => ff,
        speak: async (q) => {
          writeFileSync(q.absPath, wav(1.2))
          return { path: q.absPath, engine: 'ema', style: null, sampleRate: 48000, durationSec: 1.2, elapsedSec: 0.1, rtf: 0.1 }
        },
        generateImage: async (q) => {
          expect(q).toMatchObject({ width: 1024, height: 1024, steps: 8 })
          return { png, result: { width: 1024, height: 1024, steps: 8, seed: 1, elapsedSec: 0.1, model: 'test' } }
        }
      },
      (p) => stages.push(`${p.stage}:${p.scene}`)
    )
    expect(stages).toEqual(['image:1', 'voice:1', 'clip:1', 'voice:2', 'clip:2', 'clip:3', 'concat:3'])
    expect(r).toMatchObject({ width: 1080, height: 1080, scenes: 3 })
    expect(r.durationSec).toBeCloseTo(1.7 + 1.7 + 3, 1)
    const pr = await probe(ff.ffprobe, out)
    expect(pr.video).toMatchObject({ codec: 'h264', width: 1080, height: 1080, fps: 30 })
    expect(pr.audio).toMatchObject({ codec: 'aac', sampleRate: 48000, channels: 2 })
    expect(Math.abs(pr.durationSec - r.durationSec)).toBeLessThan(0.3)
    expect(readFileSync(r.srtPath!, 'utf8')).toMatch(/Birinci sahne anlatımı\.[\s\S]*İkinci sahne/)
    // Var olan .srt'nin üzerine yazılmaz; altyazısız video .srt üretmez
    const out2 = path.join(dir, 'v2.mp4')
    const r2 = await createVideo({ scenes: [{ image: pngPath }], subtitles: true, motion: true, format: '9:16' }, out2, { ...base, ffmpeg: async () => ff })
    expect(r2.srtPath).toBeNull()
    expect((await probe(ff.ffprobe, out2)).video).toMatchObject({ width: 1080, height: 1920 })
    // İptal
    const ac = new AbortController()
    ac.abort()
    await expect(createVideo({ scenes: [{ image: pngPath }] }, path.join(dir, 'v3.mp4'), { ...base, ffmpeg: async () => ff }, () => {}, ac.signal)).rejects.toMatchObject({ code: 'CANCELLED' })
    expect(existsSync(path.join(dir, 'v3.mp4'))).toBe(false)
  }, 120_000)
})

describe('create_video aracı', () => {
  const tool = createDefaultRegistry().get('create_video')!
  const ptys = new PtyManager({ onData: () => {}, onExit: () => {} })
  let root: string
  const changes: string[] = []
  const seen: unknown[] = []
  beforeAll(() => {
    root = path.join(realpathSync.native(mkdtempSync(path.join(os.tmpdir(), 'cp-video-tool-'))), 'p')
    mkdirSync(path.join(root, 'assets'), { recursive: true })
    writeFileSync(path.join(root, 'assets', 'a.png'), 'x')
    writeFileSync(path.join(root, 'var.mp4'), 'x')
  })
  afterAll(() => {
    ptys.disposeAll()
    rmSync(path.dirname(root), { recursive: true, force: true })
  })
  const video: VideoContext = {
    settings: { ...DEFAULT_SETTINGS.video, enabled: true, format: '9:16' },
    async create(req, out) {
      seen.push(req)
      writeFileSync(out, 'mp4')
      const srt = out.replace(/\.mp4$/, '.srt')
      writeFileSync(srt, 'srt')
      return { durationSec: 6.5, width: 1080, height: 1920, scenes: req.scenes.length, sizeBytes: 3, elapsedSec: 40, srtPath: srt }
    }
  }
  const ctx = (v: VideoContext | undefined): ToolContext => ({
    projectRoot: root,
    projectId: 'p',
    sessionId: 's',
    toolCallId: 't',
    signal: new AbortController().signal,
    settings: DEFAULT_SETTINGS.agent,
    files: new ProjectFiles(root),
    ptys,
    recordChange: (c) => {
      changes.push(`${c.op} ${c.path}`)
      return { id: 'fc', sessionId: 's', toolCallId: 't', projectId: 'p', path: c.path, newPath: null, op: c.op, createdAt: 0, additions: 0, deletions: 0, revertedAt: null, revertible: true }
    },
    backupFile: async () => 'y',
    allowedDirs: [],
    setPlan: () => {},
    video: v
  })

  it('uzun süre sınırı, proje içi mp4+srt yazma riski; girdi resimleri de risk yollarında (denetim run-1)', () => {
    expect(tool.timeoutSec).toBe(1800)
    const a = tool.schema.parse({ path: 'video/t.mp4', scenes: [{ image: 'assets/a.png', narration: 'x' }] })
    expect(tool.risk(a, { projectRoot: root, allowedDirs: [] })).toEqual({ kind: 'write', scope: 'project', paths: [path.join(root, 'video', 't.mp4'), path.join(root, 'video', 't.srt'), path.join(root, 'assets', 'a.png')] })
  })

  it('var olan görseli mutlak yola çevirir, ayardaki biçimi kullanır, iki değişikliği kaydeder', async () => {
    const r = await tool.execute(tool.schema.parse({ path: 'video/t.mp4', scenes: [{ image: 'assets/a.png', narration: 'Merhaba' }, { imagePrompt: 'a lighthouse', style: 'calm' }] }), ctx(video))
    expect(r.output).toMatch(/video\/t\.mp4 \(6\.5 sn, 1080×1920, 2 sahne/)
    expect(seen.at(-1)).toMatchObject({ format: '9:16', subtitles: true, motion: true, scenes: [{ image: path.join(root, 'assets', 'a.png'), narration: 'Merhaba' }, { imagePrompt: 'a lighthouse', style: 'calm' }] })
    expect(changes.slice(-2)).toEqual(['create video/t.mp4', 'create video/t.srt'])
  })

  it('reddedilenler: kapalı, var olan çıktı, olmayan/proje dışı görsel, çakışan görsel kaynağı, uzantılar, sahne sayısı', async () => {
    const run = (args: unknown) => tool.execute(tool.schema.parse(args), ctx(video))
    await expect(tool.execute(tool.schema.parse({ path: 'b.mp4', scenes: [{ imagePrompt: 'abc' }] }), ctx(undefined))).rejects.toThrow(/kapalı veya hazır değil/)
    expect(existsSync(path.join(root, 'b.mp4'))).toBe(false)
    await expect(run({ path: 'var.mp4', scenes: [{ imagePrompt: 'abc' }] })).rejects.toThrow(/zaten var/)
    await expect(run({ path: 'c.mp4', scenes: [{ image: 'yok.png' }] })).rejects.toThrow(/bulunamadı/)
    await expect(run({ path: 'd.mp4', scenes: [{ image: 'assets/a.png', imagePrompt: 'abc' }] })).rejects.toThrow(/birlikte/)
    expect(() => tool.risk(tool.schema.parse({ path: 'e.mp4', scenes: [{ image: '../dis.png' }] }), { projectRoot: root, allowedDirs: [] })).toThrow(/Proje dışı/)
    expect(tool.schema.safeParse({ path: 'f.mov', scenes: [{ imagePrompt: 'abc' }] }).success).toBe(false)
    expect(tool.schema.safeParse({ path: 'g.mp4', scenes: [{ image: 'a.gif' }] }).success).toBe(false)
    expect(tool.schema.safeParse({ path: 'h.mp4', scenes: Array.from({ length: 13 }, () => ({ imagePrompt: 'abc' })) }).success).toBe(false)
  })

  it('IPC: arayüz istekleri dosya yolu taşıyamaz; ayar doğrulaması', () => {
    const p = invokeSchemas['video:create'].parse({ scenes: [{ narration: 'x', imagePrompt: 'abc', image: 'C:\\Windows\\gizli.png' }] })
    expect(p.scenes[0]).not.toHaveProperty('image')
    expect(invokeSchemas['video:create'].safeParse({ scenes: [] }).success).toBe(false)
    expect(invokeSchemas['settings:update'].safeParse({ video: { format: '9:16', motion: false } }).success).toBe(true)
    expect(invokeSchemas['settings:update'].safeParse({ video: { format: '4:3' } }).success).toBe(false)
  })
})
