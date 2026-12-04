import { useEffect, useState } from 'react'
import { Globe, MonitorCog, OctagonX, ShieldAlert } from 'lucide-react'
import { useApp } from '../../stores/app'
import { useComputer } from '../../stores/computer'
import { Button } from '../ui/button'
import { Badge, Dialog, Switch } from '../ui/primitives'
import { Card, Row, Segmented, Title } from './parts'

function EnableDialog({ open, onOpenChange, onConfirm }: { open: boolean; onOpenChange(v: boolean): void; onConfirm(): void }) {
  const [ack, setAck] = useState(false)
  return (
    <Dialog
      open={open}
      onOpenChange={(v) => {
        if (!v) setAck(false)
        onOpenChange(v)
      }}
      title="Bilgisayar kontrolü etkinleştirilsin mi?"
      description="Ajan, izin moduna bağlı olarak tarayıcıyı ve Windows uygulamalarını sizin adınıza kullanabilecek."
      footer={
        <>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Vazgeç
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
            <MonitorCog /> Etkinleştir
          </Button>
        </>
      }
    >
      <div className="space-y-2 text-[12.5px] text-muted">
        <ul className="list-disc space-y-1 pl-5">
          <li>Tarayıcı işlemleri CodePartner'a ait ayrı bir Edge/Chrome profilinde yapılır; kişisel oturumlarınız kullanılmaz.</li>
          <li>Masaüstünde önce Windows UI Automation (erişilebilirlik ağacı) kullanılır; koordinat tıklaması son çaredir.</li>
          <li>Onay iste ve Otomatik modlarında her eylem için onayınız istenir; yalnızca "İzinleri atla" modunda normal eylemler onaysız yapılır.</li>
          <li>Parola/kart alanları, güvenlik ve parola yöneticisi uygulamaları ile CodePartner'ın kendi penceresi her zaman engellidir.</li>
          <li>Ekran görüntüleri bulut modele gönderilmeden önce onayınız istenir.</li>
          <li>
            Acil durdurma: <kbd className="rounded border border-border px-1 font-mono">Ctrl+Shift+Q</kbd> — CodePartner arka plandayken bile tüm görevleri durdurur.
          </li>
        </ul>
        <label className="flex cursor-pointer items-start gap-2 rounded-md border border-warning/30 bg-warning/5 p-2.5 text-fg">
          <input type="checkbox" checked={ack} onChange={(e) => setAck(e.target.checked)} className="mt-0.5" data-testid="computer-enable-ack" />
          <span>Ajanın bilgisayarımda fare/klavye ve tarayıcı işlemleri yapabileceğini anlıyorum.</span>
        </label>
      </div>
    </Dialog>
  )
}

export function ComputerSection() {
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
      <Title desc="Ajanın tarayıcı (Playwright) ve Windows masaüstü uygulamaları (UI Automation) üzerinde işlem yapmasını sağlar.">Computer Use</Title>
      <Card>
        <Row label="Bilgisayar kontrolü" desc={cu.enabled ? 'Açık — araçlar ajana sunuluyor.' : 'Kapalı — tarayıcı ve masaüstü araçları ajana hiç sunulmaz.'}>
          <div className="flex items-center gap-2">
            {cu.enabled ? <Badge tone="warn">Açık</Badge> : <Badge>Kapalı</Badge>}
            <Switch
              checked={cu.enabled}
              onCheckedChange={(v) => (v ? setDialog(true) : void setEnabled(false))}
              disabled={status ? !status.platformSupported : false}
            />
          </div>
        </Row>
        <Row label="Tarayıcı otomasyonu" desc="Playwright ile kurulu Edge/Chrome; ayrı profil, indirmeler kapalı.">
          <Switch checked={cu.browser} onCheckedChange={(v) => void update({ computerUse: { browser: v } })} />
        </Row>
        <Row label="Tarayıcı" desc="Sistemde kurulu tarayıcı kullanılır; ek indirme yapılmaz.">
          <Segmented
            value={cu.browserChannel}
            options={[
              { value: 'msedge', label: 'Microsoft Edge' },
              { value: 'chrome', label: 'Google Chrome' }
            ]}
            onChange={(v) => void update({ computerUse: { browserChannel: v } })}
          />
        </Row>
        <Row label="Masaüstü otomasyonu" desc="Windows UI Automation: pencereler, düğmeler, metin alanları, menüler.">
          <Switch checked={cu.desktop} onCheckedChange={(v) => void update({ computerUse: { desktop: v } })} />
        </Row>
        <Row label="Ekran görüntüleri ve bulut modeller" desc="Görüntüler kişisel bilgi içerebilir. 'Sor' seçiliyken bulut modele göndermeden önce her oturumda onay istenir.">
          <Segmented
            value={cu.cloudScreenshots}
            options={[
              { value: 'ask', label: 'Her oturumda sor' },
              { value: 'allow', label: 'Her zaman izin ver' }
            ]}
            onChange={(v) => void update({ computerUse: { cloudScreenshots: v } })}
          />
        </Row>
        <Row
          label="Acil durdurma"
          desc={status?.stopShortcut ? `${status.stopShortcut} — CodePartner arka plandayken de çalışır.` : 'Genel kısayol kaydedilemedi (başka bir uygulama kullanıyor olabilir); üst çubuktaki Durdur düğmesini kullanın.'}
        >
          <Button size="sm" variant="danger" onClick={() => void stop()}>
            <OctagonX /> Şimdi durdur
          </Button>
        </Row>
        <Row label="CodePartner tarayıcısı" desc={status?.browserOpen ? 'Açık' : 'Kapalı (ilk tarayıcı aracında açılır)'}>
          <Button size="sm" onClick={() => void closeBrowser()} disabled={!status?.browserOpen}>
            <Globe /> Kapat
          </Button>
        </Row>
      </Card>
      {status && !status.platformSupported && (
        <div className="mt-3 flex items-center gap-2 text-[12px] text-warning">
          <ShieldAlert className="size-4" /> Masaüstü otomasyonu yalnızca Windows'ta desteklenir.
        </div>
      )}
      <EnableDialog open={dialog} onOpenChange={setDialog} onConfirm={() => void setEnabled(true, true)} />
    </>
  )
}
