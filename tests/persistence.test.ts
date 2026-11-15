import { describe, it, expect, afterAll } from 'vitest'
import { mkdtempSync, rmSync, writeFileSync, existsSync, readdirSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { openDatabase } from '../src/main/persistence/db'
import { MIGRATIONS } from '../src/main/persistence/migrations'
import { createRepos } from '../src/main/persistence/repositories'
import { SettingsService, DEFAULT_SETTINGS } from '../src/main/settings'
import { SecretStore, type Cipher } from '../src/main/security/secrets'

const dir = mkdtempSync(path.join(os.tmpdir(), 'cp-db-'))
afterAll(() => rmSync(dir, { recursive: true, force: true }))

describe('veritabanı', () => {
  it('migration uygular ve user_version günceller', () => {
    const { db } = openDatabase(':memory:')
    const v = (db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version
    expect(v).toBe(MIGRATIONS.length)
    db.close()
  })

  it('projeler, oturumlar ve mesajlar yeniden açılışta korunur (kabul testi 14)', () => {
    const file = path.join(dir, 'persist.db')
    {
      const { db } = openDatabase(file)
      const r = createRepos(db)
      const p = r.projects.upsert('demo', 'C:\\work\\demo')
      const s = r.sessions.create(p.id, 'Merhaba', 'ollama', 'gemma4:12b')
      r.messages.add(s.id, 'user', 'selam')
      r.messages.add(s.id, 'assistant', 'merhaba!', { modelId: 'gemma4:12b' })
      db.close()
    }
    {
      const { db } = openDatabase(file)
      const r = createRepos(db)
      const [p] = r.projects.list()
      expect(p?.name).toBe('demo')
      const [s] = r.sessions.listByProject(p!.id)
      expect(s?.modelId).toBe('gemma4:12b')
      const msgs = r.messages.list(s!.id)
      expect(msgs.map((m) => m.content)).toEqual(['selam', 'merhaba!'])
      expect(msgs[1]?.meta?.modelId).toBe('gemma4:12b')
      db.close()
    }
  })

  it('aynı yolu (büyük/küçük harf farkıyla) tekrar eklemez', () => {
    const { db } = openDatabase(':memory:')
    const r = createRepos(db)
    const a = r.projects.upsert('x', 'C:\\Proj\\X')
    const b = r.projects.upsert('x', 'c:\\proj\\x')
    expect(b.id).toBe(a.id)
    expect(r.projects.list()).toHaveLength(1)
    db.close()
  })

  it('proje silinince oturum ve mesajlar cascade ile silinir', () => {
    const { db } = openDatabase(':memory:')
    const r = createRepos(db)
    const p = r.projects.upsert('x', 'C:\\x')
    const s = r.sessions.create(p.id, 't', null, null)
    r.messages.add(s.id, 'user', 'a')
    r.projects.remove(p.id)
    expect(() => r.sessions.get(s.id)).toThrow(/bulunamadı/)
    expect((db.prepare('SELECT count(*) c FROM messages').get() as { c: number }).c).toBe(0)
    db.close()
  })

  it('bozuk veritabanı dosyasını kenara alıp yenisini oluşturur', () => {
    const file = path.join(dir, 'corrupt.db')
    writeFileSync(file, Buffer.alloc(8192, 0x41))
    const { db, recoveredFrom } = openDatabase(file)
    expect(recoveredFrom).toBeTruthy()
    expect(existsSync(recoveredFrom!)).toBe(true)
    expect(createRepos(db).projects.list()).toEqual([])
    db.close()
    expect(readdirSync(dir).some((f) => f.startsWith('corrupt.corrupt-'))).toBe(true)
  })
})

describe('ayarlar', () => {
  it('varsayılanları döndürür ve kısmi güncellemeyi birleştirir', () => {
    const { db } = openDatabase(':memory:')
    const r = createRepos(db)
    const s = new SettingsService(r.kv)
    expect(s.get()).toEqual(DEFAULT_SETTINGS)
    const next = s.update({ providers: { ollama: { baseUrl: 'http://127.0.0.1:11434/' } } })
    expect(next.providers.ollama).toEqual({ enabled: true, baseUrl: 'http://127.0.0.1:11434' })
    expect(next.providers.lmstudio).toEqual(DEFAULT_SETTINGS.providers.lmstudio)
    // Yeniden yüklemede korunur
    expect(new SettingsService(r.kv).get().providers.ollama.baseUrl).toBe('http://127.0.0.1:11434')
    db.close()
  })

  it('geçersiz değerleri reddeder ve önceki durumu korur', () => {
    const { db } = openDatabase(':memory:')
    const s = new SettingsService(createRepos(db).kv)
    expect(() => s.update({ providers: { ollama: { baseUrl: 'file:///C:/Windows' } } })).toThrow()
    expect(() => s.update({ ui: { fontSize: 99 } })).toThrow()
    expect(s.get()).toEqual(DEFAULT_SETTINGS)
    db.close()
  })
})

describe('şifreli sır deposu', () => {
  const fakeCipher = (available: boolean): Cipher => ({
    isEncryptionAvailable: () => available,
    encryptString: (p) => Buffer.from([...Buffer.from(p)].map((b) => b ^ 0x5a)),
    decryptString: (c) => Buffer.from([...c].map((b) => b ^ 0x5a)).toString()
  })

  it('değeri düz metin olarak saklamaz ve geri çözer', () => {
    const { db } = openDatabase(':memory:')
    const store = new SecretStore(db, fakeCipher(true))
    store.set('openrouter', 'sk-or-v1-abcdef123456')
    const raw = (db.prepare('SELECT cipher FROM secrets').get() as { cipher: string }).cipher
    expect(raw).not.toContain('sk-or')
    expect(Buffer.from(raw, 'base64').toString()).not.toContain('sk-or')
    expect(store.reveal('openrouter')).toBe('sk-or-v1-abcdef123456')
    expect(store.has('openrouter')).toBe(true)
    db.close()
  })

  it('şifreleme yoksa kaydetmeyi reddeder (düz metne düşmez)', () => {
    const { db } = openDatabase(':memory:')
    const store = new SecretStore(db, fakeCipher(false))
    expect(() => store.set('k', 'v')).toThrow(/şifrelemesi/)
    expect(store.has('k')).toBe(false)
    db.close()
  })
})
