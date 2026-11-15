// Dosya değişikliklerini geri alma. Her değişikliğin önceki hali file_changes tablosunda
// (metin) veya yedek klasöründe (ikili dosyalar) tutulur.
import { existsSync } from 'node:fs'
import { copyFile, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import type { FileChange } from '@shared/types'
import type { FileChangeRepo } from '../persistence/repositories'
import { resolveScoped } from '../security/paths'

export class RevertConflictError extends Error {
  readonly code = 'CONFLICT'
}

export class BackupStore {
  constructor(private readonly dir: string) {}

  async save(abs: string): Promise<string> {
    await mkdir(this.dir, { recursive: true })
    const target = path.join(this.dir, `${randomUUID()}${path.extname(abs)}`)
    await copyFile(abs, target)
    return target
  }
}

async function current(abs: string): Promise<string | null> {
  return existsSync(abs) ? readFile(abs, 'utf8') : null
}

/**
 * Tek bir değişikliği geri alır. Dosya değişiklikten sonra başka biri tarafından değiştirildiyse
 * `force` verilmedikçe RevertConflictError fırlatır (kullanıcının işini ezmemek için).
 */
export async function revertChange(
  repo: FileChangeRepo,
  id: string,
  ctx: { projectRoot: string; allowedDirs: readonly string[] },
  force = false
): Promise<FileChange> {
  const c = repo.raw(id)
  if (c.revertedAt) throw new Error('Bu değişiklik zaten geri alınmış.')
  if (!c.revertible) throw new Error('Bu değişikliğin önceki hali kaydedilmemiş; geri alınamaz.')
  const resolve = (p: string): string => resolveScoped(ctx.projectRoot, ctx.allowedDirs, p, { allowSensitive: true }).abs
  const abs = resolve(c.path)

  switch (c.op) {
    case 'create': {
      const now = await current(abs)
      if (now !== null && c.after !== null && now !== c.after && !force) {
        throw new RevertConflictError(`${c.path} oluşturulduktan sonra değiştirilmiş. Geri almak dosyayı silecek.`)
      }
      if (now !== null) await rm(abs)
      break
    }
    case 'modify': {
      const now = await current(abs)
      if (now !== c.after && !force) throw new RevertConflictError(`${c.path} bu değişiklikten sonra tekrar değiştirilmiş.`)
      await mkdir(path.dirname(abs), { recursive: true })
      await writeFile(abs, c.before ?? '', 'utf8')
      break
    }
    case 'delete': {
      if (existsSync(abs) && !force) throw new RevertConflictError(`${c.path} yeniden oluşturulmuş; geri almak üzerine yazacak.`)
      await mkdir(path.dirname(abs), { recursive: true })
      if (c.beforeBlob) {
        if (!existsSync(c.beforeBlob)) throw new Error('Yedek dosya bulunamadı.')
        await copyFile(c.beforeBlob, abs)
      } else {
        await writeFile(abs, c.before ?? '', 'utf8')
      }
      break
    }
    case 'rename': {
      const to = resolve(c.newPath!)
      if (!existsSync(to)) throw new RevertConflictError(`${c.newPath} artık mevcut değil.`)
      if (existsSync(abs)) throw new RevertConflictError(`${c.path} zaten mevcut; geri adlandırma üzerine yazacak.`)
      await mkdir(path.dirname(abs), { recursive: true })
      await rename(to, abs)
      break
    }
  }
  return repo.markReverted(id)
}

/** Oturumdaki tüm değişiklikleri yeniden eskiye geri alır; çakışanları atlar. */
export async function revertSession(
  repo: FileChangeRepo,
  sessionId: string,
  ctx: { projectRoot: string; allowedDirs: readonly string[] }
): Promise<{ reverted: number; skipped: Array<{ path: string; reason: string }> }> {
  const list = repo.listBySession(sessionId).filter((c) => !c.revertedAt).reverse()
  let reverted = 0
  const skipped: Array<{ path: string; reason: string }> = []
  for (const c of list) {
    try {
      await revertChange(repo, c.id, ctx)
      reverted++
    } catch (err) {
      skipped.push({ path: c.path, reason: err instanceof Error ? err.message : String(err) })
    }
  }
  return { reverted, skipped }
}
