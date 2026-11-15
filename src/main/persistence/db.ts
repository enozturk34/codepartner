import { DatabaseSync } from 'node:sqlite'
import { existsSync, renameSync } from 'node:fs'
import { MIGRATIONS } from './migrations'
import { createLogger } from '../logger'

const log = createLogger('db')

export type Db = DatabaseSync

export interface OpenResult {
  db: Db
  /** Bozuk veritabanı tespit edilip kenara alındıysa yedeğin yolu */
  recoveredFrom: string | null
}

function configure(db: Db): void {
  db.exec('PRAGMA journal_mode = WAL;')
  db.exec('PRAGMA synchronous = NORMAL;')
  db.exec('PRAGMA foreign_keys = ON;')
  db.exec('PRAGMA busy_timeout = 3000;')
}

export function migrate(db: Db): number {
  const row = db.prepare('PRAGMA user_version').get() as { user_version: number }
  let version = row.user_version
  for (let i = version; i < MIGRATIONS.length; i++) {
    transaction(db, () => {
      db.exec(MIGRATIONS[i]!)
      db.exec(`PRAGMA user_version = ${i + 1}`)
    })
    version = i + 1
    log.info(`migration ${version} uygulandı`)
  }
  return version
}

export function transaction<T>(db: Db, fn: () => T): T {
  db.exec('BEGIN IMMEDIATE')
  try {
    const result = fn()
    db.exec('COMMIT')
    return result
  } catch (err) {
    db.exec('ROLLBACK')
    throw err
  }
}

function isHealthy(db: Db): boolean {
  try {
    const r = db.prepare('PRAGMA quick_check').get() as { quick_check: string } | undefined
    return r?.quick_check === 'ok'
  } catch {
    return false
  }
}

/**
 * Veritabanını açar; bozuksa dosyayı kenara alıp yenisini oluşturur.
 * `:memory:` testlerde kullanılır.
 */
export function openDatabase(file: string): OpenResult {
  let recoveredFrom: string | null = null
  let db: Db
  try {
    db = new DatabaseSync(file)
    configure(db)
    if (!isHealthy(db)) throw new Error('quick_check başarısız')
  } catch (err) {
    if (file === ':memory:' || !existsSync(file)) throw err
    log.error('veritabanı açılamadı, kurtarma yapılıyor', err)
    const backup = file.replace(/\.db$/, '') + `.corrupt-${Date.now()}.db`
    try {
      // açık tanıtıcı kalmışsa kapatmayı dene
      ;(db! as Db | undefined)?.close()
    } catch {
      /* zaten kapalı */
    }
    renameSync(file, backup)
    for (const ext of ['-wal', '-shm']) if (existsSync(file + ext)) renameSync(file + ext, backup + ext)
    recoveredFrom = backup
    db = new DatabaseSync(file)
    configure(db)
  }
  migrate(db)
  return { db, recoveredFrom }
}

export function sqliteVersion(db: Db): string {
  return (db.prepare('SELECT sqlite_version() AS v').get() as { v: string }).v
}
