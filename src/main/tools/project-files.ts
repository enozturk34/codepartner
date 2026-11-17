// Proje dosyalarını .gitignore / .codepartnerignore ve varsayılan kurallara göre tarar.
import { readFileSync, existsSync } from 'node:fs'
import { readdir, stat } from 'node:fs/promises'
import path from 'node:path'
import ignore, { type Ignore } from 'ignore'
import { isSensitivePath } from '../security/paths'

export const DEFAULT_IGNORES = [
  '.git/',
  'node_modules/',
  'out/',
  'dist/',
  'build/',
  'release/',
  'coverage/',
  '.next/',
  '.nuxt/',
  '.vite/',
  '.turbo/',
  '.cache/',
  '__pycache__/',
  '.venv/',
  'venv/',
  'target/',
  'bin/',
  'obj/',
  '.idea/',
  '*.pyc',
  '*.tsbuildinfo'
]

export interface WalkEntry {
  /** POSIX ayırıcılı göreli yol */
  rel: string
  abs: string
  isDir: boolean
}

export class ProjectFiles {
  private ig: Ignore

  constructor(readonly root: string) {
    this.ig = ignore().add(DEFAULT_IGNORES)
    for (const f of ['.gitignore', '.codepartnerignore']) {
      const p = path.join(root, f)
      if (existsSync(p)) {
        try {
          this.ig.add(readFileSync(p, 'utf8'))
        } catch {
          /* okunamazsa yoksay */
        }
      }
    }
  }

  toRel(abs: string): string {
    return path.relative(this.root, abs).split(path.sep).join('/') || '.'
  }

  isIgnored(rel: string, isDir: boolean): boolean {
    if (!rel || rel === '.') return false
    return this.ig.ignores(isDir ? `${rel}/` : rel)
  }

  isSensitive(rel: string): boolean {
    return isSensitivePath(rel)
  }

  /** Derinlik öncelikli, sıralı tarama. `limit` aşılırsa durur. */
  async walk(startAbs: string, opts: { maxDepth?: number; limit?: number; signal?: AbortSignal; skip?: (abs: string) => boolean } = {}): Promise<{ entries: WalkEntry[]; truncated: boolean }> {
    const maxDepth = opts.maxDepth ?? Infinity
    const limit = opts.limit ?? 5000
    const entries: WalkEntry[] = []
    let truncated = false

    const visit = async (dir: string, depth: number): Promise<void> => {
      if (truncated || opts.signal?.aborted) return
      let items
      try {
        items = await readdir(dir, { withFileTypes: true })
      } catch {
        return
      }
      items.sort((a, b) => (a.isDirectory() === b.isDirectory() ? a.name.localeCompare(b.name) : a.isDirectory() ? -1 : 1))
      for (const it of items) {
        if (truncated) return
        const abs = path.join(dir, it.name)
        const rel = this.toRel(abs)
        // Sembolik bağlantı / junction takip edilmez (kök dışına çıkışı önler)
        if (it.isSymbolicLink()) continue
        const isDir = it.isDirectory()
        if (this.isIgnored(rel, isDir)) continue
        // Denetim run-1: yasaklı dizin/yol ne listelenir ne içine inilir
        if (opts.skip?.(abs)) continue
        if (entries.length >= limit) {
          truncated = true
          return
        }
        entries.push({ rel, abs, isDir })
        if (isDir && depth < maxDepth) await visit(abs, depth + 1)
      }
    }
    await visit(startAbs, 1)
    return { entries, truncated }
  }
}

export async function isBinaryFile(abs: string): Promise<boolean> {
  const { open } = await import('node:fs/promises')
  const fh = await open(abs, 'r')
  try {
    const buf = Buffer.alloc(8000)
    const { bytesRead } = await fh.read(buf, 0, buf.length, 0)
    return buf.subarray(0, bytesRead).includes(0)
  } finally {
    await fh.close()
  }
}

export async function fileSize(abs: string): Promise<number> {
  return (await stat(abs)).size
}
