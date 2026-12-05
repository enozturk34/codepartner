// Uzak (http/sse) MCP sunucuları için OAuth 2.0 istemci akışı (MCP yetkilendirme spesifikasyonu).
// - Standart keşif (protected-resource / authorization-server metadata), PKCE ve mümkünse
//   dinamik istemci kaydı (RFC 7591) MCP SDK'sı tarafından yürütülür.
// - Kullanıcı sistem tarayıcısında giriş yapar; yetkilendirme kodu yerel geri dönüş (loopback)
//   sunucusuyla yakalanır ve token ile değiştirilir.
// - İstemci bilgisi, token'lar ve PKCE doğrulayıcısı SecretStore ile ŞİFRELİ saklanır; renderer'a
//   hiçbir zaman gönderilmez. Token yenileme (refresh) SDK tarafından otomatik yapılır.
import { createServer, type Server } from 'node:http'
import { randomBytes } from 'node:crypto'
import type { OAuthClientProvider } from '@modelcontextprotocol/sdk/client/auth.js'
import type { OAuthClientInformationMixed, OAuthClientMetadata, OAuthTokens } from '@modelcontextprotocol/sdk/shared/auth.js'
import type { SecretStore } from '../security/secrets'
import { createLogger } from '../logger'

const log = createLogger('mcp-oauth')

/** Yerel geri dönüş (loopback) için sabit kapı ve yol — kayıtlı redirect_uri'nin oturumlar arası sabit kalması için. */
export const OAUTH_LOOPBACK_PORT = 33418
export const OAUTH_LOOPBACK_PATH = '/oauth/callback'
export const oauthRedirectUrl = (port = OAUTH_LOOPBACK_PORT): string => `http://127.0.0.1:${port}${OAUTH_LOOPBACK_PATH}`

/** Sunucu başına kalıcı OAuth durumu (SecretStore içinde şifreli JSON). */
interface OAuthBlob {
  client?: OAuthClientInformationMixed
  tokens?: OAuthTokens
  codeVerifier?: string
}

export const mcpOAuthSecretName = (key: string): string => `mcp:oauth:${key}`

/** Bir MCP sunucusunun OAuth kayıtlarını şifreli saklayan/okuyan yardımcı. */
export class McpOAuthStore {
  constructor(
    private readonly secrets: SecretStore,
    private readonly key: string
  ) {}

  load(): OAuthBlob {
    try {
      const raw = this.secrets.reveal(mcpOAuthSecretName(this.key))
      return raw ? (JSON.parse(raw) as OAuthBlob) : {}
    } catch {
      return {}
    }
  }

  save(blob: OAuthBlob): void {
    if (Object.keys(blob).length === 0) this.secrets.delete(mcpOAuthSecretName(this.key))
    else this.secrets.set(mcpOAuthSecretName(this.key), JSON.stringify(blob))
  }

  update(patch: Partial<OAuthBlob>): void {
    this.save({ ...this.load(), ...patch })
  }

  /** Token ve istemci bilgisini temizler (sunucu silindiğinde / çıkış yapıldığında). */
  clear(): void {
    try {
      this.secrets.delete(mcpOAuthSecretName(this.key))
    } catch {
      /* yok say */
    }
  }

  /** Sunucu token'ı reddettiğinde SDK çağırır: geçersiz kayıtlar silinir, sonraki denemede yeniden giriş istenir */
  invalidate(scope: 'all' | 'client' | 'tokens' | 'verifier'): void {
    if (scope === 'all') return this.clear()
    const b = this.load()
    if (scope === 'client') delete b.client
    if (scope === 'tokens') delete b.tokens
    if (scope === 'verifier') delete b.codeVerifier
    this.save(b)
  }

  hasTokens(): boolean {
    return !!this.load().tokens?.access_token
  }
}

/** Yetkili token var mı? (needs-auth kararı için.) */
export function hasStoredTokens(secrets: SecretStore, key: string): boolean {
  return new McpOAuthStore(secrets, key).hasTokens()
}

export interface ProviderOptions {
  /** İnteraktif: tarayıcıyı aç (kullanıcı "Yetkilendir" dediğinde). false ise redirect sessizce atlanır. */
  interactive: boolean
  redirectUrl: string
  openExternal?: (url: string) => void | Promise<void>
  /** Tarayıcı açılmadan hemen önce (yerel geri dönüş sunucusunu başlatmak için) */
  beforeRedirect?: () => Promise<void>
}

/**
 * MCP SDK'sının beklediği OAuthClientProvider. İnteraktif değilse redirectToAuthorization
 * tarayıcı açmaz; bu sayede uygulama açılışında (connectAll) istenmeyen pencere çıkmaz,
 * yalnızca sunucu "needs-auth" olarak işaretlenir.
 */
export class McpOAuthProvider implements OAuthClientProvider {
  private readonly _state = randomBytes(16).toString('hex')
  /** Tarayıcıda yetkilendirme sayfası açıldı mı */
  redirected = false

  constructor(
    private readonly store: McpOAuthStore,
    private readonly opts: ProviderOptions
  ) {}

  get redirectUrl(): string {
    return this.opts.redirectUrl
  }

  get clientMetadata(): OAuthClientMetadata {
    return {
      client_name: 'CodePartner',
      redirect_uris: [this.opts.redirectUrl],
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
      token_endpoint_auth_method: 'none'
    }
  }

  state(): string {
    return this._state
  }

  /** Loopback geri dönüşünde doğrulamak için beklenen state. */
  get expectedState(): string {
    return this._state
  }

  clientInformation(): OAuthClientInformationMixed | undefined {
    return this.store.load().client
  }

  saveClientInformation(info: OAuthClientInformationMixed): void {
    this.store.update({ client: info })
  }

  tokens(): OAuthTokens | undefined {
    return this.store.load().tokens
  }

  saveTokens(tokens: OAuthTokens): void {
    this.store.update({ tokens })
  }

  saveCodeVerifier(verifier: string): void {
    this.store.update({ codeVerifier: verifier })
  }

  codeVerifier(): string {
    const v = this.store.load().codeVerifier
    if (!v) throw new Error('PKCE doğrulayıcı bulunamadı')
    return v
  }

  invalidateCredentials(scope: 'all' | 'client' | 'tokens' | 'verifier'): void {
    this.store.invalidate(scope)
  }

  async redirectToAuthorization(url: URL): Promise<void> {
    if (!this.opts.interactive) return
    if (!this.opts.openExternal) throw new Error('Tarayıcı açılamıyor (openExternal yok)')
    await this.opts.beforeRedirect?.()
    this.redirected = true
    log.info(`OAuth yetkilendirme tarayıcıda açılıyor: ${url.origin}${url.pathname}`)
    await this.opts.openExternal(url.toString())
  }
}

export interface Loopback {
  waitForCode(timeoutMs: number): Promise<string>
  close(): void
}

const PAGE = (ok: boolean, msg: string): string =>
  `<!doctype html><html lang="tr"><head><meta charset="utf-8"><title>CodePartner</title>` +
  `<style>body{font-family:system-ui,Segoe UI,sans-serif;background:#0f1115;color:#e6e6e6;display:flex;` +
  `min-height:100vh;align-items:center;justify-content:center;margin:0}.box{text-align:center;padding:32px 40px;` +
  `border:1px solid #2a2f3a;border-radius:12px;background:#161a21}.t{font-size:18px;font-weight:600;margin-bottom:8px;` +
  `color:${ok ? '#4ade80' : '#f87171'}}.s{font-size:13px;color:#9aa4b2}</style></head><body><div class="box">` +
  `<div class="t">${ok ? 'Giriş tamamlandı' : 'Giriş başarısız'}</div><div class="s">${msg}</div></div></body></html>`

/**
 * Yetkilendirme kodunu yakalamak için 127.0.0.1 üzerinde geçici HTTP sunucusu başlatır.
 * Yalnızca beklenen state ile gelen isteği kabul eder (CSRF koruması).
 */
export function startLoopback(expectedState: string, port = OAUTH_LOOPBACK_PORT): Promise<Loopback> {
  return new Promise((resolve, reject) => {
    let resolveCode: (code: string) => void
    let rejectCode: (err: Error) => void
    const codePromise = new Promise<string>((res, rej) => {
      resolveCode = res
      rejectCode = rej
    })

    const server: Server = createServer((req, res) => {
      const reqUrl = new URL(req.url ?? '/', `http://127.0.0.1:${port}`)
      if (reqUrl.pathname !== OAUTH_LOOPBACK_PATH) {
        res.writeHead(404).end()
        return
      }
      const err = reqUrl.searchParams.get('error')
      const code = reqUrl.searchParams.get('code')
      const state = reqUrl.searchParams.get('state')
      const respond = (ok: boolean, msg: string): void => {
        res.writeHead(ok ? 200 : 400, { 'content-type': 'text/html; charset=utf-8' }).end(PAGE(ok, msg))
      }
      if (err) {
        respond(false, 'Yetkilendirme reddedildi. Bu sekmeyi kapatabilirsiniz.')
        rejectCode(new Error(`Yetkilendirme reddedildi: ${reqUrl.searchParams.get('error_description') || err}`))
        return
      }
      if (!code || state !== expectedState) {
        respond(false, 'Geçersiz yanıt. Bu sekmeyi kapatabilirsiniz.')
        rejectCode(new Error('Geçersiz OAuth yanıtı (state uyuşmuyor)'))
        return
      }
      respond(true, 'CodePartner\'a dönebilirsiniz. Bu sekmeyi kapatabilirsiniz.')
      resolveCode(code)
    })

    server.once('error', (e: NodeJS.ErrnoException) => {
      reject(e.code === 'EADDRINUSE' ? new Error(`Yerel yetkilendirme kapısı ${port} meşgul; başka bir giriş işlemi sürüyor olabilir.`) : e)
    })

    server.listen(port, '127.0.0.1', () => {
      resolve({
        waitForCode: (timeoutMs: number) =>
          Promise.race([
            codePromise,
            new Promise<string>((_, rej) => setTimeout(() => rej(new Error('Yetkilendirme zaman aşımına uğradı (tarayıcıda giriş tamamlanmadı).')), timeoutMs))
          ]),
        close: () => server.close()
      })
    })
  })
}
