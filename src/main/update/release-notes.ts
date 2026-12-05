// Yama notları: herkese açık yayın deposunun GitHub sürümlerinden okunur (kimlik bilgisi gönderilmez).
// Sonuç 30 dk önbellekte tutulur; ağ yoksa null döner ve arayüz gömülü CHANGELOG'u gösterir.
import { cleanReleaseBody, type ReleaseNote } from '@shared/release-notes'
import { createLogger } from '../logger'

const log = createLogger('release-notes')
export const RELEASES_REPO = 'enozturk34/codepartner-releases'
const TTL = 30 * 60_000

let cache: { at: number; notes: ReleaseNote[] } | null = null

interface GhRelease {
  tag_name?: string
  body?: string | null
  published_at?: string | null
  draft?: boolean
  prerelease?: boolean
}

export function parseGithubReleases(list: unknown): ReleaseNote[] {
  if (!Array.isArray(list)) return []
  const out: ReleaseNote[] = []
  for (const r of list as GhRelease[]) {
    if (!r || r.draft || r.prerelease) continue
    const m = /^v?(\d+\.\d+\.\d+)$/.exec(r.tag_name ?? '')
    if (!m) continue
    out.push({ version: m[1]!, date: r.published_at?.slice(0, 10) ?? null, body: cleanReleaseBody(String(r.body ?? '')).slice(0, 20_000) })
  }
  return out
}

export async function fetchReleaseNotes(fetchFn: typeof fetch = fetch, now = Date.now()): Promise<ReleaseNote[] | null> {
  if (cache && now - cache.at < TTL) return cache.notes
  try {
    const res = await fetchFn(`https://api.github.com/repos/${RELEASES_REPO}/releases?per_page=30`, {
      headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'CodePartner' },
      signal: AbortSignal.timeout(10_000)
    })
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    const notes = parseGithubReleases(await res.json())
    cache = { at: now, notes }
    return notes
  } catch (err) {
    log.info(`yama notları GitHub'dan alınamadı: ${err instanceof Error ? err.message : String(err)}`)
    return null
  }
}

/** Testler için */
export function resetReleaseNotesCache(): void {
  cache = null
}
