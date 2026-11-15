// Kenar çubuğu oturum düzeni: sabitlenmiş, son sohbetler (dallar kaynağının hemen altında), arşiv.
import type { Session } from './types'

export interface SessionItem {
  session: Session
  /** 1 → kaynak oturumun altında girintili dal */
  depth: 0 | 1
  /** Dalsa kaynak oturumun adı ('silinmiş oturum' kaynak artık yoksa) */
  sourceTitle: string | null
}

export interface SessionGroups {
  pinned: SessionItem[]
  recent: SessionItem[]
  archived: SessionItem[]
}

export function groupSessions(sessions: Session[]): SessionGroups {
  const byId = new Map(sessions.map((s) => [s.id, s]))
  const item = (s: Session, depth: 0 | 1): SessionItem => ({
    session: s,
    depth,
    sourceTitle: s.forkedFromSessionId ? (byId.get(s.forkedFromSessionId)?.title ?? 'silinmiş oturum') : null
  })
  const archived = sessions.filter((s) => s.archivedAt !== null).sort((a, b) => b.archivedAt! - a.archivedAt!)
  const pinned = sessions.filter((s) => s.archivedAt === null && s.pinnedAt !== null).sort((a, b) => b.pinnedAt! - a.pinnedAt!)
  const rest = sessions.filter((s) => s.archivedAt === null && s.pinnedAt === null).sort((a, b) => b.updatedAt - a.updatedAt)
  const inRest = new Set(rest.map((s) => s.id))
  // Kaynağı aynı grupta olan dallar kaynağın altına yerleşir (dalın dalı da kaynağının altına, girinti tek düzey)
  const children = new Map<string, Session[]>()
  for (const s of rest) {
    const src = s.forkedFromSessionId
    if (src && src !== s.id && inRest.has(src)) children.set(src, [...(children.get(src) ?? []), s])
  }
  const recent: SessionItem[] = []
  const placed = new Set<string>()
  const place = (s: Session, depth: 0 | 1) => {
    if (placed.has(s.id)) return
    placed.add(s.id)
    recent.push(item(s, depth))
    for (const c of children.get(s.id) ?? []) place(c, 1)
  }
  for (const s of rest) {
    const src = s.forkedFromSessionId
    if (!src || !inRest.has(src)) place(s, 0)
  }
  // Döngü gibi beklenmeyen durumlarda kalanlar düz eklenir (hiçbir oturum kaybolmaz)
  for (const s of rest) place(s, 0)
  return { pinned: pinned.map((s) => item(s, 0)), recent, archived: archived.map((s) => item(s, 0)) }
}
