// Sağlayıcı prompt önbelleği (Aşama 9.3). Yalnızca sağlayıcının belgelediği yöntemler kullanılır
// (OpenRouter prompt caching dokümanı, openrouter.ai/docs/features/prompt-caching):
// - Anthropic modelleri: istek düzeyinde (top-level) `cache_control: {type:'ephemeral'}` ile otomatik önbellek;
//   TTL varsayılan 5 dk, `ttl: '1h'` ile 1 saat (yazma 1.25x / 2x, okuma 0.1x).
// - Gemini 2.5+ ve Alibaba Qwen: açık önbellek için içerik bloğunda `cache_control` (Gemini son kırılma noktasını kullanır).
// - OpenAI, Grok, Moonshot, Groq, DeepSeek, Z.AI: önbellek sağlayıcıda otomatik → hiçbir parametre gönderilmez.
// - Yapışkan yönlendirme: `session_id` (gövde) ile aynı sağlayıcıya yönlendirilir (60 dk hareketsizlikte sona erer).
// Desteklemeyen modellere ve yerel sağlayıcılara önbellek parametresi GÖNDERİLMEZ.

export type CacheMode = 'automatic' | 'aggressive' | 'disabled'
export type CacheStrategyKind = 'none' | 'implicit' | 'anthropic' | 'explicit-block'

export interface CachePlan {
  kind: CacheStrategyKind
  ttl: '5m' | '1h' | null
  /** İstek gövdesine eklenecek alanlar */
  topLevel?: { type: 'ephemeral'; ttl?: '1h' }
  systemBreakpoint?: { type: 'ephemeral' }
  sessionId?: string
  reason: string
}

/**
 * Belgelenen en küçük önbelleklenebilir önek (token). Anthropic değerleri prompt caching dokümanından (model başına;
 * nesiller arasında tekdüze değil): Opus 5.5/5, Fable 5.x, Sonnet 5.5, Haiku 5.5 → 512; Opus 4.8, Sonnet 5/4.6/4.5,
 * Opus 4.1/4 → 1024; Opus 4.7, Haiku 3.5 → 2048; Opus 4.6/4.5, Haiku 4.5 → 4096. Bilinmeyen Anthropic modelinde 4096
 * (en muhafazakâr: eşiğin altında önbellek yazılmaz, parametre gönderilmez). Gemini: 2.5 Flash 1024, 2.5 Pro 4096.
 */
const ANTHROPIC_MIN: Array<[RegExp, number]> = [
  [/haiku-4-5|opus-4-6|opus-4-5/, 4096],
  [/opus-4-7|haiku-3-5/, 2048],
  [/opus-4-8|sonnet-4-6|sonnet-4-5|opus-4-1/, 1024],
  [/opus-5-5|fable-5|mythos-5|sonnet-5-5|haiku-5-5/, 512],
  [/opus-5(?!-\d)/, 512],
  [/sonnet-5(?!-\d)|opus-4(?!-\d)|sonnet-4(?!-\d)/, 1024]
]

export function minCacheTokens(modelId: string): number {
  const m = modelId.toLowerCase().replace(/^anthropic\//, '').replace(/[._]/g, '-')
  if (m.includes('gemini')) return m.includes('pro') ? 4096 : 1024
  if (!/claude|opus|sonnet|haiku|fable|mythos/.test(m)) return 1024
  for (const [re, n] of ANTHROPIC_MIN) if (re.test(m)) return n
  return 4096
}

export function cacheFamily(providerId: string, modelId: string): CacheStrategyKind {
  if (providerId !== 'openrouter') return 'none'
  const m = modelId.toLowerCase()
  if (m.startsWith('anthropic/')) return 'anthropic'
  if (m.startsWith('google/gemini') || m.startsWith('qwen/')) return 'explicit-block'
  if (/^(openai|x-ai|moonshotai|deepseek|z-ai|groq)\//.test(m)) return 'implicit'
  return 'none'
}

/**
 * Önbellek planı. Otomatik modda tek seferlik kısa görevlerde (araçsız sohbet, önceki tur yok) önbellek yazması
 * ekonomik olmadığından (yazma primi, sonraki okuma yok) kapatılır. Agresif mod her uygun istekte önbellek yazar
 * ve destekleniyorsa 1 saatlik TTL ister.
 */
export function planCache(p: { providerId: string; modelId: string; mode: CacheMode; estimatedPrefixTokens: number; multiStep: boolean; priorTurns: number; stableSessionId: string }): CachePlan {
  const family = cacheFamily(p.providerId, p.modelId)
  if (p.mode === 'disabled') return { kind: 'none', ttl: null, reason: 'Önbellek kapalı (Disabled).' }
  const sticky = p.providerId === 'openrouter' ? { sessionId: p.stableSessionId } : {}
  if (family === 'none') return { kind: 'none', ttl: null, ...sticky, reason: p.providerId === 'openrouter' ? 'Bu model için belgelenmiş önbellek yöntemi yok; parametre gönderilmez.' : 'Sağlayıcı önbellek parametresi desteklemiyor.' }
  if (family === 'implicit') return { kind: 'implicit', ttl: null, ...sticky, reason: 'Sağlayıcı önbelleği otomatik yönetir; parametre gönderilmez, isabetler kullanım bilgisinden okunur.' }
  if (p.estimatedPrefixTokens < minCacheTokens(p.modelId)) return { kind: 'none', ttl: null, ...sticky, reason: `Önek belgelenen en küçük önbellek boyutunun (${minCacheTokens(p.modelId)} token) altında.` }
  const reuse = p.multiStep || p.priorTurns > 0
  if (p.mode === 'automatic' && !reuse) return { kind: 'none', ttl: null, ...sticky, reason: 'Tek seferlik kısa istek: önbellek yazma primi geri kazanılamaz.' }
  if (family === 'anthropic') {
    const ttl = p.mode === 'aggressive' ? '1h' : '5m'
    return { kind: 'anthropic', ttl, topLevel: ttl === '1h' ? { type: 'ephemeral', ttl: '1h' } : { type: 'ephemeral' }, ...sticky, reason: `Anthropic otomatik önbellek (TTL ${ttl}).` }
  }
  return { kind: 'explicit-block', ttl: '5m', systemBreakpoint: { type: 'ephemeral' }, ...sticky, reason: 'Sistem istemine açık önbellek kırılma noktası.' }
}

/**
 * TTL maliyet karşılaştırması (önek maliyeti, giriş fiyatına göre; Anthropic çarpanları: 5 dk yazma 1.25x, 1 sa yazma 2x, okuma 0.1x).
 * `gapsOver5m`: aralarında 5 dakikadan uzun boşluk olan istek sayısı (5 dk önbellek yeniden yazılır).
 */
export function ttlComparison(p: { inputPricePerToken: number; prefixTokens: number; requests: number; gapsOver5m: number; gapsOver1h: number }): { none: number; ttl5m: number; ttl1h: number; best: 'none' | '5m' | '1h' } {
  const base = p.inputPricePerToken * p.prefixTokens
  const none = base * p.requests
  const writes5 = Math.min(p.requests, 1 + p.gapsOver5m)
  const writes1h = Math.min(p.requests, 1 + p.gapsOver1h)
  const ttl5m = writes5 * base * 1.25 + (p.requests - writes5) * base * 0.1
  const ttl1h = writes1h * base * 2 + (p.requests - writes1h) * base * 0.1
  const best = none <= ttl5m && none <= ttl1h ? 'none' : ttl5m <= ttl1h ? '5m' : '1h'
  return { none, ttl5m, ttl1h, best }
}

/** Gövdeye uygulanır: sistem mesajına kırılma noktası (içerik bloğu biçimi) */
export function withSystemBreakpoint<T extends { role: string; content: unknown }>(messages: T[], bp: { type: 'ephemeral' }): T[] {
  return messages.map((m, i) =>
    i === 0 && m.role === 'system' && typeof m.content === 'string' ? ({ ...m, content: [{ type: 'text', text: m.content, cache_control: bp }] } as T) : m
  )
}
