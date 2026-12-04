// Model yönlendirici hizmeti (Aşama 10.5): kayıt, analiz, seçim, bütçe ve karar kaydını çalışma zamanına bağlar.
// Çalışma zamanından bağımsız tutulur (bağımlılıklar arayüzle verilir) → birim testlerinde sahte kaynaklarla kullanılabilir.
import { randomUUID } from 'node:crypto'
import type { CapabilityId, CapabilityStatus } from '@shared/orchestrator-types'
import type { AppSettings, ModelRef, PerformanceReport, ProviderStatus, SubagentRole, ModelInfo } from '@shared/types'
import type { FallbackEvent, RegistryEntry, RoutingDecision, RoutingDecisionRecord } from '@shared/routing-types'
import type { Repos } from '../../persistence/repositories'
import type { RoutingRow } from '../../persistence/routing-repo'
import { buildRegistry, type RegistrySources } from './registry'
import { analyzeTask } from './analyze'
import { selectModel } from './select'
import { pinFor, profileFor } from './profiles'
import { formatResetTime, parseDailyQuota, type DailyQuotaInfo } from './fallback'

export interface RouterDeps {
  repos: Repos
  settings: () => AppSettings
  statuses(refresh: boolean): Promise<ProviderStatus[]>
  openRouterCatalog(): Promise<ModelInfo[]>
  claude(): Promise<RegistrySources['claude']>
  media(): RegistrySources['media']
  perf(): PerformanceReport
}

export interface DecideInput {
  text: string
  role?: SubagentRole | null
  capability?: CapabilityId | null
  complexity?: 'simple' | 'moderate' | 'complex'
  historyTokens: number
  systemCaps?: CapabilityStatus[]
  /** Onaysız otomatik seçilebilecek bulut sağlayıcıları */
  autoCloudProviders: string[]
  manual?: ModelRef | null
  /** Planlayıcının önerdiği model (tercih puanı alır) */
  suggested?: ModelRef | null
  current?: ModelRef | null
  budget: { limitUsd: number | null; label: string | null }
  /** Rol profili zorlaması (ör. merkezi model için 'orchestrator') */
  profile?: RoutingDecision['profile']
  /** Aşama 10.6: sabit model bu modda kullanılamıyorsa gerekçe (ör. Free Mode'da ücretli sabit model) → sabitleme yok sayılır */
  pinFilter?: (ref: ModelRef) => string | null
}

const REGISTRY_TTL_MS = 30_000
/** Hesap politikası engelinin geçerlilik süresi (kullanıcı sağlayıcı ayarını değiştirebilir) */
const ACCOUNT_BLOCK_TTL_MS = 60 * 60_000
/** Yanıt vermeyen (bağlantı/akış zaman aşımı) bulut modeli bu süre boyunca otomatik seçilmez (1.0.0) */
const UNRESPONSIVE_TTL_MS = 15 * 60_000
const STREAM_TIMEOUT_RE = /bağlantı zaman aşımı|akış zaman aşımı/i

/** OpenRouter: hesabın gizlilik/veri politikası modelin uç noktalarını engelledi (HTTP 404, "guardrail restrictions and data policy") */
export const ACCOUNT_POLICY_RE = /guardrail restrictions and data policy|data policy|training violation \(account settings\)/i
const FREE_TRAINING_RE = /free model training/i

export class ModelRouter {
  private cache: { at: number; list: RegistryEntry[] } | null = null
  /** Hesap ayarı nedeniyle kullanılamayan modeller (oturum boyunca, TTL'li) */
  private readonly accountBlocked = new Map<string, { reason: string; at: number }>()
  /** Hesap ayarı sağlayıcının ücretsiz (eğitimde kullanan) modellerini engelliyor */
  private readonly freeBlocked = new Map<string, { reason: string; at: number }>()
  /** Yanıt vermeyen bulut modelleri (bağlantı kurulamadı veya akış koptu); yalnızca bulut kayıt girdilerine uygulanır */
  private readonly unresponsive = new Map<string, { reason: string; at: number }>()
  /** Günlük ücretsiz kotası tükenen sağlayıcılar (sıfırlanma zamanına kadar) */
  private readonly freeQuota = new Map<string, { resetAt: number }>()

  constructor(private readonly d: RouterDeps) {}

  /** Model Yetenek Kaydı (30 sn önbellek; refresh ile sağlayıcılar yeniden yoklanır) */
  async registry(refresh = false): Promise<RegistryEntry[]> {
    if (!refresh && this.cache && Date.now() - this.cache.at < REGISTRY_TTL_MS) return this.applyAccountBlocks(this.cache.list)
    const s = this.d.settings()
    const [statuses, orCatalog, claude] = await Promise.all([
      this.d.statuses(refresh),
      this.d.openRouterCatalog().catch(() => [] as ModelInfo[]),
      this.d.claude().catch(() => null)
    ])
    let perf: PerformanceReport | null = null
    try {
      perf = this.d.perf()
    } catch {
      perf = null
    }
    const list = buildRegistry({
      statuses,
      openRouterCatalog: orCatalog,
      claude,
      media: this.d.media(),
      perf,
      benchmark: this.d.repos.routing.benchmarkStats(),
      overrides: s.routing.overrides
    })
    this.cache = { at: Date.now(), list }
    return this.applyAccountBlocks(list)
  }

  invalidate(): void {
    this.cache = null
  }

  /**
   * Sağlayıcı, hesabın veri politikası nedeniyle modeli reddetti (ör. OpenRouter 404 "Free model training violation
   * (account settings)"). Model bir süre seçilmez; ücretsiz-model eğitim engelinde aynı sağlayıcının tüm $0 modelleri
   * de seçilmez (hepsi aynı hesap ayarına takılır). Döndürür: engel tanındı mı.
   */
  markAccountBlocked(ref: ModelRef, message: string): boolean {
    if (!ACCOUNT_POLICY_RE.test(message)) return false
    const at = Date.now()
    const short = message.replace(/\s+/g, ' ').slice(0, 160)
    this.accountBlocked.set(`${ref.providerId}/${ref.modelId}`, { reason: `Hesap ayarı bu modeli engelliyor (${short})`, at })
    if (FREE_TRAINING_RE.test(message)) this.freeBlocked.set(ref.providerId, { reason: 'Sağlayıcı hesabınızın gizlilik ayarı ücretsiz (girdileri eğitimde kullanabilen) modelleri engelliyor', at })
    return true
  }

  /**
   * Bulut model yanıt vermedi (bağlantı zaman aşımı ya da akış koptu): Intelligent yönlendirme modeli 15 dk seçmez; böylece
   * kalıcı olarak yanıt vermeyen bir model her görevde yeniden seçilip dakikalarca beklenmez. Manual'da oturum modeli yine
   * kullanılır (kullanıcının seçimi değiştirilmez). Yerel modellere uygulanmaz (model yükleme gecikmesi). Döndürür: tanındı mı.
   */
  markUnresponsive(ref: ModelRef, message: string): boolean {
    if (!STREAM_TIMEOUT_RE.test(message)) return false
    this.unresponsive.set(`${ref.providerId}/${ref.modelId}`, { reason: `Model yanıt vermedi (${message.replace(/\s+/g, ' ').slice(0, 120)}); 15 dk otomatik seçilmez`, at: Date.now() })
    return true
  }

  /**
   * Günlük ücretsiz kota tükendi (ör. OpenRouter free-models-per-day): kota hesap bazlı olduğundan sağlayıcının TÜM ücretsiz
   * (:free / $0 bulut) modelleri sıfırlanma zamanına kadar seçilmez. Döndürür: tanındı mı.
   */
  markDailyQuota(ref: ModelRef, message: string): DailyQuotaInfo | null {
    const q = parseDailyQuota(message)
    if (!q) return null
    this.freeQuota.set(ref.providerId, { resetAt: q.resetAt })
    this.cache = null
    return q
  }

  /** Sağlayıcının günlük ücretsiz kotası tükenmişse sıfırlanma zamanı (yoksa null) */
  freeQuotaResetAt(providerId: string): number | null {
    const q = this.freeQuota.get(providerId)
    if (!q) return null
    if (q.resetAt <= Date.now()) {
      this.freeQuota.delete(providerId)
      return null
    }
    return q.resetAt
  }

  /** Ücretsiz modelin günlük kota engeli (yoksa null) */
  quotaReason(ref: ModelRef, free: boolean): string | null {
    if (!free && !/:free$/i.test(ref.modelId)) return null
    const at = this.freeQuotaResetAt(ref.providerId)
    return at ? `Günlük ücretsiz model kotası doldu; ${formatResetTime(at)} civarında sıfırlanır` : null
  }

  /** Yanıt vermeme engeli (yoksa null) */
  unresponsiveReason(ref: ModelRef): string | null {
    const m = this.unresponsive.get(`${ref.providerId}/${ref.modelId}`)
    return m && Date.now() - m.at < UNRESPONSIVE_TTL_MS ? m.reason : null
  }

  /** Hesap politikası engeli (yoksa null) */
  accountBlockReason(ref: ModelRef, free = false): string | null {
    const now = Date.now()
    const m = this.accountBlocked.get(`${ref.providerId}/${ref.modelId}`)
    if (m && now - m.at < ACCOUNT_BLOCK_TTL_MS) return m.reason
    const f = free ? this.freeBlocked.get(ref.providerId) : undefined
    if (f && now - f.at < ACCOUNT_BLOCK_TTL_MS) return f.reason
    return null
  }

  private applyAccountBlocks(list: RegistryEntry[]): RegistryEntry[] {
    if (!this.accountBlocked.size && !this.freeBlocked.size && !this.unresponsive.size && !this.freeQuota.size) return list
    return list.map((e) => {
      const r = e.available
        ? (this.accountBlockReason(e.ref, e.free) ?? (e.locality === 'cloud' ? (this.quotaReason(e.ref, e.free) ?? this.unresponsiveReason(e.ref)) : null))
        : null
      return r ? { ...e, available: false, availabilityReason: r } : e
    })
  }

  /** Görev için karar (kayıt yazılmaz) */
  async decide(i: DecideInput, registry?: RegistryEntry[]): Promise<RoutingDecision> {
    const s = this.d.settings()
    const analysis = analyzeTask({
      text: i.text,
      role: i.role ?? null,
      capability: i.capability ?? null,
      complexity: i.complexity,
      historyTokens: i.historyTokens,
      systemCaps: i.systemCaps,
      preferLocal: s.router.preferLocal,
      quality: s.routing.quality,
      latency: s.routing.latency,
      budgetUsd: i.budget.limitUsd,
      toolsEnabled: s.agent.toolsEnabled
    })
    const profile = i.profile ?? profileFor(analysis)
    let perf: PerformanceReport | null = null
    try {
      perf = this.d.perf()
    } catch {
      perf = null
    }
    let pin = pinFor(profile, s)
    const pinNote = pin && i.pinFilter ? i.pinFilter(pin) : null
    if (pinNote) pin = null
    const d = selectModel({
      analysis,
      profile,
      registry: this.applyAccountBlocks(registry ?? (await this.registry())),
      perf,
      benchmark: this.d.repos.routing.benchmarkStats(),
      weights: s.routing.weights,
      autoCloudProviders: s.router.preferLocal ? [] : i.autoCloudProviders,
      pin,
      manual: i.manual ?? null,
      preferred: [...(i.suggested ? [i.suggested] : []), ...s.router.preferredModels],
      current: i.current ?? null,
      budget: i.budget
    })
    if (pinNote) d.rationale.push(`Rolün sabit modeli kullanılmadı: ${pinNote}`)
    return d
  }

  /**
   * Uygulanan en sıkı bütçe: görev başına sınır (9.5), orchestrator görev bütçesinin kalanı (harcanan + bu planda
   * ayrılmış tahminler düşülür) ve etkin oturum/proje/günlük/ajan bütçelerinin kalanları.
   */
  budgetFor(ctx: { sessionId: string; projectId: string | null; requestId: string; taskBudgetUsd: number | null; reservedUsd: number }): { limitUsd: number | null; label: string | null } {
    const s = this.d.settings()
    const r = this.d.repos
    const limits: Array<{ v: number; label: string }> = []
    if (s.router.maxCostPerTaskUsd !== null) limits.push({ v: s.router.maxCostPerTaskUsd, label: 'Görev başına maliyet sınırı' })
    if (ctx.taskBudgetUsd !== null) {
      const spent = r.usage.spendByRuns([ctx.requestId]).costUsd
      limits.push({ v: Math.max(0, ctx.taskBudgetUsd - spent - ctx.reservedUsd), label: 'Görev bütçesi (kalan)' })
    }
    for (const b of r.budgets.list()) {
      if (!b.enabled || !b.limitUsd) continue
      if (b.scope === 'session' && b.scopeId !== ctx.sessionId) continue
      if (b.scope === 'project' && b.scopeId !== ctx.projectId) continue
      const spent = b.scope === 'agent' ? 0 : b.scope === 'session' ? r.usage.spend({ sessionId: ctx.sessionId }).costUsd : b.scope === 'project' ? r.usage.spend({ projectId: ctx.projectId! }).costUsd : r.usage.spend({ since: startOfToday() }).costUsd
      const label = b.scope === 'session' ? 'Oturum bütçesi (kalan)' : b.scope === 'project' ? 'Proje bütçesi (kalan)' : b.scope === 'daily' ? 'Günlük bütçe (kalan)' : 'Ajan başına bütçe'
      limits.push({ v: Math.max(0, b.limitUsd - spent), label })
    }
    if (!limits.length) return { limitUsd: null, label: null }
    const min = limits.reduce((a, x) => (x.v < a.v ? x : a))
    return { limitUsd: Math.round(min.v * 1e6) / 1e6, label: min.label }
  }

  /** Kararı kalıcı kaydeder */
  record(p: { requestId: string; sessionId: string; orchestrationId: string | null; taskId: string | null; agentId: string | null; decision: RoutingDecision; status?: RoutingRow['status'] }): RoutingRow {
    const d = p.decision
    const row: RoutingRow = {
      id: randomUUID(),
      requestId: p.requestId,
      sessionId: p.sessionId,
      orchestrationId: p.orchestrationId,
      taskId: p.taskId,
      agentId: p.agentId,
      profile: d.profile,
      category: d.analysis.category,
      source: d.source,
      chosen: d.chosen,
      decision: d,
      fallbacks: [],
      estimatedCostUsd: d.estimatedCostUsd,
      estimatedInputTokens: d.estimatedTokens.input,
      estimatedOutputTokens: d.estimatedTokens.output,
      status: p.status ?? 'planned',
      createdAt: d.createdAt,
      finishedAt: null
    }
    this.d.repos.routing.save(row)
    return row
  }

  update(id: string, patch: Partial<Pick<RoutingRow, 'agentId' | 'orchestrationId' | 'status' | 'chosen' | 'source' | 'decision' | 'estimatedCostUsd' | 'finishedAt'>> & { fallback?: FallbackEvent }): RoutingRow | null {
    const cur = this.d.repos.routing.find(id)
    if (!cur) return null
    const next: RoutingRow = { ...cur, ...patch, fallbacks: patch.fallback ? [...cur.fallbacks, patch.fallback] : cur.fallbacks }
    delete (next as Partial<typeof next> & { fallback?: unknown }).fallback
    this.d.repos.routing.save(next)
    return next
  }

  find(id: string): RoutingRow | null {
    return this.d.repos.routing.find(id)
  }

  /** Kayıtlar + gerçek kullanım (usage_records, ajan kimliğiyle) */
  list(f: { sessionId?: string; orchestrationId?: string; requestId?: string; limit?: number }): RoutingDecisionRecord[] {
    const rows = this.d.repos.routing.list(f)
    const totals = this.d.repos.usage.totalsByAgent(rows.map((r) => r.agentId).filter((x): x is string => !!x))
    return rows.map((r) => {
      const t = r.agentId ? totals.get(r.agentId) : undefined
      return { ...r, actual: t ? { calls: t.calls, input: t.input, output: t.output, costUsd: t.costUsd, unknownCostCalls: t.unknownCostCalls } : null }
    })
  }
}

function startOfToday(): number {
  const d = new Date()
  d.setHours(0, 0, 0, 0)
  return d.getTime()
}
