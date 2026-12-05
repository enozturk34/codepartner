// Model yönlendirici önerisi (Aşama 9.5): Recommend/Auto modunda, yazılan göreve göre önerilen modeli gösterir.
// "Uygula" mevcut model seçim akışını kullanır; buluta geçişte veri paylaşımı onay diyaloğu açılır.
import { useEffect, useState } from 'react'
import { Route } from 'lucide-react'
import type { RouteDecision } from '@shared/types'
import { call } from '../../lib/api'
import { useApp } from '../../stores/app'
import { useT } from '../../lib/i18n'
import { formatCost } from '../../stores/models'
import { Button } from '../ui/button'

export function RouterHint({ sessionId, text, streaming }: { sessionId: string; text: string; streaming: boolean }) {
  const tr = useT()
  const mode = useApp((s) => s.settings?.router.mode ?? 'manual')
  const requestModel = useApp((s) => s.requestModel)
  const session = useApp((s) => s.sessions.find((x) => x.id === sessionId))
  const [d, setD] = useState<RouteDecision | null>(null)
  useEffect(() => {
    if (mode === 'manual' || streaming || text.trim().length < 8) return setD(null)
    const t = setTimeout(() => {
      void call('router:recommend', { sessionId, task: text })
        .then(setD)
        .catch(() => setD(null))
    }, 600)
    return () => clearTimeout(t)
  }, [mode, sessionId, text, streaming])
  const rec = d?.recommended
  if (!rec || (session?.providerId === rec.providerId && session?.modelId === rec.modelId)) return null
  const top = d.scores.find((s) => s.ref.providerId === rec.providerId && s.ref.modelId === rec.modelId)
  return (
    <div data-testid="router-hint" className="mb-1.5 flex items-center gap-2 rounded-lg border border-accent/30 bg-accent/5 px-3 py-1.5 text-[12px]">
      <Route className="size-3.5 shrink-0 text-accent" />
      <span className="min-w-0 flex-1 truncate" title={[d.reason, ...(top?.reasons ?? [])].join(' · ')}>
        {tr('chat2.RouterHint.recommended')}
        <b>{rec.modelId}</b>
        {top?.estimatedCostUsd !== null && top?.estimatedCostUsd !== undefined ? tr('chat2.RouterHint.estimated', { cost: formatCost(top.estimatedCostUsd) }) : ''} · {top?.reasons.slice(0, 2).join(' · ')}
        {d.requiresConsent ? tr('chat2.RouterHint.needsConsent') : mode === 'auto' ? tr('chat2.RouterHint.autoApply') : ''}
      </span>
      <Button data-testid="router-apply" size="sm" variant="secondary" onClick={() => requestModel({ providerId: rec.providerId, modelId: rec.modelId })}>
        {tr('chat2.RouterHint.apply')}
      </Button>
    </div>
  )
}
