// Çalışma modu paneli (Aşama 10.6): kapsam (oturum/proje/genel) + modun ayrıntıları.
// Manual → sabit model; Intelligent → merkezi model, uzman ajanlar, yönlendirme; Free → ücretsiz katalog ve güvence durumu.
import { useEffect, useState } from 'react'
import { CheckCircle2, Cloud, Cpu, RefreshCw, ShieldCheck, XCircle } from 'lucide-react'
import { OPERATING_MODE_LABEL, type FreeCatalogEntry, type OperatingMode } from '@shared/mode-types'
import { selectActiveProject, selectActiveSession, useApp } from '../../stores/app'
import { useModes } from '../../stores/modes'
import { cn } from '../../lib/utils'
import { useLang, useT } from '../../lib/i18n'
import { Button } from '../ui/button'
import { Badge, Switch } from '../ui/primitives'

export function ModePanel({ onClose }: { onClose(): void }) {
  const view = useModes((s) => s.view)
  const mode = view?.mode ?? 'manual'
  return (
    <div className="max-h-[70vh] w-[720px] max-w-[88vw] space-y-4 overflow-y-auto pr-1 text-[12.5px]" data-testid="opmode-panel">
      <ScopeControls />
      {mode === 'manual' && <ManualInfo />}
      {mode === 'intelligent' && <IntelligentInfo onClose={onClose} />}
      {mode === 'free' && <FreePanel />}
    </div>
  )
}

function ScopeControls() {
  const t = useT()
  const session = useApp(selectActiveSession)
  const project = useApp(selectActiveProject)
  const view = useModes((s) => s.view)
  const setMode = useModes((s) => s.set)
  if (!view) return null
  const row = (label: string, value: OperatingMode | null, onPick: (m: OperatingMode | null) => void, allowInherit: boolean, testid: string) => (
    <div className="flex items-center gap-2" data-testid={testid}>
      <span className="w-28 shrink-0 text-muted">{label}</span>
      {allowInherit && (
        <button className={cn('rounded border px-2 py-0.5', value === null ? 'border-accent/40 bg-accent/10 text-accent' : 'border-border text-muted hover:bg-hover')} onClick={() => onPick(null)}>
          {t('shell.ModePanel.inherit')}
        </button>
      )}
      {(['manual', 'intelligent', 'free'] as const).map((m) => (
        <button key={m} data-testid={`${testid}-${m}`} className={cn('rounded border px-2 py-0.5', value === m ? 'border-accent/40 bg-accent/10 text-accent' : 'border-border text-muted hover:bg-hover')} onClick={() => onPick(m)}>
          {OPERATING_MODE_LABEL[m]}
        </button>
      ))}
    </div>
  )
  return (
    <section className="space-y-1.5 rounded-md border border-border bg-panel-2 p-3">
      <div className="mb-1 font-medium">{t('shell.ModePanel.scopeTitle')}</div>
      {row(t('shell.ModePanel.scopeGlobal'), view.global, (m) => m && void setMode('global', m, { sessionId: session?.id }), false, 'opmode-scope-global')}
      {project && row(t('shell.ModePanel.scopeProject'), view.project, (m) => void setMode('project', m, { id: project.id, sessionId: session?.id }), true, 'opmode-scope-project')}
      {session && row(t('shell.ModePanel.scopeSession'), view.session, (m) => void setMode('session', m, { id: session.id, sessionId: session.id }), true, 'opmode-scope-session')}
      <div className="pt-1 text-[11.5px] text-subtle">
        {t('shell.ModePanel.effective')} <b>{OPERATING_MODE_LABEL[view.mode]}</b> ({view.source === 'session' ? t('shell.ModePanel.srcSession') : view.source === 'project' ? t('shell.ModePanel.srcProject') : t('shell.ModePanel.srcGlobal')}). {t('shell.ModePanel.persisted')}
        {view.running && view.running !== view.mode && <> {t('shell.ModePanel.runningIn', { mode: OPERATING_MODE_LABEL[view.running] })}</>}
      </div>
    </section>
  )
}

function ManualInfo() {
  const t = useT()
  const session = useApp(selectActiveSession)
  return (
    <section className="space-y-1.5" data-testid="opmode-manual-info">
      <div className="font-medium">{t('shell.ModePanel.selectedModel')}</div>
      <div className="rounded-md border border-border p-2.5">
        {session?.providerId && session.modelId ? (
          <span className="font-mono text-[12px]">
            {session.providerId}/{session.modelId}
          </span>
        ) : (
          <span className="text-warning">{t('shell.ModePanel.noModel')}</span>
        )}
      </div>
      <ul className="list-disc space-y-0.5 pl-5 text-muted">
        <li>{t('shell.ModePanel.manual1')}</li>
        <li>{t('shell.ModePanel.manual2')}</li>
        <li>{t('shell.ModePanel.manual3')}</li>
        <li>{t('shell.ModePanel.manual4')}</li>
      </ul>
    </section>
  )
}

function IntelligentInfo({ onClose }: { onClose(): void }) {
  const t = useT()
  const settings = useApp((s) => s.settings)
  const openSettings = useApp((s) => s.openSettings)
  const openView = useApp((s) => s.openView)
  if (!settings) return null
  const o = settings.orchestrator
  const pins = Object.entries(settings.routing.pins)
  return (
    <section className="space-y-2" data-testid="opmode-intelligent-info">
      <div className="grid grid-cols-2 gap-2">
        <Info label={t('shell.ModePanel.infoOrchestrator')} value={o.enabled ? t('shell.ModePanel.on') : t('shell.ModePanel.off')} warn={!o.enabled} />
        <Info label={t('shell.ModePanel.infoCentralModel')} value={o.centralModel ? `${o.centralModel.providerId}/${o.centralModel.modelId}` : t('shell.ModePanel.sessionModel')} />
        <Info label={t('shell.ModePanel.infoRouting')} value={settings.routing.enabled ? t('shell.ModePanel.onPerTask') : t('shell.ModePanel.off')} warn={!settings.routing.enabled} />
        <Info label={t('shell.ModePanel.infoAutoRouting')} value={settings.router.mode === 'auto' ? t('shell.ModePanel.auto') : settings.router.mode === 'recommend' ? t('shell.ModePanel.recommendOnly') : t('shell.ModePanel.off')} />
        <Info label={t('shell.ModePanel.infoPins')} value={pins.length ? pins.map(([r, m]) => `${r}: ${m!.modelId}`).join(', ') : t('shell.ModePanel.none')} />
        <Info label={t('shell.ModePanel.infoQuality')} value={`${settings.routing.quality} / ${settings.routing.latency}`} />
      </div>
      <p className="text-muted">{t('shell.ModePanel.intelligentNote')}</p>
      <div className="flex flex-wrap gap-2">
        <Button
          size="sm"
          onClick={() => {
            onClose()
            openSettings('orchestrator')
          }}
        >
          {t('shell.ModePanel.btnCentral')}
        </Button>
        <Button
          size="sm"
          onClick={() => {
            onClose()
            openSettings('routing')
          }}
        >
          {t('shell.ModePanel.btnRouting')}
        </Button>
        <Button
          size="sm"
          variant="ghost"
          onClick={() => {
            onClose()
            openView('agents')
          }}
        >
          {t('shell.ModePanel.btnAgents')}
        </Button>
      </div>
    </section>
  )
}

function Info({ label, value, warn }: { label: string; value: string; warn?: boolean }) {
  return (
    <div className="rounded-md border border-border p-2">
      <div className="text-[11px] text-subtle">{label}</div>
      <div className={cn('truncate', warn && 'text-warning')} title={value}>
        {value}
      </div>
    </div>
  )
}

function FreePanel() {
  const t = useT()
  const lang = useLang((s) => s.lang)
  const view = useModes((s) => s.view)
  const catalog = useModes((s) => s.catalog)
  const loading = useModes((s) => s.catalogLoading)
  const loadCatalog = useModes((s) => s.loadCatalog)
  const setFree = useModes((s) => s.setFree)
  const usage = useModes((s) => s.usage)
  const loadUsage = useModes((s) => s.loadUsage)
  const [ack, setAck] = useState(false)
  const [showRejected, setShowRejected] = useState(false)
  useEffect(() => {
    void loadCatalog(true)
    void loadUsage()
  }, []) // eslint-disable-line react-hooks/exhaustive-deps
  const f = view?.settings.free
  const free = usage?.byMode.find((r) => r.mode === 'free')
  return (
    <section className="space-y-3" data-testid="opmode-free-panel">
      <div className="flex items-start gap-2 rounded-md border border-ok/30 bg-ok/5 p-2.5">
        <ShieldCheck className="mt-0.5 size-4 shrink-0 text-ok" />
        <div className="space-y-0.5">
          <div className="font-medium text-ok">{t('shell.ModePanel.guaranteeTitle')}</div>
          <div className="text-muted">
            {t('shell.ModePanel.guaranteeBody')}
          </div>
          <div className="text-[11.5px] text-subtle" data-testid="opmode-free-stats">
            {t('shell.ModePanel.statsCost')} ${(usage?.freeApiCostUsd ?? 0).toFixed(6)}
            {free?.unknownCostCalls ? ` ${t('shell.ModePanel.statsUnknown', { n: free.unknownCostCalls })}` : ''} · {t('shell.ModePanel.statsLocal')} {free?.localCalls ?? 0} · {t('shell.ModePanel.statsBlocked')} {usage?.blocked ?? 0}
            {usage?.violations ? ` · ${t('shell.ModePanel.statsViolation', { n: usage.violations })}` : ''}. {t('shell.ModePanel.statsNote')}
          </div>
        </div>
      </div>

      <div className="space-y-2 rounded-md border border-border p-2.5">
        <div className="flex items-center justify-between gap-3">
          <div>
            <div className="font-medium">{t('shell.ModePanel.cloudTitle')}</div>
            <div className="text-[11.5px] text-muted">{t('shell.ModePanel.cloudDesc')}</div>
          </div>
          <Switch
            checked={!!f?.allowCloud}
            onCheckedChange={(v) => {
              if (!v) void setFree({ allowCloud: false, cloudAck: false })
              else if (ack) void setFree({ allowCloud: true, cloudAck: true })
            }}
            disabled={!f?.allowCloud && !ack}
          />
        </div>
        {!f?.allowCloud && (
          <label className="flex cursor-pointer items-start gap-2 text-[11.5px]">
            <input type="checkbox" data-testid="opmode-free-cloud-ack" className="mt-0.5" checked={ack} onChange={(e) => setAck(e.target.checked)} />
            <span>{t('shell.ModePanel.cloudAck')}</span>
          </label>
        )}
        <div className="flex items-center justify-between gap-3">
          <div>
            <div className="font-medium">{t('shell.ModePanel.mcpTitle')}</div>
            <div className="text-[11.5px] text-muted">{t('shell.ModePanel.mcpDesc')}</div>
          </div>
          <Switch checked={!!f?.allowMcp} onCheckedChange={(v) => void setFree({ allowMcp: v })} />
        </div>
      </div>

      <div className="flex items-center justify-between">
        <div className="font-medium">{t('shell.ModePanel.catalogTitle')} {catalog && <span className="text-[11px] font-normal text-subtle">· {new Date(catalog.fetchedAt).toLocaleTimeString(lang === 'en' ? 'en-US' : 'tr-TR')}</span>}</div>
        <Button size="sm" variant="ghost" onClick={() => void loadCatalog(true)} disabled={loading}>
          <RefreshCw className={cn(loading && 'animate-spin')} /> {t('common.refresh')}
        </Button>
      </div>
      {catalog?.catalogError && <div className="text-warning">{t('shell.ModePanel.catalogError', { error: catalog.catalogError })}</div>}
      {catalog && (
        <>
          <Group title={t('shell.ModePanel.byTask')} testid="opmode-free-bytask">
            {catalog.byTask.map((bt) => (
              <div key={bt.task} className="flex items-start gap-2 py-0.5">
                {bt.choice ? <CheckCircle2 className="mt-0.5 size-3.5 shrink-0 text-ok" /> : <XCircle className="mt-0.5 size-3.5 shrink-0 text-warning" />}
                <span className="w-36 shrink-0 font-medium">{bt.task}</span>
                <span className="min-w-0 flex-1">
                  {bt.choice ?? <span className="text-warning">{t('shell.ModePanel.noFreeOption')}</span>}
                  <span className="block text-[11px] text-subtle">{bt.note}</span>
                </span>
              </div>
            ))}
          </Group>
          <Group title={t('shell.ModePanel.localModels', { n: catalog.local.length })} testid="opmode-free-local">
            {catalog.local.length ? catalog.local.map((e) => <EntryRow key={`${e.ref.providerId}/${e.ref.modelId}`} e={e} />) : <div className="text-muted">{t('shell.ModePanel.noLocal')}</div>}
          </Group>
          <Group title={t('shell.ModePanel.cloudModels', { n: catalog.cloud.length })} testid="opmode-free-cloud">
            {!catalog.allowCloud ? <div className="text-muted">{t('shell.ModePanel.closed')}</div> : catalog.cloud.length ? catalog.cloud.map((e) => <EntryRow key={e.ref.modelId} e={e} />) : <div className="text-muted">{t('shell.ModePanel.noCloud')}</div>}
          </Group>
          <Group title={t('shell.ModePanel.localMedia')} testid="opmode-free-media">
            {catalog.media.map((m) => (
              <div key={m.kind} className="flex items-start gap-2 py-0.5">
                {m.available ? <CheckCircle2 className="mt-0.5 size-3.5 shrink-0 text-ok" /> : <XCircle className="mt-0.5 size-3.5 shrink-0 text-subtle" />}
                <span className="w-36 shrink-0 font-medium">{m.label}</span>
                <span className="min-w-0 flex-1">
                  {m.engine} <span className="block text-[11px] text-subtle">{m.note}</span>
                </span>
              </div>
            ))}
          </Group>
          {catalog.rejected.length > 0 && (
            <div>
              <button className="text-[11.5px] text-accent hover:underline" onClick={() => setShowRejected(!showRejected)} data-testid="opmode-free-rejected-toggle">
                {showRejected ? t('shell.ModePanel.hide') : t('shell.ModePanel.show')}: {t('shell.ModePanel.rejectedLabel', { n: catalog.rejected.length })}
              </button>
              {showRejected && (
                <Group title={t('shell.ModePanel.rejectedTitle')} testid="opmode-free-rejected">
                  {catalog.rejected.map((e) => (
                    <EntryRow key={`${e.ref.providerId}/${e.ref.modelId}`} e={e} />
                  ))}
                </Group>
              )}
            </div>
          )}
        </>
      )}
    </section>
  )
}

function Group({ title, children, testid }: { title: string; children: React.ReactNode; testid: string }) {
  return (
    <div className="rounded-md border border-border" data-testid={testid}>
      <div className="border-b border-border bg-panel-2 px-2.5 py-1.5 text-[11.5px] font-medium">{title}</div>
      <div className="px-2.5 py-1.5">{children}</div>
    </div>
  )
}

function EntryRow({ e }: { e: FreeCatalogEntry }) {
  const t = useT()
  const ok = e.available && (e.verified || e.locality === 'local')
  return (
    <div className="flex items-start gap-2 py-0.5">
      {e.locality === 'local' ? <Cpu className="mt-0.5 size-3.5 shrink-0 text-muted" /> : <Cloud className="mt-0.5 size-3.5 shrink-0 text-muted" />}
      <span className="min-w-0 flex-1">
        <span className="font-mono text-[11.5px]">{e.ref.modelId}</span> <span className="text-subtle">· {e.providerName}</span>
        {e.goodFor.length > 0 && <span className="text-[11px] text-subtle"> · {e.goodFor.join(', ')}</span>}
        {e.reason && <span className={cn('block text-[11px]', ok ? 'text-subtle' : 'text-warning')}>{e.reason}</span>}
      </span>
      <Badge tone={ok ? 'ok' : 'warn'}>{ok ? (e.locality === 'local' ? t('shell.ModePanel.badgeLocal') : e.verified ? t('shell.ModePanel.badgeVerified') : t('shell.ModePanel.badgeCatalog')) : t('shell.ModePanel.badgeNotSuitable')}</Badge>
    </div>
  )
}
