// Ajan izleyici (Aşama 9.0): ajan kayıtlarını ve olaylarını kalıcı yazar, canlı olarak arayüze aktarır.
// Durumlar yalnızca çalışma zamanının gerçek olaylarından güncellenir; ilerleme yüzdesi üretilmez.
import { randomUUID } from 'node:crypto'
import {
  addTotals,
  EMPTY_TOTALS,
  FINAL_AGENT_STATUSES,
  type AgentEventType,
  type AgentLiveEvent,
  type AgentStatus,
  type AgentView,
  type PlanStep,
  type TokenTotals
} from '@shared/types'
import type { Repos } from '../persistence/repositories'
import type { AgentRecord } from '../persistence/agent-repos'
import type { RoutingRow } from '../persistence/routing-repo'
import { groupOf, type AgentRoutingInfo } from '@shared/routing-types'

/** Ajan Yönetim Merkezi için yönlendirme özeti */
export function routingInfo(r: RoutingRow): AgentRoutingInfo {
  return {
    decisionId: r.id,
    profile: r.profile,
    category: r.category,
    group: groupOf(r.category),
    source: r.source,
    rationale: r.decision?.rationale ?? [],
    estimatedCostUsd: r.estimatedCostUsd,
    estimatedInputTokens: r.estimatedInputTokens,
    estimatedOutputTokens: r.estimatedOutputTokens,
    fallbacks: r.fallbacks
  }
}

export type NewAgent = Omit<AgentRecord, 'id' | 'steps' | 'toolCalls' | 'filesRead' | 'filesChanged' | 'lastAction' | 'currentAction' | 'error' | 'startedAt' | 'finishedAt' | 'createdAt' | 'status'> & {
  status?: AgentStatus
}

/** Kayıtlardan görünüm üretir: kendi kullanımı + alt ağaç toplamı (her kayıt tek ajana ait → çift sayım yok) */
export function buildAgentViews(repos: Repos, records: AgentRecord[], plans: (sessionId: string) => PlanStep[]): AgentView[] {
  if (!records.length) return []
  const all = repos.agents.listByRoots([...new Set(records.map((r) => r.rootSessionId))])
  const byId = new Map(all.map((a) => [a.id, a]))
  for (const r of records) byId.set(r.id, r)
  const totals = repos.usage.totalsByAgent([...byId.keys()])
  const routing = repos.routing.byAgents(records.map((r) => r.id))
  // Aşama 10.6: görevin çalışma modu ve kullanım kayıtlarına göre GERÇEKTEN çağrılan modeller
  const modes = repos.modes.modesFor(records.map((r) => r.requestId))
  const used = repos.modes.usedModelsByAgents(records.map((r) => r.id))
  const kids = new Map<string, string[]>()
  for (const a of byId.values()) {
    if (!a.parentAgentId) continue
    const list = kids.get(a.parentAgentId) ?? []
    list.push(a.id)
    kids.set(a.parentAgentId, list)
  }
  const subtreeCache = new Map<string, TokenTotals>()
  const subtree = (id: string, seen = new Set<string>()): TokenTotals => {
    const cached = subtreeCache.get(id)
    if (cached) return cached
    if (seen.has(id)) return { ...EMPTY_TOTALS }
    seen.add(id)
    let t = totals.get(id) ?? { ...EMPTY_TOTALS }
    for (const k of kids.get(id) ?? []) t = addTotals(t, subtree(k, seen))
    subtreeCache.set(id, t)
    return t
  }
  // Gruplama bilgisi: proje adı/yolu, oturum başlığı ve oturumu başlatan ilk prompt (bulunamazsa güvenli varsayılan)
  const projCache = new Map<string, { name: string; path: string | null }>()
  const projectOf = (id: string | null): { name: string; path: string | null } => {
    if (!id) return { name: '', path: null }
    let p = projCache.get(id)
    if (!p) {
      try {
        const pr = repos.projects.get(id)
        p = { name: pr.name, path: pr.path }
      } catch {
        p = { name: '', path: null }
      }
      projCache.set(id, p)
    }
    return p
  }
  const titleCache = new Map<string, string>()
  const titleOf = (sid: string): string => {
    let t = titleCache.get(sid)
    if (t === undefined) {
      try {
        t = repos.sessions.get(sid).title
      } catch {
        t = ''
      }
      titleCache.set(sid, t)
    }
    return t
  }
  const firstPrompt = new Map<string, AgentRecord>()
  for (const a of all) {
    if (a.parentAgentId) continue
    const cur = firstPrompt.get(a.rootSessionId)
    if (!cur || a.createdAt < cur.createdAt) firstPrompt.set(a.rootSessionId, a)
  }
  return records.map((r) => {
    // Eski kayıtlarda projectId yoksa oturumdan türet
    let effProjectId = r.projectId
    if (!effProjectId) {
      for (const sid of [r.rootSessionId, r.sessionId]) {
        try {
          effProjectId = repos.sessions.get(sid).projectId ?? null
        } catch {
          effProjectId = null
        }
        if (effProjectId) break
      }
    }
    const proj = projectOf(effProjectId)
    const active = !FINAL_AGENT_STATUSES.includes(r.status)
    let nextAction: string | null = null
    if (active && r.role === 'main') {
      const steps = plans(r.rootSessionId)
      nextAction = steps.find((s) => s.status === 'pending')?.title ?? null
    }
    const rt = routing.get(r.id)
    return {
      ...r,
      projectId: effProjectId,
      projectName: proj.name,
      projectPath: proj.path,
      sessionTitle: titleOf(r.rootSessionId) || 'Bilinmeyen oturum',
      sessionPrompt: (firstPrompt.get(r.rootSessionId)?.task ?? r.task).replace(/\s+/g, ' ').trim().slice(0, 200),
      nextAction,
      usage: totals.get(r.id) ?? { ...EMPTY_TOTALS },
      subtreeUsage: subtree(r.id),
      routing: rt ? routingInfo(rt) : null,
      operatingMode: modes.get(r.requestId) ?? null,
      usedModels: used.get(r.id) ?? []
    }
  })
}

export class AgentTracker {
  constructor(
    private readonly repos: Repos,
    private readonly emit: (ev: AgentLiveEvent) => void,
    private readonly plans: (sessionId: string) => PlanStep[]
  ) {}

  view(id: string): AgentView {
    return buildAgentViews(this.repos, [this.repos.agents.get(id)], this.plans)[0]!
  }

  private publish(id: string, event: AgentLiveEvent['event']): void {
    try {
      this.emit({ agent: this.view(id), event })
    } catch {
      /* arayüz yoksa yoksay */
    }
  }

  create(a: NewAgent): AgentRecord {
    const rec = this.repos.agents.create({ ...a, id: randomUUID(), status: a.status ?? 'queued' })
    this.publish(rec.id, this.repos.agentEvents.add(rec.id, 'AgentCreated', { role: rec.role, name: rec.name, parentAgentId: rec.parentAgentId, model: rec.modelId, provider: rec.providerId }))
    this.publish(rec.id, this.repos.agentEvents.add(rec.id, 'TaskAssigned', { task: rec.task.slice(0, 4000), ...(rec.instruction ? { instruction: rec.instruction.slice(0, 4000) } : {}) }))
    return rec
  }

  get(id: string): AgentRecord {
    return this.repos.agents.get(id)
  }

  /** Durum/alan güncellemesi; olay tipi verilirse olay da kaydedilir */
  update(id: string, patch: Parameters<Repos['agents']['update']>[1], type?: AgentEventType, data: Record<string, unknown> | null = null): void {
    const cur = this.repos.agents.find(id)
    if (!cur) return
    // Bitmiş bir ajanın durumu geri alınmaz (geç gelen olaylar)
    if (patch.status && FINAL_AGENT_STATUSES.includes(cur.status) && !FINAL_AGENT_STATUSES.includes(patch.status)) delete patch.status
    this.repos.agents.update(id, patch)
    this.publish(id, type ? this.repos.agentEvents.add(id, type, data) : null)
  }

  event(id: string, type: AgentEventType, data: Record<string, unknown> | null = null): void {
    this.update(id, {}, type, data)
  }

  start(id: string): void {
    this.update(id, { status: 'running', startedAt: Date.now() }, 'AgentStarted')
  }

  status(id: string, status: AgentStatus, currentAction?: string | null): void {
    this.update(id, { status, ...(currentAction !== undefined ? { currentAction } : {}) })
  }

  fileRead(id: string, paths: string[]): void {
    const cur = this.repos.agents.find(id)
    if (!cur || !paths.length) return
    this.update(id, { filesRead: [...new Set([...cur.filesRead, ...paths])].slice(-200) }, 'FileRead', { paths })
  }

  fileChanged(id: string, path: string, op: string): void {
    const cur = this.repos.agents.find(id)
    if (!cur) return
    this.update(id, { filesChanged: [...new Set([...cur.filesChanged, path])].slice(-200) }, 'FileChanged', { path, op })
  }

  finish(id: string, status: 'completed' | 'failed' | 'cancelled', error?: string | null): void {
    const cur = this.repos.agents.find(id)
    if (!cur || FINAL_AGENT_STATUSES.includes(cur.status)) return
    const type: AgentEventType = status === 'completed' ? 'AgentCompleted' : status === 'failed' ? 'AgentFailed' : 'AgentCancelled'
    this.update(id, { status, finishedAt: Date.now(), currentAction: null, ...(error ? { error } : {}) }, type, error ? { error } : null)
  }

  /** Kullanım kaydı eklendi: ajanın ve atalarının toplamları değişti */
  usageRecorded(id: string, data: Record<string, unknown>): void {
    this.event(id, 'UsageRecorded', data)
    let parent = this.repos.agents.find(id)?.parentAgentId ?? null
    const seen = new Set<string>()
    while (parent && !seen.has(parent)) {
      seen.add(parent)
      this.publish(parent, null)
      parent = this.repos.agents.find(parent)?.parentAgentId ?? null
    }
  }
}
