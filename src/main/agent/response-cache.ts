// Yanıt önbelleği (Aşama 9.4) — yalnızca güvenli, deterministik, salt okunur model çağrıları için.
// Uygunluk (hepsi gerekli): ayar açık, sıcaklık 0, yerleşik (native) arka uç ve salt okunur bağlam:
// araştırma/inceleme alt ajanı (araçları yalnızca okuma) veya araçların kapalı olduğu sohbet.
// Dosya değiştiren, terminal, tarayıcı veya bilgisayar kontrolü araçlarına erişebilen ajanların (ana ajan,
// kod ve test ajanı) çağrıları ASLA önbelleğe alınmaz/yeniden kullanılmaz.
// Anahtar: sağlayıcı + model + mesajlar + araç tanımları + sıcaklık + proje anlık görüntüsü (Git HEAD + çalışma
// ağacı durumu veya dosya boyut/mtime özeti). Biri farklıysa eşleşmez.
import { createHash } from 'node:crypto'
import { git as hardenedGit } from '../tools/git-tools'
import { stat } from 'node:fs/promises'
import type { Db } from '../persistence/db'
import type { ProviderChatEvent } from '../providers/openai-compatible'
import type { ProjectFiles } from '../tools/project-files'
import type { SubagentRole } from '@shared/types'

export const RESPONSE_CACHE_ROLES: ReadonlySet<SubagentRole> = new Set(['research', 'review'])
const MAX_ENTRIES = 500
const MAX_AGE_MS = 7 * 86_400_000

export function responseCacheEligible(p: { enabled: boolean; temperature: number; role: SubagentRole | null; protocol: 'native' | 'text' | 'none'; backend: 'native' | 'claude-agent' }): boolean {
  if (!p.enabled || p.temperature !== 0 || p.backend !== 'native') return false
  if (p.role) return RESPONSE_CACHE_ROLES.has(p.role)
  return p.protocol === 'none'
}

// Denetim run-1: depo içeriği komut çalıştıramasın diye git-tools'un sertleştirilmiş git() çağrısı kullanılır
function git(cwd: string, args: string[]): Promise<string | null> {
  return hardenedGit(cwd, args, AbortSignal.timeout(5000)).then((r) => (r.code === 0 ? r.stdout : null), () => null)
}

/** Proje anlık görüntüsü: Git deposunda HEAD + `git status --porcelain` özeti; değilse dosya boyut/mtime özeti */
export async function projectSnapshot(files: ProjectFiles): Promise<string> {
  const head = await git(files.root, ['rev-parse', 'HEAD'])
  if (head) {
    const st = (await git(files.root, ['status', '--porcelain', '-uall'])) ?? ''
    // Değişmiş/izlenmeyen dosyaların içeriği de özete girer (aynı durum satırı, farklı içerik → farklı anahtar)
    const h = createHash('sha256').update(head.trim()).update(st)
    for (const line of st.split(/\r?\n/).filter(Boolean).slice(0, 2000)) {
      const p = line.slice(3).replace(/^"|"$/g, '').split(' -> ').pop()!
      try {
        const s = await stat(`${files.root}/${p}`)
        h.update(`${p}:${s.size}:${Math.floor(s.mtimeMs)}`)
      } catch {
        h.update(`${p}:yok`)
      }
    }
    return `git:${h.digest('hex')}`
  }
  const { entries } = await files.walk(files.root, { limit: 5000 })
  const h = createHash('sha256')
  for (const e of entries.filter((x) => !x.isDir)) {
    try {
      const s = await stat(e.abs)
      h.update(`${e.rel}:${s.size}:${Math.floor(s.mtimeMs)}\n`)
    } catch {
      /* silinmiş */
    }
  }
  return `fs:${h.digest('hex')}`
}

/** Araç çağrısı kimlikleri sağlayıcıdan/yeniden oynatmadan değişebilir; anahtarda görünüş sırasına göre normalleştirilir */
export function normalizeToolIds(messages: unknown): unknown {
  if (!Array.isArray(messages)) return messages
  const ids = new Map<string, string>()
  const norm = (id: unknown): unknown => {
    if (typeof id !== 'string') return id
    if (!ids.has(id)) ids.set(id, `t${ids.size}`)
    return ids.get(id)
  }
  return messages.map((m: Record<string, unknown>) => {
    if (m.role === 'assistant' && Array.isArray(m.tool_calls)) return { ...m, tool_calls: (m.tool_calls as Array<Record<string, unknown>>).map((c) => ({ ...c, id: norm(c.id) })) }
    if (m.role === 'tool') return { ...m, tool_call_id: norm(m.tool_call_id) }
    return m
  })
}

export function responseCacheKey(p: { providerId: string; modelId: string; messages: unknown; tools: unknown; temperature: number; snapshot: string }): string {
  return createHash('sha256').update(JSON.stringify([p.providerId, p.modelId, normalizeToolIds(p.messages), p.tools ?? null, p.temperature, p.snapshot])).digest('hex')
}

/** Yeniden oynatmada araç çağrılarına yeni kimlik verilir (denetim kaydında çakışma olmaz) */
export function freshReplay(events: ProviderChatEvent[]): ProviderChatEvent[] {
  const tag = Math.random().toString(36).slice(2, 10)
  return events.map((e) => (e.type === 'tool_call' ? { ...e, id: `${e.id}-rc${tag}` } : e))
}

export interface ResponseCacheStats {
  entries: number
  hits: number
  /** Önbellekten yanıtlanan çağrıların özgün token/maliyet toplamı (gerçekleşmeyen harcama) */
  savedInputTokens: number
  savedOutputTokens: number
  savedCostUsd: number
}

export class ResponseCache {
  constructor(private readonly db: Db) {}

  get(key: string): { events: ProviderChatEvent[]; inputTokens: number | null; outputTokens: number | null; costUsd: number | null } | null {
    const r = this.db.prepare('SELECT events, input_tokens, output_tokens, cost_usd, created_at FROM response_cache WHERE key = ?').get(key) as
      | { events: string; input_tokens: number | null; output_tokens: number | null; cost_usd: number | null; created_at: number }
      | undefined
    if (!r) return null
    if (Date.now() - r.created_at > MAX_AGE_MS) {
      this.db.prepare('DELETE FROM response_cache WHERE key = ?').run(key)
      return null
    }
    this.db.prepare('UPDATE response_cache SET hits = hits + 1, last_hit_at = ? WHERE key = ?').run(Date.now(), key)
    return { events: JSON.parse(r.events) as ProviderChatEvent[], inputTokens: r.input_tokens, outputTokens: r.output_tokens, costUsd: r.cost_usd }
  }

  put(p: { key: string; providerId: string; modelId: string; projectId: string | null; snapshot: string; events: ProviderChatEvent[]; inputTokens: number | null; outputTokens: number | null; costUsd: number | null }): void {
    // Kullanım olayı saklanmaz (yeniden oynatmada sağlayıcıya istek gitmez)
    const events = p.events.filter((e) => e.type !== 'usage')
    this.db
      .prepare(
        `INSERT INTO response_cache (key, provider_id, model_id, project_id, snapshot, events, input_tokens, output_tokens, cost_usd, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(key) DO NOTHING`
      )
      .run(p.key, p.providerId, p.modelId, p.projectId, p.snapshot, JSON.stringify(events), p.inputTokens, p.outputTokens, p.costUsd, Date.now())
    const n = Number((this.db.prepare('SELECT COUNT(*) AS n FROM response_cache').get() as { n: number }).n)
    if (n > MAX_ENTRIES) this.db.prepare('DELETE FROM response_cache WHERE key IN (SELECT key FROM response_cache ORDER BY COALESCE(last_hit_at, created_at) LIMIT ?)').run(n - MAX_ENTRIES)
  }

  stats(): ResponseCacheStats {
    const r = this.db
      .prepare(
        `SELECT COUNT(*) AS entries, COALESCE(SUM(hits),0) AS hits, COALESCE(SUM(hits * COALESCE(input_tokens,0)),0) AS si,
         COALESCE(SUM(hits * COALESCE(output_tokens,0)),0) AS so, COALESCE(SUM(hits * COALESCE(cost_usd,0)),0) AS sc FROM response_cache`
      )
      .get() as Record<string, number>
    return { entries: Number(r.entries), hits: Number(r.hits), savedInputTokens: Number(r.si), savedOutputTokens: Number(r.so), savedCostUsd: Number(r.sc) }
  }

  clear(): void {
    this.db.exec('DELETE FROM response_cache')
  }
}
