// Kaynak yönetimi ayarları (Aşama 10.7). Sınırlar main tarafında şemayla da korunur.
import { ArrowDown, ArrowUp } from 'lucide-react'
import type { ResourceSettings, WorkloadPriority } from '@shared/types'
import { PRIORITY_LABEL, RESOURCE_LIMITS } from '@shared/types'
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
  const s = useApp((x) => x.settings?.resources)
  const update = useApp((x) => x.updateSettings)
  if (!s) return null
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
      <Title desc="Yerel modellerin ve medya üretiminin GPU, VRAM ve RAM kullanımını planlar. Çalışan görevler hiçbir zaman sonlandırılmaz; yer açmak için yalnızca boştaki modeller boşaltılır. Canlı durum için kenar çubuğundaki Kaynaklar panelini kullanın.">
        Kaynak yönetimi
      </Title>
      <Card>
        <Row label="GPU belleği (VRAM) hedefi" desc={`Planlanan VRAM kullanımı toplam belleğin bu yüzdesini aşmaz; kalan pay masaüstü ve diğer uygulamalar içindir (${RESOURCE_LIMITS.maxGpuPercent[0]}–${RESOURCE_LIMITS.maxGpuPercent[1]}).`}>
          <NumberField k="maxGpuPercent" value={s.maxGpuPercent} suffix="%" onChange={(v) => set({ maxGpuPercent: v })} />
        </Row>
        <Row label="RAM hedefi" desc="Sistem RAM'i bu yüzdenin üstündeyken yeni model ve medya işleri, çalışan işler bitene kadar sırada bekler.">
          <NumberField k="maxRamPercent" value={s.maxRamPercent} suffix="%" onChange={(v) => set({ maxRamPercent: v })} />
        </Row>
        <Row label="Eşzamanlı model sayısı" desc="GPU'da aynı anda yüklü model (Ollama modelleri ve ComfyUI).">
          <NumberField k="maxConcurrentModels" value={s.maxConcurrentModels} onChange={(v) => set({ maxConcurrentModels: v })} />
        </Row>
        <Row label="Eşzamanlı medya görevi" desc="Aynı anda çalışan görsel, ses ve FFmpeg işi. GPU kullanmayan işler (ses, FFmpeg) GPU kuyruğuna girmez.">
          <NumberField k="maxConcurrentMedia" value={s.maxConcurrentMedia} onChange={(v) => set({ maxConcurrentMedia: v })} />
        </Row>
        <Row label="Ollama paralel istek" desc="Aynı modele aynı anda gönderilen istek sayısı (alt ajanlar dahil).">
          <NumberField k="ollamaParallel" value={s.ollamaParallel} onChange={(v) => set({ ollamaParallel: v })} />
        </Row>
        <Row label="Model keep-alive süresi" desc="Görev bittikten sonra model bu kadar bellekte kalır. 0 = otomatik boşaltma açıksa hemen boşalt. Sabitlenen modeller süresiz kalır.">
          <NumberField k="keepAliveMin" value={s.keepAliveMin} suffix="dk" onChange={(v) => set({ keepAliveMin: v })} />
        </Row>
        <Row label="Otomatik model boşaltma" desc="Yer gerektiğinde boştaki (aktif görevi olmayan, sabitlenmemiş) modelleri boşalt.">
          <Switch checked={s.autoUnload} onCheckedChange={(v) => set({ autoUnload: v })} />
        </Row>
        <Row label="Otomatik görev sıralama" desc="Kaynak yetersizse ve çalışan işler bitince yer açılacaksa yeni işi sıraya al. Kapalıysa iş hemen başlar; model kısmen CPU'da çalışabilir.">
          <Switch checked={s.autoQueue} onCheckedChange={(v) => set({ autoQueue: v })} />
        </Row>
      </Card>
      <h3 className="mb-2 mt-6 text-[13px] font-semibold">Görev öncelikleri</h3>
      <Card>
        {s.priorities.map((p, i) => (
          <Row key={p} label={`${i + 1}. ${PRIORITY_LABEL[p]}`}>
            <span className="flex gap-1">
              <Button size="sm" variant="ghost" disabled={i === 0} data-testid={`res-prio-up-${p}`} onClick={() => move(i, -1)} title="Yukarı">
                <ArrowUp />
              </Button>
              <Button size="sm" variant="ghost" disabled={i === s.priorities.length - 1} onClick={() => move(i, 1)} title="Aşağı">
                <ArrowDown />
              </Button>
            </span>
          </Row>
        ))}
      </Card>
      {s.pinned.length > 0 && <p className="mt-3 text-[12px] text-muted">Sürekli bellekte tutulan: {s.pinned.map((k) => k.replace(/^ollama:/, '')).join(', ')}</p>}
    </>
  )
}
