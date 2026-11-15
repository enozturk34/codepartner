// Dosya kilitleri: aynı dosyanın farklı ajanlar (alt ajanlar veya farklı oturumlardaki görevler)
// tarafından eşzamanlı düzenlenmesini engeller. Kilit, sahibi görevi bitirene kadar tutulur.
import path from 'node:path'

export interface LockOwner {
  id: string
  label: string
}

export class FileLockManager {
  private readonly locks = new Map<string, LockOwner>()

  private key(projectId: string, p: string): string {
    return `${projectId}|${path.resolve(p).toLowerCase()}`
  }

  /** Kilitleri alır; başka bir sahipte olan ilk dosyayı (çakışma) döndürür, yoksa null */
  acquire(projectId: string, paths: string[], owner: LockOwner): { path: string; holder: LockOwner } | null {
    for (const p of paths) {
      const held = this.locks.get(this.key(projectId, p))
      if (held && held.id !== owner.id) return { path: p, holder: held }
    }
    for (const p of paths) this.locks.set(this.key(projectId, p), owner)
    return null
  }

  releaseAll(ownerId: string): void {
    for (const [k, o] of this.locks) if (o.id === ownerId) this.locks.delete(k)
  }

  held(ownerId: string): number {
    return [...this.locks.values()].filter((o) => o.id === ownerId).length
  }
}
