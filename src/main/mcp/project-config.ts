// Projeye özel MCP sunucuları: <proje>/.mcp.json (Claude Code ile aynı biçim).
// {
//   "mcpServers": {
//     "unreal-mcp": { "type": "http", "url": "http://127.0.0.1:8000/mcp", "headers": { "Authorization": "Bearer ${UNREAL_TOKEN}" } },
//     "araç":       { "command": "npx", "args": ["-y", "paket"], "env": { "ANAHTAR": "${ANAHTAR:-varsayılan}" } }
//   }
// }
// Güvenlik: dosya projeyle birlikte gelir ve stdio sunucuları bilgisayarda komut çalıştırır → kullanıcı onayı olmadan
// hiçbir sunucu başlatılmaz. Onay dosyanın içeriğine (özetine) bağlıdır; dosya değişirse yeniden onay istenir.
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'

export const PROJECT_MCP_FILE = '.mcp.json'
const MAX_BYTES = 256 * 1024
const NAME_RE = /^[\w.-]{1,64}$/

export interface ProjectMcpServer {
  name: string
  transport: 'stdio' | 'http' | 'sse'
  command: string | null
  args: string[]
  url: string | null
  /** stdio: ortam değişkenleri; http/sse: başlıklar (değerler ${VAR} açılımlı) */
  env: Record<string, string>
  headers: Record<string, string>
}

export interface ProjectMcpConfig {
  path: string
  exists: boolean
  servers: ProjectMcpServer[]
  /** Dosya okunamadı/geçersizse neden (sunucular boş) */
  error: string | null
  /** Onay bu özete bağlıdır */
  hash: string | null
}

/** ${VAR} ve ${VAR:-varsayılan}; tanımsız değişken boş dize olur */
export function expandVars(s: string, env: NodeJS.ProcessEnv): string {
  return s.replace(/\$\{([A-Za-z_][A-Za-z0-9_]*)(?::-([^}]*))?\}/g, (_m, name: string, def?: string) => env[name] ?? def ?? '')
}

const strMap = (v: unknown, env: NodeJS.ProcessEnv): Record<string, string> => {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return {}
  const out: Record<string, string> = {}
  for (const [k, x] of Object.entries(v as Record<string, unknown>)) if (typeof x === 'string' && /^[\w-]{1,128}$/.test(k)) out[k] = expandVars(x, env)
  return out
}

export function parseProjectMcp(text: string, env: NodeJS.ProcessEnv = process.env): { servers: ProjectMcpServer[]; error: string | null } {
  let j: unknown
  try {
    j = JSON.parse(text)
  } catch (err) {
    return { servers: [], error: `${PROJECT_MCP_FILE} geçerli JSON değil: ${err instanceof Error ? err.message : String(err)}` }
  }
  const root = (j as { mcpServers?: unknown })?.mcpServers
  if (!root || typeof root !== 'object' || Array.isArray(root)) return { servers: [], error: `${PROJECT_MCP_FILE} içinde "mcpServers" nesnesi yok` }
  const servers: ProjectMcpServer[] = []
  const problems: string[] = []
  for (const [name, raw] of Object.entries(root as Record<string, unknown>).slice(0, 20)) {
    if (!NAME_RE.test(name)) {
      problems.push(`geçersiz sunucu adı: ${name.slice(0, 40)}`)
      continue
    }
    const r = (raw ?? {}) as Record<string, unknown>
    const type = typeof r.type === 'string' ? r.type : typeof r.url === 'string' ? 'http' : 'stdio'
    if (type === 'stdio') {
      if (typeof r.command !== 'string' || !r.command.trim()) {
        problems.push(`${name}: komut yok`)
        continue
      }
      servers.push({ name, transport: 'stdio', command: expandVars(r.command, env), args: Array.isArray(r.args) ? r.args.filter((a): a is string => typeof a === 'string').map((a) => expandVars(a, env)).slice(0, 64) : [], url: null, env: strMap(r.env, env), headers: {} })
    } else if (type === 'http' || type === 'sse') {
      const url = typeof r.url === 'string' ? expandVars(r.url, env) : ''
      if (!/^https?:\/\//i.test(url)) {
        problems.push(`${name}: geçerli http(s) adresi yok`)
        continue
      }
      servers.push({ name, transport: type, command: null, args: [], url, env: {}, headers: strMap(r.headers, env) })
    } else problems.push(`${name}: desteklenmeyen tür "${type}"`)
  }
  return { servers, error: problems.length ? problems.join('; ') : null }
}

export function readProjectMcp(root: string): ProjectMcpConfig {
  const p = path.join(root, PROJECT_MCP_FILE)
  if (!existsSync(p)) return { path: p, exists: false, servers: [], error: null, hash: null }
  try {
    if (statSync(p).size > MAX_BYTES) return { path: p, exists: true, servers: [], error: `${PROJECT_MCP_FILE} çok büyük`, hash: null }
    const text = readFileSync(p, 'utf8')
    const { servers, error } = parseProjectMcp(text)
    // Onay özeti ham dosyaya (açılmamış ${VAR}) göre: gizli değer değişince onay düşmez, komut/adres değişince düşer
    return { path: p, exists: true, servers, error, hash: createHash('sha256').update(text).digest('hex').slice(0, 32) }
  } catch (err) {
    return { path: p, exists: true, servers: [], error: `${PROJECT_MCP_FILE} okunamadı: ${err instanceof Error ? err.message : String(err)}`, hash: null }
  }
}

/** Onay ekranında gösterilecek özet (gizli değerler gösterilmez: yalnızca anahtar adları) */
export function describeServer(s: ProjectMcpServer): string {
  if (s.transport === 'stdio') return `${s.command} ${s.args.join(' ')}`.trim() + (Object.keys(s.env).length ? `  (ortam: ${Object.keys(s.env).join(', ')})` : '')
  return `${s.url}${Object.keys(s.headers).length ? `  (başlıklar: ${Object.keys(s.headers).join(', ')})` : ''}`
}
