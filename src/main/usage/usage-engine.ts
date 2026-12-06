// Token Usage Engine (Aşama 9.0): her LLM çağrısı için tek bir kullanım kaydı yazar.
// Kural: sağlayıcı token bildirmediyse token sayısı UYDURULMAZ — kayıt "unavailable" olarak işaretlenir.
import type { AgentBackend, ModelInfo, UsagePurpose, UsageRecordView } from '@shared/types'
import type { Repos } from '../persistence/repositories'
import type { PricingSnapshot } from '../persistence/agent-repos'
import { computeCost, type UsageNumbers } from './cost'

/** Sağlayıcıdan normalleştirilmiş kullanım bilgisi (openai-compatible 'usage' olayı veya Claude Agent sonucu) */
export interface ProviderUsage {
  promptTokens: number
  completionTokens: number
  cachedTokens?: number
  cacheWriteTokens?: number
  reasoningTokens?: number
  totalTokens?: number
  costUsd?: number
  /** costUsd sağlayıcının faturası değil, istemci tarafı tahmin mi (Claude Agent SDK) */
  costIsEstimate?: boolean
  /** Claude aboneliğiyle çalıştı: token başına API ücreti yok, kullanım plan kotasından düşer (9.7) */
  subscription?: boolean
  generationId?: string
  /** 2.1: OpenRouter'ın yönlendirdiği gerçek sağlayıcı; bildirilmezse yok (bilinmiyor) */
  upstreamProvider?: string
}

export interface LlmCallRecord {
  agentId: string | null
  parentAgentId: string | null
  sessionId: string | null
  agentSessionId: string | null
  projectId: string | null
  providerId: string
  modelId: string
  locality: 'local' | 'cloud'
  backend?: AgentBackend
  runId: string | null
  purpose: UsagePurpose
  requestedAt: number
  respondedAt: number | null
  status: 'ok' | 'error' | 'cancelled'
  finishReason?: string | null
  usage: ProviderUsage | null
  model: ModelInfo | null
  /** Yanıt önbelleğinden (9.4) geldiyse: sağlayıcıya istek gitmedi, maliyet 0 */
  fromResponseCache?: boolean
  /** Uygulanan prompt önbelleği stratejisi ve TTL (9.3) */
  cacheStrategy?: string | null
  cacheTtl?: string | null
}

export function toUsageNumbers(u: ProviderUsage | null): UsageNumbers | null {
  if (!u) return null
  return {
    input: u.promptTokens,
    output: u.completionTokens,
    cached: u.cachedTokens ?? null,
    cacheWrite: u.cacheWriteTokens ?? null,
    reasoning: u.reasoningTokens ?? null,
    total: u.totalTokens ?? u.promptTokens + u.completionTokens
  }
}

export class UsageEngine {
  constructor(private readonly repos: Repos) {}

  /** Model fiyatını anlık görüntü olarak saklar (fiyat değişmediyse son kayıt yeniden kullanılır) */
  pricingFor(providerId: string, model: ModelInfo | null, locality: 'local' | 'cloud'): PricingSnapshot | null {
    if (locality === 'local' || !model) return null
    if (!model.pricing && !model.pricingVariable && !model.free) return null
    return this.repos.pricing.snapshot({
      providerId,
      modelId: model.id,
      pricing: model.pricing ?? null,
      variable: !!model.pricingVariable,
      free: !!model.free,
      source: providerId === 'openrouter' ? 'openrouter-api' : 'catalog',
      fetchedAt: model.pricing?.fetchedAt
    })
  }

  record(c: LlmCallRecord): UsageRecordView {
    const numbers = toUsageNumbers(c.usage)
    if (c.fromResponseCache) {
      return this.repos.usage.add({
        agentId: c.agentId,
        parentAgentId: c.parentAgentId,
        sessionId: c.sessionId,
        agentSessionId: c.agentSessionId,
        projectId: c.projectId,
        providerId: c.providerId,
        modelId: c.modelId,
        locality: c.locality,
        backend: c.backend ?? 'native',
        providerRequestId: c.usage?.generationId ?? null,
        upstreamProvider: c.usage?.upstreamProvider ?? null,
        runId: c.runId,
        purpose: c.purpose,
        inputTokens: numbers?.input ?? null,
        outputTokens: numbers?.output ?? null,
        cachedTokens: numbers?.cached ?? null,
        cacheWriteTokens: numbers?.cacheWrite ?? null,
        reasoningTokens: numbers?.reasoning ?? null,
        totalTokens: numbers?.total ?? null,
        usageSource: 'cache',
        costUsd: 0,
        costSource: 'cache',
        pricingId: null,
        requestedAt: c.requestedAt,
        respondedAt: c.respondedAt,
        status: c.status,
        finishReason: c.finishReason ?? null,
        cacheStrategy: c.cacheStrategy ?? null,
        cacheTtl: c.cacheTtl ?? null
      })
    }
    const snap = this.pricingFor(c.providerId, c.model, c.locality)
    const cost = computeCost({
      locality: c.locality,
      providerCost: c.usage?.costUsd,
      providerCostIsEstimate: c.usage?.costIsEstimate,
      subscription: c.usage?.subscription,
      usage: numbers,
      pricing: snap?.pricing ?? null,
      free: snap?.free ?? c.model?.free ?? false,
      variable: snap?.variable ?? false
    })
    return this.repos.usage.add({
      agentId: c.agentId,
      parentAgentId: c.parentAgentId,
      sessionId: c.sessionId,
      agentSessionId: c.agentSessionId,
      projectId: c.projectId,
      providerId: c.providerId,
      modelId: c.modelId,
      locality: c.locality,
      backend: c.backend ?? 'native',
      providerRequestId: c.usage?.generationId ?? null,
      upstreamProvider: c.usage?.upstreamProvider ?? null,
      runId: c.runId,
      purpose: c.purpose,
      inputTokens: numbers?.input ?? null,
      outputTokens: numbers?.output ?? null,
      cachedTokens: numbers?.cached ?? null,
      cacheWriteTokens: numbers?.cacheWrite ?? null,
      reasoningTokens: numbers?.reasoning ?? null,
      totalTokens: numbers?.total ?? null,
      usageSource: numbers ? 'provider' : 'unavailable',
      costUsd: cost.costUsd,
      costSource: cost.source,
      pricingId: snap?.id ?? null,
      requestedAt: c.requestedAt,
      respondedAt: c.respondedAt,
      status: c.status,
      finishReason: c.finishReason ?? null,
      cacheStrategy: c.cacheStrategy ?? null,
      cacheTtl: c.cacheTtl ?? null
    })
  }
}
