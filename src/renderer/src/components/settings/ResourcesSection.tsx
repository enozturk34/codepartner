// Kaynak yönetimi ayarları (Aşama 10.7). Sınırlar main tarafında şemayla da korunur.
import { ArrowDown, ArrowUp } from 'lucide-react'
import type { ResourceSettings, WorkloadPriority } from '@shared/types'
import { RESOURCE_LIMITS } from '@shared/types'
import { useT } from '../../lib/i18n'
import { useApp } from '../../stores/app'
import { Button } from '../ui/button'
import { Input, Switch } from '../ui/primitives'
import { Card, Row, Title } from './parts'

type NumKey = keyof typeof RESOURCE_LIMITS

function NumberField({ k, value, suffix, onChange }: { k: NumKey; value: number; suffix?: string; onChange(v: number): void }) {
  const [min, max] = RESOURCE_LIMITS[k]
  return (
    <span className="flex items-center gap-1.5">
      <Input
        type="number"
        data-testid={`res-set-${k}`}
        className="w-20 text-right"
        min={min}
        max={max}
        defaultValue={value}
        key={value}
        onBlur={(e) => {
          const n = Math.round(Number(e.target.value))
          if (Number.isFinite(n)) onChange(Math.min(max, Math.max(min, n)))
        }}
      />
      {suffix && <span className="text-[12px] text-muted">{suffix}</span>}
    </span>
  )
}

export function ResourcesSection() {
  const t = useT()
  const s = useApp((x) => x.settings?.resources)
  const update = useApp((x) => x.updateSettings)
  if (!s) return null
  const priorityLabel: Record<WorkloadPriority, string> = {
    interactive: t('set2.ResourcesSection.prio.interactive'),
    orchestrator: t('set2.ResourcesSection.prio.orchestrator'),
    coding: t('set2.ResourcesSection.prio.coding'),
    media: t('set2.ResourcesSection.prio.media'),
    background: t('set2.ResourcesSection.prio.background')
  }
  const set = (patch: Partial<ResourceSettings>): void => void update({ resources: patch })
  const move = (i: number, d: -1 | 1): void => {
    const p = [...s.priorities]
    const j = i + d
    if (j < 0 || j >= p.length) return
    ;[p[i], p[j]] = [p[j]!, p[i]!]
    set({ priorities: p as WorkloadPriority[] })
  }
  return (
    <>
      <Title desc={t('set2.ResourcesSection.titleDesc')}>{t('set2.ResourcesSection.title')}</Title>
      <Card>
        <Row label={t('set2.ResourcesSection.vram')} desc={t('set2.ResourcesSection.vramDesc', { min: RESOURCE_LIMITS.maxGpuPercent[0], max: RESOURCE_LIMITS.maxGpuPercent[1] })}>
          <NumberField k="maxGpuPercent" value={s.maxGpuPercent} suffix="%" onChange={(v) => set({ maxGpuPercent: v })} />
        </Row>
        <Row label={t('set2.ResourcesSection.ram')} desc={t('set2.ResourcesSection.ramDesc')}>
          <NumberField k="maxRamPercent" value={s.maxRamPercent} suffix="%" onChange={(v) => set({ maxRamPercent: v })} />
        </Row>
        <Row label={t('set2.ResourcesSection.concurrentModels')} desc={t('set2.ResourcesSection.concurrentModelsDesc')}>
          <NumberField k="maxConcurrentModels" value={s.maxConcurrentModels} onChange={(v) => set({ maxConcurrentModels: v })} />
        </Row>
        <Row label={t('set2.ResourcesSection.concurrentMedia')} desc={t('set2.ResourcesSection.concurrentMediaDesc')}>
          <NumberField k="maxConcurrentMedia" value={s.maxConcurrentMedia} onChange={(v) => set({ maxConcurrentMedia: v })} />
        </Row>
        <Row label={t('set2.ResourcesSection.ollamaParallel')} desc={t('set2.ResourcesSection.ollamaParallelDesc')}>
          <NumberField k="ollamaParallel" value={s.ollamaParallel} onChange={(v) => set({ ollamaParallel: v })} />
        </Row>
        <Row label={t('set2.ResourcesSection.keepAlive')} desc={t('set2.ResourcesSection.keepAliveDesc')}>
          <NumberField k="keepAliveMin" value={s.keepAliveMin} suffix={t('set2.ResourcesSection.minShort')} onChange={(v) => set({ keepAliveMin: v })} />
        </Row>
        <Row label={t('set2.ResourcesSection.autoUnload')} desc={t('set2.ResourcesSection.autoUnloadDesc')}>
          <Switch checked={s.autoUnload} onCheckedChange={(v) => set({ autoUnload: v })} />
        </Row>
        <Row label={t('set2.ResourcesSection.autoQueue')} desc={t('set2.ResourcesSection.autoQueueDesc')}>
          <Switch checked={s.autoQueue} onCheckedChange={(v) => set({ autoQueue: v })} />
        </Row>
      </Card>
      <h3 className="mb-2 mt-6 text-[13px] font-semibold">{t('set2.ResourcesSection.priorities')}</h3>
      <Card>
        {s.priorities.map((p, i) => (
          <Row key={p} label={`${i + 1}. ${priorityLabel[p]}`}>
            <span className="flex gap-1">
              <Button size="sm" variant="ghost" disabled={i === 0} data-testid={`res-prio-up-${p}`} onClick={() => move(i, -1)} title={t('set2.ResourcesSection.up')}>
                <ArrowUp />
              </Button>
              <Button size="sm" variant="ghost" disabled={i === s.priorities.length - 1} onClick={() => move(i, 1)} title={t('set2.ResourcesSection.down')}>
                <ArrowDown />
              </Button>
            </span>
          </Row>
        ))}
      </Card>
      {s.pinned.length > 0 && <p className="mt-3 text-[12px] text-muted">{t('set2.ResourcesSection.pinned', { list: s.pinned.map((k) => k.replace(/^ollama:/, '')).join(', ') })}</p>}
    </>
  )
}
