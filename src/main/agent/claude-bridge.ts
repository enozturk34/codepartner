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
  call(name: string, args: unknown): Promise<{ output: string; isError: boolean; /** base64 PNG (ekran görüntüsü) */ images?: string[] }>
}

interface Session extends BridgeSessionSpec {
  token: Buffer
}

export class ClaudeToolBridge {
  private server: http.Server | null = null
  private starting: Promise<number> | null = null
  private port = 0
  private readonly sessions = new Map<string, Session>()
  /** WSL gibi loopback dışından erişilen adresler için ek dinleyiciler (yalnızca o arayüzün IP'sinde, 0.0.0.0 değil) */
  private readonly extra = new Map<string, { server: http.Server; port: number }>()
  private readonly extraStarting = new Map<string, Promise<number>>()

  /**
   * Köprü sunucusunu (gerekirse) başlatır ve bir görev oturumu kaydeder.
   * `host` verilirse (ör. WSL2'nin Windows'a baktığı vEthernet adresi) köprü ayrıca yalnızca o adreste dinler ve URL o adresle döner.
   */
  async register(spec: BridgeSessionSpec, opts?: { host?: string }): Promise<{ url: string; token: string; port: number; host: string; dispose(): void }> {
    const host = opts?.host && opts.host !== '127.0.0.1' ? opts.host : '127.0.0.1'
    const port = host === '127.0.0.1' ? await this.ensure() : await this.ensureExtra(host)
    const token = randomBytes(32).toString('hex')
    this.sessions.set(token, { ...spec, token: Buffer.from(token) })
    return { url: `http://${host}:${port}/mcp`, token, port, host, dispose: () => this.sessions.delete(token) }
  }

  get activeSessions(): number {
    return this.sessions.size
  }

  private ensure(): Promise<number> {
    if (this.server && this.port) return Promise.resolve(this.port)
    this.starting ??= new Promise<number>((resolve, reject) => {
      const srv = http.createServer((req, res) => void this.handle(req, res, () => [`127.0.0.1:${this.port}`, `localhost:${this.port}`]))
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

  private ensureExtra(host: string): Promise<number> {
    const hit = this.extra.get(host)
    if (hit) return Promise.resolve(hit.port)
    let p = this.extraStarting.get(host)
    if (!p) {
      p = new Promise<number>((resolve, reject) => {
        let port = 0
        const srv = http.createServer((req, res) => void this.handle(req, res, () => [`${host}:${port}`]))
        srv.on('error', reject)
        srv.listen(0, host, () => {
          port = (srv.address() as AddressInfo).port
          this.extra.set(host, { server: srv, port })
          resolve(port)
        })
      }).finally(() => {
        this.extraStarting.delete(host)
      })
      this.extraStarting.set(host, p)
    }
    return p
  }

  private auth(req: http.IncomingMessage): Session | null {
    const h = req.headers.authorization
    if (typeof h !== 'string' || !h.startsWith('Bearer ')) return null
    const got = Buffer.from(h.slice(7))
    for (const s of this.sessions.values()) if (got.length === s.token.length && timingSafeEqual(got, s.token)) return s
    return null
  }

  private async handle(req: http.IncomingMessage, res: http.ServerResponse, allowedHosts: () => string[]): Promise<void> {
    const deny = (code: number, msg: string): void => {
      res.writeHead(code, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ jsonrpc: '2.0', error: { code: -32001, message: msg }, id: null }))
    }
    // DNS yeniden bağlama ve tarayıcı kaynaklı istekleri engelle
    const host = req.headers.host ?? ''
    if (req.headers.origin || !allowedHosts().includes(host)) return deny(403, 'Yasak')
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
        const images = (out.images ?? []).slice(0, 4).map((data) => ({ type: 'image' as const, data, mimeType: 'image/png' }))
        return { content: [{ type: 'text' as const, text: out.output }, ...images], isError: out.isError }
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
    const extras = [...this.extra.values()]
    this.extra.clear()
    await Promise.all(extras.map((e) => new Promise<void>((r) => e.server.close(() => r()))))
  }
}
