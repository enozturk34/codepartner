// 1.0.6 — Claude Code giriş akışı (arayüzden bağımsız, test edilebilir): denetle → gerekirse çık → resmi girişi aç →
// `claude auth status` ile girişi bekle.
export type ClaudeLoginMode = 'claudeai' | 'console'
export type LoginPhase = 'checking' | 'not-installed' | 'logging-out' | 'waiting' | 'done' | 'timeout'

export interface CliSnapshot {
  installed: boolean
  auth: { loggedIn: boolean; authMethod: string | null } | null
}

export interface LoginApi {
  status(): Promise<CliSnapshot>
  logout(): Promise<unknown>
  openLogin(mode: ClaudeLoginMode): Promise<unknown>
}

/** İstenen yöntemle giriş tamamlandı mı */
export function loginMatches(auth: CliSnapshot['auth'], mode: ClaudeLoginMode): boolean {
  if (!auth?.loggedIn) return false
  return mode === 'claudeai' ? auth.authMethod === 'claude.ai' : auth.authMethod !== 'claude.ai'
}

export async function runLoginFlow(
  mode: ClaudeLoginMode,
  api: LoginApi,
  onPhase: (p: LoginPhase, method?: string | null) => void,
  o: { alive: () => boolean; pollMs: number; timeoutMs: number; sleep?: (ms: number) => Promise<void>; now?: () => number }
): Promise<LoginPhase | 'stopped'> {
  const sleep = o.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)))
  const now = o.now ?? Date.now
  const set = (p: LoginPhase, m?: string | null): LoginPhase => (onPhase(p, m), p)
  set('checking')
  let cli = await api.status()
  if (!o.alive()) return 'stopped'
  if (!cli.installed) return set('not-installed')
  if (loginMatches(cli.auth, mode)) return set('done', cli.auth?.authMethod ?? null)
  // Başka yöntemle giriş yapılmış (ör. abonelik isteniyor ama CLI API anahtarıyla girmiş): önce çıkış
  if (cli.auth?.loggedIn) {
    set('logging-out')
    await api.logout()
    if (!o.alive()) return 'stopped'
  }
  await api.openLogin(mode)
  set('waiting')
  const t0 = now()
  while (now() - t0 < o.timeoutMs) {
    await sleep(o.pollMs)
    if (!o.alive()) return 'stopped'
    cli = await api.status().catch(() => cli)
    if (loginMatches(cli.auth, mode)) return set('done', cli.auth?.authMethod ?? null)
  }
  return o.alive() ? set('timeout') : 'stopped'
}
