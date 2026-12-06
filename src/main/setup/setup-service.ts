// 1.0.6 — Kurulum merkezi: CodePartner'ın tam kapasite çalışması için gereken yerel bileşenleri algılar, eksik olanları
// kullanıcının seçimiyle indirip kurar. Yalnızca kullanıcı "Kur" dediğinde çalışır; sırayla, iptal edilebilir.
// Her indirme sabit sürüm + SHA-256 ile doğrulanır. Ollama ve Claude Code dışındaki her şey uygulamanın kendi
// klasörüne (userData/runtimes) kurulur; sistem ayarlarına ve PATH'e dokunulmaz.
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, renameSync, rmSync, type Dirent } from 'node:fs'
import { statfs } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import type { GpuInfo, OllamaPullProgress, SetupComponent, SetupComponentId, SetupEvent, SetupStatus } from '@shared/types'
import type { ClaudeCliStatus } from '../providers/claude-agent'
import { COMFY_VERSION, ZIMAGE_FILES } from '../image/comfy-install'
import { mt } from '../agent/orchestrator/i18n'
import { createLogger } from '../logger'
import {
  ensureBasePython,
  ensureUv,
  extractZip,
  fetchPinned,
  gitAvailable,
  runOrThrow,
  runProcess,
  singleRoot,
  uvEnv,
  type Dirs,
  type LogFn,
  type ProgressFn
} from './helpers'
import type { PinnedDownload } from './manifest'
import { CLAUDE_INSTALL_PS1, CLAUDE_WINGET_ID, FFMPEG, FFMPEG as FFMPEG_PIN, OLLAMA, OLLAMA as OLLAMA_PIN, PYTHON_VERSION, recommendedModel, STT_MODEL, STT_PACKAGE } from './manifest'

const log = createLogger('setup')

/** Kurulum sırası: önce altyapı, sonra ona bağlı olanlar */
export const INSTALL_ORDER: SetupComponentId[] = ['ffmpeg', 'ollama', 'model', 'stt', 'claude', 'tts', 'image']

export interface SetupDeps {
  dirs: Dirs
  env: () => Record<string, string>
  ollama: {
    version(): Promise<string | null>
    list(): Promise<Array<{ name: string }>>
    pull(name: string, onProgress: (p: OllamaPullProgress) => void, signal?: AbortSignal): Promise<void>
  }
  ffmpeg: { find(refresh: boolean): Promise<{ ffmpeg: string; version: string } | null>; dir: string }
  stt: { status(refresh: boolean): Promise<{ available: boolean; python: string | null; reason: string | null }>; venvDir: string }
  tts: { installed(): boolean; install(onLog: LogFn, signal: AbortSignal, basePython: () => Promise<{ file: string; args: string[]; version: string }>): Promise<void> }
  image: {
    installed(): boolean
    install(
      onLog: LogFn,
      onDownload: (name: string, done: number, total: number) => void,
      signal: AbortSignal,
      opts: { basePython: () => Promise<{ file: string; args: string[]; version: string }>; ensureApp: (appDir: string) => Promise<void> }
    ): Promise<void>
  }
  claude: (refresh: boolean) => Promise<ClaudeCliStatus>
  gpus: () => Promise<GpuInfo[]>
  emit: (ev: SetupEvent) => void
  /** Testler için */
  fetchImpl?: typeof fetch
  ramGB?: () => number
  freeDiskGB?: () => Promise<number | null>
  /** Ollama kurucusu ve başlatıcısı (testlerde sahte) */
  runInstaller?: (file: string, args: string[], signal: AbortSignal) => Promise<number>
  startOllama?: () => void
  waitMs?: (ms: number) => Promise<void>
  /** Ollama kuruluysa ama çalışmıyorsa durum denetiminde otomatik başlat (üretimde true; testlerde kapalı) */
  autoStartOllama?: boolean
  /** Ollama model dizini (varsayılan: OLLAMA_MODELS veya %USERPROFILE%\.ollama\models) */
  modelsDir?: () => string
  /** Testler için sabit indirme tanımlarının yerine */
  pins?: { ffmpeg?: PinnedDownload; ollama?: PinnedDownload }
}

const GB = 1e9
const round1 = (n: number): number => Math.round(n * 10) / 10

export class SetupService {
  private running: { id: SetupComponentId | null; queue: SetupComponentId[]; ac: AbortController } | null = null

  constructor(private readonly d: SetupDeps) {}

  private ramGB(): number {
    return this.d.ramGB ? this.d.ramGB() : os.totalmem() / 1024 ** 3
  }

  private async freeDisk(): Promise<number | null> {
    if (this.d.freeDiskGB) return this.d.freeDiskGB()
    try {
      mkdirSync(this.d.dirs.runtimes, { recursive: true })
      const s = await statfs(this.d.dirs.runtimes)
      return round1((s.bavail * s.bsize) / GB)
    } catch {
      return null
    }
  }

  isRunning(): boolean {
    return !!this.running
  }

  private starting: Promise<string | null> | null = null

  /** Ollama kuruluysa ama sunucu kapalıysa başlatır ve hazır olana kadar (en çok ~20 sn) bekler */
  private ensureOllamaRunning(): Promise<string | null> {
    if (this.starting) return this.starting
    const run = async (): Promise<string | null> => {
      let v = await this.d.ollama.version().catch(() => null)
      if (v || !this.d.autoStartOllama || this.running || !(this.d.startOllama || ollamaServeCommand())) return v
      log.info('Ollama kurulu ama çalışmıyor; başlatılıyor')
      ;(this.d.startOllama ?? defaultStartOllama)()
      const wait = this.d.waitMs ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)))
      for (let i = 0; i < 20 && !v; i++) {
        await wait(1000)
        v = await this.d.ollama.version().catch(() => null)
      }
      return v
    }
    this.starting = run().finally(() => {
      this.starting = null
    })
    return this.starting
  }

  async status(refresh = false): Promise<SetupStatus> {
    const [gpus, ollamaVer, ff, stt, claude, freeDiskGB] = await Promise.all([
      this.d.gpus().catch(() => [] as GpuInfo[]),
      this.ensureOllamaRunning(),
      this.d.ffmpeg.find(refresh).catch(() => null),
      this.d.stt.status(refresh).catch(() => ({ available: false, python: null, reason: null })),
      this.d.claude(refresh).catch(() => null),
      this.freeDisk()
    ])
    const ram = this.ramGB()
    const rec = recommendedModel(gpus, ram)
    let models: Array<{ name: string }> = ollamaVer ? await this.d.ollama.list().catch(() => [] as Array<{ name: string }>) : []
    // Sunucu yanıt vermese de model dosyaları diskte durur: manifests dizininden doğrula
    if (!models.some((m) => /gemma4/i.test(m.name))) {
      const onDisk = diskModelNames((this.d.modelsDir ?? ollamaModelsDir)())
      models = [...models, ...onDisk.filter((n) => !models.some((m) => m.name === n)).map((name) => ({ name }))]
    }
    const gpu = gpus[0] ?? null
    const vramGB = gpu ? round1(gpu.totalMB / 1024) : null
    const haveModel = models.find((m) => /gemma4/i.test(m.name)) ?? null
    const ollamaInstalled = !!ollamaVer || existsSync(ollamaAppPath())
    const imageOk = !!gpu && (vramGB ?? 0) >= 8
    const comp = (c: Omit<SetupComponent, 'license'> & { license?: string }): SetupComponent => ({ license: null, ...c })
    const components: SetupComponent[] = [
      comp({
        id: 'ollama',
        title: mt('mm2.setup.ollama.title'),
        purpose: mt('mm2.setup.ollama.purpose'),
        state: ollamaVer ? 'installed' : 'missing',
        detail: ollamaVer ? mt('mm2.setup.version', { v: ollamaVer }) : ollamaInstalled ? mt('mm2.setup.ollama.stopped') : null,
        downloadGB: ollamaVer ? 0 : ollamaInstalled ? 0 : round1(OLLAMA.size / GB),
        recommended: true,
        dependsOn: [],
        license: 'MIT'
      }),
      comp({
        id: 'model',
        title: mt('mm2.setup.model.title', { name: haveModel?.name ?? rec.name }),
        purpose: mt('mm2.setup.model.purpose'),
        state: haveModel ? 'installed' : 'missing',
        detail: haveModel ? mt('mm2.setup.model.downloaded') : vramGB ? mt('mm2.setup.model.detailGpu', { vram: vramGB, name: rec.name }) : mt('mm2.setup.model.detailNoGpu', { ram: Math.round(ram), name: rec.name }),
        downloadGB: haveModel ? 0 : rec.sizeGB,
        recommended: true,
        dependsOn: ['ollama'],
        license: mt('mm2.setup.model.license')
      }),
      comp({
        id: 'ffmpeg',
        title: mt('mm2.setup.ffmpeg.title'),
        purpose: mt('mm2.setup.ffmpeg.purpose'),
        state: ff ? 'installed' : 'missing',
        detail: ff ? mt('mm2.setup.version', { v: ff.version }) : null,
        downloadGB: ff ? 0 : round1(FFMPEG.size / GB),
        recommended: true,
        dependsOn: [],
        license: 'GPL-3.0'
      }),
      comp({
        id: 'stt',
        title: mt('mm2.setup.stt.title'),
        purpose: mt('mm2.setup.stt.purpose'),
        state: stt.available ? 'installed' : 'missing',
        detail: stt.available ? null : stt.reason,
        downloadGB: stt.available ? 0 : 0.65,
        recommended: true,
        dependsOn: ['ffmpeg'],
        license: 'MIT'
      }),
      comp({
        id: 'claude',
        title: mt('mm2.setup.claude.title'),
        purpose: mt('mm2.setup.claude.purpose'),
        state: !claude?.installed ? 'missing' : claude.auth?.loggedIn ? 'installed' : 'needs-login',
        detail: !claude?.installed ? null : claude.auth?.loggedIn ? mt('mm2.setup.claude.loggedIn', { v: claude.version ?? '?' }) : mt('mm2.setup.claude.loggedOut', { v: claude.version ?? '?' }),
        downloadGB: claude?.installed ? 0 : 0.1,
        recommended: false,
        dependsOn: [],
        license: mt('mm2.setup.claude.license')
      }),
      comp({
        id: 'tts',
        title: mt('mm2.setup.tts.title'),
        purpose: mt('mm2.setup.tts.purpose'),
        state: this.d.tts.installed() ? 'installed' : 'missing',
        detail: null,
        downloadGB: this.d.tts.installed() ? 0 : 0.3,
        recommended: false,
        dependsOn: [],
        license: 'Apache-2.0'
      }),
      comp({
        id: 'image',
        title: mt('mm2.setup.image.title'),
        purpose: mt('mm2.setup.image.purpose'),
        state: this.d.image.installed() ? 'installed' : imageOk ? 'missing' : 'unsupported',
        detail: this.d.image.installed() ? null : imageOk ? `ComfyUI ${COMFY_VERSION}` : gpu ? mt('mm2.setup.image.lowVram', { vram: vramGB ?? 0 }) : mt('mm2.setup.image.noGpu'),
        downloadGB: this.d.image.installed() ? 0 : round1(ZIMAGE_FILES.reduce((a, f) => a + f.size, 0) / GB + 3.5),
        recommended: false,
        dependsOn: [],
        license: 'ComfyUI GPL-3.0 · modeller Apache-2.0'
      })
    ]
    return {
      components,
      running: this.running ? { id: this.running.id, queue: [...this.running.queue] } : null,
      freeDiskGB,
      hardware: { gpu: gpu?.name ?? null, vramGB, ramGB: Math.round(ram) },
      model: haveModel?.name ?? rec.name
    }
  }

  /** Seçilenleri (eksik bağımlılıklarıyla) sıraya koyar; kurulum arka planda sürer, olaylarla bildirilir */
  async install(ids: SetupComponentId[]): Promise<{ started: boolean; queue: SetupComponentId[] }> {
    if (this.running) return { started: false, queue: this.running.queue }
    const st = await this.status(true)
    const byId = new Map(st.components.map((c) => [c.id, c]))
    const want = new Set<SetupComponentId>()
    const add = (id: SetupComponentId): void => {
      const c = byId.get(id)
      if (!c || c.state === 'installed' || c.state === 'unsupported' || want.has(id)) return
      // Claude kuruluysa yalnızca giriş eksik: indirilecek bir şey yok
      if (c.state === 'needs-login') return
      for (const dep of c.dependsOn) add(dep)
      want.add(id)
    }
    for (const id of ids) add(id)
    const queue = INSTALL_ORDER.filter((id) => want.has(id))
    if (!queue.length) return { started: false, queue: [] }
    const needGB = queue.reduce((a, id) => a + (byId.get(id)?.downloadGB ?? 0), 0)
    // Açılan dosyalar indirmeden büyük olur: indirme × 2 + 1 GB pay
    if (st.freeDiskGB !== null && st.freeDiskGB < needGB * 2 + 1) {
      throw Object.assign(new Error(mt('mm2.setup.noSpace', { need: round1(needGB * 2 + 1), free: st.freeDiskGB })), { code: 'NO_SPACE' })
    }
    const ac = new AbortController()
    this.running = { id: null, queue, ac }
    this.d.emit({ type: 'start', queue })
    void this.runQueue(queue, ac, st.model)
    return { started: true, queue }
  }

  cancel(): boolean {
    if (!this.running) return false
    this.running.ac.abort()
    return true
  }

  private async runQueue(queue: SetupComponentId[], ac: AbortController, model: string): Promise<void> {
    let ok = true
    const failed = new Set<SetupComponentId>()
    try {
      for (const id of queue) {
        if (ac.signal.aborted) break
        this.running!.id = id
        const onLog: LogFn = (line) => this.d.emit({ type: 'log', id, line })
        let last = 0
        const onProgress: ProgressFn = (label, done, total) => {
          const now = Date.now()
          if (done >= total || now - last > 300) {
            last = now
            this.d.emit({ type: 'progress', id, label, done, total })
          }
        }
        // Bağımlılığı başarısız olan atlanır (ör. Ollama kurulamadıysa model indirilmez)
        const deps: Partial<Record<SetupComponentId, SetupComponentId[]>> = { model: ['ollama'], stt: ['ffmpeg'] }
        const blocker = (deps[id] ?? []).find((x) => failed.has(x))
        if (blocker) {
          failed.add(id)
          ok = false
          this.d.emit({ type: 'item-done', id, ok: false, error: mt('mm2.setup.skipped') })
          continue
        }
        try {
          await this.installOne(id, { onLog, onProgress, signal: ac.signal, model })
          this.d.emit({ type: 'item-done', id, ok: true })
          log.info(`kuruldu: ${id}`)
        } catch (err) {
          const msg = ac.signal.aborted ? mt('mm2.setup.cancelled') : err instanceof Error ? err.message : String(err)
          log.warn(`kurulamadı ${id}: ${msg}`)
          failed.add(id)
          ok = false
          this.d.emit({ type: 'item-done', id, ok: false, error: msg })
        }
      }
    } finally {
      this.running = null
      rmSync(this.d.dirs.downloads, { recursive: true, force: true })
      this.d.emit({ type: 'finished', ok: ok && !ac.signal.aborted, cancelled: ac.signal.aborted })
    }
  }

  private async installOne(id: SetupComponentId, o: { onLog: LogFn; onProgress: ProgressFn; signal: AbortSignal; model: string }): Promise<void> {
    const env = this.d.env()
    const ro = { env, signal: o.signal, onLog: o.onLog, onProgress: o.onProgress, fetchImpl: this.d.fetchImpl }
    const basePython = (): ReturnType<typeof ensureBasePython> => ensureBasePython(this.d.dirs, ro)
    mkdirSync(this.d.dirs.downloads, { recursive: true })
    switch (id) {
      case 'ffmpeg': {
        const FFMPEG = this.d.pins?.ffmpeg ?? FFMPEG_PIN
        o.onLog(mt('mm2.setup.log.ffmpegDownloading', { version: FFMPEG.version, mb: Math.round(FFMPEG.size / 1e6) }))
        const zip = await fetchPinned(FFMPEG, this.d.dirs.downloads, o.onProgress, o.signal, this.d.fetchImpl)
        const tmp = path.join(this.d.dirs.runtimes, 'ffmpeg.tmp')
        rmSync(tmp, { recursive: true, force: true })
        await extractZip(zip, tmp, ro)
        const bin = path.join(singleRoot(tmp), 'bin')
        if (!existsSync(path.join(bin, 'ffmpeg.exe')) || !existsSync(path.join(bin, 'ffprobe.exe'))) throw new Error(mt('mm2.setup.ffmpegMissingBins'))
        rmSync(this.d.ffmpeg.dir, { recursive: true, force: true })
        mkdirSync(path.dirname(this.d.ffmpeg.dir), { recursive: true })
        renameSync(bin, this.d.ffmpeg.dir)
        rmSync(tmp, { recursive: true, force: true })
        rmSync(zip, { force: true })
        const ff = await this.d.ffmpeg.find(true)
        if (!ff) throw new Error(mt('mm2.setup.ffmpegNotRunnable'))
        o.onLog(`✔ FFmpeg ${ff.version}`)
        return
      }
      case 'ollama': {
        const OLLAMA = this.d.pins?.ollama ?? OLLAMA_PIN
        if (!(await this.d.ollama.version())) {
          if (!existsSync(ollamaAppPath())) {
            o.onLog(mt('mm2.setup.log.ollamaDownloading', { version: OLLAMA.version, gb: round1(OLLAMA.size / GB) }))
            const exe = await fetchPinned(OLLAMA, this.d.dirs.downloads, o.onProgress, o.signal, this.d.fetchImpl)
            o.onLog(mt('mm2.setup.log.ollamaInstalling'))
            // Inno Setup sessiz kurulum: kullanıcı klasörüne
            const code = await (this.d.runInstaller ?? defaultRunInstaller)(exe, ['/VERYSILENT', '/NORESTART', '/SUPPRESSMSGBOXES', '/SP-'], o.signal)
            rmSync(exe, { force: true })
            if (code !== 0) throw new Error(mt('mm2.setup.ollamaInstallFail', { code }))
          }
          o.onLog(mt('mm2.setup.log.ollamaStarting'))
          ;(this.d.startOllama ?? defaultStartOllama)()
          const wait = this.d.waitMs ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)))
          let v: string | null = null
          for (let i = 0; i < 60 && !v && !o.signal.aborted; i++) {
            await wait(1000)
            v = await this.d.ollama.version()
          }
          if (o.signal.aborted) throw new Error(mt('mm2.setup.cancelled'))
          if (!v) throw new Error(mt('mm2.setup.ollamaNoStart'))
          o.onLog(mt('mm2.setup.log.ollamaRunning', { v }))
        }
        return
      }
      case 'model': {
        o.onLog(mt('mm2.setup.log.modelDownloading', { model: o.model }))
        let lastStatus = ''
        await this.d.ollama.pull(
          o.model,
          (p) => {
            if (p.total && p.completed !== null) o.onProgress(o.model, p.completed, p.total)
            if (p.status && p.status !== 'error' && p.status !== lastStatus && !/^pulling [0-9a-f]{6,}/.test(p.status)) {
              lastStatus = p.status
              o.onLog(p.status)
            }
          },
          o.signal
        )
        o.onLog(mt('mm2.setup.log.modelReady', { model: o.model }))
        return
      }
      case 'stt': {
        const uv = await ensureUv(this.d.dirs, ro)
        const uenv = uvEnv(this.d.dirs, env)
        const venv = this.d.stt.venvDir
        const py = path.join(venv, process.platform === 'win32' ? 'Scripts\\python.exe' : 'bin/python')
        if (!existsSync(py)) await runOrThrow(mt('mm2.setup.pyEnvPreparing', { version: PYTHON_VERSION }), uv, ['venv', '--python', PYTHON_VERSION, venv], { ...ro, env: uenv })
        await runOrThrow(mt('mm2.setup.fasterWhisperInstalling'), uv, ['pip', 'install', '--python', py, STT_PACKAGE], { ...ro, env: uenv })
        // Model Hugging Face önbelleğine iner (sonraki kullanımlar internetsiz)
        await runOrThrow(mt('mm2.setup.whisperDownloading', { model: STT_MODEL }), py, ['-c', `from faster_whisper import download_model; print(download_model(${JSON.stringify(STT_MODEL)}))`], {
          ...ro,
          env: { ...env, HF_HUB_DISABLE_PROGRESS_BARS: '1', HF_HUB_DISABLE_TELEMETRY: '1' }
        })
        const st = await this.d.stt.status(true)
        if (!st.available) throw new Error(mt('mm2.setup.sttVerifyFail', { reason: st.reason ?? mt('mm2.setup.unknownReason') }))
        o.onLog(mt('mm2.setup.log.sttReady'))
        return
      }
      case 'claude': {
        const st = await this.d.claude(true)
        if (st.installed) return
        const winget = await runProcess('winget', ['--version'], { env })
        if (winget.code === 0) {
          await runOrThrow(mt('mm2.setup.claudeInstallWinget'), 'winget', ['install', '--id', CLAUDE_WINGET_ID, '-e', '--silent', '--accept-package-agreements', '--accept-source-agreements', '--disable-interactivity'], ro)
        } else {
          // Anthropic'in resmî kurulum betiği (claude.ai/install.ps1): kullanıcının .local\bin klasörüne kurar
          await runOrThrow(mt('mm2.setup.claudeInstallScript'), 'powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `irm ${CLAUDE_INSTALL_PS1} | iex`], ro)
        }
        const after = await this.d.claude(true)
        if (!after.installed) throw new Error(mt('mm2.setup.claudeNotFound'))
        o.onLog(mt('mm2.setup.log.claudeInstalled', { version: after.version ?? '' }))
        return
      }
      case 'tts':
        await this.d.tts.install(o.onLog, o.signal, basePython)
        return
      case 'image':
        await this.d.image.install(o.onLog, (name, done, total) => o.onProgress(name, done, total), o.signal, {
          basePython,
          ensureApp: async (appDir) => {
            if (await gitAvailable(env)) return
            // git yoksa sabit etiketin kaynak arşivi
            const zipUrl = `https://github.com/comfyanonymous/ComfyUI/archive/refs/tags/${COMFY_VERSION}.zip`
            o.onLog(mt('mm2.setup.log.comfyDownloading', { version: COMFY_VERSION }))
            const res = await (this.d.fetchImpl ?? fetch)(zipUrl, { signal: o.signal, redirect: 'follow' })
            if (!res.ok) throw new Error(mt('mm2.setup.comfyFail', { status: res.status }))
            const zip = path.join(this.d.dirs.downloads, 'comfyui.zip')
            const { writeFile } = await import('node:fs/promises')
            await writeFile(zip, Buffer.from(await res.arrayBuffer()))
            const tmp = `${appDir}.tmp`
            rmSync(tmp, { recursive: true, force: true })
            await extractZip(zip, tmp, ro)
            renameSync(singleRoot(tmp), appDir)
            rmSync(tmp, { recursive: true, force: true })
            rmSync(zip, { force: true })
          }
        })
        return
    }
  }
}

export function ollamaAppPath(): string {
  return path.join(process.env.LOCALAPPDATA ?? path.join(os.homedir(), 'AppData', 'Local'), 'Programs', 'Ollama', 'ollama app.exe')
}

/** Ollama'nın model dizini: OLLAMA_MODELS varsa o, yoksa %USERPROFILE%\.ollama\models */
export function ollamaModelsDir(): string {
  return process.env.OLLAMA_MODELS?.trim() || path.join(os.homedir(), '.ollama', 'models')
}

/** manifests/<kayıt>/<ad alanı>/<model>/<etiket> dosyalarından "model:etiket" adlarını çıkarır (sunucu gerekmez) */
export function diskModelNames(modelsDir: string): string[] {
  const out: string[] = []
  const walk = (dir: string, parts: string[]): void => {
    let entries: Dirent[]
    try {
      entries = readdirSync(dir, { withFileTypes: true })
    } catch {
      return
    }
    for (const e of entries) {
      if (e.isDirectory()) walk(path.join(dir, e.name), [...parts, e.name])
      else if (parts.length >= 3) {
        const [host, ns, ...model] = parts
        const official = host === 'registry.ollama.ai'
        const base = [official ? '' : host, official && ns === 'library' ? '' : ns, ...model].filter(Boolean).join('/')
        out.push(`${base}:${e.name}`)
      }
    }
  }
  walk(path.join(modelsDir, 'manifests'), [])
  return out
}

function defaultRunInstaller(file: string, args: string[], signal: AbortSignal): Promise<number> {
  return new Promise((resolve) => {
    const p = spawn(file, args, { windowsHide: true, signal })
    p.on('error', () => resolve(-1))
    p.on('close', (code) => resolve(code ?? 1))
  })
}

/**
 * 1.0.10: Ollama sunucusu doğrudan `ollama.exe serve` ile, gizli ve bağımsız başlatılır. Önceden masaüstü uygulaması
 * (`ollama app.exe`) açılıyordu; yeni sürümlerde bu "Apps" penceresini açıyor ve başlattığı sunucu bazı sistemlerde
 * birkaç saniye içinde kapanıyordu (uygulama "server not ready" diye beklemede kalıyor, kurulum başarısız oluyordu).
 * ollama.exe yoksa eski yola (masaüstü uygulaması) düşülür.
 */
export function ollamaServeCommand(appPath = ollamaAppPath(), exists: (p: string) => boolean = existsSync): { file: string; args: string[] } | null {
  const serve = path.join(path.dirname(appPath), 'ollama.exe')
  if (exists(serve)) return { file: serve, args: ['serve'] }
  if (exists(appPath)) return { file: appPath, args: [] }
  return null
}

function defaultStartOllama(): void {
  const cmd = ollamaServeCommand()
  if (!cmd) return
  // 1.0.14: Windows'ta detached kullanılmaz. detached süreç konsolsuz başlar; Ollama'nın açılışta başlattığı ~20 alt
  // süreç (GPU taraması, llama-server) her biri yeni ve görünür bir konsol penceresi açıyordu. windowsHide ile sunucu
  // gizli bir konsol alır, alt süreçler onu paylaşır. Windows ebeveyn kapanınca alt süreci sonlandırmaz.
  const p = spawn(cmd.file, cmd.args, { detached: process.platform !== 'win32', stdio: 'ignore', windowsHide: true })
  p.on('error', () => {})
  p.unref()
}

