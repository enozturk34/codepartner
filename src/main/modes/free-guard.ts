// Free Mode güvenlik katmanı (Aşama 10.6) — arayüzden bağımsız, main süreçte, her model/medya çağrısından ÖNCE çalışır.
// Denetim: sağlayıcı, model kimliği, güncel fiyat (sağlayıcı kataloğu + isteğin yönlendirilebileceği TÜM uç noktalar),
// uç nokta adresi, ücretli servis (Claude aboneliği/API, Ollama bulut modelleri, yönlendirici modeller).
// Kural: doğrulanamayan = ücretli sayılır. Model adındaki `free` ekine güvenilmez. Fiyat bilinmiyorsa (-1, eksik) reddedilir.
// Retry ve fallback aynı noktadan geçtiği için her denemede tekrar denetlenir; hata durumunda ücretliye geçiş yolu yoktur.
// Permission Engine bundan bağımsız çalışmaya devam eder.
import type { AppSettings, ModelInfo, ModelRef } from '@shared/types'
import type { GuardEventView, GuardKind, GuardStage } from '@shared/mode-types'
import { FREE_NO_MODEL_MESSAGE } from '@shared/mode-types'
import type { RegistryEntry } from '@shared/routing-types'
import { fetchOpenRouterEndpoints, pricingAllZero, type OpenRouterEndpoint } from '../providers/openrouter'
import { createLogger } from '../logger'

const log = createLogger('free-guard')

export class FreeModeBlockedError extends Error {
  readonly code = 'FREE_MODE_BLOCKED'
  constructor(
    message: string,
    readonly reason: string
  ) {
    super(message)
  }
}

export interface GuardContext {
  requestId: string | null
  sessionId: string | null
  agentId: string | null
  stage: GuardStage
}

export interface Verdict {
  ok: boolean
  reason: string | null
  locality: 'local' | 'cloud' | null
  /** Doğrulamanın dayanağı (rapor/arayüz için) */
  basis: string | null
}

interface ProviderView {
  id: string
  name: string
  locality: 'local' | 'cloud'
  enabled: boolean
  chatBaseUrl: string
  kind: string
}

export interface FreeGuardDeps {
  settings: () => AppSettings
  provider: (id: string) => ProviderView
  /** Güncel OpenRouter kataloğu (fiyatlar sağlayıcıdan; önbellek katalog katmanında) */
  openRouterCatalog: (refresh: boolean) => Promise<ModelInfo[]>
  fetchEndpoints?: (baseUrl: string, modelId: string, signal?: AbortSignal) => Promise<OpenRouterEndpoint[]>
  record: (e: Omit<GuardEventView, 'id' | 'at'>) => void
  now?: () => number
}

const OK_TTL_MS = 10 * 60_000
const FAIL_TTL_MS = 60_000

/** Yerel sağlayıcı adresi bu bilgisayarda veya yerel ağda mı (RFC 1918 / loopback) */
export function isLocalHost(url: string): boolean {
  let host: string
  try {
    host = new URL(url).hostname.toLowerCase().replace(/^\[|\]$/g, '')
  } catch {
    return false
  }
  if (host === 'localhost' || host.endsWith('.localhost') || host === '::1') return true
  const m = /^(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(host)
  if (!m) return false
  const [a, b] = [Number(m[1]), Number(m[2])]
  return a === 127 || a === 10 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31)
}

const hostOf = (url: string): string | null => {
  try {
    return new URL(url).host
  } catch {
    return null
  }
}

/** OpenRouter'ın resmi adresi veya test için yerel sahte sunucu */
function trustedOpenRouterBase(url: string): boolean {
  try {
    const u = new URL(url)
    if (u.protocol === 'https:' && u.hostname === 'openrouter.ai') return true
    return u.protocol === 'http:' && (u.hostname === 'localhost' || u.hostname === '127.0.0.1')
  } catch {
    return false
  }
}

/** Ollama'nın bulut modelleri (ollama.com hesabı/kotası ile uzakta çalışır): `gpt-oss:120b-cloud`, `qwen3-coder:480b-cloud`, `x:cloud` */
export const isOllamaCloudModel = (modelId: string): boolean => /(^|[:\-_])cloud(\b|$)/i.test(modelId)

const priceText = (m: ModelInfo): string => {
  if (m.pricingVariable) return 'fiyat değişken (-1); istekten önce bilinemez'
  if (!m.pricing) return 'fiyat sağlayıcı kataloğunda yok'
  const p = (m.pricing.prompt * 1e6).toFixed(4)
  const c = (m.pricing.completion * 1e6).toFixed(4)
  return `fiyat $0 değil veya eksik alan var (giriş $${p} / çıkış $${c} per 1M token, ek ücret alanları dahil denetlendi)`
}

export class FreeModeGuard {
  private readonly cache = new Map<string, { v: Verdict; at: number }>()
  /** Bu çalışma oturumunda kullanılamaz sayılan modeller (hesap veri politikası 404'ü, çağrı sonrası $0'dan farklı maliyet) */
  private readonly blocked = new Map<string, string>()
  private readonly now: () => number

  constructor(private readonly d: FreeGuardDeps) {
    this.now = d.now ?? Date.now
  }

  private key(ref: ModelRef): string {
    return `${ref.providerId}/${ref.modelId}`
  }

  invalidate(): void {
    this.cache.clear()
  }

  /** Çağrı sonrası ihlal veya hesap politikası: model bu çalışma oturumunda Free Mode'da kullanılmaz */
  markUnavailable(ref: ModelRef, reason: string): void {
    this.blocked.set(this.key(ref), reason)
    this.cache.delete(this.key(ref))
  }

  /**
   * Senkron ön denetim (yönlendirici adaylarını süzmek için): uç nokta fiyat listesi gerektirmeyen tüm kurallar.
   * Geçen model yine de çağrıdan önce `verify` ile (uç noktalar dahil) doğrulanır.
   */
  precheck(ref: ModelRef, info?: ModelInfo | null): Verdict {
    const no = (reason: string): Verdict => ({ ok: false, reason, locality: null, basis: null })
    if (ref.providerId === 'claude-agent' || ref.providerId === 'anthropic') {
      return no('Claude (API anahtarı veya abonelik) ücretli bir kaynaktır; abonelik ücretsiz sayılmaz. Free Mode\'da kullanılmaz.')
    }
    const b = this.blocked.get(this.key(ref))
    if (b) return no(b)
    let p: ProviderView
    try {
      p = this.d.provider(ref.providerId)
    } catch (err) {
      return no(`Sağlayıcı çözülemedi: ${err instanceof Error ? err.message : String(err)}`)
    }
    if (!p.enabled) return no(`${p.name} ayarlarda kapalı`)
    if (p.kind === 'ollama' || p.kind === 'lmstudio') {
      if (!isLocalHost(p.chatBaseUrl)) return no(`${p.name} adresi (${hostOf(p.chatBaseUrl) ?? '?'}) bu bilgisayarda veya yerel ağda değil; maliyet doğrulanamaz`)
      if (p.kind === 'ollama' && isOllamaCloudModel(ref.modelId)) return no('Ollama bulut modeli: ollama.com hesabı/kotasıyla uzakta çalışır (ücretli kaynak olabilir)')
      return { ok: true, reason: null, locality: 'local', basis: `Yerel model (${p.name}, ${hostOf(p.chatBaseUrl)}): API maliyeti yok` }
    }
    if (p.kind === 'custom') {
      if (p.locality === 'local' && isLocalHost(p.chatBaseUrl)) return { ok: true, reason: null, locality: 'local', basis: `Yerel özel sağlayıcı (${hostOf(p.chatBaseUrl)}): API maliyeti yok` }
      return no(`${p.name}: bulut özel sağlayıcı; fiyat sağlayıcıdan doğrulanamaz`)
    }
    if (p.kind === 'openrouter') {
      const f = this.d.settings().modes.free
      if (!f.allowCloud) return no('Ücretsiz bulut modelleri Free Mode ayarlarında kapalı (yalnızca yerel modeller)')
      if (!f.cloudAck) return no('Ücretsiz bulut modelleri için veri paylaşımı onayı verilmemiş')
      if (this.d.settings().router.preferLocal) return no('Gizlilik tercihi "yalnızca yerel modeller" açık')
      if (!trustedOpenRouterBase(p.chatBaseUrl)) return no(`OpenRouter adresi (${hostOf(p.chatBaseUrl) ?? '?'}) resmi uç nokta değil; fiyat doğrulanamaz`)
      if (ref.modelId.startsWith('openrouter/')) return no('Yönlendirici model: isteğin gideceği gerçek model ve fiyatı istekten önce doğrulanamaz')
      if (info === undefined) return no('Fiyat bilgisi yüklenmedi; doğrulanamaz')
      if (info === null) return no('Model OpenRouter kataloğunda bulunamadı; fiyat doğrulanamaz')
      if (info.pricingVariable || !info.zeroPriceVerified) return no(`Ücretli veya fiyatı doğrulanamayan model: ${priceText(info)}`)
      return { ok: true, reason: null, locality: 'cloud', basis: 'OpenRouter kataloğunda tüm fiyat alanları $0' }
    }
    return no(`Bilinmeyen sağlayıcı türü: ${p.kind}`)
  }

  /** Yönlendirici kayıt girdisi için ön denetim (Free Mode aday süzgeci) */
  precheckEntry(e: RegistryEntry, orCatalog: ModelInfo[] | null): Verdict {
    if (e.kind !== 'llm') return { ok: false, reason: 'Medya motoru', locality: null, basis: null }
    const info = e.ref.providerId === 'openrouter' ? (orCatalog ? (orCatalog.find((m) => m.id === e.ref.modelId) ?? null) : undefined) : undefined
    return this.precheck(e.ref, info)
  }

  /** Tam doğrulama (ön denetim + OpenRouter: güncel katalog fiyatı + tüm uç noktaların fiyatı). Sonuç kısa süre önbellekte. */
  async verify(ref: ModelRef, signal?: AbortSignal): Promise<Verdict> {
    const k = this.key(ref)
    const c = this.cache.get(k)
    const t = this.now()
    if (c && t - c.at < (c.v.ok ? OK_TTL_MS : FAIL_TTL_MS) && !this.blocked.has(k)) return c.v
    const v = ref.providerId === 'openrouter' ? await this.verifyOpenRouter(ref, signal) : this.precheck(ref)
    this.cache.set(k, { v, at: t })
    return v
  }

  private async verifyOpenRouter(ref: ModelRef, signal?: AbortSignal): Promise<Verdict> {
    const no = (reason: string): Verdict => ({ ok: false, reason, locality: 'cloud', basis: null })
    let list: ModelInfo[]
    try {
      list = await this.d.openRouterCatalog(false)
    } catch (err) {
      return no(`OpenRouter kataloğu alınamadı; fiyat doğrulanamaz (${err instanceof Error ? err.message : String(err)})`)
    }
    const info = list.find((m) => m.id === ref.modelId) ?? null
    const pre = this.precheck(ref, info)
    if (!pre.ok) return pre
    const p = this.d.provider('openrouter')
    let eps: OpenRouterEndpoint[]
    try {
      eps = await (this.d.fetchEndpoints ?? fetchOpenRouterEndpoints)(p.chatBaseUrl, ref.modelId, signal)
    } catch (err) {
      return no(`Modelin uç nokta fiyatları alınamadı; fiyat doğrulanamaz (${err instanceof Error ? err.message : String(err)})`)
    }
    if (eps.length === 0) return no('Modeli sunan uç nokta yok')
    const paid = eps.filter((e) => !pricingAllZero(e.pricing))
    if (paid.length) return no(`İstek ücretli bir uç noktaya yönlendirilebilir (${paid.map((e) => e.providerName || e.name).slice(0, 3).join(', ')}: fiyat $0 değil veya bilinmiyor)`)
    return { ok: true, reason: null, locality: 'cloud', basis: `OpenRouter: katalog fiyatı ve ${eps.length} uç noktanın tüm fiyat alanları $0` }
  }

  private block(kind: GuardKind, ref: ModelRef | null, endpoint: string | null, reason: string, ctx: GuardContext): never {
    this.d.record({
      requestId: ctx.requestId,
      sessionId: ctx.sessionId,
      agentId: ctx.agentId,
      kind,
      stage: ctx.stage,
      providerId: ref?.providerId ?? null,
      modelId: ref?.modelId ?? null,
      endpoint,
      reason,
      verdict: 'blocked'
    })
    log.warn(`Free Mode çağrıyı engelledi (${kind}/${ctx.stage}): ${ref ? this.key(ref) : endpoint ?? '-'} — ${reason}`)
    const what = ref ? `${ref.providerId}/${ref.modelId}` : (endpoint ?? kind)
    throw new FreeModeBlockedError(`Free Mode güvenlik katmanı çağrıyı engelledi (${what}): ${reason}. ${FREE_NO_MODEL_MESSAGE}`, reason)
  }

  /** LLM çağrısından hemen önce (ilk deneme, retry ve fallback dahil her deneme) */
  async assertLlm(ref: ModelRef, ctx: GuardContext, signal?: AbortSignal): Promise<Verdict> {
    const v = await this.verify(ref, signal)
    let endpoint: string | null = null
    try {
      endpoint = hostOf(this.d.provider(ref.providerId).chatBaseUrl)
    } catch {
      endpoint = null
    }
    if (!v.ok) this.block(ref.providerId === 'claude-agent' || ref.providerId === 'anthropic' ? 'claude' : 'llm', ref, endpoint, v.reason ?? 'doğrulanamadı', ctx)
    return v
  }

  /** Claude Code CLI süreci (abonelik veya API anahtarı) — Free Mode'da her zaman engellenir */
  assertClaude(ctx: GuardContext): never {
    this.block('claude', { providerId: 'anthropic', modelId: this.d.settings().claudeAgent.model || 'claude-cli' }, 'claude-code-cli', 'Claude (API anahtarı veya abonelik) ücretli bir kaynaktır; abonelik ücretsiz sayılmaz', ctx)
  }

  /** Medya üretimi: yalnızca bu bilgisayarda çalışan, API ücreti olmayan motorlar */
  assertMedia(m: { kind: 'tts' | 'image' | 'video'; engine: string; endpoint: string | null; local: boolean }, ctx: GuardContext): void {
    const endpointLocal = m.endpoint === null || isLocalHost(m.endpoint)
    if (!m.local || !endpointLocal) {
      this.block('media', null, m.endpoint ? hostOf(m.endpoint) : m.engine, `${m.kind} motoru (${m.engine}) yerel değil; ücretli medya API'si olabilir`, { ...ctx, stage: 'media' })
    }
  }

  /**
   * Aşama 10.8: yaratıcı yetenek. Yalnızca ücretsiz (kayıtta cost 'free') VE yerel çalışan yetenekler geçer;
   * ücretli, fiyatı doğrulanmamış ya da bulut/hibrit yetenek Free Mode'da engellenir.
   */
  assertCreative(c: { id: string; name: string; cost: 'free' | 'paid' | 'unknown'; execMode: 'local' | 'cloud' | 'hybrid' }, ctx: GuardContext): void {
    if (c.cost === 'free' && c.execMode === 'local') return
    const why = c.cost === 'paid' ? 'ücretli' : c.cost === 'unknown' ? 'fiyatı doğrulanmamış' : 'yerel değil (bulut/hibrit)'
    this.block('media', null, c.name, `Yaratıcı yetenek ${c.name} ${why}; Free Mode'da çalıştırılamaz`, { ...ctx, stage: 'media' })
  }

  /** MCP aracı: maliyet doğrulanamaz → Free Mode'da kullanıcı izin vermedikçe engellenir */
  assertTool(name: string, ctx: GuardContext): void {
    if (this.d.settings().modes.free.allowMcp) return
    this.block('tool', null, name, 'MCP aracının maliyeti doğrulanamaz (Free Mode ayarlarından izin verilebilir)', { ...ctx, stage: 'tool' })
  }

  /** Çağrı sonrası: sağlayıcı $0'dan farklı maliyet bildirdiyse gizlenmez; ihlal kaydı + model bu oturumda engellenir */
  postCall(ref: ModelRef, costUsd: number | undefined, ctx: GuardContext): void {
    if (costUsd === undefined || !(costUsd > 0)) return
    const reason = `Sağlayıcı bu çağrı için $${costUsd.toFixed(6)} maliyet bildirdi (beklenen $0). Model Free Mode'da engellendi.`
    this.markUnavailable(ref, reason)
    this.d.record({ requestId: ctx.requestId, sessionId: ctx.sessionId, agentId: ctx.agentId, kind: 'llm', stage: ctx.stage, providerId: ref.providerId, modelId: ref.modelId, endpoint: null, reason, verdict: 'violation' })
    log.error(`Free Mode ihlali: ${this.key(ref)} ${reason}`)
  }

  /**
   * OpenRouter isteğine eklenen sunucu tarafı fiyat tavanı: hiçbir uç nokta $0'ın üstünde ücretlendiremez
   * (provider.max_price). İstemci denetimine ek ikinci kilit.
   */
  extraBody(providerId: string): Record<string, unknown> | undefined {
    if (providerId !== 'openrouter') return undefined
    return { provider: { max_price: { prompt: 0, completion: 0, request: 0, image: 0 } } }
  }
}
