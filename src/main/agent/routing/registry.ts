// Model Yetenek Kaydı (Aşama 10.5). Tüm sağlayıcılardaki modeller ve kurulu yerel medya motorları tek kayıtta toplanır.
// Kurallar:
// - Liste ve fiyatlar dinamik kaynaklardan gelir (Ollama /api/show, LM Studio /api/v0, OpenRouter /models, özel sağlayıcı beyanı);
//   model kimliği koda sabitlenmez.
// - Her yetenek kaynağıyla etiketlenir (Provider Verified, Model Documentation Verified, Benchmark Verified, User Configured,
//   Inferred, Unknown). Bilinmeyen yetenek "var" gösterilmez; çıkarımlar açıkça "Inferred" olarak işaretlenir.
// - Yerel medya motorları yalnızca gerçekten kuruluysa kullanılabilir görünür (TTS, ComfyUI + Z-Image Turbo, FFmpeg anlatımlı video).
import { mt } from '../orchestrator/i18n'
import type { ModelInfo, ModelPerfRow, PerformanceReport, ProviderStatus, TaskCategory } from '@shared/types'
import {
  MODEL_CAP_KEYS,
  QUALITY_TIERS,
  type CapValue,
  type CapabilitySource,
  type ModelCapKey,
  type QualityTier,
  type RegistryEntry,
  type RoutingSettings
} from '@shared/routing-types'

export const MEDIA_PROVIDER = 'local-media'

export interface BenchStat {
  providerId: string
  modelId: string
  tasks: number
  completed: number
}

export interface RegistrySources {
  statuses: ProviderStatus[]
  /** OpenRouter tam kataloğu (dinamik; ağ yoksa önbellek) */
  openRouterCatalog: ModelInfo[]
  claude: { bridge: boolean; installed: boolean; dataAck: boolean; authMode: 'api_key' | 'subscription'; model: string } | null
  media: {
    tts: { installed: boolean; enabled: boolean; engine: 'ema' | 'ahenk-cep' }
    image: { installed: boolean; enabled: boolean }
    video: { available: boolean; enabled: boolean }
  }
  perf: PerformanceReport | null
  benchmark: BenchStat[]
  overrides: RoutingSettings['overrides']
}

/** USD/token → USD/1M token (kayan nokta gürültüsü olmadan) */
const perM = (usdPerToken: number): number => Math.round(usdPerToken * 1e12) / 1e6
const cv = (value: CapValue['value'], source: CapabilitySource, note?: string): CapValue => (note ? { value, source, note } : { value, source })
const unknownCaps = (): Record<ModelCapKey, CapValue> => Object.fromEntries(MODEL_CAP_KEYS.map((k) => [k, cv('unknown', 'unknown')])) as Record<ModelCapKey, CapValue>

/** "12.2B", "70B", "gemma4:12b", "llama-3.1-8b-instruct" → milyar parametre */
export function parseParamsB(...hints: Array<string | undefined>): number | null {
  for (const h of hints) {
    if (!h) continue
    const m = /(\d+(?:\.\d+)?)\s*[bB](?![a-zA-Z])/.exec(h)
    if (m) return Number(m[1])
  }
  return null
}

/** Fiyattan kademe çıkarımı (USD / 1M çıkış tokenı) */
export function tierFromPrice(outputPerM: number): QualityTier {
  return outputPerM >= 20 ? 'frontier' : outputPerM >= 8 ? 'strong' : outputPerM >= 2 ? 'standard' : 'light'
}

export function tierFromParams(b: number): QualityTier {
  return b >= 30 ? 'strong' : b >= 7 ? 'standard' : 'light'
}

/** Model kimliğinin sağlayıcısız, ":free"/tarih ekleri atılmış küçük harfli adı */
const baseName = (id: string): string => (id.split('/').pop() ?? id).toLowerCase().replace(/:[a-z-]+$/, '').replace(/-\d{4}-?\d{2}-?\d{2}$|-\d{8}$/, '')

/**
 * 1.0.13: bilinen model ailelerinin seviyesi (fiyatı olmayan/ücretsiz sürümlerde; ücretli modelde fiyat önceliklidir).
 * Sıra önemli: önce en üst, sonra küçük sürüm ekleri (mini/nano/lite/air/flash), en son ailenin ana modeli.
 */
export function tierFromName(id: string): QualityTier | null {
  const n = baseName(id)
  if (/(^|-)(opus|fable)(-|$)|gpt-5(\.\d+)?-pro|^o\d-pro|gemini-[\d.]+-(ultra|deep-think)|grok-[\d.]+-heavy/.test(n)) return 'frontier'
  if (/gpt-[\d.]+-nano|gemini-[\d.]+-flash-lite|^ministral|gemma-\d+-[1-4]b/.test(n)) return 'light'
  if (/gpt-[\d.]+-mini|^o\d-mini|gemini-[\d.]+-flash|glm-[\d.]+-(air|flash)|(^|-)haiku(-|$)|mistral-small|grok-[\d.]+-(mini|fast)/.test(n)) return 'standard'
  if (/^gpt-5(\.\d+)?(-(codex|chat))?$|^gpt-4\.1$|^gpt-4o$|^o[34]$|gemini-[\d.]+-pro|^grok-[34]|deepseek-(r1|v3|chat)|^glm-[4-9](\.\d+)?$|kimi-k2|qwen3-(coder|235b|max)|mistral-large|(^|-)sonnet(-|$)|minimax-m\d/.test(n)) return 'strong'
  return null
}

/** Bilinmeyen ailelerde (yalnızca fiyatı olmayan/ücretsiz modeller için) küçük sürüm ekleri */
export function tierFromSuffix(id: string): QualityTier | null {
  const n = baseName(id)
  if (/(^|-)(nano|tiny|lite)(-|$)/.test(n)) return 'light'
  if (/(^|-)(mini|air|flash|small)(-|$)/.test(n)) return 'standard'
  return null
}

const CAT_FOR: Partial<Record<ModelCapKey, TaskCategory[]>> = {
  coding: ['codegen', 'bugfix', 'refactor', 'testing'],
  architecture: ['architecture'],
  research: ['research', 'review', 'docs']
}

/** Gerçek görev verisinden ölçülen güçlü yön (yeterli örneklem varsa) */
function measured(perf: PerformanceReport | null, providerId: string, modelId: string, key: ModelCapKey): CapValue | null {
  if (!perf) return null
  const cats = CAT_FOR[key]
  if (!cats) return null
  const rows = perf.byCategory.filter((r: ModelPerfRow) => r.providerId === providerId && r.modelId === modelId && r.category && cats.includes(r.category))
  const tasks = rows.reduce((n, r) => n + r.tasks, 0)
  const completed = rows.reduce((n, r) => n + r.completed, 0)
  if (tasks < perf.thresholds.minCategoryTasks) return null
  const rate = completed / tasks
  return cv(rate >= 0.5 ? 'yes' : 'unknown', 'benchmark_verified', `gerçek görev verisi: ${tasks} görev, başarı %${Math.round(rate * 100)}`)
}

function llmEntry(m: ModelInfo, st: { providerId: string; name: string; locality: 'local' | 'cloud'; kind: string }, available: boolean, availabilityReason: string | null, src: RegistrySources): RegistryEntry {
  const c = m.capabilities
  const isOr = st.kind === 'openrouter'
  const isCustom = st.kind === 'custom'
  const isLocalProbe = st.kind === 'ollama' || st.kind === 'lmstudio'
  // Sağlayıcı bildirimi mi kullanıcı beyanı mı?
  const declared: CapabilitySource = isCustom ? 'user_configured' : 'provider_verified'
  const capFrom = (v: 'yes' | 'no' | 'unknown', note: string): CapValue => (v === 'unknown' ? cv('unknown', 'unknown') : cv(v, declared, note))
  const caps = unknownCaps()
  const srcNote = isOr ? 'OpenRouter /models' : st.kind === 'ollama' ? 'Ollama /api/show' : st.kind === 'lmstudio' ? 'LM Studio /api/v0' : 'özel sağlayıcı beyanı'
  caps.tool_calling = capFrom(c.tools, srcNote)
  caps.vision = capFrom(c.vision, srcNote)
  caps.reasoning = capFrom(c.reasoning, srcNote)
  caps.streaming = capFrom(c.streaming, srcNote)
  const inMods = m.modalities?.input
  const outMods = m.modalities?.output
  if (outMods) {
    caps.image_generation = cv(outMods.includes('image') ? 'yes' : 'no', 'provider_verified', 'output_modalities')
    caps.audio_output = cv(outMods.includes('audio') ? 'yes' : 'no', 'provider_verified', 'output_modalities')
    caps.video_generation = cv(outMods.includes('video') ? 'yes' : 'no', 'provider_verified', 'output_modalities')
  }
  if (inMods) caps.audio_input = cv(inMods.includes('audio') ? 'yes' : 'no', 'provider_verified', 'input_modalities')
  // Yerel sağlayıcıların yetenek listesi metin/görsel girdi/araç/düşünme ile sınırlıdır: medya üretimi bildirmezler
  if (isLocalProbe && c.vision !== 'unknown') {
    for (const k of ['image_generation', 'image_editing', 'video_generation', 'audio_output', 'tts', 'asr', 'music'] as ModelCapKey[]) caps[k] = cv('no', 'provider_verified', `${srcNote}: yetenek listesinde yok`)
  }
  // Güçlü yönler: önce gerçek görev verisi, sonra açıkça işaretlenmiş çıkarım
  const name = `${m.id} ${m.displayName} ${m.family ?? ''}`
  for (const k of ['coding', 'architecture', 'research'] as ModelCapKey[]) {
    const meas = measured(src.perf, st.providerId, m.id, k)
    if (meas) caps[k] = meas
  }
  if (caps.coding.source === 'unknown' && /coder|codestral|devstral|\bcode\b|codex/i.test(name)) caps.coding = cv('yes', 'inferred', 'model adında kod uzmanlığı')
  if (caps.architecture.source === 'unknown' && c.reasoning === 'yes') caps.architecture = cv('yes', 'inferred', 'reasoning desteğinden çıkarım')
  if (caps.research.source === 'unknown' && c.tools === 'yes' && (c.contextLength ?? 0) >= 32_000) caps.research = cv('yes', 'inferred', 'tool calling + geniş bağlamdan çıkarım')

  // Fiyat
  const local = st.locality === 'local'
  let pricePerMTok: RegistryEntry['pricePerMTok'] = null
  let priceSource: CapabilitySource = 'unknown'
  if (local) {
    pricePerMTok = { input: 0, output: 0, cacheRead: null, cacheWrite: null }
    priceSource = 'provider_verified'
  } else if (m.free) {
    pricePerMTok = { input: 0, output: 0, cacheRead: null, cacheWrite: null }
    priceSource = 'provider_verified'
  } else if (m.pricing && !m.pricingVariable) {
    const p = m.pricing
    pricePerMTok = { input: perM(p.prompt), output: perM(p.completion), cacheRead: p.cacheRead !== undefined ? perM(p.cacheRead) : null, cacheWrite: p.cacheWrite !== undefined ? perM(p.cacheWrite) : null }
    priceSource = 'provider_verified'
  }

  // Kalite kademesi: fiyat (bulut) → parametre boyutu → bilinmiyor
  let tier: QualityTier | null = null
  let tierSource: CapabilitySource = 'unknown'
  let tierNote: string | null = null
  const params = parseParamsB(m.parameterSize, m.id)
  const byName = tierFromName(m.id)
  const bySuffix = tierFromSuffix(m.id)
  // Ücretli bulut modelinde fiyat (yönlendirici kararları buna dayanır); fiyatı olmayan/ücretsiz modelde bilinen aile adı
  if (!local && pricePerMTok && pricePerMTok.output > 0) {
    tier = tierFromPrice(pricePerMTok.output)
    tierSource = 'inferred'
    tierNote = mt('mm4.reg.tierFromPrice', { price: pricePerMTok.output.toFixed(2) })
  } else if (byName) {
    tier = byName
    tierSource = 'inferred'
    tierNote = mt('mm4.reg.tierFromName')
  } else if (params !== null) {
    tier = tierFromParams(params)
    tierSource = 'inferred'
    tierNote = mt('mm4.reg.tierFromParams', { params })
  } else if (bySuffix) {
    tier = bySuffix
    tierSource = 'inferred'
    tierNote = mt('mm4.reg.tierFromName')
  }

  return {
    ref: { providerId: st.providerId, modelId: m.id },
    displayName: m.displayName || m.id,
    family: m.family ?? null,
    providerName: st.name,
    kind: 'llm',
    locality: st.locality,
    available,
    availabilityReason,
    executable: c.text,
    executableReason: c.text ? null : mt('mm4.reg.noText'),
    license: null,
    pricePerMTok,
    priceSource,
    priceNote: m.pricingVariable ? mt('mm4.reg.priceVariable') : local ? mt('mm4.reg.priceLocal') : m.free ? mt('mm4.reg.priceFree') : pricePerMTok ? null : mt('mm4.reg.priceUnknown'),
    free: local || !!m.free,
    contextLength: c.contextLength ?? null,
    contextSource: c.contextLength ? declared : 'unknown',
    maxOutputTokens: c.maxOutputTokens ?? null,
    capabilities: caps,
    tier,
    tierSource,
    tierNote
  }
}

function claudeEntry(c: NonNullable<RegistrySources['claude']>): RegistryEntry {
  const caps = unknownCaps()
  const doc = (v: 'yes' | 'no', note: string): CapValue => cv(v, 'docs_verified', note)
  caps.tool_calling = doc('yes', 'Claude Code CLI (MCP köprüsü)')
  caps.streaming = doc('yes', 'stream-json')
  caps.coding = doc('yes', 'Claude Code: kodlama ajanı')
  caps.reasoning = cv('yes', 'inferred', 'Claude modelleri')
  caps.architecture = cv('yes', 'inferred', 'Claude modelleri')
  caps.research = cv('yes', 'inferred', 'Claude modelleri')
  for (const k of ['image_generation', 'image_editing', 'video_generation', 'audio_output', 'tts', 'asr', 'music'] as ModelCapKey[]) caps[k] = doc('no', 'Claude metin modelidir')
  const name = c.model.toLowerCase()
  const tier: QualityTier | null = /opus|fable/.test(name) ? 'frontier' : /sonnet/.test(name) ? 'strong' : /haiku/.test(name) ? 'standard' : null
  const reasons: string[] = []
  if (!c.bridge) reasons.push(mt('mm4.reg.claudeNoBridge'))
  if (!c.installed) reasons.push(mt('mm4.reg.claudeNoCli'))
  if (!c.dataAck) reasons.push(mt('mm4.reg.claudeNoAck'))
  return {
    ref: { providerId: 'claude-agent', modelId: 'default' },
    displayName: `Claude Agent (${c.model || mt('mm4.reg.cliDefault')})`,
    family: 'claude',
    providerName: 'Claude Code CLI',
    kind: 'llm',
    locality: 'cloud',
    available: reasons.length === 0,
    availabilityReason: reasons.length ? reasons.join('; ') : null,
    executable: true,
    executableReason: null,
    license: mt('mm4.reg.anthropicTerms'),
    pricePerMTok: null,
    priceSource: 'unknown',
    priceNote: c.authMode === 'subscription' ? mt('mm4.reg.priceSubscription') : mt('mm4.reg.priceApiKey'),
    free: false,
    contextLength: null,
    contextSource: 'unknown',
    maxOutputTokens: null,
    capabilities: caps,
    tier,
    tierSource: tier ? 'inferred' : 'unknown',
    tierNote: tier ? mt('mm4.reg.tierFromCliName', { model: c.model }) : mt('mm4.reg.cliModelUnknown')
  }
}

function mediaEntry(p: {
  id: string
  name: string
  caps: Partial<Record<ModelCapKey, CapValue>>
  installed: boolean
  enabled: boolean
  missing: string
  off: string
  license: string
}): RegistryEntry {
  const caps = unknownCaps()
  for (const k of MODEL_CAP_KEYS) caps[k] = cv('no', 'docs_verified', 'medya motoru')
  Object.assign(caps, p.caps)
  const available = p.installed && p.enabled
  return {
    ref: { providerId: MEDIA_PROVIDER, modelId: p.id },
    displayName: p.name,
    family: null,
    providerName: mt('mm4.reg.localMedia'),
    kind: 'media',
    locality: 'local',
    available,
    availabilityReason: !p.installed ? p.missing : !p.enabled ? p.off : null,
    executable: true,
    executableReason: null,
    license: p.license,
    pricePerMTok: { input: 0, output: 0, cacheRead: null, cacheWrite: null },
    priceSource: 'provider_verified',
    priceNote: mt('mm4.reg.priceLocal'),
    free: true,
    contextLength: null,
    contextSource: 'unknown',
    maxOutputTokens: null,
    capabilities: caps,
    tier: null,
    tierSource: 'unknown',
    tierNote: null
  }
}

/** Kurulu yerel medya motorları (gerçekte ne kuruluysa) */
export function mediaEntries(m: RegistrySources['media']): RegistryEntry[] {
  const verified = (note: string): CapValue => cv('yes', 'provider_verified', note)
  const ttsOff = mt('mm4.reg.ttsOff')
  const ttsMissing = mt('mm4.reg.ttsMissing')
  return [
    mediaEntry({
      id: 'tts:ema',
      name: mt('mm4.reg.emaName'),
      caps: { tts: verified('yerel TTS sunucusu'), audio_output: verified('WAV çıktı') },
      installed: m.tts.installed,
      enabled: m.tts.enabled && m.tts.engine === 'ema',
      missing: ttsMissing,
      off: m.tts.enabled ? mt('mm4.reg.activeAhenk') : ttsOff,
      license: 'Apache-2.0'
    }),
    mediaEntry({
      id: 'tts:ahenk-cep',
      name: mt('mm4.reg.ahenkName'),
      caps: { tts: verified('yerel TTS sunucusu'), audio_output: verified('WAV çıktı') },
      installed: m.tts.installed,
      enabled: m.tts.enabled && m.tts.engine === 'ahenk-cep',
      missing: ttsMissing,
      off: m.tts.enabled ? mt('mm4.reg.activeEma') : ttsOff,
      license: mt('mm4.reg.ahenkLicense')
    }),
    mediaEntry({
      id: 'image:z-image-turbo',
      name: 'Z-Image Turbo (ComfyUI)',
      caps: {
        image_generation: verified('ComfyUI metinden görsel iş akışı'),
        image_editing: cv('no', 'docs_verified', 'CodePartner iş akışı yalnızca metinden görsel üretir')
      },
      installed: m.image.installed,
      enabled: m.image.enabled,
      missing: mt('mm4.reg.imageMissing'),
      off: mt('mm4.reg.imageOff'),
      license: 'Apache-2.0'
    }),
    mediaEntry({
      id: 'video:ffmpeg-narrated',
      name: mt('mm4.reg.videoName'),
      caps: { video_generation: cv('yes', 'provider_verified', 'anlatımlı video hattı; metinden video modeli DEĞİL') },
      installed: m.video.available,
      enabled: m.video.enabled,
      missing: mt('mm4.reg.videoMissing'),
      off: mt('mm4.reg.videoOff'),
      license: mt('mm4.reg.videoLicense')
    })
  ]
}

/** Kullanıcı düzeltmeleri en son uygulanır (kaynak: User Configured) */
function applyOverrides(list: RegistryEntry[], overrides: RoutingSettings['overrides']): void {
  for (const o of overrides) {
    const e = list.find((x) => x.ref.providerId === o.ref.providerId && x.ref.modelId === o.ref.modelId)
    if (!e) continue
    if (o.cap === 'tier') {
      if ((QUALITY_TIERS as readonly string[]).includes(o.value)) {
        e.tier = o.value as QualityTier
        e.tierSource = 'user_configured'
        e.tierNote = mt('mm4.reg.userSetting')
      }
    } else if (o.value === 'yes' || o.value === 'no') e.capabilities[o.cap] = cv(o.value, 'user_configured', 'kullanıcı ayarı')
  }
}

/** Kayıt: yerel ve bulut LLM'ler + Claude Agent + yerel medya motorları */
export function buildRegistry(src: RegistrySources): RegistryEntry[] {
  const out: RegistryEntry[] = []
  const seen = new Set<string>()
  const push = (e: RegistryEntry): void => {
    const k = `${e.ref.providerId}\u0000${e.ref.modelId}`
    if (seen.has(k)) return
    seen.add(k)
    out.push(e)
  }
  for (const st of src.statuses) {
    const available = st.enabled && (st.locality === 'local' ? st.connected : !st.needsKey)
    const reason = !st.enabled ? mt('mm4.reg.providerDisabled') : st.locality === 'local' && !st.connected ? (st.error ?? mt('mm4.reg.providerUnreachable')) : st.needsKey ? mt('mm4.reg.noApiKey') : null
    const models = st.kind === 'openrouter' ? [...st.models, ...src.openRouterCatalog] : st.models
    for (const m of models) push(llmEntry(m, st, available, reason, src))
  }
  if (src.claude) push(claudeEntry(src.claude))
  for (const e of mediaEntries(src.media)) push(e)
  // Bulut modellerin medya çıktısı CodePartner'da işlenmez: kayıtta görünür ama yalnızca öneri olarak
  for (const e of out) {
    if (e.kind === 'llm' && e.locality === 'cloud' && (e.capabilities.image_generation.value === 'yes' || e.capabilities.video_generation.value === 'yes' || e.capabilities.audio_output.value === 'yes')) {
      e.executableReason = mt('mm4.reg.mediaNotHandled')
    }
  }
  applyOverrides(out, src.overrides)
  return out
}

/** Kayıttaki bir model için tahmini maliyet (USD). Yerel/ücretsiz 0; fiyat bilinmiyorsa null. */
export function entryCost(e: RegistryEntry, input: number, output: number): number | null {
  if (e.locality === 'local' || e.free) return 0
  if (!e.pricePerMTok) return null
  return (input * e.pricePerMTok.input + output * e.pricePerMTok.output) / 1e6
}
