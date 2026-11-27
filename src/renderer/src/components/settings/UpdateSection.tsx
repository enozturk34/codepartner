// 1.0.8 — Ayarlar → Güncellemeler: sürümü denetle, indir (ilerlemeyle), yeniden başlat ve kur.
import { useEffect } from 'react'
import { CheckCircle2, Download, Loader2, RefreshCw, RotateCcw } from 'lucide-react'
import { useApp } from '../../stores/app'
import { useUpdate } from '../../stores/update'
import { relativeTime } from '../../lib/utils'
import { Button } from '../ui/button'
import { Switch } from '../ui/primitives'
import { Card, Row, Title } from './parts'

const mb = (n: number): string => `${(n / 1024 / 1024).toLocaleString('tr-TR', { maximumFractionDigits: 1 })} MB`

export function UpdateSection() {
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
      <Title desc="Yeni sürümler GitHub'daki yayın deposundan denetlenir. İndirme ve kurulum yalnızca siz isteyince yapılır; ayarlarınız, sohbetleriniz ve anahtarlarınız korunur.">Güncellemeler</Title>
      <Card>
        <Row label="Kurulu sürüm" desc={st.checkedAt ? `Son denetim: ${relativeTime(st.checkedAt)}` : undefined}>
          <span data-testid="update-current" className="font-mono text-[13px]">
            {st.current}
          </span>
        </Row>
        <Row
          label="Durum"
          desc={
            st.phase === 'disabled'
              ? st.disabledReason
              : st.phase === 'error'
                ? st.error
                : st.phase === 'downloading' && st.progress
                  ? `${mb(st.progress.transferred)} / ${mb(st.progress.total)} · ${mb(st.progress.bytesPerSecond)}/sn`
                  : undefined
          }
        >
          <span data-testid="update-status" className="text-[13px]">
            {st.phase === 'disabled' && <span className="text-subtle">Kapalı</span>}
            {st.phase === 'idle' && <span className="text-subtle">Henüz denetlenmedi</span>}
            {st.phase === 'checking' && (
              <span className="text-muted">
                <Loader2 className="mr-1 inline size-3.5 animate-spin" />
                Denetleniyor…
              </span>
            )}
            {st.phase === 'not-available' && (
              <span className="text-success">
                <CheckCircle2 className="mr-1 inline size-3.5" />
                Güncel
              </span>
            )}
            {st.phase === 'available' && <span className="font-medium text-accent">{st.latest} sürümü hazır</span>}
            {st.phase === 'downloading' && <span className="text-accent">İndiriliyor… %{st.progress?.percent ?? 0}</span>}
            {st.phase === 'downloaded' && <span className="font-medium text-success">{st.latest} indirildi, kurulmaya hazır</span>}
            {st.phase === 'error' && <span className="text-danger">Hata</span>}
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
            <RefreshCw className={busy && st.phase === 'checking' ? 'animate-spin' : undefined} /> Güncellemeleri denetle
          </Button>
          {(st.phase === 'available' || (st.phase === 'error' && st.latest && st.latest !== st.current)) && (
            <Button data-testid="update-download" size="sm" variant="primary" onClick={() => void download()}>
              <Download /> {st.latest} sürümünü indir
            </Button>
          )}
          {st.phase === 'downloaded' && (
            <Button data-testid="update-install" size="sm" variant="primary" onClick={() => void install()}>
              <RotateCcw /> Yeniden başlat ve kur
            </Button>
          )}
        </div>
        {st.phase === 'downloaded' && <p className="pb-3 text-[12px] text-muted">Kurulum CodePartner'ı kapatır, yeni sürümü kurar ve yeniden açar. Çalışan bir görev varsa önce bitmesini bekleyin. Şimdi kurmazsanız uygulamayı kapattığınızda kurulur.</p>}
        <Row label="Otomatik denetle" desc="Açılışta ve 6 saatte bir yeni sürüm olup olmadığına bakar; varsa haber verir (kendiliğinden indirmez).">
          <span data-testid="update-autocheck">
            <Switch checked={settings.update.autoCheck} onCheckedChange={(v) => void updateSettings({ update: { autoCheck: v } })} />
          </span>
        </Row>
      </Card>
      {st.notes && (st.phase === 'available' || st.phase === 'downloading' || st.phase === 'downloaded') && (
        <div className="mt-4">
          <h3 className="mb-2 text-[13px] font-medium">{st.latest} sürümündeki yenilikler</h3>
          <pre data-testid="update-notes" className="max-h-80 overflow-auto whitespace-pre-wrap rounded-lg border border-border bg-panel p-3 font-sans text-[12.5px] leading-relaxed text-muted">
            {st.notes}
          </pre>
        </div>
      )}
    </div>
  )
}
