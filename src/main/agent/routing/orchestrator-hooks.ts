// Orchestrator ↔ yönlendirici bağlantısı (Aşama 10.5). Çalışma zamanı bu kancaları Orchestrator host'una ekler:
// - routeTasks: her yürütülebilir plan görevi için analiz + seçim + karar kaydı; görev özeti (açıklanabilirlik) ve model
// - routeFallback: sağlayıcı hatasında kurallara uyan yedek veya durma + seçenekler
// - routeLink / routeFinalize: karar kaydına ajan kimliği ve sonuç durumu
import type { CapabilityStatus, OrchestrationStatus, PlanTask, PlanTaskRouting, PlanTaskStatus, TaskAnalysis } from '@shared/orchestrator-types'
import type { AppSettings, ModelRef } from '@shared/types'
import { QUALITY_TIERS, type RegistryEntry, type RoutingDecision } from '@shared/routing-types'
import { buildLadder, ladderEscalate } from './model-ladder'
import type { RoutingRow } from '../../persistence/routing-repo'
import type { OrchestrationRecord } from '../orchestrator/engine'
import type { DecideInput, ModelRouter } from './service'
import { formatResetTime, pickFallback } from './fallback'
import { sameRef } from './select'
import { claudeFamily, claudeTierFor, escalateTier, learnedKey, planClass, tierCategory } from './claude-tier'
import { mt } from '../orchestrator/i18n'

// Claude kademesi seçilirken "elle seçilen / kayıtta yok" gerekçeleri (her iki dilde) atılır
const FIXED_MODEL_RATIONALE = /Elle seçilen|kayıtta yok|Manually selected|not in the registry/

export const CLAUDE_AGENT_REF: ModelRef = { providerId: 'claude-agent', modelId: 'default' }

// Hız sınırı (429) bekleme süresi: süre dolana kadar model yedek adayı sayılmaz
const RATE_LIMIT = /HTTP\s*429|rate.?limit|too many requests/i
const RATE_LIMIT_COOLDOWN_MS = 2 * 60_000
const rateLimitedUntil = new Map<string, number>()
const refKey = (r: ModelRef): string => `${r.providerId}/${r.modelId}`
const isCoolingDown = (r: ModelRef): boolean => {
  const until = rateLimitedUntil.get(refKey(r))
  if (until === undefined) return false
  if (until <= Date.now()) {
    rateLimitedUntil.delete(refKey(r))
    return false
  }
  return true
}

/** Kararın görev kartında gösterilen özeti */
export function summarizeDecision(d: RoutingDecision, decisionId: string, blocked: boolean, fallbacks: PlanTaskRouting['fallbacks'] = []): PlanTaskRouting {
  return {
    decisionId,
    profile: d.profile,
    category: d.analysis.category,
    group: d.analysis.group,
    source: d.source,
    model: d.chosen,
    modelLabel: d.chosenLabel,
    provider: d.chosenProvider,
    locality: d.chosenLocality,
    engineLabel: d.engineLabel,
    rationale: d.rationale,
    estimatedCostUsd: d.estimatedCostUsd,
    estimatedTokens: d.estimatedTokens,
    requiredCaps: d.analysis.requiredCaps,
    alternatives: d.candidates.slice(0, 8).map((c) => ({
      ref: c.ref,
      label: c.label,
      provider: c.providerName,
      locality: c.locality,
      estimatedCostUsd: c.estimatedCostUsd,
      score: c.score,
      excluded: c.excluded,
      needsConsent: c.needsConsent
    })),
    candidateNote: d.candidateNote,
    budgetNote: d.budget.note,
    qualityGap: d.budget.qualityGap,
    requiresApproval: d.requiresApproval,
    approvalReason: d.approvalReason,
    options: d.options,
    fallbacks,
    blocked
  }
}

/** Plan görevinin karmaşıklığı: görev metni + genel analiz (karmaşık işin kod/öncelikli parçaları basit sayılmaz) */
export function taskComplexity(t: PlanTask, overall: TaskAnalysis['complexity'], estimate: 'simple' | 'moderate' | 'complex'): 'simple' | 'moderate' | 'complex' {
  if (overall === 'complex' && (t.role === 'code' || t.priority === 'high')) return 'complex'
  if (overall !== 'simple' && estimate === 'simple' && t.role !== 'test') return 'moderate'
  return estimate
}

export interface HookContext {
  router: ModelRouter
  settings: () => AppSettings
  requestId: string
  sessionId: string
  projectId: string | null
  central: { ref: ModelRef; kind: 'native' | 'claude'; locality: 'local' | 'cloud' }
  systemCaps: () => CapabilityStatus[]
  estimateComplexity: (text: string) => 'simple' | 'moderate' | 'complex'
  emit: (type: string, data: Record<string, unknown>) => void
  /** Aşama 10.6 — Manual modda görev başına yönlendirme yapılmaz (tüm görevler kullanıcının seçtiği modelle) */
  routingOff?: boolean
  /** 1.0.5: Intelligent mod (Claude merkezi modelde kademe açıklaması için) */
  intelligent?: boolean
  /** 1.0.7: kullanıcının son mesajı (Claude kademesi: kalite/memnuniyetsizlik sinyali) */
  userText?: string
  /** Aşama 10.6 — Free Mode seçimi (yalnızca yerel/doğrulanmış $0 adaylar); yoksa yönlendiricinin kendi kararı */
  decide?: (i: DecideInput) => Promise<RoutingDecision>
  /** Aşama 10.6 — rolün etkin arka ucu (Manual/Free modda Claude Agent kullanılmaz) */
  backendFor?: (role: PlanTask['role']) => 'native' | 'claude-agent'
  /** Aşama 10.6 — sağlayıcı yedeği için ek uygunluk süzgeci (Free Mode: yalnızca doğrulanmış $0 adaylar) */
  fallbackAllowed?: (ref: ModelRef) => boolean
  /** 1.0.13: öğrenilen Claude kademe alt sınırını kaydeder (geri bildirim/otomatik yükseltme) */
  learnTier?: (key: string, family: 'haiku' | 'sonnet' | 'opus' | 'fable') => void
}

export interface OrchestrationRoutingState {
  orchestrationId: string | null
  autoCloud: string[]
  analysis: TaskAnalysis | null
}

/** Merkezi modelden onaysız otomatik seçilebilecek bulut sağlayıcıları */
export function autoCloudFor(central: HookContext['central']): string[] {
  return central.kind === 'native' && central.locality === 'cloud' ? [central.ref.providerId] : []
}

const DECISION_STATUS: Record<PlanTaskStatus, RoutingRow['status']> = {
  pending: 'cancelled',
  running: 'cancelled',
  completed: 'completed',
  failed: 'failed',
  cancelled: 'cancelled',
  skipped: 'skipped',
  unsupported: 'skipped'
}

const MAIN_STATUS = (s: OrchestrationStatus): RoutingRow['status'] => (s === 'completed' ? 'completed' : s === 'failed' ? 'failed' : s === 'rejected' ? 'skipped' : 'cancelled')

export function createRoutingHooks(c: HookContext, state: OrchestrationRoutingState) {
  const route = async (t: PlanTask, analysis: TaskAnalysis, reservedUsd: number, manual: ModelRef | null): Promise<RoutingDecision> => {
    const s = c.settings()
    const claudeBackend = (c.backendFor ? c.backendFor(t.role) : s.claudeAgent.backends[t.role]) === 'claude-agent'
    const text = `${t.title}\n${t.description}`
    const decide = c.decide ?? ((i: DecideInput) => c.router.decide(i))
    const d = await decide({
      text,
      role: t.role,
      capability: t.requiredCapability,
      complexity: taskComplexity(t, analysis.complexity, c.estimateComplexity(text)),
      // Bağımlı görev sonuçları talimata eklenir (görev başına en çok ~6000 karakter)
      historyTokens: t.dependencies.length * 1_800,
      systemCaps: c.systemCaps(),
      autoCloudProviders: state.autoCloud,
      suggested: t.preferredModel,
      manual: claudeBackend ? CLAUDE_AGENT_REF : manual,
      current: c.central.kind === 'native' ? c.central.ref : null,
      budget: c.router.budgetFor({ sessionId: c.sessionId, projectId: c.projectId, requestId: c.requestId, taskBudgetUsd: s.orchestrator.taskBudgetUsd, reservedUsd })
    })
    if (claudeBackend) {
      d.source = 'pinned'
      d.rationale.unshift(mt('mm1.hook.claudeBackend', { model: s.claudeAgent.model || mt('mm1.hook.cliDefault') }))
    } else if (claudeTiered()) {
      // 1.0.6: merkezi model Claude ve Intelligent mod → görev, işine yeten en küçük Claude kademesiyle çalışır
      const tier = claudeTierFor(taskComplexity(t, analysis.complexity, c.estimateComplexity(text)), c.central.ref.modelId, { text, userText: c.userText, role: t.role, settings: c.settings().routing.claudeTiers, projectId: c.projectId, classified: planClass(t) })
      d.chosen = { providerId: 'claude-agent', modelId: tier.model }
      d.chosenLabel = `Claude ${tier.family[0]!.toUpperCase()}${tier.family.slice(1)}`
      d.chosenProvider = 'Claude Code'
      d.chosenLocality = 'cloud'
      d.engineLabel = 'Claude Code CLI'
      // Abonelikte ücret yok; API anahtarında maliyet CLI'ın bildirdiğinden kaydedilir (önceden bilinmez)
      d.estimatedCostUsd = null
      d.source = 'automatic'
      d.requiresApproval = false
      d.approvalReason = null
      d.rationale = [tier.reason, ...d.rationale.filter((r) => !FIXED_MODEL_RATIONALE.test(r))]
    }
    return d
  }

  /** Merkezi model Claude ve mod Intelligent: görevler Claude kademeleriyle (Haiku/Sonnet/seçilen) çalışır */
  const claudeTiered = (): boolean => c.central.kind === 'claude' && !!c.intelligent && !c.decide

  /**
   * 1.0.13: Claude dışı alt görev başarısız olduysa bir üst basamak (merkezi/seçilen model üst sınır). Yönlendiricinin seçtiği
   * model merdivende değilse doğrudan merkezi modele çıkılır; ama yerelden buluta ya da ücretsizden ücretliye geçilmez.
   */
  const escalateNative = async (t: PlanTask, current: ModelRef): Promise<{ model: ModelRef; note: string } | null> => {
    if (!c.intelligent || c.decide || c.central.kind !== 'native') return null
    const entries = await c.router.registry().catch(() => [] as RegistryEntry[])
    const ladder = buildLadder(entries, c.central.ref)
    if (!ladder) return null
    const up = ladderEscalate(ladder, current)
    if (!up || sameRef(up.ref, current)) return null
    if (!ladder.below.some((s) => sameRef(s.ref, current))) {
      const cur = entries.find((e) => sameRef(e.ref, current))
      const cen = entries.find((e) => sameRef(e.ref, c.central.ref))
      if (!cur || !cen || cur.locality !== cen.locality || (cur.free && !cen.free)) return null
      // Yönlendiricinin seçtiği model merkezi modelden zaten güçlüyse yükseltme olmaz
      if (cur.tier && cen.tier && QUALITY_TIERS.indexOf(cur.tier) >= QUALITY_TIERS.indexOf(cen.tier)) return null
    }
    const s = c.settings().routing.claudeTiers
    // Öğrenilen: başarısız modelin seviyesinin bir üstü (merdivende değilse çıkılan basamak)
    const curStep = ladder.below.find((x) => sameRef(x.ref, current))
    const fam = (['haiku', 'sonnet', 'opus', 'fable'] as const)[Math.min(curStep ? curStep.rank : up.rank - 1, up.rank - 1)]!
    const category = t.tierCategory ?? tierCategory({ text: `${t.title} ${t.description}`, role: t.role })
    if (s.learn && c.projectId && c.learnTier) {
      const key = learnedKey(c.projectId, category)
      const had = s.learned[key]
      const rank = { haiku: 1, sonnet: 2, opus: 3, fable: 4 } as const
      if (!had || rank[had] < rank[fam]) c.learnTier(key, fam)
    }
    const from = entries.find((e) => sameRef(e.ref, current))?.displayName ?? current.modelId
    return { model: up.ref, note: mt('mm1.tier.escalated', { from, to: up.label }) }
  }

  /** Yönlendirme kapalıyken de Claude kademesi uygulanır (karar kaydı olmadan) */
  const tierDirect = (tasks: PlanTask[], analysis: TaskAnalysis): void => {
    const s = c.settings()
    for (const t of tasks) {
      if (t.status === 'unsupported') continue
      if ((c.backendFor ? c.backendFor(t.role) : s.claudeAgent.backends[t.role]) === 'claude-agent') continue
      const text = `${t.title}\n${t.description}`
      const tier = claudeTierFor(taskComplexity(t, analysis.complexity, c.estimateComplexity(text)), c.central.ref.modelId, { text, userText: c.userText, role: t.role, settings: c.settings().routing.claudeTiers, projectId: c.projectId, classified: planClass(t) })
      t.preferredModel = { providerId: 'claude-agent', modelId: tier.model }
    }
  }

  const apply = (t: PlanTask, d: RoutingDecision, decisionId: string, wasUnsupported: boolean, fallbacks: PlanTaskRouting['fallbacks'] = []): void => {
    const claude = sameRef(d.chosen, CLAUDE_AGENT_REF)
    const blocked = !d.chosen && !wasUnsupported
    t.routing = summarizeDecision(d, decisionId, blocked, fallbacks)
    if (d.chosen && !claude) t.preferredModel = d.chosen
    t.estimatedCostUsd = d.estimatedCostUsd
    if (blocked) {
      t.status = 'unsupported'
      t.error = d.approvalReason ?? (d.budget.status === 'insufficient' ? d.budget.note : null) ?? d.rationale[0] ?? mt('mm1.hook.noModel')
    } else if (!wasUnsupported && t.status === 'unsupported') {
      t.status = 'pending'
      t.error = null
    }
  }

  return {
    async routeTasks(orchestrationId: string, tasks: PlanTask[], analysis: TaskAnalysis): Promise<void> {
      // Free Mode (c.decide) yönlendirmeyi her zaman uygular: planlayıcının önerdiği model doğrulanmadan kullanılmaz
      if (c.routingOff) return
      if (!c.settings().routing.enabled && !c.decide) {
        if (claudeTiered()) tierDirect(tasks, analysis)
        return
      }
      state.orchestrationId = orchestrationId
      state.analysis = analysis
      await c.router.registry(false)
      let reserved = 0
      for (const t of tasks) {
        const wasUnsupported = t.status === 'unsupported'
        const d = await route(t, analysis, reserved, null)
        reserved += d.estimatedCostUsd ?? 0
        const row = c.router.record({ requestId: c.requestId, sessionId: c.sessionId, orchestrationId, taskId: t.id, agentId: null, decision: d, status: wasUnsupported || !d.chosen ? 'skipped' : 'planned' })
        apply(t, d, row.id, wasUnsupported)
      }
    },

    /**
     * 1.0.13: Intelligent modda Claude alt görevi başarısız olduysa (hata, adım sınırı, "yapamadım") bir üst kademeyle bir kez
     * daha denenir; seçilen model üst sınırdır. Öğrenme açıksa o projede o iş türünün alt sınırı da yükselir.
     */
    async escalate(t: PlanTask, current: ModelRef | null): Promise<{ model: ModelRef; note: string } | null> {
      if (!current) return null
      if (current.providerId !== 'claude-agent') return escalateNative(t, current)
      if (!claudeTiered()) return null
      const up = escalateTier(current.modelId, c.central.ref.modelId)
      if (!up) return null
      const s = c.settings().routing.claudeTiers
      const category = t.tierCategory ?? tierCategory({ text: `${t.title}\n${t.description}`, role: t.role })
      if (s.learn && c.projectId && c.learnTier) {
        const key = learnedKey(c.projectId, category)
        const had = s.learned[key]
        const rank = { haiku: 1, sonnet: 2, opus: 3, fable: 4 } as const
        if (!had || rank[had] < rank[up.family]) c.learnTier(key, up.family)
      }
      const from = claudeFamily(current.modelId) ?? current.modelId
      const label = (f: string): string => f.charAt(0).toUpperCase() + f.slice(1)
      return { model: { providerId: 'claude-agent', modelId: up.model }, note: mt('mm1.tier.escalated', { from: label(from), to: label(up.family) }) }
    },

    routeFallback(t: PlanTask, failed: ModelRef | null, error: string): { model: ModelRef; note: string } | { stop: string } | null {
      const id = t.routing?.decisionId
      const row = id ? c.router.find(id) : null
      if (!row || !failed || !row.decision) return null
      // 1.0.6: Claude Code görevi başka sağlayıcıya (ör. ücretli OpenRouter) kendiliğinden aktarılmaz
      if (failed.providerId === 'claude-agent') return null
      // Aşama 10.7: hesap politikası engeli tanınır; engellenen modeller yedek olarak seçilmez
      // Günlük ücretsiz kota (hesap bazlı): sağlayıcının TÜM :free modelleri sıfırlanmaya kadar elenir; bekleme/tekrar yok
      const quota = c.router.markDailyQuota(failed, error)
      const accountBlocked = c.router.markAccountBlocked(failed, error) || !!quota
      // Geçici hız sınırına takılan model kısa süre yedek adayı olmaz (aynı modele geri dönülmez)
      if (!quota && RATE_LIMIT.test(error)) rateLimitedUntil.set(refKey(failed), Date.now() + RATE_LIMIT_COOLDOWN_MS)
      const cands = row.decision.candidates
      const isFree = (r: ModelRef): boolean => cands.find((x) => sameRef(x.ref, r))?.estimatedCostUsd === 0
      const isAvailable = (r: ModelRef): boolean =>
        !isCoolingDown(r) && (!c.fallbackAllowed || c.fallbackAllowed(r)) && !c.router.accountBlockReason(r, isFree(r)) && !c.router.quotaReason(r, isFree(r) && r.providerId === failed.providerId)
      const fb = pickFallback(row.decision, failed, { tried: row.fallbacks.map((f) => f.from), isAvailable, accountBlocked })
      if (quota && fb.action === 'stop') fb.reason = mt('mm1.hook.quotaStop', { provider: failed.providerId, time: formatResetTime(quota.resetAt) })
      else if (quota && fb.action === 'switch') fb.reason = mt('mm1.hook.quotaSwitch', { failed: `${failed.providerId}/${failed.modelId}`, label: fb.to.label })
      const ev = { from: failed, to: fb.action === 'switch' ? fb.to.ref : null, reason: fb.reason, at: Date.now() }
      c.router.update(row.id, { fallback: ev, ...(fb.action === 'switch' ? { chosen: fb.to.ref, estimatedCostUsd: fb.to.estimatedCostUsd } : {}) })
      t.routing = { ...t.routing!, fallbacks: [...t.routing!.fallbacks, ev] }
      c.emit('RoutingFallback', { taskId: t.id, error: error.slice(0, 300), ...ev })
      if (fb.action === 'switch') {
        t.routing = { ...t.routing, model: fb.to.ref, modelLabel: fb.to.label, provider: fb.to.providerName, locality: fb.to.locality, estimatedCostUsd: fb.to.estimatedCostUsd }
        return { model: fb.to.ref, note: fb.reason }
      }
      return { stop: [fb.reason, mt('mm1.hook.optionsHeader'), ...fb.options.map((o) => `- ${o}`)].join('\n') }
    },

    routeLink(t: PlanTask, agentId: string): void {
      if (t.routing) c.router.update(t.routing.decisionId, { agentId, status: 'running' })
    },

    routeFinalize(rec: OrchestrationRecord): void {
      const now = Date.now()
      for (const t of rec.tasks) {
        if (!t.routing) continue
        c.router.update(t.routing.decisionId, { status: DECISION_STATUS[t.status], finishedAt: now })
      }
    },

    /** Kullanıcı görev modelini plan onayı beklerken değiştirir (manuel). Kurallar ihlal edilirse hata fırlatır. */
    async setTaskModel(t: PlanTask, model: ModelRef, confirmCloud: boolean): Promise<void> {
      if (!state.analysis || !t.routing) throw new Error(mt('mm1.hook.errNoDecision'))
      if (sameRef(model, CLAUDE_AGENT_REF)) throw new Error(mt('mm1.hook.errClaudePerTask'))
      const reg = await c.router.registry(false)
      const e = reg.find((x) => sameRef(x.ref, model))
      if (!e || e.kind !== 'llm') throw new Error(mt('mm1.hook.errNotInRegistry'))
      if (!e.available) throw new Error(mt('mm1.hook.errUnavailable', { reason: e.availabilityReason ?? mt('mm1.hook.noConnection') }))
      if (c.settings().router.preferLocal && e.locality === 'cloud') throw new Error(mt('mm1.hook.errPreferLocal'))
      if (e.locality === 'cloud' && !state.autoCloud.includes(e.ref.providerId) && !confirmCloud) {
        throw Object.assign(new Error(mt('mm1.hook.errCloudConfirm', { name: e.displayName, provider: e.providerName })), { code: 'CLOUD_CONFIRM_REQUIRED' })
      }
      const wasUnsupported = t.status === 'unsupported' && !t.routing.blocked
      if (wasUnsupported) throw new Error(mt('mm1.hook.errCapMissing'))
      const reserved = 0
      const d = await route(t, state.analysis, reserved, model)
      // Kullanıcının seçtiği model bile bütçeyi aşamaz, bağlama sığmalı (kırpılmaz) ve zorunlu yetenekleri karşılamalı
      if (d.approvalReason) throw new Error(d.approvalReason)
      d.rationale.push(mt('mm1.hook.contextNote'))
      const row = c.router.update(t.routing.decisionId, { decision: d, chosen: d.chosen, source: 'manual', estimatedCostUsd: d.estimatedCostUsd })
      apply(t, d, t.routing.decisionId, false, row?.fallbacks ?? [])
      c.emit('ModelManuallySelected', { taskId: t.id, model: `${model.providerId}/${model.modelId}` })
    },

    /** Merkezi model kararı (Orchestrator rol profili); seçim kaynağı sabit/manuel/otomatik */
    async recordCentral(task: string, historyTokens: number, source: RoutingDecision['source'], mainAgentId: string): Promise<RoutingRow | null> {
      if (c.routingOff || !c.settings().routing.enabled) return null
      const d = await c.router.decide({
        text: task,
        historyTokens,
        systemCaps: c.systemCaps(),
        autoCloudProviders: state.autoCloud,
        manual: c.central.kind === 'claude' ? CLAUDE_AGENT_REF : c.central.ref,
        budget: c.router.budgetFor({ sessionId: c.sessionId, projectId: c.projectId, requestId: c.requestId, taskBudgetUsd: c.settings().orchestrator.taskBudgetUsd, reservedUsd: 0 }),
        profile: 'orchestrator'
      })
      d.source = source
      // Claude merkezi model: CLI varsayılanı değil, oturumda seçilen ad (ör. opus) gösterilir
      const label = c.central.kind === 'claude' && c.central.ref.modelId !== 'default' ? `Claude ${c.central.ref.modelId}` : (d.chosenLabel ?? '')
      d.rationale[0] =
        source === 'pinned'
          ? mt('mm1.hook.centralPinned', { label })
          : source === 'automatic'
            ? mt('mm1.hook.centralAuto', { label })
            : mt('mm1.hook.centralSession', { label })
      if (c.central.kind === 'claude' && c.intelligent) {
        d.rationale.push(mt('mm1.hook.intelligentNote'))
      }
      return c.router.record({ requestId: c.requestId, sessionId: c.sessionId, orchestrationId: null, taskId: null, agentId: mainAgentId, decision: d, status: 'running' })
    },

    finalizeCentral(id: string, orchestrationId: string, status: OrchestrationStatus): void {
      c.router.update(id, { orchestrationId, status: MAIN_STATUS(status), finishedAt: Date.now() })
    }
  }
}
