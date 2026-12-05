import { useEffect, useState } from 'react'
import { Globe, MonitorCog, OctagonX, ShieldAlert } from 'lucide-react'
import { useApp } from '../../stores/app'
import { useComputer } from '../../stores/computer'
import { useT } from '../../lib/i18n'
import { Button } from '../ui/button'
import { Badge, Dialog, Switch } from '../ui/primitives'
import { Card, Row, Segmented, Title } from './parts'

function EnableDialog({ open, onOpenChange, onConfirm }: { open: boolean; onOpenChange(v: boolean): void; onConfirm(): void }) {
  const t = useT()
  const [ack, setAck] = useState(false)
  return (
    <Dialog
      open={open}
      onOpenChange={(v) => {
        if (!v) setAck(false)
        onOpenChange(v)
      }}
      title={t('set1.Computer.enableTitle')}
      description={t('set1.Computer.enableDesc')}
      footer={
        <>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            {t('set1.Common.cancel')}
          </Button>
          <Button
            variant="primary"
            disabled={!ack}
            data-testid="computer-enable-confirm"
            onClick={() => {
              onConfirm()
              setAck(false)
              onOpenChange(false)
            }}
          >
            <MonitorCog /> {t('set1.Computer.enable')}
          </Button>
        </>
      }
    >
      <div className="space-y-2 text-[12.5px] text-muted">
        <ul className="list-disc space-y-1 pl-5">
          <li>{t('set1.Computer.point1')}</li>
          <li>{t('set1.Computer.point2')}</li>
          <li>{t('set1.Computer.point3')}</li>
          <li>{t('set1.Computer.point4')}</li>
          <li>{t('set1.Computer.point5')}</li>
          <li>
            {t('set1.Computer.point6a')} <kbd className="rounded border border-border px-1 font-mono">Ctrl+Shift+Q</kbd> {t('set1.Computer.point6b')}
          </li>
        </ul>
        <label className="flex cursor-pointer items-start gap-2 rounded-md border border-warning/30 bg-warning/5 p-2.5 text-fg">
          <input type="checkbox" checked={ack} onChange={(e) => setAck(e.target.checked)} className="mt-0.5" data-testid="computer-enable-ack" />
          <span>{t('set1.Computer.ack')}</span>
        </label>
      </div>
    </Dialog>
  )
}

export function ComputerSection() {
  const t = useT()
  const settings = useApp((s) => s.settings)
  const update = useApp((s) => s.updateSettings)
  const { status, refresh, setEnabled, closeBrowser, stop } = useComputer()
  const [dialog, setDialog] = useState(false)
  useEffect(() => {
    void refresh()
  }, []) // eslint-disable-line react-hooks/exhaustive-deps
  if (!settings) return null
  const cu = settings.computerUse
  return (
    <>
      <Title desc={t('set1.Computer.desc')}>Computer Use</Title>
      <Card>
        <Row label={t('set1.Computer.control')} desc={cu.enabled ? t('set1.Computer.controlOn') : t('set1.Computer.controlOff')}>
          <div className="flex items-center gap-2">
            {cu.enabled ? <Badge tone="warn">{t('set1.Computer.on')}</Badge> : <Badge>{t('set1.Computer.off')}</Badge>}
            <Switch
              checked={cu.enabled}
              onCheckedChange={(v) => (v ? setDialog(true) : void setEnabled(false))}
              disabled={status ? !status.platformSupported : false}
            />
          </div>
        </Row>
        <Row label={t('set1.Computer.browserAuto')} desc={t('set1.Computer.browserAutoDesc')}>
          <Switch checked={cu.browser} onCheckedChange={(v) => void update({ computerUse: { browser: v } })} />
        </Row>
        <Row label={t('set1.Computer.browser')} desc={t('set1.Computer.browserDesc')}>
          <Segmented
            value={cu.browserChannel}
            options={[
              { value: 'msedge', label: 'Microsoft Edge' },
              { value: 'chrome', label: 'Google Chrome' }
            ]}
            onChange={(v) => void update({ computerUse: { browserChannel: v } })}
          />
        </Row>
        <Row label={t('set1.Computer.desktopAuto')} desc={t('set1.Computer.desktopAutoDesc')}>
          <Switch checked={cu.desktop} onCheckedChange={(v) => void update({ computerUse: { desktop: v } })} />
        </Row>
        <Row label={t('set1.Computer.screenshots')} desc={t('set1.Computer.screenshotsDesc')}>
          <Segmented
            value={cu.cloudScreenshots}
            options={[
              { value: 'ask', label: t('set1.Computer.shotsAsk') },
              { value: 'allow', label: t('set1.Computer.shotsAllow') }
            ]}
            onChange={(v) => void update({ computerUse: { cloudScreenshots: v } })}
          />
        </Row>
        <Row
          label={t('set1.Computer.emergency')}
          desc={status?.stopShortcut ? t('set1.Computer.emergencyShortcut', { shortcut: status.stopShortcut }) : t('set1.Computer.emergencyNoShortcut')}
        >
          <Button size="sm" variant="danger" onClick={() => void stop()}>
            <OctagonX /> {t('set1.Computer.stopNow')}
          </Button>
        </Row>
        <Row label={t('set1.Computer.cpBrowser')} desc={status?.browserOpen ? t('set1.Computer.on') : t('set1.Computer.cpBrowserClosed')}>
          <Button size="sm" onClick={() => void closeBrowser()} disabled={!status?.browserOpen}>
            <Globe /> {t('set1.Computer.close')}
          </Button>
        </Row>
      </Card>
      {status && !status.platformSupported && (
        <div className="mt-3 flex items-center gap-2 text-[12px] text-warning">
          <ShieldAlert className="size-4" /> {t('set1.Computer.windowsOnly')}
        </div>
      )}
      <EnableDialog open={dialog} onOpenChange={setDialog} onConfirm={() => void setEnabled(true, true)} />
    </>
  )
}
