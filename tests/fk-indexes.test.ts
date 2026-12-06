import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { openDatabase } from '../src/main/persistence/db'

// Zincirleme silmede (proje/oturum silme) indekssiz yabancı anahtar her satırda tam tablo taraması yapar → uygulama donar
describe('yabancı anahtar indeksleri', () => {
  it('her yabancı anahtar sütunu bir indeksin ilk sütunudur', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fk-'))
    const r = openDatabase(path.join(dir, 'a.db')) as unknown as { db?: unknown }
    const db = (r.db ?? r) as { prepare(s: string): { all(): Array<Record<string, string>> } }
    const missing: string[] = []
    for (const { name } of db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all()) {
      const firsts = db.prepare(`PRAGMA index_list('${name}')`).all().map((i) => db.prepare(`PRAGMA index_info('${i.name}')`).all()[0]?.name)
      for (const fk of db.prepare(`PRAGMA foreign_key_list('${name}')`).all()) if (!firsts.includes(fk.from)) missing.push(`${name}.${fk.from}`)
    }
    expect(missing).toEqual([])
  })
})
