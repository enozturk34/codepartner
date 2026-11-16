// 1.0.4 — Gerçek ek testleri (yerel, ücretsiz): FFmpeg ile üretilen resim gerçek gemma4:12b'ye (Ollama, görsel) gider ve okunur;
// görsel okuyamayan model yolu için kullanılan yerel betimleme çağrısı da aynı istek biçimidir. Ses eki: CodePartner'ın Türkçe
// sesiyle üretilen konuşma MP3'e çevrilip ek olarak eklenir, yerel Whisper dökümü belge olur. Ortam yoksa atlanır.
//   npx vitest run -c vitest.live.config.mts tests/live/attachments.live.test.ts
import { describe, it, expect, afterAll } from 'vitest'
import { copyFileSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync, realpathSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { openDatabase } from '../../src/main/persistence/db'
import { createRepos } from '../../src/main/persistence/repositories'
import { SettingsService } from '../../src/main/settings'
import { SecretStore, type Cipher } from '../../src/main/security/secrets'
import { ProviderRegistry } from '../../src/main/providers/registry'
import { AgentRuntime } from '../../src/main/agent/runtime'
import { createDefaultRegistry } from '../../src/main/tools/registry'
import { PermissionEngine } from '../../src/main/permissions/permission-engine'
import { PtyManager } from '../../src/main/terminal/pty-manager'
import { BackupStore } from '../../src/main/changes/revert'
import { ModelCatalog } from '../../src/main/providers/catalog'
import { ChatAttachmentStore } from '../../src/main/attachments/chat-attachments'
import { SpeechToText } from '../../src/main/voice/speech-to-text'
import { TtsService } from '../../src/main/voice/tts-service'
import { findFfmpeg, runFfmpeg } from '../../src/main/video/ffmpeg'

const cipher: Cipher = { isEncryptionAvailable: () => true, encryptString: (s) => Buffer.from(s).reverse(), decryptString: (b) => Buffer.from(b).reverse().toString() }
const MODEL = process.env.CP_LIVE_VISION_MODEL ?? 'gemma4:12b'
const ollamaHas = async (): Promise<boolean> => {
  try {
    const j = (await (await fetch('http://localhost:11434/api/tags', { signal: AbortSignal.timeout(3000) })).json()) as { models?: Array<{ name: string }> }
    return !!j.models?.some((m) => m.name === MODEL)
  } catch {
    return false
  }
}
const ff = await findFfmpeg()
const hasOllama = await ollamaHas()
const base = realpathSync.native(mkdtempSync(path.join(os.tmpdir(), 'cp-live-att-')))
const results: Record<string, unknown> = {}
const ptys = new PtyManager({ onData: () => {}, onExit: () => {} })
afterAll(() => {
  ptys.disposeAll()
  writeFileSync(path.join(import.meta.dirname, 'last-attachments.json'), JSON.stringify({ at: new Date().toISOString(), results }, null, 2))
  rmSync(base, { recursive: true, force: true })
})

describe.skipIf(!hasOllama || !ff)(`gerçek görsel model (${MODEL}, Ollama)`, { timeout: 10 * 60_000 }, () => {
  it('ekli resim gerçek modele image_url olarak gider; model resimdeki sayıyı ve rengi okur', async () => {
    copyFileSync('C:/Windows/Fonts/arialbd.ttf', path.join(base, 'font.ttf'))
    await runFfmpeg(ff!.ffmpeg, ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=c=blue:s=640x360', '-vf', 'drawtext=fontfile=font.ttf:text=KOD 73:fontsize=140:fontcolor=white:x=(w-tw)/2:y=(h-th)/2', '-frames:v', '1', 'kart.png'], { cwd: base })
    const root = path.join(base, 'proj')
    mkdirSync(root, { recursive: true })
    const { db } = openDatabase(':memory:')
    const repos = createRepos(db)
    const settings = new SettingsService(repos.kv)
    settings.update({ permissions: { defaultMode: 'ask' }, agent: { toolsEnabled: false } })
    const secrets = new SecretStore(db, cipher)
    const providers = new ProviderRegistry(settings, secrets, repos.customProviders)
    const store = new ChatAttachmentStore(path.join(base, 'ekler'))
    const agent = new AgentRuntime({
      repos,
      settings,
      catalog: new ModelCatalog(settings, providers, repos.customProviders, repos.kv),
      chatAttachments: store,
      registry: createDefaultRegistry(),
      permissions: new PermissionEngine(),
      ptys,
      backups: new BackupStore(path.join(base, 'b')),
      providers,
      emit: () => {}
    })
    const p = repos.projects.upsert('proj', root)
    const s = repos.sessions.create(p.id, 'Yeni sohbet', 'ollama', MODEL)
    const img = await store.add('kart.png', readFileSync(path.join(base, 'kart.png')))
    const t0 = Date.now()
    await agent.send(s.id, 'Ekteki resimde hangi sayı yazıyor ve arka plan hangi renk? Tek kısa cümleyle Türkçe yanıtla.', { attachments: [img.id] }).done
    const reply = [...repos.messages.list(s.id)].reverse().find((m) => m.role === 'assistant')
    results.vision = { model: MODEL, reply: reply?.content, error: reply?.meta?.error ?? null, ms: Date.now() - t0 }
    console.log(JSON.stringify(results.vision))
    expect(reply?.meta?.error ?? null).toBeNull()
    expect(reply?.content ?? '').toMatch(/73/)
    expect(reply?.content ?? '').toMatch(/mavi/i)
  })
})

const tts = new TtsService({ runtimeDir: path.join(process.env.APPDATA ?? os.homedir(), 'CodePartner', 'runtimes', 'tts'), threads: 8, idleMs: 20_000 })
const stt = new SpeechToText()
const sttOk = (await stt.status()).available
describe.skipIf(!sttOk || !tts.installed() || !ff)('gerçek ses eki (MP3 → yerel Whisper dökümü)', { timeout: 10 * 60_000 }, () => {
  afterAll(() => tts.dispose())
  it('MP3 ses dosyası ek olarak eklenir, dökümü belge metni olur', async () => {
    const wav = await tts.speak({ text: 'Toplantı perşembe günü saat on birde başlayacak.', absPath: path.join(base, 'not.wav'), engine: 'ema' })
    await runFfmpeg(ff!.ffmpeg, ['-y', '-loglevel', 'error', '-i', wav.path, '-c:a', 'libmp3lame', '-b:a', '64k', path.join(base, 'not.mp3')])
    const store = new ChatAttachmentStore(path.join(base, 'ses'), { transcribe: async (b, mime) => stt.transcribe(b, mime, 'auto') })
    const t0 = Date.now()
    const a = await store.add('sesli-not.mp3', readFileSync(path.join(base, 'not.mp3')))
    const text = store.text(a.id) ?? ''
    results.audio = { meta: a, text, ms: Date.now() - t0 }
    console.log(JSON.stringify(results.audio))
    expect(a).toMatchObject({ kind: 'document', format: 'Ses', mime: 'audio/mpeg' })
    expect(text.toLocaleLowerCase('tr-TR')).toMatch(/toplantı/)
    expect(text.toLocaleLowerCase('tr-TR')).toMatch(/perşembe/)
  })
})
