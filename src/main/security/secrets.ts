// API anahtarları gibi sırların şifreli saklanması.
// Windows'ta Electron safeStorage → DPAPI. Şifreleme kullanılamıyorsa sır KAYDEDİLMEZ.
// Sır değerleri renderer'a hiçbir zaman gönderilmez.
import type { Db } from '../persistence/db'

export interface Cipher {
  isEncryptionAvailable(): boolean
  encryptString(plain: string): Buffer
  decryptString(cipher: Buffer): string
}

export class EncryptionUnavailableError extends Error {
  readonly code = 'ENCRYPTION_UNAVAILABLE'
  constructor() {
    super('İşletim sistemi şifrelemesi kullanılamıyor; anahtar düz metin olarak saklanmayacak.')
  }
}

export class SecretStore {
  constructor(
    private readonly db: Db,
    private readonly cipher: Cipher
  ) {}

  get available(): boolean {
    return this.cipher.isEncryptionAvailable()
  }

  set(name: string, value: string): void {
    if (!this.available) throw new EncryptionUnavailableError()
    const enc = this.cipher.encryptString(value).toString('base64')
    this.db
      .prepare(
        'INSERT INTO secrets (name, cipher, updated_at) VALUES (?, ?, ?) ON CONFLICT(name) DO UPDATE SET cipher = excluded.cipher, updated_at = excluded.updated_at'
      )
      .run(name, enc, Date.now())
  }

  /** Yalnızca main process içinde, HTTP isteği hazırlarken kullanılır. */
  reveal(name: string): string | null {
    const r = this.db.prepare('SELECT cipher FROM secrets WHERE name = ?').get(name) as { cipher: string } | undefined
    if (!r) return null
    if (!this.available) throw new EncryptionUnavailableError()
    return this.cipher.decryptString(Buffer.from(r.cipher, 'base64'))
  }

  has(name: string): boolean {
    return !!this.db.prepare('SELECT 1 FROM secrets WHERE name = ?').get(name)
  }

  delete(name: string): void {
    this.db.prepare('DELETE FROM secrets WHERE name = ?').run(name)
  }
}
