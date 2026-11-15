// Git checkpoint'leri: çalışma ağacının anlık görüntüsü `git stash create` ile (çalışma
// ağacına dokunmadan) alınır ve `refs/codepartner/<id>` altında saklanır; böylece git gc silmez.
// Not: izlenmeyen (untracked) yeni dosyalar git checkpoint'ine girmez; onlar değişiklik
// günlüğüyle (file_changes) geri alınır.
import { randomUUID } from 'node:crypto'
import type { Checkpoint } from '@shared/types'
import type { CheckpointRepo } from '../persistence/repositories'
import { git } from '../tools/git-tools'

export class CheckpointError extends Error {
  readonly code = 'CHECKPOINT'
}

export async function isGitRepo(root: string): Promise<boolean> {
  try {
    const r = await git(root, ['rev-parse', '--is-inside-work-tree'])
    return r.code === 0 && r.stdout.trim() === 'true'
  } catch {
    return false
  }
}

export async function createCheckpoint(
  repo: CheckpointRepo,
  p: { projectId: string; projectRoot: string; sessionId: string | null; label: string }
): Promise<Checkpoint> {
  if (!(await isGitRepo(p.projectRoot))) throw new CheckpointError('Proje bir Git deposu değil; geri alma değişiklik günlüğüyle yapılabilir.')
  const head = await git(p.projectRoot, ['rev-parse', '--verify', 'HEAD'])
  if (head.code !== 0) throw new CheckpointError('Depoda henüz commit yok; checkpoint için en az bir commit gerekir.')
  const stash = await git(p.projectRoot, ['stash', 'create', `codepartner: ${p.label}`])
  // stderr'deki uyarılar (ör. CRLF) ayrıştırmaya karışmasın diye yalnızca stdout kullanılır
  const sha = (stash.code === 0 && stash.stdout.trim()) || head.stdout.trim()
  if (!/^[0-9a-f]{40,64}$/.test(sha)) throw new CheckpointError(`Checkpoint oluşturulamadı: ${stash.out.trim()}`)
  const id = randomUUID()
  const ref = await git(p.projectRoot, ['update-ref', `refs/codepartner/${id}`, sha])
  if (ref.code !== 0) throw new CheckpointError(`Checkpoint kaydedilemedi: ${ref.out.trim()}`)
  return repo.add({ id, projectId: p.projectId, sessionId: p.sessionId, ref: sha, label: p.label })
}

/**
 * İzlenen dosyaları checkpoint'teki haline döndürür. Öncesinde otomatik bir "geri yükleme öncesi"
 * checkpoint'i alınır; böylece geri yükleme de geri alınabilir.
 */
export async function restoreCheckpoint(repo: CheckpointRepo, id: string, projectRoot: string): Promise<{ safety: Checkpoint | null }> {
  const cp = repo.get(id)
  let safety: Checkpoint | null = null
  try {
    safety = await createCheckpoint(repo, { projectId: cp.projectId, projectRoot, sessionId: cp.sessionId, label: `Geri yükleme öncesi (${cp.label})` })
  } catch {
    safety = null
  }
  const r = await git(projectRoot, ['restore', `--source=${cp.ref}`, '--staged', '--worktree', '--', '.'])
  if (r.code !== 0) throw new CheckpointError(`Geri yükleme başarısız: ${r.out.trim()}`)
  return { safety }
}
