// Merkezi AI Orchestrator ayarları (Aşama 10.4). Model listesi sağlayıcı katmanından dinamik gelir; ad sabitlenmez.
import { useEffect, useState } from 'react'
import { AlertTriangle, RefreshCw } from 'lucide-react'
import type { CapabilityStatus, CentralModelInfo, ModelRef } from '@shared/types'
import { call, errorMessage } from '../../lib/api'
import { useApp } from '../../stores/app'
import { toast } from '../../stores/toast'
import { Button } from '../ui/button'
import { Badge, Input, Switch } from '../ui/primitives'
import { Card, Row, Segmented, Title } from './parts'

const key = (r: ModelRef | null): string => (r ? `${r.providerId}|${r.modelId}` : '')
const cap = (v: 'yes' | 'no' | 'unknown'): string => (v === 'yes' ? 'var' : v === 'no' ? 'yok' : 'bilinmiyor')

function NumberField({ value, min, max, testId, onSave }: { value: number; min: number; max: number; testId?: string; onSave(v: number): void }) {
  return (
    <Input
      data-testid={testId}
      type="number"
      min={min}
      max={max}
      defaultValue={value}
      className="h-8 w-20"
      onBlur={(e) => {
        const v = Math.round(Number(e.target.value))
        if (Number.isFinite(v) && v >= min && v <= max && v !== value) onSave(v)
        else e.target.value = String(value)
      }}
    />
  )
}

export function OrchestratorSection() {
  const o = useApp((s) => s.settings?.orchestrator)
  const update = useApp((s) => s.updateSettings)
  const [models, setModels] = useState<CentralModelInfo[] | null>(null)
  const [caps, setCaps] = useState<CapabilityStatus[]>([])
  const [loading, setLoading] = useState(false)
  const load = async (): Promise<void> => {
    setLoading(true)
    try {
      const [m, c] = await Promise.all([call('orchestrator:centralModels'), call('orchestrator:capabilities')])
      setModels(m)
      setCaps(c)
    } catch (err) {
      toast.error(errorMessage(err))
    } finally {
      setLoading(false)
    }
  }
  useEffect(() => {
    void load()
  }, [o?.centralModel?.providerId, o?.centralModel?.modelId])
  if (!o) return null
  const selected = models?.find((m) => key(m.ref) === key(o.centralModel)) ?? null
  const save = async (patch: Parameters<typeof update>[0]): Promise<void> => {
    try {
      await update(patch)
    } catch (err) {
      toast.error(errorMessage(err))
    }
  }
  return (
    <>
      <Title desc="Merkezi model talebi analiz eder, gerekirse plan üretip alt ajanlara dağıtır, sonuçları birleştirir ve kalite kontrolü yapar. Basit işleri alt ajan oluşturmadan kendisi yapar.">
        Merkezi Orchestrator
      </Title>
      <Card>
        <Row label="Orchestrator" desc="Kapalıyken görevler eskisi gibi doğrudan ana ajanla çalışır.">
          <Switch id="orch-enabled" checked={o.enabled} onCheckedChange={(v) => void save({ orchestrator: { enabled: v } })} />
        </Row>
        <Row
          label="Merkezi model"
          desc="Liste bağlı sağlayıcılardan (Ollama, LM Studio, OpenRouter, özel) ve Claude Agent'tan gelir. Değişiklik yalnızca YENİ görevlere uygulanır; çalışan görevler ve oturumların kendi modeli etkilenmez."
        >
          <div className="flex items-center gap-2">
            <select
              data-testid="orch-central-model"
              className="h-8 max-w-[320px] rounded-md border border-border bg-panel px-2 text-[12.5px]"
              value={key(o.centralModel)}
              onChange={(e) => {
                const m = models?.find((x) => key(x.ref) === e.target.value)
                void save({ orchestrator: { centralModel: m ? m.ref : null } })
              }}
            >
              <option value="">Oturumun modeli</option>
              {models?.map((m) => (
                <option key={key(m.ref)} value={key(m.ref)} disabled={!m.available && key(m.ref) !== key(o.centralModel)}>
                  {m.label} — {m.providerName}
                  {m.locality === 'cloud' ? ' (bulut)' : ' (yerel)'}
                  {!m.available ? ' — kullanılamıyor' : ''}
                </option>
              ))}
            </select>
            <Button size="icon-sm" variant="ghost" onClick={() => void load()} title="Listeyi yenile" disabled={loading}>
              <RefreshCw className={loading ? 'animate-spin' : ''} />
            </Button>
          </div>
        </Row>
        {selected && (
          <div data-testid="orch-model-info" className="mb-2 grid grid-cols-2 gap-x-4 gap-y-0.5 rounded-md border border-border bg-panel-2 px-3 py-2 text-[12px] text-muted sm:grid-cols-3">
            <span>
              Model ID: <b className="text-fg">{selected.ref.modelId}</b>
            </span>
            <span>
              Sağlayıcı: <b className="text-fg">{selected.providerName}</b>
            </span>
            <span>
              Bağlam: <b className="text-fg">{selected.contextLength ? selected.contextLength.toLocaleString('tr-TR') : 'bilinmiyor'}</b>
            </span>
            <span>
              Tool calling: <b className="text-fg">{cap(selected.tools)}</b>
            </span>
            <span>
              Vision: <b className="text-fg">{cap(selected.vision)}</b>
            </span>
            <span>
              Streaming: <b className="text-fg">{cap(selected.streaming)}</b>
            </span>
            <span className="col-span-full">
              Maliyet: <b className="text-fg">{selected.costNote}</b>
            </span>
            {selected.warnings.map((w) => (
              <span key={w} className="col-span-full flex items-center gap-1 text-warn">
                <AlertTriangle className="size-3.5" /> {w}
              </span>
            ))}
          </div>
        )}
        {selected?.locality === 'cloud' && selected.ref.providerId !== 'claude-agent' && (
          <Row label="Bulut veri paylaşımı onayı" desc="Merkezi model buluttaysa görev metni ve alt ajan raporları bu sağlayıcıya gönderilir. Onay olmadan görev başlatılmaz.">
            <Switch checked={o.cloudAck} onCheckedChange={(v) => void save({ orchestrator: { cloudAck: v } })} />
          </Row>
        )}
        <Row
          label="Plan onayı"
          desc={
            o.planApproval === 'ask'
              ? 'Planı göster, onay bekle: hiçbir alt ajan siz onaylamadan başlamaz.'
              : 'Otomatik uygula: plan hemen yürütülür. Her araç çağrısı yine İzin modunuza (Ask/Auto/Bypass) tabidir.'
          }
        >
          <div data-testid="orch-approval">
            <Segmented
              value={o.planApproval}
              options={[
                { value: 'ask', label: 'Onay bekle' },
                { value: 'auto', label: 'Otomatik uygula' }
              ]}
              onChange={(v) => void save({ orchestrator: { planApproval: v } })}
            />
          </div>
        </Row>
      </Card>
      <h3 className="mt-5 mb-2 text-[13px] font-semibold">Dispatcher sınırları</h3>
      <Card>
        <Row label="Alt ajan derinliği" desc="1: alt ajanlar alt ajan başlatamaz. Sonsuz alt ajan zinciri bu sınırla engellenir.">
          <NumberField value={o.maxDepth} min={1} max={3} testId="orch-max-depth" onSave={(v) => void save({ orchestrator: { maxDepth: v } })} />
        </Row>
        <Row label="Görev başına toplam ajan" desc="Bir görevde oluşturulabilecek en fazla alt ajan (yeniden kullanılan ajan tekrar sayılmaz).">
          <NumberField value={o.maxAgents} min={1} max={20} testId="orch-max-agents" onSave={(v) => void save({ orchestrator: { maxAgents: v } })} />
        </Row>
        <Row label="Eşzamanlı ajan" desc="Aynı anda çalışabilecek alt ajan sayısı. Dosya yazan kod ajanları ayrıca sırayla çalışır.">
          <NumberField value={o.maxConcurrent} min={1} max={6} testId="orch-max-concurrent" onSave={(v) => void save({ orchestrator: { maxConcurrent: v } })} />
        </Row>
        <Row label="Plandaki en fazla görev" desc="Merkezi modelin üretebileceği görev sayısı sınırı.">
          <NumberField value={o.maxTasks} min={1} max={30} onSave={(v) => void save({ orchestrator: { maxTasks: v } })} />
        </Row>
        <Row label="Görev bütçesi ($)" desc="Bir görevin (merkezi + alt ajanlar) toplam gerçek maliyet sınırı; aşılınca yeni model çağrısı ve ajan başlatılmaz. Boş: sınırsız.">
          <Input
            data-testid="orch-budget"
            defaultValue={o.taskBudgetUsd ?? ''}
            placeholder="sınırsız"
            className="h-8 w-28"
            onBlur={(e) => {
              const v = e.target.value.trim() ? Number(e.target.value.replace(',', '.')) : null
              if (v !== o.taskBudgetUsd && (v === null || (Number.isFinite(v) && v > 0))) void save({ orchestrator: { taskBudgetUsd: v } })
            }}
          />
        </Row>
      </Card>
      <h3 className="mt-5 mb-2 text-[13px] font-semibold">Yetenekler (bu kurulum)</h3>
      <Card>
        <ul data-testid="orch-capabilities" className="divide-y divide-border/60 text-[12.5px]">
          {caps.map((c) => (
            <li key={c.id} data-cap={c.id} data-available={c.available} className="flex items-center gap-2 py-1.5">
              <Badge tone={c.available ? 'ok' : 'neutral'}>{c.available ? 'Kullanılabilir' : 'Yok'}</Badge>
              <span className="flex-1">{c.label}</span>
              {c.reason && <span className="text-muted">{c.reason}</span>}
            </li>
          ))}
        </ul>
      </Card>
    </>
  )
}
