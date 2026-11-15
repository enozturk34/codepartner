// Çalışma modu paneli (Aşama 10.6): kapsam (oturum/proje/genel) + modun ayrıntıları.
// Manual → sabit model; Intelligent → merkezi model, uzman ajanlar, yönlendirme; Free → ücretsiz katalog ve güvence durumu.
import { useEffect, useState } from 'react'
import { CheckCircle2, Cloud, Cpu, RefreshCw, ShieldCheck, XCircle } from 'lucide-react'
import { OPERATING_MODE_LABEL, type FreeCatalogEntry, type OperatingMode } from '@shared/mode-types'
import { selectActiveProject, selectActiveSession, useApp } from '../../stores/app'
import { useModes } from '../../stores/modes'
import { cn } from '../../lib/utils'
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
          Devral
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
      <div className="mb-1 font-medium">Kapsam (öncelik: oturum → proje → genel)</div>
      {row('Genel varsayılan', view.global, (m) => m && void setMode('global', m, { sessionId: session?.id }), false, 'opmode-scope-global')}
      {project && row('Bu proje', view.project, (m) => void setMode('project', m, { id: project.id, sessionId: session?.id }), true, 'opmode-scope-project')}
      {session && row('Bu oturum', view.session, (m) => void setMode('session', m, { id: session.id, sessionId: session.id }), true, 'opmode-scope-session')}
      <div className="pt-1 text-[11.5px] text-subtle">
        Etkin: <b>{OPERATING_MODE_LABEL[view.mode]}</b> ({view.source === 'session' ? 'oturum tercihi' : view.source === 'project' ? 'proje tercihi' : 'genel varsayılan'}). Tercihler yeniden açılışta korunur.
        {view.running && view.running !== view.mode && <> Çalışan görev {OPERATING_MODE_LABEL[view.running]} modunda sürüyor.</>}
      </div>
    </section>
  )
}

function ManualInfo() {
  const session = useApp(selectActiveSession)
  return (
    <section className="space-y-1.5" data-testid="opmode-manual-info">
      <div className="font-medium">Seçili model</div>
      <div className="rounded-md border border-border p-2.5">
        {session?.providerId && session.modelId ? (
          <span className="font-mono text-[12px]">
            {session.providerId}/{session.modelId}
          </span>
        ) : (
          <span className="text-warning">Model seçilmedi — sağ üstteki model seçiciden seçin.</span>
        )}
      </div>
      <ul className="list-disc space-y-0.5 pl-5 text-muted">
        <li>Merkezi analiz, planlama ve tüm alt ajan çağrıları bu modelle yapılır; Claude Agent arka ucu ve görev başına yönlendirme kullanılmaz.</li>
        <li>Otomatik model değişimi ve sağlayıcı yedeği yoktur. Model yalnızca siz değiştirdiğinizde değişir.</li>
        <li>Talep modelin desteklemediği bir yetenek (ör. görsel girdi, kapalı medya motoru) gerektirirse görev başında bilgilendirilirsiniz; görev başka modele devredilmez.</li>
        <li>Dosya, terminal, Git ve bilgisayar kontrolü araçları izin motoruyla aynen çalışır.</li>
      </ul>
    </section>
  )
}

function IntelligentInfo({ onClose }: { onClose(): void }) {
  const settings = useApp((s) => s.settings)
  const openSettings = useApp((s) => s.openSettings)
  const openView = useApp((s) => s.openView)
  if (!settings) return null
  const o = settings.orchestrator
  const pins = Object.entries(settings.routing.pins)
  return (
    <section className="space-y-2" data-testid="opmode-intelligent-info">
      <div className="grid grid-cols-2 gap-2">
        <Info label="Merkezi Orchestrator" value={o.enabled ? 'Açık' : 'Kapalı'} warn={!o.enabled} />
        <Info label="Merkezi model" value={o.centralModel ? `${o.centralModel.providerId}/${o.centralModel.modelId}` : 'Oturum modeli'} />
        <Info label="Uzman model seçimi" value={settings.routing.enabled ? 'Açık (görev başına)' : 'Kapalı'} warn={!settings.routing.enabled} />
        <Info label="Otomatik yönlendirme" value={settings.router.mode === 'auto' ? 'Otomatik' : settings.router.mode === 'recommend' ? 'Yalnızca öneri' : 'Kapalı'} />
        <Info label="Sabitlenen uzman ajanlar" value={pins.length ? pins.map(([r, m]) => `${r}: ${m!.modelId}`).join(', ') : 'Yok'} />
        <Info label="Kalite / gecikme" value={`${settings.routing.quality} / ${settings.routing.latency}`} />
      </div>
      <p className="text-muted">Seçimler Model Yetenek Kaydı'ndaki gerçek yetenek ve güncel fiyatlara dayanır; her kararın gerekçesi ve gerçek maliyeti Ajan Yönetim Merkezi'nde görev kartında görünür. Buluta onaysız geçilmez.</p>
      <div className="flex flex-wrap gap-2">
        <Button
          size="sm"
          onClick={() => {
            onClose()
            openSettings('orchestrator')
          }}
        >
          Merkezi model ayarları
        </Button>
        <Button
          size="sm"
          onClick={() => {
            onClose()
            openSettings('routing')
          }}
        >
          Uzman model seçimi ve sabitleme
        </Button>
        <Button
          size="sm"
          variant="ghost"
          onClick={() => {
            onClose()
            openView('agents')
          }}
        >
          Gerekçeler ve maliyet (Ajan Merkezi)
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
          <div className="font-medium text-ok">Sıfır API maliyeti güvencesi (backend)</div>
          <div className="text-muted">
            Her model ve medya çağrısından önce main süreçte sağlayıcı, model, güncel fiyat (tüm uç noktalar) ve adres denetlenir; retry ve yedekte de tekrarlanır. Fiyatı bilinmeyen veya $0 olmayan çağrı başlatılmaz, ücretli yedeğe geçilmez. Claude aboneliği ücretsiz sayılmaz.
          </div>
          <div className="text-[11.5px] text-subtle" data-testid="opmode-free-stats">
            Free Mode API maliyeti: ${(usage?.freeApiCostUsd ?? 0).toFixed(6)}
            {free?.unknownCostCalls ? ` (+${free.unknownCostCalls} maliyeti bilinmeyen çağrı)` : ''} · yerel çağrı: {free?.localCalls ?? 0} · engellenen ücretli çağrı: {usage?.blocked ?? 0}
            {usage?.violations ? ` · İHLAL: ${usage.violations}` : ''}. Yerel elektrik/donanım gideri API maliyetine dahil değildir.
          </div>
        </div>
      </div>

      <div className="space-y-2 rounded-md border border-border p-2.5">
        <div className="flex items-center justify-between gap-3">
          <div>
            <div className="font-medium">Doğrulanmış ücretsiz bulut modelleri (OpenRouter)</div>
            <div className="text-[11.5px] text-muted">Önce yerel modeller denenir. Bulut modelinde görev verileri OpenRouter ve modelin sağlayıcısına gider; ücretsiz modellerin sağlayıcıları verileri eğitim için kullanabilir.</div>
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
            <span>Görev verilerinin OpenRouter'a gönderileceğini anlıyorum (yalnızca fiyatı $0 doğrulanmış modeller).</span>
          </label>
        )}
        <div className="flex items-center justify-between gap-3">
          <div>
            <div className="font-medium">MCP araçları</div>
            <div className="text-[11.5px] text-muted">Harici MCP sunucularının maliyeti doğrulanamaz; Free Mode'da varsayılan kapalı.</div>
          </div>
          <Switch checked={!!f?.allowMcp} onCheckedChange={(v) => void setFree({ allowMcp: v })} />
        </div>
      </div>

      <div className="flex items-center justify-between">
        <div className="font-medium">Ücretsiz katalog {catalog && <span className="text-[11px] font-normal text-subtle">· {new Date(catalog.fetchedAt).toLocaleTimeString('tr-TR')}</span>}</div>
        <Button size="sm" variant="ghost" onClick={() => void loadCatalog(true)} disabled={loading}>
          <RefreshCw className={cn(loading && 'animate-spin')} /> Yenile
        </Button>
      </div>
      {catalog?.catalogError && <div className="text-warning">OpenRouter kataloğu alınamadı: {catalog.catalogError}</div>}
      {catalog && (
        <>
          <Group title="Görev türüne göre ücretsiz seçenek" testid="opmode-free-bytask">
            {catalog.byTask.map((t) => (
              <div key={t.task} className="flex items-start gap-2 py-0.5">
                {t.choice ? <CheckCircle2 className="mt-0.5 size-3.5 shrink-0 text-ok" /> : <XCircle className="mt-0.5 size-3.5 shrink-0 text-warning" />}
                <span className="w-36 shrink-0 font-medium">{t.task}</span>
                <span className="min-w-0 flex-1">
                  {t.choice ?? <span className="text-warning">Uygun ücretsiz seçenek yok</span>}
                  <span className="block text-[11px] text-subtle">{t.note}</span>
                </span>
              </div>
            ))}
          </Group>
          <Group title={`Yerel modeller (${catalog.local.length})`} testid="opmode-free-local">
            {catalog.local.length ? catalog.local.map((e) => <EntryRow key={`${e.ref.providerId}/${e.ref.modelId}`} e={e} />) : <div className="text-muted">Yerel model bulunamadı (Ollama/LM Studio çalışmıyor olabilir).</div>}
          </Group>
          <Group title={`Doğrulanmış ücretsiz bulut modelleri (${catalog.cloud.length})`} testid="opmode-free-cloud">
            {!catalog.allowCloud ? <div className="text-muted">Kapalı.</div> : catalog.cloud.length ? catalog.cloud.map((e) => <EntryRow key={e.ref.modelId} e={e} />) : <div className="text-muted">Doğrulanmış ücretsiz bulut modeli yok.</div>}
          </Group>
          <Group title="Yerel medya" testid="opmode-free-media">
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
                {showRejected ? 'Gizle' : 'Göster'}: "ücretsiz" görünen ama reddedilen modeller ({catalog.rejected.length})
              </button>
              {showRejected && (
                <Group title="Reddedilenler (gerekçeli)" testid="opmode-free-rejected">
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
  const ok = e.available && (e.verified || e.locality === 'local')
  return (
    <div className="flex items-start gap-2 py-0.5">
      {e.locality === 'local' ? <Cpu className="mt-0.5 size-3.5 shrink-0 text-muted" /> : <Cloud className="mt-0.5 size-3.5 shrink-0 text-muted" />}
      <span className="min-w-0 flex-1">
        <span className="font-mono text-[11.5px]">{e.ref.modelId}</span> <span className="text-subtle">· {e.providerName}</span>
        {e.goodFor.length > 0 && <span className="text-[11px] text-subtle"> · {e.goodFor.join(', ')}</span>}
        {e.reason && <span className={cn('block text-[11px]', ok ? 'text-subtle' : 'text-warning')}>{e.reason}</span>}
      </span>
      <Badge tone={ok ? 'ok' : 'warn'}>{ok ? (e.locality === 'local' ? '$0 yerel' : e.verified ? '$0 doğrulandı' : '$0 katalog') : 'Uygun değil'}</Badge>
    </div>
  )
}
