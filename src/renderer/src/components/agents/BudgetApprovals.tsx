// Bütçe aşıldığında bekleyen onaylar: devam (bu görev boyunca) veya durdur.
import { AlertTriangle } from 'lucide-react'
import { useAgents } from '../../stores/agents'
import { useT } from '../../lib/i18n'
import { Button } from '../ui/button'

export function BudgetApprovals({ sessionId }: { sessionId?: string }) {
  const tr = useT()
  const pending = useAgents((s) => s.pendingBudgets)
  const decide = useAgents((s) => s.decideBudget)
  const list = sessionId ? pending.filter((p) => p.sessionId === sessionId) : pending
  if (!list.length) return null
  return (
    <div className="space-y-1 border-b border-danger/30 bg-danger/10 px-4 py-2">
      {list.map((p) => (
        <div key={p.id} data-testid="budget-approval" className="flex items-center gap-2 text-[12.5px]">
          <AlertTriangle className="size-4 shrink-0 text-danger" />
          <span className="min-w-0 flex-1">
            <b>{p.agentName}</b>: {p.reason}
          </span>
          <Button data-testid="budget-continue" size="sm" variant="secondary" onClick={() => void decide(p.id, 'continue')} title={tr('agents.BudgetApprovals.continueTitle')}>
            {tr('agents.BudgetApprovals.continue')}
          </Button>
          <Button data-testid="budget-stop" size="sm" variant="danger" onClick={() => void decide(p.id, 'stop')}>
            {tr('agents.BudgetApprovals.stop')}
          </Button>
        </div>
      ))}
    </div>
  )
}
