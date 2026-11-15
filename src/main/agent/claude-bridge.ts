// CodePartner MCP Tool Bridge (Aşama 9.7): Claude Agent'ın tüm dosya/terminal/Git işlemleri bu köprüden geçer.
//   Claude Code CLI → (MCP, Streamable HTTP, 127.0.0.1) → bu köprü → AgentRuntime.runTool → Zod doğrulama →
//   Permission Engine (Ask/Auto/Bypass, korunan işlemler) → dosya kilidi → Tool Execution → değişiklik/komut günlüğü
// CLI tarafında yerleşik araçlar `--tools ""` ile kapatılır, yalnızca `mcp__codepartner__*` izinlidir (`dontAsk`).
// Güvenlik: yalnızca 127.0.0.1; her görev için ayrı rastgele erişim belirteci (sabit zamanlı karşılaştırma);
// Origin başlığı olan (tarayıcı) istekler ve beklenmeyen Host başlıkları reddedilir; gövde sınırı 2 MB.
import http from 'node:http'
import { randomBytes, timingSafeEqual } from 'node:crypto'
import type { AddressInfo } from 'node:net'
import { Server } from '@modelcontextprotocol/sdk/server/index.js'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js'
import { createLogger } from '../logger'

const log = createLogger('claude-bridge')
export const BRIDGE_SERVER_NAME = 'codepartner'
const MAX_BODY = 2 * 1024 * 1024

export interface BridgeTool {
  name: string
  description: string
  inputSchema: Record<string, unknown>
}

export interface BridgeSessionSpec {
  tools: BridgeTool[]
  /** Araç çağrısını CodePartner'ın denetimli yürütme yoluna verir */
  call(name: string, args: unknown): Promise<{ output: string; isError: boolean }>
}

interface Session extends BridgeSessionSpec {
  token: Buffer
}

export class ClaudeToolBridge {
  private server: http.Server | null = null
  private starting: Promise<number> | null = null
  private port = 0
  private readonly sessions = new Map<string, Session>()

  /** Köprü sunucusunu (gerekirse) başlatır ve bir görev oturumu kaydeder */
  async register(spec: BridgeSessionSpec): Promise<{ url: string; token: string; dispose(): void }> {
    const port = await this.ensure()
    const token = randomBytes(32).toString('hex')
    this.sessions.set(token, { ...spec, token: Buffer.from(token) })
    return { url: `http://127.0.0.1:${port}/mcp`, token, dispose: () => this.sessions.delete(token) }
  }

  get activeSessions(): number {
    return this.sessions.size
  }

  private ensure(): Promise<number> {
    if (this.server && this.port) return Promise.resolve(this.port)
    this.starting ??= new Promise<number>((resolve, reject) => {
      const srv = http.createServer((req, res) => void this.handle(req, res))
      srv.on('error', reject)
      srv.listen(0, '127.0.0.1', () => {
        this.server = srv
        this.port = (srv.address() as AddressInfo).port
        resolve(this.port)
      })
    }).finally(() => {
      this.starting = null
    })
    return this.starting
  }

  private auth(req: http.IncomingMessage): Session | null {
    const h = req.headers.authorization
    if (typeof h !== 'string' || !h.startsWith('Bearer ')) return null
    const got = Buffer.from(h.slice(7))
    for (const s of this.sessions.values()) if (got.length === s.token.length && timingSafeEqual(got, s.token)) return s
    return null
  }

  private async handle(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    const deny = (code: number, msg: string): void => {
      res.writeHead(code, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ jsonrpc: '2.0', error: { code: -32001, message: msg }, id: null }))
    }
    // DNS yeniden bağlama ve tarayıcı kaynaklı istekleri engelle
    const host = req.headers.host ?? ''
    if (req.headers.origin || !(host === `127.0.0.1:${this.port}` || host === `localhost:${this.port}`)) return deny(403, 'Yasak')
    if ((req.url ?? '').split('?')[0] !== '/mcp') return deny(404, 'Bulunamadı')
    const session = this.auth(req)
    if (!session) return deny(401, 'Yetkisiz')
    if (req.method !== 'POST') return deny(405, 'Yalnızca POST (durumsuz)')
    let raw = ''
    let size = 0
    for await (const chunk of req) {
      size += (chunk as Buffer).length
      if (size > MAX_BODY) return deny(413, 'Gövde çok büyük')
      raw += chunk
    }
    let body: unknown
    try {
      body = JSON.parse(raw)
    } catch {
      return deny(400, 'Geçersiz JSON')
    }
    // Durumsuz kullanım: her istek için yeni sunucu + taşıyıcı (SDK'nın durumsuz örüntüsü)
    const server = new Server({ name: BRIDGE_SERVER_NAME, version: '1.0.0' }, { capabilities: { tools: {} } })
    server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: session.tools.map((t) => ({ name: t.name, description: t.description, inputSchema: t.inputSchema })) }))
    server.setRequestHandler(CallToolRequestSchema, async (r) => {
      const name = r.params.name
      if (!session.tools.some((t) => t.name === name)) return { content: [{ type: 'text', text: `Bilinmeyen veya bu ajana kapalı araç: ${name}` }], isError: true }
      try {
        const out = await session.call(name, r.params.arguments ?? {})
        return { content: [{ type: 'text', text: out.output }], isError: out.isError }
      } catch (err) {
        return { content: [{ type: 'text', text: `Hata: ${err instanceof Error ? err.message : String(err)}` }], isError: true }
      }
    })
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true })
    res.on('close', () => {
      void transport.close()
      void server.close()
    })
    try {
      await server.connect(transport)
      await transport.handleRequest(req, res, body)
    } catch (err) {
      log.warn(`köprü isteği başarısız: ${err instanceof Error ? err.message : String(err)}`)
      if (!res.headersSent) deny(500, 'İç hata')
    }
  }

  async stop(): Promise<void> {
    this.sessions.clear()
    const s = this.server
    this.server = null
    this.port = 0
    if (s) await new Promise<void>((r) => s.close(() => r()))
  }
}
