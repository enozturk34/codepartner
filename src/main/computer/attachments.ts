// Araç çıktısı görselleri (ekran görüntüleri) için dosya deposu: userData/attachments/<uuid>.png
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'

const ID_RE = /^[0-9a-f-]{36}$/

export class AttachmentStore {
  constructor(private readonly dir: string) {}

  save(png: Buffer): string {
    mkdirSync(this.dir, { recursive: true })
    const id = randomUUID()
    writeFileSync(path.join(this.dir, `${id}.png`), png)
    return id
  }

  /** Kimlik doğrulanır (yol enjeksiyonu yok); bulunamazsa null */
  read(id: string): Buffer | null {
    if (!ID_RE.test(id)) return null
    const p = path.join(this.dir, `${id}.png`)
    return existsSync(p) ? readFileSync(p) : null
  }

  dataUrl(id: string): string | null {
    const b = this.read(id)
    return b ? `data:image/png;base64,${b.toString('base64')}` : null
  }
}
