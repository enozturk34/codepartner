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

export class ModelRouter {
  private cache: { at: number; list: RegistryEntry[] } | null = null

  constructor(private readonly d: RouterDeps) {}

  /** Model Yetenek Kaydı (30 sn önbellek; refresh ile sağlayıcılar yeniden yoklanır) */
  async registry(refresh = false): Promise<RegistryEntry[]> {
    if (!refresh && this.cache && Date.now() - this.cache.at < REGISTRY_TTL_MS) return this.cache.list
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
    return list
  }

  invalidate(): void {
    this.cache = null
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
      registry: registry ?? (await this.registry()),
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
