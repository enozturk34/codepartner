// Uzak MCP sunucusunda OAuth: açılışta tarayıcı açılmaz (needs-auth); kullanıcı "Bağla" deyince tarayıcı açılır,
// yerel geri dönüşle kod alınır, token şifreli saklanır, araçlar listelenir; sonraki açılışta token ile sessizce bağlanır.
import { describe, it, expect, afterEach } from 'vitest'
import { createServer, type IncomingMessage, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import { openDatabase } from '../src/main/persistence/db'
import { createRepos } from '../src/main/persistence/repositories'
import { SecretStore, type Cipher } from '../src/main/security/secrets'
import { McpManager, authErrorText } from '../src/main/mcp/manager'

const cipher: Cipher = { isEncryptionAvailable: () => true, encryptString: (s) => Buffer.from(s).reverse(), decryptString: (b) => Buffer.from(b).reverse().toString() }
const TOKEN = 'erisim-123'

const readBody = (req: IncomingMessage): Promise<string> =>
  new Promise((res) => {
    let d = ''
    req.on('data', (c) => (d += c))
    req.on('end', () => res(d))
  })

/** OAuth korumalı, en küçük Streamable HTTP MCP sunucusu */
async function fakeServer(opts: { dcr: boolean }): Promise<{ url: string; base: string; server: Server; mcpHits: { authorized: number; unauthorized: number } }> {
  const hits = { authorized: 0, unauthorized: 0 }
  let base = ''
  const server = createServer(async (req, res) => {
    const u = new URL(req.url ?? '/', base)
    const json = (code: number, body: unknown): void => {
      res.writeHead(code, { 'content-type': 'application/json' }).end(JSON.stringify(body))
    }
    if (u.pathname.startsWith('/.well-known/oauth-protected-resource')) return json(200, { resource: `${base}/mcp`, authorization_servers: [base] })
    if (u.pathname.startsWith('/.well-known/oauth-authorization-server'))
      return json(200, {
        issuer: base,
        authorization_endpoint: `${base}/authorize`,
        token_endpoint: `${base}/token`,
        ...(opts.dcr ? { registration_endpoint: `${base}/register` } : {}),
        response_types_supported: ['code'],
        grant_types_supported: ['authorization_code', 'refresh_token'],
        code_challenge_methods_supported: ['S256'],
        token_endpoint_auth_methods_supported: ['none']
      })
    if (u.pathname === '/register') {
      const body = JSON.parse(await readBody(req)) as Record<string, unknown>
      return json(201, { ...body, client_id: 'istemci-1' })
    }
    if (u.pathname === '/token') {
      const p = new URLSearchParams(await readBody(req))
      if (p.get('code') !== 'kod-42' || !p.get('code_verifier')) return json(400, { error: 'invalid_grant' })
      return json(200, { access_token: TOKEN, token_type: 'Bearer', expires_in: 3600 })
    }
    if (u.pathname === '/mcp') {
      if (req.headers.authorization !== `Bearer ${TOKEN}`) {
        hits.unauthorized++
        res.writeHead(401, { 'www-authenticate': `Bearer resource_metadata="${base}/.well-known/oauth-protected-resource"` }).end()
        return
      }
      hits.authorized++
      const mcp = new McpServer({ name: 'oauth-test', version: '9.9.9' })
      mcp.tool('selam', 'Selam verir', async () => ({ content: [{ type: 'text', text: 'selam' }] }))
      const t = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined })
      await mcp.connect(t)
      const raw = req.method === 'POST' ? await readBody(req) : ''
      await t.handleRequest(req, res, raw ? JSON.parse(raw) : undefined)
      return
    }
    res.writeHead(404).end()
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  return { url: `${base}/mcp`, base, server, mcpHits: hits }
}

/** Tarayıcı yerine: yetkilendirme adresini doğrular ve kullanıcı onaylamış gibi geri dönüş adresine gider */
function fakeBrowser(opened: string[]) {
  return async (url: string): Promise<void> => {
    opened.push(url)
    const u = new URL(url)
    const back = new URL(u.searchParams.get('redirect_uri')!)
    back.searchParams.set('code', 'kod-42')
    back.searchParams.set('state', u.searchParams.get('state')!)
    setTimeout(() => void fetch(back).catch(() => {}), 50)
  }
}

describe('MCP OAuth', () => {
  const cleanup: (() => Promise<void> | void)[] = []
  afterEach(async () => {
    for (const c of cleanup.splice(0)) await c()
  })

  it('açılışta tarayıcı açmaz; Bağla deyince tarayıcıda giriş, token şifreli saklanır, sonra sessiz bağlanır', async () => {
    const srv = await fakeServer({ dcr: true })
    cleanup.push(() => new Promise<void>((r) => { srv.server.close(() => r()); srv.server.closeAllConnections() }))
    const db = openDatabase(':memory:').db
    const repos = createRepos(db)
    const secrets = new SecretStore(db, cipher)
    const opened: string[] = []
    const mgr = new McpManager(repos.mcpServers, secrets, undefined, repos.kv, fakeBrowser(opened))
    cleanup.push(() => mgr.disposeAll())
    const s = repos.mcpServers.save({ name: 'Uzak', transport: 'http', command: null, args: [], url: srv.url, enabled: true })

    await mgr.connectAll()
    expect(opened).toHaveLength(0)
    expect(mgr.status()[0]).toMatchObject({ state: 'needs-auth' })

    const st = await mgr.connect(s.id)
    expect(opened).toHaveLength(1)
    const auth = new URL(opened[0]!)
    expect(auth.origin + auth.pathname).toBe(`${srv.base}/authorize`)
    expect(auth.searchParams.get('code_challenge_method')).toBe('S256')
    expect(auth.searchParams.get('client_id')).toBe('istemci-1')
    expect(st).toMatchObject({ state: 'connected', serverVersion: '9.9.9' })
    expect(st.tools.map((t) => t.qualifiedName)).toEqual(['mcp__uzak__selam'])
    // Token şifreli
    const rows = db.prepare('SELECT cipher FROM secrets WHERE name LIKE ?').all('mcp:oauth:%') as { cipher: string }[]
    expect(rows).toHaveLength(1)
    expect(Buffer.from(rows[0]!.cipher, 'base64').toString()).not.toContain(TOKEN)

    // Yeni açılış: saklı token ile tarayıcısız bağlanır
    const mgr2 = new McpManager(repos.mcpServers, secrets, undefined, repos.kv, fakeBrowser(opened))
    cleanup.push(() => mgr2.disposeAll())
    await mgr2.connectAll()
    expect(mgr2.status()[0]).toMatchObject({ state: 'connected' })
    expect(opened).toHaveLength(1)

    // Silinince OAuth kaydı da temizlenir
    mgr.clearAuth(s.id)
    expect((db.prepare('SELECT COUNT(*) n FROM secrets WHERE name LIKE ?').get('mcp:oauth:%') as { n: number }).n).toBe(0)
  }, 30_000)

  it('dinamik istemci kaydı yoksa anlaşılır hata verir', async () => {
    const srv = await fakeServer({ dcr: false })
    cleanup.push(() => new Promise<void>((r) => { srv.server.close(() => r()); srv.server.closeAllConnections() }))
    const db = openDatabase(':memory:').db
    const repos = createRepos(db)
    const opened: string[] = []
    const mgr = new McpManager(repos.mcpServers, new SecretStore(db, cipher), undefined, repos.kv, fakeBrowser(opened))
    cleanup.push(() => mgr.disposeAll())
    const s = repos.mcpServers.save({ name: 'Uzak', transport: 'http', command: null, args: [], url: srv.url, enabled: true })
    const st = await mgr.connect(s.id)
    expect(opened).toHaveLength(0)
    expect(st.state).toBe('error')
    expect(st.error).toBe(authErrorText('Incompatible auth server: does not support dynamic client registration'))
    expect(st.error).toMatch(/Authorization: Bearer/)
  }, 30_000)

  it('istemciyi reddeden sunucu (Meta gibi) anlaşılır hata verir', () => {
    const t = authErrorText('Dynamic registration is not available for this client.')
    expect(t).not.toMatch(/Dynamic registration/)
    expect(t).toMatch(/Authorization: Bearer/)
  })
})
