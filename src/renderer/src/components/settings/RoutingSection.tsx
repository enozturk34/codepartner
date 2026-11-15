// Akıllı model yönlendirici ve uzman model seçimi (Aşama 10.5): rol sabitlemeleri, kalite/gecikme tercihi, ağırlıklar ve
// Model Yetenek Kaydı (her yetenek kaynağıyla). Liste ve fiyatlar sağlayıcılardan dinamik gelir.
import { useEffect, useMemo, useState } from 'react'
import { RefreshCw } from 'lucide-react'
import {
  CAPABILITY_SOURCE_LABEL,
  DEFAULT_ROUTING_WEIGHTS,
  PINNABLE_ROLES,
  QUALITY_TIER_LABEL,
  ROLE_PROFILE_LABEL,
  ROUTING_WEIGHT_LABEL,
  type CapValue,
  type ModelCapKey,
  type ModelRef,
  type PinnableRole,
  type RegistryEntry,
  type RoutingWeights
} from '@shared/types'
import { call, errorMessage } from '../../lib/api'
import { useApp } from '../../stores/app'
import { toast } from '../../stores/toast'
import { Button } from '../ui/button'
import { Badge, Input, Switch } from '../ui/primitives'
import { Card, Row, Segmented, Title } from './parts'

const key = (r: ModelRef | null | undefined): string => (r ? `${r.providerId}|${r.modelId}` : '')
const parseKey = (k: string): ModelRef => ({ providerId: k.slice(0, k.indexOf('|')), modelId: k.slice(k.indexOf('|') + 1) })

function Cap({ c }: { c: CapValue }) {
  const text = c.value === 'yes' ? 'var' : c.value === 'no' ? 'yok' : '?'
  return (
    <span className={c.value === 'yes' ? 'text-ok' : c.value === 'no' ? 'text-subtle' : 'text-muted'} title={`${CAPABILITY_SOURCE_LABEL[c.source]}${c.note ? ` — ${c.note}` : ''}`} data-source={c.source}>
      {text}
      {c.value !== 'unknown' && <sup className="ml-0.5 text-[9px] text-subtle">{SRC_SHORT[c.source]}</sup>}
    </span>
  )
}

const SRC_SHORT: Record<CapValue['source'], string> = { provider_verified: 'P', docs_verified: 'D', benchmark_verified: 'B', user_configured: 'U', inferred: 'I', unknown: '' }
const COLS: ModelCapKey[] = ['tool_calling', 'vision', 'reasoning', 'coding', 'image_generation', 'video_generation', 'tts']
const COL_LABEL: Partial<Record<ModelCapKey, string>> = { tool_calling: 'Tool', vision: 'Vision', reasoning: 'Reason.', coding: 'Kod', image_generation: 'Görsel', video_generation: 'Video', tts: 'TTS' }

export function RoutingSection() {
  const r = useApp((s) => s.settings?.routing)
  const update = useApp((s) => s.updateSettings)
  const setSettings = (next: Awaited<ReturnType<typeof call<'routing:setPin'>>>): void => useApp.setState({ settings: next })
  const [reg, setReg] = useState<RegistryEntry[] | null>(null)
  const [loading, setLoading] = useState(false)
  const [q, setQ] = useState('')
  const [onlyAvailable, setOnlyAvailable] = useState(true)
  const load = async (refresh = false): Promise<void> => {
    setLoading(true)
    try {
      setReg(await call('routing:registry', { refresh }))
    } catch (err) {
      toast.error(errorMessage(err))
    } finally {
      setLoading(false)
    }
  }
  useEffect(() => {
    void load(false)
  }, [])
  const llms = useMemo(() => (reg ?? []).filter((e) => e.kind === 'llm' && e.available && e.ref.providerId !== 'claude-agent'), [reg])
  const rows = useMemo(() => {
    const needle = q.trim().toLowerCase()
    const list = (reg ?? []).filter((e) => (!onlyAvailable || e.available) && (!needle || `${e.ref.providerId}/${e.ref.modelId} ${e.displayName}`.toLowerCase().includes(needle)))
    return [...list.filter((e) => e.kind === 'media'), ...list.filter((e) => e.kind === 'llm')]
  }, [reg, q, onlyAvailable])
  if (!r) return null
  const setPin = async (role: PinnableRole, k: string): Promise<void> => {
    try {
      setSettings(await call('routing:setPin', { role, model: k ? parseKey(k) : null }))
    } catch (err) {
      toast.error(errorMessage(err))
    }
  }
  const setWeight = (k: keyof RoutingWeights, v: number): void => void update({ routing: { weights: { ...r.weights, [k]: v } } })
  return (
    <>
      <Title desc="Orchestrator görevleri için her alt göreve uzman model seçer: önce zorunlu yetenekler (görsel üretemeyen model görsel işine seçilmez), sonra bütçe, sonra ağırlıklı puan. Yerelden buluta, ücretsizden ücretliye veya daha pahalı modele izinsiz geçilmez.">
        Uzman model seçimi
      </Title>
      <Card>
        <Row label="Akıllı yönlendirme" desc="Kapalıyken alt görevler merkezi modeli (veya planlayıcının onaylanan önerisini) kullanır.">
          <Switch id="routing-enabled" checked={r.enabled} onCheckedChange={(v) => void update({ routing: { enabled: v } })} />
        </Row>
        <Row label="Kalite tercihi" desc="Ekonomik: gereken kademeyi bir düşürür · En iyi: bir yükseltir. Kullanıcı bütçesi hiçbir durumda aşılmaz.">
          <Segmented
            value={r.quality}
            options={[
              { value: 'economy', label: 'Ekonomik' },
              { value: 'balanced', label: 'Dengeli' },
              { value: 'max', label: 'En iyi' }
            ]}
            onChange={(v) => void update({ routing: { quality: v } })}
          />
        </Row>
        <Row label="Gecikme tercihi">
          <Segmented
            value={r.latency}
            options={[
              { value: 'fast', label: 'Hızlı' },
              { value: 'balanced', label: 'Dengeli' },
              { value: 'quality', label: 'Kalite' }
            ]}
            onChange={(v) => void update({ routing: { latency: v } })}
          />
        </Row>
      </Card>

      <h3 className="mb-2 mt-6 text-[13px] font-semibold">Rol sabitlemeleri</h3>
      <p className="mb-2 text-[12px] text-muted">Sabitlenen model korunur; erişilemezse otomatik değiştirilmez, plan onayında bildirilir. Merkezi model "Merkezi Orchestrator" bölümünden seçilir.</p>
      <Card>
        {PINNABLE_ROLES.map((role) => (
          <Row key={role} label={ROLE_PROFILE_LABEL[role]}>
            <select data-testid={`routing-pin-${role}`} className="h-8 max-w-[280px] rounded border border-border bg-panel-2 px-1 text-[12.5px]" value={key(r.pins[role])} onChange={(e) => void setPin(role, e.target.value)}>
              <option value="">Otomatik</option>
              {r.pins[role] && !llms.some((m) => key(m.ref) === key(r.pins[role])) && <option value={key(r.pins[role])}>{r.pins[role]!.modelId} (erişilemiyor)</option>}
              {llms.map((m) => (
                <option key={key(m.ref)} value={key(m.ref)}>
                  {m.displayName} ({m.providerName})
                </option>
              ))}
            </select>
          </Row>
        ))}
      </Card>

      <h3 className="mb-2 mt-6 text-[13px] font-semibold">Ağırlıklar</h3>
      <Card>
        <div className="grid grid-cols-2 gap-x-4 gap-y-2 p-3 text-[12.5px]" data-testid="routing-weights">
          {(Object.keys(DEFAULT_ROUTING_WEIGHTS) as Array<keyof RoutingWeights>).map((k) => (
            <label key={k} className="flex items-center justify-between gap-2">
              <span>{ROUTING_WEIGHT_LABEL[k]}</span>
              <Input
                type="number"
                min={0}
                max={1}
                step={0.05}
                defaultValue={r.weights[k]}
                key={`${k}-${r.weights[k]}`}
                className="h-7 w-20"
                onBlur={(e) => {
                  const v = Number(e.target.value)
                  if (Number.isFinite(v) && v >= 0 && v <= 1 && v !== r.weights[k]) setWeight(k, Math.round(v * 100) / 100)
                  else e.target.value = String(r.weights[k])
                }}
              />
            </label>
          ))}
          <div className="col-span-full flex justify-end">
            <Button size="sm" variant="ghost" onClick={() => void update({ routing: { weights: { ...DEFAULT_ROUTING_WEIGHTS } } })}>
              Varsayılana dön
            </Button>
          </div>
        </div>
      </Card>

      <h3 className="mb-2 mt-6 flex items-center gap-2 text-[13px] font-semibold">
        Model Yetenek Kaydı
        <Button size="sm" variant="ghost" disabled={loading} onClick={() => void load(true)} title="Sağlayıcıları yeniden yokla">
          <RefreshCw className={loading ? 'animate-spin' : ''} /> Yenile
        </Button>
      </h3>
      <p className="mb-2 text-[11.5px] text-muted">
        Kaynak etiketleri: P = Provider Verified, D = Model Documentation Verified, B = Benchmark Verified (gerçek görev verisi), U = User Configured, I = Inferred; "?" = Unknown. Bilinmeyen yetenek var sayılmaz.
      </p>
      <div className="mb-2 flex items-center gap-3 text-[12.5px]">
        <Input data-testid="routing-registry-filter" placeholder="Model ara…" value={q} onChange={(e) => setQ(e.target.value)} className="h-8 w-60" />
        <label className="flex items-center gap-1">
          <input type="checkbox" checked={onlyAvailable} onChange={(e) => setOnlyAvailable(e.target.checked)} /> Yalnızca kullanılabilir
        </label>
        <span className="text-muted">{rows.length} girdi</span>
      </div>
      <div className="overflow-x-auto rounded border border-border">
        <table data-testid="routing-registry" className="w-full min-w-[760px] border-collapse text-[11.5px]">
          <thead className="bg-panel-2 text-left text-muted">
            <tr>
              <th className="px-2 py-1">Model</th>
              <th className="pr-2">Durum</th>
              <th className="pr-2">Kademe</th>
              <th className="pr-2 text-right">$/1M giriş · çıkış</th>
              <th className="pr-2 text-right">Bağlam</th>
              {COLS.map((c) => (
                <th key={c} className="pr-2">
                  {COL_LABEL[c]}
                </th>
              ))}
              <th className="pr-2">Lisans</th>
            </tr>
          </thead>
          <tbody>
            {rows.slice(0, 150).map((e) => (
              <tr key={key(e.ref)} data-testid="registry-row" data-model={e.ref.modelId} data-kind={e.kind} data-available={String(e.available)} className="border-t border-border/60 align-top">
                <td className="px-2 py-1">
                  <div className="text-fg">{e.displayName}</div>
                  <div className="text-subtle">
                    {e.providerName} · {e.locality === 'local' ? 'yerel' : 'bulut'}
                  </div>
                </td>
                <td className="pr-2">
                  {e.available ? <Badge tone="ok">hazır</Badge> : <Badge tone="neutral">yok</Badge>}
                  {(e.availabilityReason || e.executableReason) && <div className="max-w-[180px] text-subtle">{e.availabilityReason ?? e.executableReason}</div>}
                </td>
                <td className="pr-2" title={e.tierNote ?? undefined}>
                  {e.tier ? QUALITY_TIER_LABEL[e.tier] : '?'}
                  {e.tier && <sup className="ml-0.5 text-[9px] text-subtle">{SRC_SHORT[e.tierSource]}</sup>}
                </td>
                <td className="whitespace-nowrap pr-2 text-right" title={e.priceNote ?? CAPABILITY_SOURCE_LABEL[e.priceSource]}>
                  {e.pricePerMTok ? `${e.pricePerMTok.input.toFixed(2)} · ${e.pricePerMTok.output.toFixed(2)}` : '?'}
                </td>
                <td className="pr-2 text-right">{e.contextLength ? `${Math.round(e.contextLength / 1000)}k` : '?'}</td>
                {COLS.map((c) => (
                  <td key={c} className="pr-2" data-cap={c}>
                    <Cap c={e.capabilities[c]} />
                  </td>
                ))}
                <td className="max-w-[140px] pr-2 text-subtle">{e.license ?? '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {rows.length > 150 && <p className="mt-1 text-[11.5px] text-muted">İlk 150 girdi gösteriliyor; aramayı daraltın.</p>}
    </>
  )
}
