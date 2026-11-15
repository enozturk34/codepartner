// Aşama 10.1: yerel model yöneticisi (GPU ayrıştırma, VRAM planı, Ollama API istemcisi), TTS kurulum planı,
// text_to_speech aracı ve IPC şemaları. Ollama istemcisi yerel bir HTTP sunucusuyla (gerçek HTTP/NDJSON) sınanır.
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import { mkdtempSync, rmSync, writeFileSync, existsSync, mkdirSync, realpathSync, readFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { parseNvidiaSmi, planVram, estimateModelVramMB } from '../src/main/local-ai/gpu'
import { OllamaManager, parsePullLine, validModelName } from '../src/main/local-ai/ollama-manager'
import { installPlan, TTS_PACKAGES } from '../src/main/voice/tts-install'
import { TtsService } from '../src/main/voice/tts-service'
import { createDefaultRegistry } from '../src/main/tools/registry'
import { ProjectFiles } from '../src/main/tools/project-files'
import { PtyManager } from '../src/main/terminal/pty-manager'
import { DEFAULT_SETTINGS } from '../src/main/settings'
import { invokeSchemas } from '../src/main/ipc/schemas'
import type { ToolContext, VoiceContext } from '../src/main/tools/types'

describe('GPU ve VRAM planı', () => {
  it('nvidia-smi CSV çıktısını ayrıştırır', () => {
    const g = parseNvidiaSmi('NVIDIA GeForce RTX 4070 Ti, 12282, 11837, 445, 100, 621.14\r\n')
    expect(g).toEqual([{ name: 'NVIDIA GeForce RTX 4070 Ti', totalMB: 12282, usedMB: 11837, freeMB: 445, utilization: 100, driver: '621.14' }])
    expect(parseNvidiaSmi('')).toEqual([])
    expect(parseNvidiaSmi('bozuk satır')).toEqual([])
    // [N/A] değerleri sayıya çevrilmez
    expect(parseNvidiaSmi('GPU, 8192, [N/A], [N/A], [N/A], 1.0')[0]).toMatchObject({ totalMB: 8192, usedMB: 0, freeMB: 8192, utilization: null })
  })

  it('sığar / sınırda / kısmen CPU kararını verir', () => {
    const gpu = { name: 'g', totalMB: 12282, usedMB: 1400, freeMB: 10882, utilization: 3, driver: null }
    const need = estimateModelVramMB(8.0e9) // gemma4:12b ≈ 8 GB → ≈9156 MB
    expect(Math.round(need)).toBe(9155)
    expect(planVram(need, gpu).verdict).toBe('fits')
    expect(planVram(need, { ...gpu, freeMB: 9500 }).verdict).toBe('tight')
    const busy = planVram(need, { ...gpu, usedMB: 11837, freeMB: 445 })
    expect(busy.verdict).toBe('partial')
    expect(busy.message).toMatch(/kısmen CPU/)
    expect(planVram(need, null).verdict).toBe('unknown')
  })
})

describe('Ollama model adı ve ilerleme ayrıştırma', () => {
  it('geçerli adları kabul eder, seçenek/yol enjeksiyonunu reddeder', () => {
    for (const ok of ['gemma4:12b', 'gemma4', 'library/gemma4:12b-it-qat', 'hf.co/unsloth/gemma-4-12b-it-GGUF:Q4_K_M', 'qwen3.5:9b']) expect(validModelName(ok), ok).toBe(true)
    for (const bad of ['', '-rf', '../x', 'a b', 'gemma4:12b;rm', 'C:\\x', 'x:', ':x', 'a/../b']) expect(validModelName(bad), bad).toBe(false)
  })
  it('NDJSON ilerleme satırlarını ayrıştırır', () => {
    expect(parsePullLine('{"status":"pulling abc","digest":"sha256:1","total":100,"completed":40}')).toEqual({ status: 'pulling abc', digest: 'sha256:1', total: 100, completed: 40, error: null })
    expect(parsePullLine('{"error":"pull model manifest: file does not exist"}')).toMatchObject({ status: 'error', error: 'pull model manifest: file does not exist' })
    expect(parsePullLine('çöp')).toBeNull()
  })
})

describe('OllamaManager (yerel HTTP sunucusuna karşı)', () => {
  let server: http.Server
  let base: string
  const calls: Array<{ method: string; url: string; body: string }> = []
  const loaded = new Set<string>()
  const installed = new Set(['gemma4:12b', 'nomic-embed-text:latest'])

  beforeAll(async () => {
    server = http.createServer((req, res) => {
      let body = ''
      req.on('data', (d) => (body += d))
      req.on('end', () => {
        calls.push({ method: req.method!, url: req.url!, body })
        const json = (o: unknown, code = 200): void => {
          res.writeHead(code, { 'Content-Type': 'application/json' })
          res.end(JSON.stringify(o))
        }
        if (req.url === '/api/version') return json({ version: '0.40.16' })
        if (req.url === '/api/tags')
          return json({ models: [...installed].map((n) => ({ name: n, size: n.startsWith('gemma') ? 8021618941 : 274302450, digest: '6114515d63c17436a7', modified_at: '2026-11-15T15:31:00Z', details: { family: 'gemma4', parameter_size: '11.9B', quantization_level: 'Q4_K_M' } })) })
        if (req.url === '/api/ps') return json({ models: [...loaded].map((n) => ({ name: n, size: 8e9, size_vram: 8e9, context_length: 32768, expires_at: '2026-11-15T19:00:00+03:00' })) })
        if (req.url === '/api/generate') {
          const b = JSON.parse(body) as { model: string; keep_alive: string | number }
          if (b.keep_alive === 0) loaded.delete(b.model)
          else loaded.add(b.model)
          return json({ model: b.model, done: true })
        }
        if (req.url === '/api/delete' && req.method === 'DELETE') {
          const b = JSON.parse(body) as { model: string }
          if (!installed.delete(b.model)) return json({ error: 'model not found' }, 404)
          return json({})
        }
        if (req.url === '/api/pull') {
          const b = JSON.parse(body) as { model: string }
          res.writeHead(200, { 'Content-Type': 'application/x-ndjson' })
          if (b.model === 'yok:1b') {
            res.end('{"status":"pulling manifest"}\n{"error":"pull model manifest: file does not exist"}\n')
            return
          }
          // Parçalı NDJSON: satırlar paket sınırlarında bölünür
          res.write('{"status":"pulling manifest"}\n{"status":"pulling 6114","digest":"sha256:6114","total":1000,"comp')
          res.write('leted":500}\n{"status":"pulling 6114","digest":"sha256:6114","total":1000,"completed":1000}\n')
          res.end('{"status":"verifying sha256 digest"}\n{"status":"success"}\n')
          installed.add(b.model)
          return
        }
        json({ error: 'bilinmiyor' }, 404)
      })
    })
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  })
  afterAll(() => server.close())

  it('sürüm, kurulu ve yüklü modelleri birleştirir', async () => {
    const m = new OllamaManager(() => base + '/v1')
    expect(await m.version()).toBe('0.40.16')
    loaded.add('gemma4:12b')
    const list = await m.list()
    const g = list.find((x) => x.name === 'gemma4:12b')!
    expect(g).toMatchObject({ sizeBytes: 8021618941, parameterSize: '11.9B', quantization: 'Q4_K_M', digest: '6114515d63c1' })
    expect(g.loaded).toMatchObject({ contextLength: 32768 })
    expect(list.find((x) => x.name.startsWith('nomic'))!.loaded).toBeNull()
  })

  it('boşaltma keep_alive=0, yükleme keep_alive süresi gönderir', async () => {
    const m = new OllamaManager(() => base)
    await m.unload('gemma4:12b')
    expect(loaded.has('gemma4:12b')).toBe(false)
    expect(JSON.parse(calls.at(-1)!.body)).toEqual({ model: 'gemma4:12b', keep_alive: 0 })
    await m.load('gemma4:12b', '5m')
    expect(loaded.has('gemma4:12b')).toBe(true)
  })

  it('indirme ilerlemesini parçalı akıştan okur; hata ve geçersiz ad', async () => {
    const m = new OllamaManager(() => base)
    const prog: Array<{ status: string; completed: number | null }> = []
    await m.pull('gemma4:e4b', (p) => prog.push({ status: p.status, completed: p.completed }))
    expect(prog.map((p) => p.status)).toEqual(['pulling manifest', 'pulling 6114', 'pulling 6114', 'verifying sha256 digest', 'success'])
    expect(prog[1]!.completed).toBe(500)
    expect(installed.has('gemma4:e4b')).toBe(true)
    await expect(m.pull('yok:1b', () => {})).rejects.toThrow(/file does not exist/)
    await expect(m.pull('../x', () => {})).rejects.toThrow(/Geçersiz model adı/)
  })

  it('silme DELETE /api/delete ile; bulunamayan model hata verir', async () => {
    const m = new OllamaManager(() => base)
    await m.remove('nomic-embed-text:latest')
    expect(installed.has('nomic-embed-text:latest')).toBe(false)
    await expect(m.remove('nomic-embed-text:latest')).rejects.toThrow(/HTTP 404/)
  })

  it('sunucu kapalıysa sürüm null', async () => {
    const m = new OllamaManager(() => 'http://127.0.0.1:9')
    expect(await m.version()).toBeNull()
  })
})

describe('Türkçe ses kurulumu ve servis', () => {
  it('kurulum planı sabit sürümler kullanır ve kabuk çalıştırmaz', () => {
    const plan = installPlan({ file: 'py', args: ['-3.12'] }, 'C:\\rt')
    expect(plan.map((s) => s.title)).toHaveLength(5)
    expect(plan[0]!.args).toEqual(['-3.12', '-m', 'venv', path.join('C:\\rt', 'venv')])
    const all = plan.flatMap((s) => s.args).join(' ')
    expect(all).toContain('ema-lightning==1.1.2')
    expect(all).toContain('--index-url https://download.pytorch.org/whl/cpu')
    expect(TTS_PACKAGES.ahenk).toMatch(/@[0-9a-f]{40}$/)
    expect(plan.every((s) => !/[;&|]/.test(s.file))).toBe(true)
  })

  it('yardımcı sürecin ortamına sır aktarılmaz', () => {
    const prev = { a: process.env.ANTHROPIC_API_KEY, o: process.env.OPENROUTER_API_KEY }
    process.env.ANTHROPIC_API_KEY = 'sk-ant-gizli'
    process.env.OPENROUTER_API_KEY = 'sk-or-gizli'
    try {
      const env = new TtsService({ runtimeDir: 'C:\\rt', threads: () => 4 }).env()
      expect(Object.values(env).join('\n')).not.toMatch(/gizli/)
      expect(env).toMatchObject({ CP_TTS_THREADS: '4', HF_HOME: path.join('C:\\rt', 'hf'), PYTHONUTF8: '1' })
    } finally {
      if (prev.a === undefined) delete process.env.ANTHROPIC_API_KEY
      else process.env.ANTHROPIC_API_KEY = prev.a
      if (prev.o === undefined) delete process.env.OPENROUTER_API_KEY
      else process.env.OPENROUTER_API_KEY = prev.o
    }
  })

  it('ortam kurulu değilse anlaşılır NOT_INSTALLED hatası', async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'cp-tts-'))
    try {
      const t = new TtsService({ runtimeDir: dir })
      expect(t.installed()).toBe(false)
      await expect(t.health()).rejects.toMatchObject({ code: 'NOT_INSTALLED' })
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe('text_to_speech aracı', () => {
  const registry = createDefaultRegistry()
  const tool = registry.get('text_to_speech')!
  const ptys = new PtyManager({ onData: () => {}, onExit: () => {} })
  let root: string
  const spoken: Array<Parameters<VoiceContext['speak']>[0]> = []
  const changes: string[] = []

  beforeAll(() => {
    root = path.join(realpathSync.native(mkdtempSync(path.join(os.tmpdir(), 'cp-tts-tool-'))), 'p')
    mkdirSync(root, { recursive: true })
    writeFileSync(path.join(root, 'var.wav'), 'x')
  })
  afterAll(() => {
    ptys.disposeAll()
    rmSync(path.dirname(root), { recursive: true, force: true })
  })

  const voice: VoiceContext = {
    settings: { ...DEFAULT_SETTINGS.voice, enabled: true, engine: 'ahenk-cep', style: 'calm' },
    async speak(r) {
      spoken.push(r)
      mkdirSync(path.dirname(r.absPath), { recursive: true })
      writeFileSync(r.absPath, Buffer.alloc(9600))
      return { path: r.absPath, engine: r.engine, style: r.style ?? null, sampleRate: 48000, durationSec: 0.1, elapsedSec: 0.05, rtf: 0.5 }
    }
  }
  const ctx = (v: VoiceContext | undefined): ToolContext => ({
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
      return { id: 'fc1', sessionId: 's', toolCallId: 't', projectId: 'p', path: c.path, newPath: null, op: c.op, createdAt: 0, additions: 0, deletions: 0, revertedAt: null, revertible: true }
    },
    backupFile: async () => 'y',
    allowedDirs: [],
    setPlan: () => {},
    voice: v
  })

  it('medya kategorisinde, proje içi yazma riski bildirir', () => {
    expect(tool.category).toBe('media')
    const a = tool.schema.parse({ text: 'Merhaba', path: 'ses/a.wav' })
    expect(tool.risk(a, { projectRoot: root, allowedDirs: [] })).toEqual({ kind: 'write', scope: 'project', paths: [path.join(root, 'ses', 'a.wav')] })
  })

  it('yeni .wav oluşturur, ayardaki motor/stil/hızı kullanır, değişikliği kaydeder', async () => {
    const r = await tool.execute(tool.schema.parse({ text: '  Merhaba dünya  ', path: 'ses/a.wav' }), ctx(voice))
    expect(r.isError).toBeFalsy()
    expect(r.output).toMatch(/ses\/a\.wav.*ahenk-cep.*calm/)
    expect(existsSync(path.join(root, 'ses', 'a.wav'))).toBe(true)
    expect(spoken.at(-1)).toMatchObject({ text: 'Merhaba dünya', engine: 'ahenk-cep', style: 'calm', speed: 1, steps: 16 })
    expect(changes.at(-1)).toBe('create ses/a.wav')
  })

  it('stil yalnızca ahenk-cep ile; var olan dosyanın üzerine yazmaz; kapalıyken hata', async () => {
    await expect(tool.execute(tool.schema.parse({ text: 'x', path: 'b.wav', engine: 'ema', style: 'sad' }), ctx(voice))).rejects.toThrow(/yalnızca ahenk-cep/)
    await expect(tool.execute(tool.schema.parse({ text: 'x', path: 'var.wav' }), ctx(voice))).rejects.toThrow(/zaten var/)
    expect(readFileSync(path.join(root, 'var.wav'), 'utf8')).toBe('x')
    await expect(tool.execute(tool.schema.parse({ text: 'x', path: 'c.wav' }), ctx(undefined))).rejects.toThrow(/kapalı veya kurulu değil/)
  })

  it('proje dışı yol ve .wav olmayan uzantı reddedilir', () => {
    expect(() => tool.risk(tool.schema.parse({ text: 'x', path: '../dis.wav' }), { projectRoot: root, allowedDirs: [] })).toThrow(/Proje dışı/)
    expect(tool.schema.safeParse({ text: 'x', path: 'a.mp3' }).success).toBe(false)
    expect(tool.schema.safeParse({ text: 'x'.repeat(5001), path: 'a.wav' }).success).toBe(false)
  })

  // Aşama 10.4: araştırma/kod/test/inceleme ajanları seslendirme göremez; yalnızca orchestrator'ın yaratıcı içerik ajanı
  // (ayar açık ve ses kuruluyken — runtime.toolEnabled; bkz. tests/orchestrator.test.ts) kullanabilir.
  it('alt ajan rollerine açılmaz (yalnızca yaratıcı içerik ajanı)', async () => {
    const { ROLE_TOOLS } = await import('../src/main/agent/subagents')
    for (const [role, set] of Object.entries(ROLE_TOOLS)) expect(set.has('text_to_speech')).toBe(role === 'creative')
  })
})

describe('IPC şemaları (Aşama 10.1)', () => {
  it('silme yalnızca ad birebir yazılınca kabul edilir', () => {
    const s = invokeSchemas['localAi:delete']
    expect(s.safeParse({ name: 'gemma4:12b', confirmName: 'gemma4:12b' }).success).toBe(true)
    expect(s.safeParse({ name: 'gemma4:12b', confirmName: 'gemma4' }).success).toBe(false)
    expect(s.safeParse({ name: '-x', confirmName: '-x' }).success).toBe(false)
  })
  it('ses ayarları kısmi güncellemesi doğrulanır', () => {
    const s = invokeSchemas['settings:update']
    expect(s.safeParse({ voice: { engine: 'ahenk-cep', style: 'sad', steps: 8 } }).success).toBe(true)
    expect(s.safeParse({ voice: { steps: 12 } }).success).toBe(false)
    expect(s.safeParse({ voice: { speed: 3 } }).success).toBe(false)
    expect(s.safeParse({ voice: { python: 'C:\\evil.exe' } }).success).toBe(false)
    expect(invokeSchemas['voice:preview'].safeParse({ text: 'x'.repeat(1001) }).success).toBe(false)
  })
})
