// 1.0.8 — Ayarlar → Güncellemeler: sürümü denetle, indir (ilerlemeyle), yeniden başlat ve kur.
import { useEffect } from 'react'
import { CheckCircle2, Download, Loader2, RefreshCw, RotateCcw } from 'lucide-react'
import { useApp } from '../../stores/app'
import { useUpdate } from '../../stores/update'
import { relativeTime } from '../../lib/utils'
import { useLang, useT } from '../../lib/i18n'
import { Button } from '../ui/button'
import { Switch } from '../ui/primitives'
import { Card, Row, Title } from './parts'
import { PatchNotes } from './AboutSections'

const mb = (n: number, locale: string): string => `${(n / 1024 / 1024).toLocaleString(locale, { maximumFractionDigits: 1 })} MB`

export function UpdateSection() {
  const t = useT()
  const locale = useLang((s) => (s.lang === 'en' ? 'en-US' : 'tr-TR'))
  const st = useUpdate((s) => s.state)
  const { load, check, download, install } = useUpdate()
  const settings = useApp((s) => s.settings)
  const updateSettings = useApp((s) => s.updateSettings)
  useEffect(() => {
    void load()
  }, [load])
  if (!st || !settings) return null
  const busy = st.phase === 'checking' || st.phase === 'downloading'
  return (
    <div data-testid="update-section" data-phase={st.phase}>
      <Title desc={t('set2.UpdateSection.titleDesc')}>{t('set2.UpdateSection.title')}</Title>
      <Card>
        <Row label={t('set2.UpdateSection.installed')} desc={st.checkedAt ? t('set2.UpdateSection.lastCheck', { time: relativeTime(st.checkedAt) }) : undefined}>
          <span data-testid="update-current" className="font-mono text-[13px]">
            {st.current}
          </span>
        </Row>
        <Row
          label={t('set2.UpdateSection.status')}
          desc={
            st.phase === 'disabled'
              ? st.disabledReason
              : st.phase === 'error'
                ? st.error
                : st.phase === 'downloading' && st.progress
                  ? t('set2.UpdateSection.progress', { done: mb(st.progress.transferred, locale), total: mb(st.progress.total, locale), speed: mb(st.progress.bytesPerSecond, locale) })
                  : undefined
          }
        >
          <span data-testid="update-status" className="text-[13px]">
            {st.phase === 'disabled' && <span className="text-subtle">{t('set2.UpdateSection.off')}</span>}
            {st.phase === 'idle' && <span className="text-subtle">{t('set2.UpdateSection.notChecked')}</span>}
            {st.phase === 'checking' && (
              <span className="text-muted">
                <Loader2 className="mr-1 inline size-3.5 animate-spin" />
                {t('set2.UpdateSection.checking')}
              </span>
            )}
            {st.phase === 'not-available' && (
              <span className="text-success">
                <CheckCircle2 className="mr-1 inline size-3.5" />
                {t('set2.UpdateSection.upToDate')}
              </span>
            )}
            {st.phase === 'available' && <span className="font-medium text-accent">{t('set2.UpdateSection.ready', { version: st.latest ?? '' })}</span>}
            {st.phase === 'downloading' && <span className="text-accent">{t('set2.UpdateSection.downloading', { percent: st.progress?.percent ?? 0 })}</span>}
            {st.phase === 'downloaded' && <span className="font-medium text-success">{t('set2.UpdateSection.downloadedReady', { version: st.latest ?? '' })}</span>}
            {st.phase === 'error' && <span className="text-danger">{t('set2.UpdateSection.error')}</span>}
          </span>
        </Row>
        {st.phase === 'downloading' && (
          <div className="pb-3">
            <div className="h-1.5 overflow-hidden rounded-full bg-elevated">
              <div data-testid="update-progress" className="h-full rounded-full bg-accent transition-[width] duration-300" style={{ width: `${st.progress?.percent ?? 0}%` }} />
            </div>
          </div>
        )}
        <div className="flex flex-wrap items-center gap-2 py-3">
          <Button data-testid="update-check" size="sm" variant={st.phase === 'available' || st.phase === 'downloaded' ? 'ghost' : 'primary'} disabled={st.phase === 'disabled' || busy || st.phase === 'downloaded'} onClick={() => void check()}>
            <RefreshCw className={busy && st.phase === 'checking' ? 'animate-spin' : undefined} /> {t('set2.UpdateSection.checkBtn')}
          </Button>
          {(st.phase === 'available' || (st.phase === 'error' && st.latest && st.latest !== st.current)) && (
            <Button data-testid="update-download" size="sm" variant="primary" onClick={() => void download()}>
              <Download /> {t('set2.UpdateSection.downloadBtn', { version: st.latest ?? '' })}
            </Button>
          )}
          {st.phase === 'downloaded' && (
            <Button data-testid="update-install" size="sm" variant="primary" onClick={() => void install()}>
              <RotateCcw /> {t('set2.UpdateSection.installBtn')}
            </Button>
          )}
        </div>
        {st.phase === 'downloaded' && <p className="pb-3 text-[12px] text-muted">{t('set2.UpdateSection.installNote')}</p>}
        <Row label={t('set2.UpdateSection.autoCheck')} desc={t('set2.UpdateSection.autoCheckDesc')}>
          <span data-testid="update-autocheck">
            <Switch checked={settings.update.autoCheck} onCheckedChange={(v) => void updateSettings({ update: { autoCheck: v } })} />
          </span>
        </Row>
      </Card>
      {st.notes && (st.phase === 'available' || st.phase === 'downloading' || st.phase === 'downloaded') && (
        <div className="mt-4">
          <h3 className="mb-2 text-[13px] font-medium">{t('set2.UpdateSection.whatsNew', { version: st.latest ?? '' })}</h3>
          <pre data-testid="update-notes" className="max-h-80 overflow-auto whitespace-pre-wrap rounded-lg border border-border bg-panel p-3 font-sans text-[12.5px] leading-relaxed text-muted">
            {st.notes}
          </pre>
        </div>
      )}
      <PatchNotes />
    </div>
  )
}
