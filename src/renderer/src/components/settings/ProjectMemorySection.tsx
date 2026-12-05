// Ayarlar → Proje hafızası: güncelleme modu (otomatik / akıllı otomatik / manuel onay / salt okunur) ve kancalar.
import { useState } from 'react'
import { Brain } from 'lucide-react'
import type { ProjectMemoryMode } from '@shared/types'
import { DEFAULT_PM_MODE, PM_MODE_INFO } from '@shared/project-memory-view'
import { useApp } from '../../stores/app'
import { cn } from '../../lib/utils'
import { useT } from '../../lib/i18n'
import { Button } from '../ui/button'
import { Badge, ConfirmDialog, Switch } from '../ui/primitives'
import { Card, Row, Segmented, Title } from './parts'

export function ProjectMemorySection() {
  const t = useT()
  const pm = useApp((s) => s.settings?.projectMemory)
  const update = useApp((s) => s.updateSettings)
  const openView = useApp((s) => s.openView)
  const hasProject = useApp((s) => !!s.activeProjectId)
  const [confirmAuto, setConfirmAuto] = useState(false)
  if (!pm) return null
  const set = (patch: Partial<typeof pm>): void => void update({ projectMemory: patch })
  const pickMode = (mode: ProjectMemoryMode): void => {
    if (mode === pm.mode) return
    // Otomatik mod daha az denetim demektir: açık onay istenir
    if (mode === 'auto') setConfirmAuto(true)
    else set({ mode })
  }
  return (
    <>
      <Title desc={t('set2.ProjectMemorySection.titleDesc')}>{t('set2.ProjectMemorySection.title')}</Title>
      <Card>
        <Row label={t('set2.ProjectMemorySection.title')} desc={t('set2.ProjectMemorySection.enabledDesc')}>
          <Switch checked={pm.enabled} onCheckedChange={(v) => set({ enabled: v })} />
        </Row>
      </Card>

      <h3 className="mb-2 mt-6 text-[13px] font-semibold">{t('set2.ProjectMemorySection.updateMode')}</h3>
      <div className="flex flex-col gap-2" data-testid="pm-mode-options" role="radiogroup" aria-label={t('set2.ProjectMemorySection.updateMode')}>
        {PM_MODE_INFO.map((m) => (
          <button
            key={m.value}
            role="radio"
            aria-checked={pm.mode === m.value}
            data-testid={`pm-mode-${m.value}`}
            disabled={!pm.enabled}
            onClick={() => pickMode(m.value)}
            className={cn(
              'flex items-start gap-3 rounded-lg border px-4 py-3 text-left disabled:opacity-50',
              pm.mode === m.value ? 'border-accent/60 bg-accent/10' : 'border-border bg-panel hover:bg-hover'
            )}
          >
            <span className={cn('mt-1 size-3 shrink-0 rounded-full border', pm.mode === m.value ? 'border-accent bg-accent' : 'border-border-strong')} />
            <span className="min-w-0">
              <span className="flex items-center gap-2 text-[13px] font-medium">
                {t(`set2.ProjectMemorySection.mode.${m.value}.label`)}
                {m.value === DEFAULT_PM_MODE && <Badge tone="accent">{t('set2.ProjectMemorySection.default')}</Badge>}
              </span>
              <span className="mt-0.5 block text-[12px] text-muted">{t(`set2.ProjectMemorySection.mode.${m.value}.desc`)}</span>
            </span>
          </button>
        ))}
      </div>
      <p className="mt-2 text-[12px] text-subtle">{t('set2.ProjectMemorySection.criticalNote')}</p>

      <h3 className="mb-2 mt-6 text-[13px] font-semibold">{t('set2.ProjectMemorySection.autoOps')}</h3>
      <Card>
        <Row label={t('set2.ProjectMemorySection.autoUpdate')} desc={t('set2.ProjectMemorySection.autoUpdateDesc')}>
          <Switch checked={pm.autoUpdate} disabled={!pm.enabled} onCheckedChange={(v) => set({ autoUpdate: v })} />
        </Row>
        <Row label={t('set2.ProjectMemorySection.scaffold')} desc={t('set2.ProjectMemorySection.scaffoldDesc')}>
          <Switch checked={pm.scaffoldNewProjects} disabled={!pm.enabled} onCheckedChange={(v) => set({ scaffoldNewProjects: v })} />
        </Row>
        <Row label={t('set2.ProjectMemorySection.handoff')} desc={t('set2.ProjectMemorySection.handoffDesc')}>
          <Segmented
            value={pm.handoffRatio}
            options={[
              { value: 0, label: t('set2.ProjectMemorySection.off') },
              { value: 0.7, label: '%70' },
              { value: 0.85, label: '%85' },
              { value: 0.95, label: '%95' }
            ]}
            onChange={(v) => set({ handoffRatio: v })}
          />
        </Row>
      </Card>

      <div className="mt-6">
        <Button disabled={!hasProject} onClick={() => openView('memory')} title={hasProject ? undefined : t('set2.ProjectMemorySection.openProjectFirst')}>
          <Brain /> {t('set2.ProjectMemorySection.openPanel')}
        </Button>
      </div>

      <ConfirmDialog
        open={confirmAuto}
        onOpenChange={setConfirmAuto}
        title={t('set2.ProjectMemorySection.confirmTitle')}
        description={t('set2.ProjectMemorySection.confirmDesc')}
        confirmLabel={t('set2.ProjectMemorySection.confirmLabel')}
        onConfirm={() => set({ mode: 'auto' })}
      />
    </>
  )
}
