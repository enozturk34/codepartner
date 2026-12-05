// 1.0.6 — Kurulum merkezi: algılama, sıra/bağımlılık, disk kontrolü, doğrulama (SHA-256), Ollama kurulum akışı, iptal.
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { SetupService, ollamaAppPath, ollamaServeCommand, type SetupDeps } from '../src/main/setup/setup-service'
import { recommendedModel } from '../src/main/setup/manifest'
import { extractZip, singleRoot, systemTar, runProcess } from '../src/main/setup/helpers'
import type { GpuInfo, OllamaPullProgress, SetupEvent } from '../src/shared/types'

const gpu = (gb: number): GpuInfo => ({ name: 'NVIDIA Test', totalMB: gb * 1024, usedMB: 0, freeMB: gb * 1024, utilization: 0, driver: '1' })
const env = { SystemRoot: process.env.SystemRoot ?? 'C:\\Windows', PATH: process.env.PATH ?? '' }

let base: string
let oldLocal: string | undefined
beforeEach(() => {
  base = mkdtempSync(path.join(os.tmpdir(), 'cp-setup-'))
  oldLocal = process.env.LOCALAPPDATA
  // Ollama'nın kurulu olup olmadığı LOCALAPPDATA'dan okunur: testte boş bir klasör
  process.env.LOCALAPPDATA = path.join(base, 'local')
})
afterEach(() => {
  process.env.LOCALAPPDATA = oldLocal
  rmSync(base, { recursive: true, force: true })
})

function deps(over: Partial<SetupDeps> = {}): SetupDeps & { events: SetupEvent[] } {
  const events: SetupEvent[] = []
  return {
    events,
    dirs: { runtimes: path.join(base, 'rt'), downloads: path.join(base, 'rt', '.dl') },
    env: () => env,
    ollama: { version: async () => null, list: async () => [], pull: async () => {} },
    ffmpeg: { find: async () => null, dir: path.join(base, 'rt', 'ffmpeg', 'bin') },
    stt: { status: async () => ({ available: false, python: null, reason: 'faster-whisper yok' }), venvDir: path.join(base, 'rt', 'stt', 'venv') },
    tts: { installed: () => false, install: async () => {} },
    image: { installed: () => false, install: async () => {} },
    claude: async () => ({ installed: false, path: null, version: null, auth: null }),
    gpus: async () => [gpu(12)],
    ramGB: () => 32,
    freeDiskGB: async () => 500,
    waitMs: async () => {},
    modelsDir: () => path.join(base, 'models'),
    emit: (e) => events.push(e),
    ...over
  }
}

const finished = (events: SetupEvent[]): Promise<void> =>
  new Promise((resolve) => {
    const t = setInterval(() => {
      if (events.some((e) => e.type === 'finished')) {
        clearInterval(t)
        resolve()
      }
    }, 5)
  })

const pin = (name: string, bytes: Buffer) => ({ name, version: 't', url: `https://example.test/${name}`, size: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') })
const fetchOf = (bytes: Buffer, calls: string[] = []): typeof fetch =>
  (async (url: string) => {
    calls.push(String(url))
    return new Response(new Uint8Array(bytes), { status: 200 })
  }) as unknown as typeof fetch

describe('yeniden başlatma sonrası (Ollama kapalı)', () => {
  it('sunucu kapalıyken diskteki manifests dizininden model kurulu sayılır', async () => {
    const dir = path.join(base, 'models', 'manifests', 'registry.ollama.ai', 'library', 'gemma4')
    mkdirSync(dir, { recursive: true })
    writeFileSync(path.join(dir, '12b'), '{}')
    const st = await new SetupService(deps()).status()
    expect(st.components.find((c) => c.id === 'model')?.state).toBe('installed')
    expect(st.model).toBe('gemma4:12b')
  })
  it('kurulu ama kapalı Ollama otomatik başlatılır ve beklenir', async () => {
    let up = false
    let started = 0
    const d = deps({
      autoStartOllama: true,
      startOllama: () => {
        started++
        up = true
      },
      ollama: { version: async () => (up ? '0.1' : null), list: async () => [], pull: async () => {} }
    })
    const st = await new SetupService(d).status()
    expect(started).toBe(1)
    expect(st.components.find((c) => c.id === 'ollama')?.state).toBe('installed')
  })
})

describe('model önerisi (donanıma göre)', () => {
  it('ekran kartı belleğine göre boyut seçer', () => {
    expect(recommendedModel([gpu(12)], 32).name).toBe('gemma4:12b')
    expect(recommendedModel([gpu(8)], 32).name).toBe('gemma4:e4b')
    expect(recommendedModel([gpu(4)], 32).name).toBe('gemma4:e2b')
    expect(recommendedModel([], 16).name).toBe('gemma4:e2b')
    expect(recommendedModel([], 64).name).toBe('gemma4:e4b')
  })
})

describe('algılama', () => {
  it('eksikleri, önerilenleri, desteklenmeyeni ve giriş gerekeni ayırır', async () => {
    const s = new SetupService(
      deps({
        gpus: async () => [],
        claude: async () => ({ installed: true, path: 'claude.exe', version: '2.1.0', auth: { loggedIn: false, authMethod: null, apiProvider: null } })
      })
    )
    const st = await s.status()
    const by = Object.fromEntries(st.components.map((c) => [c.id, c]))
    expect(by.ollama!.state).toBe('missing')
    expect(by.ffmpeg!.state).toBe('missing')
    expect(by.stt!.state).toBe('missing')
    expect(by.claude!.state).toBe('needs-login')
    expect(by.image!.state).toBe('unsupported')
    expect(by.image!.detail).toMatch(/NVIDIA/)
    expect(st.components.filter((c) => c.recommended).map((c) => c.id)).toEqual(['ollama', 'model', 'ffmpeg', 'stt'])
    expect(st.model).toBe('gemma4:e4b') // GPU yok, 32 GB RAM
    expect(by.ollama!.downloadGB).toBeGreaterThan(1)
  })

  it('kurulu olanları tanır (Gemma indirilmişse model kurulu)', async () => {
    const s = new SetupService(
      deps({
        ollama: { version: async () => '0.40.0', list: async () => [{ name: 'gemma4:12b' }], pull: async () => {} },
        ffmpeg: { find: async () => ({ ffmpeg: 'ffmpeg.exe', version: '9.0' }), dir: 'x' },
        stt: { status: async () => ({ available: true, python: 'py', reason: null }), venvDir: 'x' }
      })
    )
    const st = await s.status()
    for (const id of ['ollama', 'model', 'ffmpeg', 'stt'] as const) expect(st.components.find((c) => c.id === id)!.state).toBe('installed')
    expect(st.components.find((c) => c.id === 'image')!.state).toBe('missing') // 12 GB GPU: kurulabilir
  })
})

describe('kurulum sırası', () => {
  it('eksik bağımlılıklar eklenir ve sabit sırayla kurulur', async () => {
    const d = deps({ ollama: { version: async () => null, list: async () => [], pull: async () => {} } })
    const s = new SetupService(d)
    // Kurulumların kendisi bu testte önemsiz: hepsi hemen başarısız olsun diye indirme hata verir
    d.fetchImpl = (async () => new Response('x', { status: 404 })) as unknown as typeof fetch
    const r = await s.install(['model', 'stt'])
    expect(r.started).toBe(true)
    expect(r.queue).toEqual(['ffmpeg', 'ollama', 'model', 'stt'])
    await finished(d.events)
  })

  it('hepsi kuruluysa başlamaz; kurulum sürerken ikinci istek reddedilir', async () => {
    const s1 = new SetupService(deps({ ffmpeg: { find: async () => ({ ffmpeg: 'f', version: '9' }), dir: 'x' } }))
    expect(await s1.install(['ffmpeg'])).toEqual({ started: false, queue: [] })
    let release!: () => void
    const d = deps({ tts: { installed: () => false, install: () => new Promise<void>((r) => (release = r)) } })
    const s2 = new SetupService(d)
    expect((await s2.install(['tts'])).started).toBe(true)
    expect((await s2.install(['tts'])).started).toBe(false)
    expect(s2.isRunning()).toBe(true)
    release()
    await finished(d.events)
    expect(d.events.find((e) => e.type === 'item-done')).toMatchObject({ id: 'tts', ok: true })
  })

  it('disk yetmezse başlamaz', async () => {
    const s = new SetupService(deps({ freeDiskGB: async () => 2 }))
    await expect(s.install(['ollama'])).rejects.toThrow(/Diskte yeterli yer yok/)
  })

  it('desteklenmeyen bileşen (GPU yok → görsel) sıraya alınmaz', async () => {
    const s = new SetupService(deps({ gpus: async () => [] }))
    expect(await s.install(['image'])).toEqual({ started: false, queue: [] })
  })
})

describe('indirme doğrulaması ve Ollama akışı', () => {
  it('SHA-256 tutmayan dosya reddedilir ve bağımlı bileşen atlanır', async () => {
    const real = Buffer.from('gercek-kurucu')
    const d = deps({ pins: { ollama: pin('OllamaSetup.exe', real) }, fetchImpl: fetchOf(Buffer.from('degistirilmis')) })
    const s = new SetupService(d)
    await s.install(['model'])
    await finished(d.events)
    const done = d.events.filter((e) => e.type === 'item-done')
    expect(done[0]).toMatchObject({ id: 'ollama', ok: false })
    expect((done[0] as { error: string }).error).toMatch(/Doğrulama başarısız|boyut/)
    expect(done[1]).toMatchObject({ id: 'model', ok: false, error: 'Gerekli bileşen kurulamadığı için atlandı' })
    expect(d.events.at(-1)).toMatchObject({ type: 'finished', ok: false, cancelled: false })
    expect(existsSync(d.dirs.downloads)).toBe(false) // geçici indirmeler temizlenir
  })

  it('doğrulanan kurucu sessiz kipte çalışır, Ollama başlatılır, sonra model indirilir', async () => {
    const bytes = Buffer.from('ollama-kurucu-icerigi')
    const ran: Array<{ file: string; args: string[] }> = []
    let started = false
    const pulls: string[] = []
    const d = deps({
      pins: { ollama: pin('OllamaSetup.exe', bytes) },
      fetchImpl: fetchOf(bytes),
      runInstaller: async (file, args) => {
        ran.push({ file, args })
        expect(readFileSync(file).equals(bytes)).toBe(true)
        mkdirSync(path.dirname(ollamaAppPath()), { recursive: true })
        writeFileSync(ollamaAppPath(), '')
        return 0
      },
      startOllama: () => (started = true),
      ollama: {
        version: async () => (started ? '0.40.13' : null),
        list: async () => [],
        pull: async (name: string, on: (p: OllamaPullProgress) => void) => {
          pulls.push(name)
          on({ status: 'pulling manifest', digest: null, total: null, completed: null, error: null })
          on({ status: 'pulling abc', digest: 'sha256:abc', total: 100, completed: 100, error: null })
          on({ status: 'success', digest: null, total: null, completed: null, error: null })
        }
      }
    })
    const s = new SetupService(d)
    await s.install(['model'])
    await finished(d.events)
    expect(ran[0]!.args).toEqual(['/VERYSILENT', '/NORESTART', '/SUPPRESSMSGBOXES', '/SP-'])
    expect(started).toBe(true)
    expect(pulls).toEqual(['gemma4:12b'])
    expect(d.events.filter((e) => e.type === 'item-done')).toEqual([
      { type: 'item-done', id: 'ollama', ok: true },
      { type: 'item-done', id: 'model', ok: true }
    ])
    expect(d.events.some((e) => e.type === 'progress' && e.id === 'model' && e.done === 100)).toBe(true)
  })

  it('Ollama kuruluysa ama çalışmıyorsa indirmeden yalnızca başlatılır', async () => {
    mkdirSync(path.dirname(ollamaAppPath()), { recursive: true })
    writeFileSync(ollamaAppPath(), '')
    const calls: string[] = []
    let started = false
    const d = deps({ fetchImpl: fetchOf(Buffer.from('x'), calls), startOllama: () => (started = true), ollama: { version: async () => (started ? '1' : null), list: async () => [], pull: async () => {} } })
    const s = new SetupService(d)
    expect((await s.status()).components.find((c) => c.id === 'ollama')!.downloadGB).toBe(0)
    await s.install(['ollama'])
    await finished(d.events)
    expect(calls).toEqual([])
    expect(d.events.find((e) => e.type === 'item-done')).toMatchObject({ id: 'ollama', ok: true })
  })

  it('iptal: sürmekte olan iş durdurulur, sıradakiler başlamaz', async () => {
    const d = deps({
      ollama: {
        version: async () => '1',
        list: async () => [],
        pull: (_n: string, _p: unknown, signal?: AbortSignal) => new Promise<void>((_r, rej) => signal?.addEventListener('abort', () => rej(new Error('aborted'))))
      },
      ffmpeg: { find: async () => ({ ffmpeg: 'f', version: '9' }), dir: 'x' }
    })
    const s = new SetupService(d)
    await s.install(['model', 'tts'])
    await new Promise((r) => setTimeout(r, 20))
    expect(s.cancel()).toBe(true)
    await finished(d.events)
    expect(d.events.find((e) => e.type === 'item-done')).toMatchObject({ id: 'model', ok: false, error: 'İptal edildi' })
    expect(d.events.some((e) => e.type === 'item-done' && e.id === 'tts')).toBe(false)
    expect(d.events.at(-1)).toMatchObject({ type: 'finished', cancelled: true })
  })
})

describe.skipIf(process.platform !== 'win32')('FFmpeg kurulumu (gerçek zip, Windows tar.exe)', () => {
  it('doğrulanan arşiv uygulama klasörüne açılır ve bulunur', async () => {
    // Gerçek bir zip: ffmpeg-x/bin/{ffmpeg,ffprobe}.exe
    const src = path.join(base, 'src')
    mkdirSync(path.join(src, 'ffmpeg-x', 'bin'), { recursive: true })
    writeFileSync(path.join(src, 'ffmpeg-x', 'bin', 'ffmpeg.exe'), 'a')
    writeFileSync(path.join(src, 'ffmpeg-x', 'bin', 'ffprobe.exe'), 'b')
    const zip = path.join(base, 'f.zip')
    expect((await runProcess(systemTar(), ['-a', '-c', '-f', zip, '-C', src, 'ffmpeg-x'], { env })).code).toBe(0)
    const bytes = readFileSync(zip)
    const dir = path.join(base, 'rt', 'ffmpeg', 'bin')
    let installed = false
    const d = deps({
      pins: { ffmpeg: pin('ffmpeg.zip', bytes) },
      fetchImpl: fetchOf(bytes),
      ffmpeg: { find: async () => (installed || existsSync(path.join(dir, 'ffmpeg.exe')) ? ((installed = true), { ffmpeg: path.join(dir, 'ffmpeg.exe'), version: 't' }) : null), dir }
    })
    const s = new SetupService(d)
    await s.install(['ffmpeg'])
    await finished(d.events)
    expect(d.events.find((e) => e.type === 'item-done')).toEqual({ type: 'item-done', id: 'ffmpeg', ok: true })
    expect(readFileSync(path.join(dir, 'ffprobe.exe'), 'utf8')).toBe('b')
    expect(existsSync(path.join(base, 'rt', 'ffmpeg.tmp'))).toBe(false)
  })

  it('extractZip + singleRoot', async () => {
    const src = path.join(base, 's2')
    mkdirSync(path.join(src, 'kok'), { recursive: true })
    writeFileSync(path.join(src, 'kok', 'a.txt'), 'merhaba')
    const zip = path.join(base, 's2.zip')
    await runProcess(systemTar(), ['-a', '-c', '-f', zip, '-C', src, 'kok'], { env })
    const out = path.join(base, 'out')
    await extractZip(zip, out, { env })
    expect(readFileSync(path.join(singleRoot(out), 'a.txt'), 'utf8')).toBe('merhaba')
  })
})

describe('1.0.10: Ollama başlatma', () => {
  it('sunucu doğrudan "ollama.exe serve" ile başlatılır; yoksa masaüstü uygulamasına düşülür', () => {
    const app = path.join('C:', 'Ollama', 'ollama app.exe')
    const serve = path.join('C:', 'Ollama', 'ollama.exe')
    expect(ollamaServeCommand(app, (p) => p === serve || p === app)).toEqual({ file: serve, args: ['serve'] })
    expect(ollamaServeCommand(app, (p) => p === app)).toEqual({ file: app, args: [] })
    expect(ollamaServeCommand(app, () => false)).toBeNull()
  })
})
