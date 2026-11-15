// Bütçe denetimi (Aşama 9.0). Sınır aşılmadan önce uyarı; aşılınca YENİ model çağrıları ve ajan
// görevlendirmeleri durdurulur, devam için kullanıcı onayı istenir. Sürmekte olan bir çağrının
// ücretlendirmesinin anında duracağı varsayılmaz: o çağrı tamamlanır ve kaydı bütçeye eklenir.
import type { BudgetStatus, CostBudget } from '@shared/types'
import type { Repos } from '../persistence/repositories'

export interface BudgetContext {
  sessionId: string
  projectId: string | null
  agentId: string
}

export function startOfDay(now = Date.now()): number {
  const d = new Date(now)
  d.setHours(0, 0, 0, 0)
  return d.getTime()
}

export class BudgetService {
  constructor(private readonly repos: Repos) {}

  label(b: CostBudget): string {
    switch (b.scope) {
      case 'session': {
        try {
          return `Oturum bütçesi (${this.repos.sessions.get(b.scopeId!).title})`
        } catch {
          return 'Oturum bütçesi (silinmiş oturum)'
        }
      }
      case 'project': {
        try {
          return `Proje bütçesi (${this.repos.projects.get(b.scopeId!).name})`
        } catch {
          return 'Proje bütçesi (kaldırılmış proje)'
        }
      }
      case 'agent':
        return 'Ajan başına bütçe'
      case 'daily':
        return 'Günlük bütçe'
    }
  }

  /** Bütçenin şu anki harcaması. `agentId` yalnızca ajan kapsamında kullanılır. */
  status(b: CostBudget, agentId?: string): BudgetStatus {
    const spend =
      b.scope === 'session'
        ? this.repos.usage.spend({ sessionId: b.scopeId! })
        : b.scope === 'project'
          ? this.repos.usage.spend({ projectId: b.scopeId! })
          : b.scope === 'daily'
            ? this.repos.usage.spend({ since: startOfDay() })
            : agentId
              ? this.repos.usage.spend({ agentId })
              : { costUsd: 0, cloudTokens: 0, localTokens: 0, unknownCost: 0 }
    const ratios = [
      b.limitUsd ? spend.costUsd / b.limitUsd : 0,
      b.limitTokens ? spend.cloudTokens / b.limitTokens : 0,
      b.localLimitTokens ? spend.localTokens / b.localLimitTokens : 0
    ]
    const ratio = Math.max(...ratios)
    return {
      budget: b,
      label: this.label(b),
      spentUsd: spend.costUsd,
      cloudTokens: spend.cloudTokens,
      localTokens: spend.localTokens,
      unknownCostCalls: spend.unknownCost,
      ratio,
      state: ratio >= 1 ? 'exceeded' : ratio >= b.warnRatio ? 'warning' : 'ok'
    }
  }

  list(): BudgetStatus[] {
    return this.repos.budgets.list().map((b) => this.status(b))
  }

  /**
   * Yaklaşan bir model çağrısı için geçerli bütçeler. Bulut çağrısında maliyet ve bulut token sınırı,
   * yerel çağrıda yalnızca yerel token sınırı denetlenir (yerel modellerin API maliyeti $0).
   */
  evaluate(ctx: BudgetContext, locality: 'local' | 'cloud'): Array<BudgetStatus & { relevantRatio: number; relevantState: 'ok' | 'warning' | 'exceeded'; detail: string }> {
    const out: Array<BudgetStatus & { relevantRatio: number; relevantState: 'ok' | 'warning' | 'exceeded'; detail: string }> = []
    for (const b of this.repos.budgets.list()) {
      if (!b.enabled) continue
      if (b.scope === 'session' && b.scopeId !== ctx.sessionId) continue
      if (b.scope === 'project' && b.scopeId !== ctx.projectId) continue
      const st = this.status(b, ctx.agentId)
      const parts: Array<{ ratio: number; text: string }> = []
      if (locality === 'cloud') {
        if (b.limitUsd) parts.push({ ratio: st.spentUsd / b.limitUsd, text: `$${st.spentUsd.toFixed(4)} / $${b.limitUsd.toFixed(2)}` })
        if (b.limitTokens) parts.push({ ratio: st.cloudTokens / b.limitTokens, text: `${st.cloudTokens} / ${b.limitTokens} bulut token` })
      } else if (b.localLimitTokens) {
        parts.push({ ratio: st.localTokens / b.localLimitTokens, text: `${st.localTokens} / ${b.localLimitTokens} yerel token` })
      }
      if (!parts.length) continue
      const worst = parts.reduce((a, x) => (x.ratio > a.ratio ? x : a))
      out.push({
        ...st,
        relevantRatio: worst.ratio,
        relevantState: worst.ratio >= 1 ? 'exceeded' : worst.ratio >= b.warnRatio ? 'warning' : 'ok',
        detail: worst.text + (st.unknownCostCalls ? ` (maliyeti bilinmeyen ${st.unknownCostCalls} çağrı hesaba katılamadı)` : '')
      })
    }
    return out
  }
}
