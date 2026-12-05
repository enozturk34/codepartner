// Model yönlendirici ayarları (Aşama 9.5).
import { useApp } from '../../stores/app'
import { useT } from '../../lib/i18n'
import { Input, Switch } from '../ui/primitives'
import { Card, Row, Segmented, Title } from './parts'

export function RouterSection() {
  const t = useT()
  const r = useApp((s) => s.settings?.router)
  const update = useApp((s) => s.updateSettings)
  if (!r) return null
  return (
    <>
      <Title desc={t('set2.RouterSection.titleDesc')}>{t('set2.RouterSection.title')}</Title>
      <Card>
        <Row
          label={t('set2.RouterSection.mode')}
          desc={r.mode === 'manual' ? t('set2.RouterSection.modeManualDesc') : r.mode === 'recommend' ? t('set2.RouterSection.modeRecommendDesc') : t('set2.RouterSection.modeAutoDesc')}
        >
          <div data-testid="router-mode">
            <Segmented
              value={r.mode}
              options={[
                { value: 'manual', label: t('set2.RouterSection.manual') },
                { value: 'recommend', label: t('set2.RouterSection.recommend') },
                { value: 'auto', label: t('set2.RouterSection.auto') }
              ]}
              onChange={(v) => void update({ router: { mode: v } })}
            />
          </div>
        </Row>
        <Row label={t('set2.RouterSection.localOnly')} desc={t('set2.RouterSection.localOnlyDesc')}>
          <Switch checked={r.preferLocal} onCheckedChange={(v) => void update({ router: { preferLocal: v } })} />
        </Row>
        <Row label={t('set2.RouterSection.maxCost')} desc={t('set2.RouterSection.maxCostDesc')}>
          <Input
            defaultValue={r.maxCostPerTaskUsd ?? ''}
            placeholder={t('set2.RouterSection.unlimited')}
            className="h-8 w-28"
            onBlur={(e) => {
              const v = e.target.value.trim() ? Number(e.target.value.replace(',', '.')) : null
              if (v !== r.maxCostPerTaskUsd && (v === null || v > 0)) void update({ router: { maxCostPerTaskUsd: v } })
            }}
          />
        </Row>
      </Card>
      <p className="mt-3 text-[12px] text-muted">{t('set2.RouterSection.footer')}</p>
    </>
  )
}
