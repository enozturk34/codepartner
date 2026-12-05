// Dosya yardımcıları: hash, atomik yazım, satır sonu koruma, deterministik JSON.
import { createHash, randomBytes } from 'node:crypto'
import { closeSync, existsSync, fsyncSync, lstatSync, mkdirSync, openSync, readFileSync, readSync, readdirSync, renameSync, statSync, unlinkSync, writeSync } from 'node:fs'
import path from 'node:path'

export function sha256(s: string): string {
  return createHash('sha256').update(s, 'utf8').digest('hex')
}

export function readTextIfExists(abs: string): string | null {
  try {
    if (!existsSync(abs) || !statSync(abs).isFile()) return null
    return readFileSync(abs, 'utf8')
  } catch {
    return null
  }
}

export interface FileStat {
  mtimeMs: number
  size: number
}

export function statInfo(abs: string): FileStat | null {
  try {
    const s = statSync(abs)
    return s.isFile() ? { mtimeMs: Math.floor(s.mtimeMs), size: s.size } : null
  } catch {
    return null
  }
}

function sleepSync(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)
}

/**
 * Atomik yazım: aynı klasörde geçici dosyaya yaz → fsync → rename. Okuyucu hiçbir zaman yarım dosya görmez.
 * Windows'ta antivirüs/indeksleyici kilitlerine karşı rename birkaç kez yeniden denenir.
 */
export function atomicWriteFileSync(abs: string, content: string): void {
  mkdirSync(path.dirname(abs), { recursive: true })
  const tmp = path.join(path.dirname(abs), `.${path.basename(abs)}.cp-tmp-${process.pid}-${randomBytes(4).toString('hex')}`)
  const fd = openSync(tmp, 'wx')
  try {
    const buf = Buffer.from(content, 'utf8')
    let off = 0
    while (off < buf.length) off += writeSync(fd, buf, off, buf.length - off)
    fsyncSync(fd)
  } finally {
    closeSync(fd)
  }
  let lastErr: unknown
  for (let attempt = 0; attempt < 6; attempt++) {
    try {
      renameSync(tmp, abs)
      return
    } catch (e) {
      lastErr = e
      const code = (e as NodeJS.ErrnoException).code
      if (code !== 'EPERM' && code !== 'EBUSY' && code !== 'EACCES') break
      sleepSync(20 * (attempt + 1))
    }
  }
  try {
    unlinkSync(tmp)
  } catch {
    /* geçici dosya zaten yok */
  }
  throw lastErr
}

export function removeFileIfExists(abs: string): void {
  try {
    unlinkSync(abs)
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e
  }
}

export type Eol = '\n' | '\r\n'

export function detectEol(text: string): Eol {
  const crlf = (text.match(/\r\n/g) ?? []).length
  const lf = (text.match(/\n/g) ?? []).length - crlf
  return crlf > lf ? '\r\n' : '\n'
}

/** Deterministik JSON: anahtarlar sıralı, 2 boşluk girinti, sonda tek satır sonu */
export function stableStringify(value: unknown): string {
  const norm = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(norm)
    if (v && typeof v === 'object') {
      const o = v as Record<string, unknown>
      const out: Record<string, unknown> = {}
      for (const k of Object.keys(o).sort()) if (o[k] !== undefined) out[k] = norm(o[k])
      return out
    }
    return v
  }
  return JSON.stringify(norm(value), null, 2) + '\n'
}

/** Klasördeki girdiyi büyük/küçük harf duyarsız bulur (gerçek adını döndürür) */
export function findCaseInsensitive(dirAbs: string, name: string): string | null {
  try {
    if (existsSync(path.join(dirAbs, name))) {
      // Gerçek yazımı almak için yine listeden eşle
      const exact = readdirSync(dirAbs).find((n) => n === name)
      if (exact) return exact
    }
    const lower = name.toLowerCase()
    return readdirSync(dirAbs).find((n) => n.toLowerCase() === lower) ?? null
  } catch {
    return null
  }
}

/** "a/b/c.md" gibi göreli yolu her segmentte büyük/küçük harf duyarsız çözer */
export function resolveCaseInsensitive(rootAbs: string, rel: string): string | null {
  let cur = rootAbs
  const parts: string[] = []
  for (const seg of rel.split('/')) {
    const found = findCaseInsensitive(cur, seg)
    if (!found) return null
    parts.push(found)
    cur = path.join(cur, found)
  }
  return parts.join('/')
}

/**
 * `rel` yolunun kökten itibaren var olan hiçbir segmentinin sembolik bağlantı veya junction olmadığını doğrular.
 * Hafıza dosyaları ve .state/ altı yalnızca gerçek klasör/dosyalarda tutulur; depo içinden gelen bir bağlantı
 * yazımları proje dışına (veya başka bir proje dosyasına) yönlendiremez.
 */
export function hasSymlinkSegment(rootAbs: string, rel: string): boolean {
  let cur = rootAbs
  for (const seg of rel.split(/[\\/]+/).filter(Boolean)) {
    cur = path.join(cur, seg)
    try {
      if (lstatSync(cur).isSymbolicLink()) return true
    } catch {
      return false // segment yok: altı da yok
    }
  }
  return false
}

/** Dosya boyutu sınırı aşılıyorsa null döndürür (okumadan önce stat ile) */
export function readTextIfSmall(abs: string, maxBytes: number): string | null {
  const st = statInfo(abs)
  if (!st || st.size > maxBytes) return null
  return readTextIfExists(abs)
}

/** Dosyanın ilk `bytes` baytını UTF-8 olarak okur (yarım kalan son karakter atılır) */
export function readHead(abs: string, bytes: number): string {
  const fd = openSync(abs, 'r')
  try {
    const buf = Buffer.alloc(bytes)
    const n = readSync(fd, buf, 0, bytes, 0)
    return buf.subarray(0, n).toString('utf8').replace(/�$/, '')
  } finally {
    closeSync(fd)
  }
}

export function toPosix(p: string): string {
  return p.split(path.sep).join('/')
}
