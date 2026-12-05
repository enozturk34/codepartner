// Proje Hafızası paneli için saf yardımcılar (renderer + main ortak; DOM/Node bağımlılığı yok).
import type { ProjectMemoryMode } from './types'
import type { PMEntry } from './project-memory-types'

export const DEFAULT_PM_MODE: ProjectMemoryMode = 'smart_auto'

/** Güncelleme modları (etiket/açıklama metinleri arayüzde çeviri anahtarlarıyla çözülür) */
export const PM_MODE_INFO: ReadonlyArray<{ value: ProjectMemoryMode }> = [{ value: 'auto' }, { value: 'smart_auto' }, { value: 'manual' }, { value: 'read_only' }]

/** Kaydı kullanıcı mı yazdı (panelden eklenen kayıtların kaynağı "kullanıcı") */
export function isUserEntry(e: Pick<PMEntry, 'source'>): boolean {
  // \b ASCII dışı harflerde (ı) çalışmaz; Unicode harf/rakam bakışıyla sınır aranır
  return /^\s*(kullanıcı|user)(?![\p{L}\p{N}])/iu.test(e.source)
}

export interface ContentSegment {
  /** user: kullanıcının yazdığı bölüm; codepartner: CodePartner'ın yönettiği blok */
  owner: 'user' | 'codepartner'
  /** Yönetilen bloğun türü (MEMORY, DECISIONS…) */
  kind: string | null
  /** 1 tabanlı, kapsayıcı satır aralığı */
  startLine: number
  endLine: number
  text: string
}

const BEGIN_RE = /^\s*<!--\s*codepartner:begin\s+([A-Z_]+)\s*-->\s*$/
const END_RE = /^\s*<!--\s*codepartner:end\s+([A-Z_]+)\s*-->\s*$/

/**
 * Dosya içeriğini kullanıcı bölümleri ve CodePartner'ın yönettiği bloklara ayırır.
 * İşaretlerin dışındaki her şey kullanıcıya aittir; kapanmamış blok sonuna kadar yönetilen sayılır.
 */
export function segmentContent(content: string): ContentSegment[] {
  const text = content.replace(/^﻿/, '').replace(/\r\n?/g, '\n')
  const lines = text.split('\n')
  const out: ContentSegment[] = []
  let cur: { owner: ContentSegment['owner']; kind: string | null; start: number; lines: string[] } | null = null
  const flush = (end: number): void => {
    if (!cur) return
    const body = cur.lines.join('\n')
    if (cur.owner === 'codepartner' || body.trim()) out.push({ owner: cur.owner, kind: cur.kind, startLine: cur.start, endLine: end, text: body })
    cur = null
  }
  lines.forEach((line, i) => {
    const n = i + 1
    const begin = BEGIN_RE.exec(line)
    if (begin && cur?.owner !== 'codepartner') {
      flush(n - 1)
      cur = { owner: 'codepartner', kind: begin[1]!, start: n, lines: [line] }
      return
    }
    if (cur?.owner === 'codepartner') {
      cur.lines.push(line)
      const end = END_RE.exec(line)
      if (end && end[1] === cur.kind) flush(n)
      return
    }
    if (!cur) cur = { owner: 'user', kind: null, start: n, lines: [] }
    cur.lines.push(line)
  })
  flush(lines.length)
  return out
}

/** Kısa, insan okunur satır farkı sayısı (rozetler için) */
export function lineDelta(before: string | null, after: string | null): { added: number; removed: number } {
  const a = (before ?? '').replace(/\r\n?/g, '\n').split('\n')
  const b = (after ?? '').replace(/\r\n?/g, '\n').split('\n')
  const count = (xs: string[]): Map<string, number> => {
    const m = new Map<string, number>()
    for (const x of xs) m.set(x, (m.get(x) ?? 0) + 1)
    return m
  }
  const ca = count(before === null ? [] : a)
  const cb = count(after === null ? [] : b)
  let added = 0
  let removed = 0
  for (const [k, v] of cb) added += Math.max(0, v - (ca.get(k) ?? 0))
  for (const [k, v] of ca) removed += Math.max(0, v - (cb.get(k) ?? 0))
  return { added, removed }
}
