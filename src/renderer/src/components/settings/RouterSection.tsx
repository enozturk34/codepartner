// Model yönlendirici ayarları (Aşama 9.5).
import { useApp } from '../../stores/app'
import { Input, Switch } from '../ui/primitives'
import { Card, Row, Segmented, Title } from './parts'

export function RouterSection() {
  const r = useApp((s) => s.settings?.router)
  const update = useApp((s) => s.updateSettings)
  if (!r) return null
  return (
    <>
      <Title desc="Görev türü, tool calling/vision gereksinimi, bağlam penceresi, gerçek geçmiş başarı, maliyet, tahmini token, gecikme, tercih, gizlilik ve kullanılabilirliğe göre model önerir.">
        Model yönlendirici
      </Title>
      <Card>
        <Row
          label="Mod"
          desc={
            r.mode === 'manual'
              ? 'Manuel: öneri yapılmaz, model yalnızca sizin seçiminizle değişir.'
              : r.mode === 'recommend'
                ? 'Öneri: görev yazarken önerilen model gösterilir; uygulamak sizin kararınız.'
                : 'Otomatik: görev başlarken öneri aynı gizlilik sınıfındaysa (yerel→yerel veya aynı bulut sağlayıcısı) uygulanır. Yerelden buluta asla otomatik geçilmez; bulut önerisi onayınızı bekler.'
          }
        >
          <div data-testid="router-mode">
            <Segmented
              value={r.mode}
              options={[
                { value: 'manual', label: 'Manuel' },
                { value: 'recommend', label: 'Öneri' },
                { value: 'auto', label: 'Otomatik' }
              ]}
              onChange={(v) => void update({ router: { mode: v } })}
            />
          </div>
        </Row>
        <Row label="Yalnızca yerel modeller" desc="Gizlilik: bulut modeller öneri listesinden tamamen çıkarılır.">
          <Switch checked={r.preferLocal} onCheckedChange={(v) => void update({ router: { preferLocal: v } })} />
        </Row>
        <Row label="Görev başına maliyet sınırı ($)" desc="Tahmini maliyeti bu tutarı aşan veya fiyatı bilinmeyen bulut modeller önerilmez. Boş: sınırsız.">
          <Input
            defaultValue={r.maxCostPerTaskUsd ?? ''}
            placeholder="sınırsız"
            className="h-8 w-28"
            onBlur={(e) => {
              const v = e.target.value.trim() ? Number(e.target.value.replace(',', '.')) : null
              if (v !== r.maxCostPerTaskUsd && (v === null || v > 0)) void update({ router: { maxCostPerTaskUsd: v } })
            }}
          />
        </Row>
      </Card>
      <p className="mt-3 text-[12px] text-muted">
        Geçmiş başarı yalnızca bu bilgisayardaki gerçek görevlerden gelir (Model Performansı); veri yoksa nötr kabul edilir. Model değişince geçmiş, yeni modelin bağlam penceresine göre
        yeniden kurulur; geçmişi sığdıramayan model önerilmez. Token ve maliyet her çağrıda gerçekten kullanılan modelle kaydedilir.
      </p>
    </>
  )
}
