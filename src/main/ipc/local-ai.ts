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
import { createLogger } from '../logger'
import type { LocalAiEvent, LocalAiStatus, TtsEngine, TtsResult, TtsStyle, VoiceStatus } from '@shared/types'

const log = createLogger('local-ai')

export interface LocalAiContext {
  settings: SettingsService
  ollama: OllamaManager
  tts: TtsService
  /** Önizleme dosyalarının klasörü (userData altında) */
  previewDir: string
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
        const msg = ac.signal.aborted ? 'İptal edildi' : err instanceof Error ? err.message : String(err)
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
  router.handle('localAi:load', S['localAi:load'], ({ name }) => ollama.load(name))
  router.handle('localAi:unload', S['localAi:unload'], ({ name }) => ollama.unload(name))
  router.handle('localAi:delete', S['localAi:delete'], async ({ name }) => {
    log.info(`model siliniyor (kullanıcı onayıyla): ${name}`)
    await ollama.remove(name)
  })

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
    void installTtsRuntime(tts.runtimeDir, tts.env(), (line) => ctx.emit({ type: 'voice-install', line }), ac.signal)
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
      const result = await tts.speak({ text, absPath: abs, engine: eng, style: eng === 'ahenk-cep' ? (o.style ?? v.style) : undefined, speed: o.speed ?? v.speed, steps: v.steps })
      return { result, wavBase64: (await readFile(abs)).toString('base64') }
    } finally {
      await rm(abs, { force: true }).catch(() => {})
    }
  }
  router.handle('voice:preview', S['voice:preview'], ({ text, engine, style, speed }) => synth(text, { engine, style, speed }))
  router.handle('voice:read', S['voice:read'], ({ text }) => synth(text))
}
