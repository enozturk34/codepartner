// Aşama 10.1 IPC: yerel model yöneticisi (Ollama + VRAM) ve Türkçe ses.
import path from 'node:path'
import { mkdir, readFile, rm } from 'node:fs/promises'
import type { IpcRouter } from './router'
import { invokeSchemas as S } from './schemas'
import type { SettingsService } from '../settings'
import type { OllamaManager } from '../local-ai/ollama-manager'
import { readGpus } from '../local-ai/gpu'
import { AHENK_ATTRIBUTION, type TtsService } from '../voice/tts-service'
import { installTtsRuntime } from '../voice/tts-install'
import type { ComfyService } from '../image/comfy-service'
import { installComfyRuntime, modelsInstalled, ZIMAGE_FILES } from '../image/comfy-install'
import { minimalEnv } from '../local-ai/env'
import { ensureBasePython } from '../setup/helpers'
import { createVideo, type VideoDeps } from '../video/video-service'
import { findFfmpeg } from '../video/ffmpeg'
import { readdir } from 'node:fs/promises'
import { createLogger } from '../logger'
import { mt } from '../agent/orchestrator/i18n'
import { ollamaKey, type ResourceManager } from '../resources/manager'
import type { LocalAiEvent, LocalAiStatus, TtsEngine, TtsResult, TtsStyle, VoiceStatus } from '@shared/types'

const log = createLogger('local-ai')

export interface LocalAiContext {
  settings: SettingsService
  ollama: OllamaManager
  tts: TtsService
  comfy: ComfyService
  /** Aşama 10.7: kaynak yöneticisi (yoksa yükle/boşalt doğrudan Ollama'ya gider — testler) */
  resources?: ResourceManager
  /** Önizleme dosyalarının klasörü (userData altında) */
  previewDir: string
  /** 1.0.6: uygulamanın kendi ortamları (uv ile Python burada kurulur — bilgisayarda Python yoksa) */
  runtimesDir?: string
  emit(ev: LocalAiEvent): void
}

export function registerLocalAiIpc(router: IpcRouter, ctx: LocalAiContext): void {
  const { settings, ollama, tts } = ctx
  const pulls = new Map<string, AbortController>()
  let installing: AbortController | null = null

  router.handle('localAi:status', S['localAi:status'], async (): Promise<LocalAiStatus> => {
    const baseUrl = settings.get().providers.ollama.baseUrl
    const [gpus, version] = await Promise.all([readGpus(), ollama.version()])
    if (!version) return { gpus, ollama: { running: false, version: null, baseUrl, models: [] } }
    try {
      return { gpus, ollama: { running: true, version, baseUrl, models: await ollama.list() } }
    } catch (err) {
      return { gpus, ollama: { running: true, version, baseUrl, models: [], error: err instanceof Error ? err.message : String(err) } }
    }
  })

  router.handle('localAi:pull', S['localAi:pull'], ({ name }) => {
    if (pulls.has(name)) return { started: false }
    const ac = new AbortController()
    pulls.set(name, ac)
    let last = 0
    void ollama
      .pull(
        name,
        (progress) => {
          // İlerleme olayları en fazla 4/sn gönderilir
          const now = Date.now()
          if (progress.status === 'success' || progress.error || now - last > 250) {
            last = now
            ctx.emit({ type: 'pull', name, progress })
          }
        },
        ac.signal
      )
      .then(() => ctx.emit({ type: 'pull-done', name, ok: true }))
      .catch((err: unknown) => {
        const msg = ac.signal.aborted ? mt('mm5.ai.cancelled') : err instanceof Error ? err.message : String(err)
        log.warn(`model indirilemedi ${name}: ${msg}`)
        ctx.emit({ type: 'pull-done', name, ok: false, error: msg })
      })
      .finally(() => pulls.delete(name))
    return { started: true }
  })
  router.handle('localAi:cancelPull', S['localAi:cancelPull'], ({ name }) => {
    const ac = pulls.get(name)
    ac?.abort()
    return !!ac
  })
  // Aşama 10.7: yükleme zamanlayıcıdan geçer; aktif görevi olan model boşaltılmaz/silinmez
  const res = ctx.resources
  router.handle('localAi:load', S['localAi:load'], ({ name }) => (res ? res.load(name) : ollama.load(name)))
  router.handle('localAi:unload', S['localAi:unload'], ({ name }) => (res ? res.unload(ollamaKey(name)) : ollama.unload(name)))
  router.handle('localAi:delete', S['localAi:delete'], async ({ name }) => {
    res?.assertIdle(ollamaKey(name))
    log.info(`model siliniyor (kullanıcı onayıyla): ${name}`)
    await ollama.remove(name)
  })

  // ---------- Aşama 10.7: kaynak paneli ----------
  if (res) {
    router.handle('resources:status', S['resources:status'], () => res.status())
    router.handle('resources:unload', S['resources:unload'], ({ key }) => res.unload(key))
    router.handle('resources:cancel', S['resources:cancel'], ({ id }) => res.scheduler.cancel(id))
    router.handle('resources:advise', S['resources:advise'], ({ name }) => res.advise(name))
    router.handle('resources:pin', S['resources:pin'], async ({ key, pinned }) => {
      const cur = settings.get().resources.pinned.filter((k) => k !== key)
      const next = settings.update({ resources: { pinned: pinned ? [...cur, key] : cur } }).resources
      await res.applyPin(key, pinned).catch((err: unknown) => log.warn(`sabitleme uygulanamadı ${key}: ${String(err)}`))
      return next
    })
  }

  // ---------- Türkçe ses ----------
  router.handle('voice:status', S['voice:status'], async ({ health }): Promise<VoiceStatus> => {
    const base = { installed: tts.installed(), runtimeDir: tts.runtimeDir, running: tts.running(), installing: !!installing, health: null, attribution: AHENK_ATTRIBUTION }
    if (!health || !base.installed || installing) return base
    try {
      return { ...base, health: await tts.health(), running: tts.running() }
    } catch (err) {
      return { ...base, error: err instanceof Error ? err.message : String(err) }
    }
  })

  router.handle('voice:install', S['voice:install'], () => {
    if (installing) return { started: false }
    const ac = new AbortController()
    installing = ac
    tts.dispose()
    const onLog = (line: string): void => ctx.emit({ type: 'voice-install', line })
    const rt = ctx.runtimesDir
    const base = rt ? () => ensureBasePython({ runtimes: rt, downloads: path.join(rt, '.downloads') }, { env: tts.env(), signal: ac.signal, onLog }) : undefined
    void installTtsRuntime(tts.runtimeDir, tts.env(), onLog, ac.signal, base)
      .then(() => ctx.emit({ type: 'voice-install-done', ok: true }))
      .catch((err: unknown) => ctx.emit({ type: 'voice-install-done', ok: false, error: err instanceof Error ? err.message : String(err) }))
      .finally(() => {
        installing = null
      })
    return { started: true }
  })

  /** Geçici WAV üretir, içeriğini döndürür ve dosyayı siler (önizleme ve sohbette sesli okuma) */
  let seq = 0
  const synth = async (text: string, o: { engine?: TtsEngine; style?: TtsStyle; speed?: number } = {}): Promise<{ result: TtsResult; wavBase64: string }> => {
    const v = settings.get().voice
    await mkdir(ctx.previewDir, { recursive: true })
    const abs = path.join(ctx.previewDir, `speech-${process.pid}-${Date.now()}-${++seq}.wav`)
    const eng = o.engine ?? v.engine
    try {
      // Kullanıcının başlattığı önizleme/okuma: etkileşimli öncelik
      const result = await tts.speak({ text, absPath: abs, engine: eng, style: eng === 'ahenk-cep' ? (o.style ?? v.style) : undefined, speed: o.speed ?? v.speed, steps: v.steps }, { priority: 'interactive', label: mt('mm5.ai.ttsLabel') })
      return { result, wavBase64: (await readFile(abs)).toString('base64') }
    } finally {
      await rm(abs, { force: true }).catch(() => {})
    }
  }
  router.handle('voice:preview', S['voice:preview'], ({ text, engine, style, speed }) => synth(text, { engine, style, speed }))
  router.handle('voice:read', S['voice:read'], ({ text }) => synth(text))

  // ---------- Görsel üretimi (Aşama 10.2) ----------
  let imgInstalling: AbortController | null = null
  router.handle('image:status', S['image:status'], () => ({
    appInstalled: ctx.comfy.appInstalled(),
    modelsInstalled: modelsInstalled(ctx.comfy.runtimeDir),
    runtimeDir: ctx.comfy.runtimeDir,
    running: ctx.comfy.running(),
    installing: !!imgInstalling,
    downloadGB: Math.round((ZIMAGE_FILES.reduce((a, f) => a + f.size, 0) / 1e9 + 3.5) * 10) / 10,
    license: 'ComfyUI GPL-3.0 (ayrı süreç) · Z-Image Turbo, Qwen3-4B ve VAE Apache-2.0'
  }))
  router.handle('image:install', S['image:install'], () => {
    if (imgInstalling) return { started: false }
    const ac = new AbortController()
    imgInstalling = ac
    ctx.comfy.dispose()
    let last = 0
    void installComfyRuntime(
      ctx.comfy.runtimeDir,
      minimalEnv(),
      (line) => ctx.emit({ type: 'image-install', line }),
      (name, done, total) => {
        const now = Date.now()
        if (done === total || now - last > 500) {
          last = now
          ctx.emit({ type: 'image-download', name, done, total })
        }
      },
      ac.signal,
      ctx.runtimesDir
        ? { basePython: () => ensureBasePython({ runtimes: ctx.runtimesDir!, downloads: path.join(ctx.runtimesDir!, '.downloads') }, { env: minimalEnv(), signal: ac.signal, onLog: (line) => ctx.emit({ type: 'image-install', line }) }) }
        : {}
    )
      .then(() => ctx.emit({ type: 'image-install-done', ok: true }))
      .catch((err: unknown) => ctx.emit({ type: 'image-install-done', ok: false, error: err instanceof Error ? err.message : String(err) }))
      .finally(() => {
        imgInstalling = null
      })
    return { started: true }
  })
  // ---------- Anlatımlı video (Aşama 10.3) ----------
  let videoJob: AbortController | null = null
  router.handle('video:status', S['video:status'], async () => {
    const ff = await findFfmpeg(true)
    return { ffmpeg: ff ? { path: ff.ffmpeg, version: ff.version } : null, voiceInstalled: tts.installed(), imageInstalled: ctx.comfy.installed() }
  })
  router.handle('video:cancel', S['video:cancel'], () => {
    videoJob?.abort()
    return !!videoJob
  })
  router.handle('video:create', S['video:create'], async (req) => {
    if (videoJob) throw Object.assign(new Error(mt('mm5.ai.videoBusy')), { code: 'BUSY' })
    const ac = new AbortController()
    videoJob = ac
    try {
      const dir = path.join(path.dirname(ctx.previewDir), 'video-preview')
      await mkdir(dir, { recursive: true })
      // Son 3 önizleme saklanır
      const old = (await readdir(dir).catch(() => [] as string[])).filter((f) => /^video-\d+\.(mp4|srt)$/.test(f)).sort()
      for (const f of old.slice(0, Math.max(0, old.length - 4))) await rm(path.join(dir, f), { force: true }).catch(() => {})
      const out = path.join(dir, `video-${Date.now()}.mp4`)
      const result = await createVideo(req, out, videoDeps(ctx), (p) => ctx.emit({ type: 'video-progress', ...p }), ac.signal)
      return { result, path: out, mp4Base64: (await readFile(out)).toString('base64') }
    } finally {
      videoJob = null
    }
  })

  router.handle('image:generate', S['image:generate'], async (req) => {
    const s = settings.get().image
    const { png, result } = await ctx.comfy.generate({ width: s.width, height: s.height, steps: s.steps, ...req }, undefined, { priority: 'interactive', label: mt('mm5.ai.imageLabel') })
    return { result, pngBase64: png.toString('base64') }
  })
}

/** Video hattının bağımlılıkları: kurulu olanlar bağlanır (eksik olan anlaşılır hatayla bildirilir) */
export function videoDeps(ctx: Pick<LocalAiContext, 'settings' | 'tts' | 'comfy'>): VideoDeps {
  const v = ctx.settings.get().voice
  return {
    speak: ctx.tts.installed() ? (r) => ctx.tts.speak(r) : undefined,
    generateImage: ctx.comfy.installed() ? (r, sig) => ctx.comfy.generate(r, sig) : undefined,
    voice: { engine: v.engine, style: v.style, speed: v.speed, steps: v.steps },
    imageSteps: ctx.settings.get().image.steps
  }
}
