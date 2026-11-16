// Aşama 10.8: Creative Studio. Yaratıcı yetenek kaydını kategorilere göre gösterir. Yalnızca gerçekten entegre
// edilmiş ve kullanılabilir yetenekler "Aktif" görünür; entegre olmayanlar ayrı listede, nedenleriyle durur.
import { useCallback, useEffect, useState } from 'react'
import { AlertTriangle, CheckCircle2, ChevronDown, Loader2, Palette, RefreshCw, Square, Stethoscope, XCircle } from 'lucide-react'
import {
  CREATIVE_CATEGORIES,
  CREATIVE_CATEGORY_GAP,
  CREATIVE_CATEGORY_LABEL,
  CREATIVE_TASK_LABEL,
  CREATIVE_TASKS,
  type CreativeAvailability,
  type CreativeCapability,
  type CreativeRouteDecision,
  type CreativeStatus,
  type CreativeTask
} from '@shared/creative-types'
import { call, errorMessage, subscribe } from '../../lib/api'
import { toast } from '../../stores/toast'
import { cn, relativeTime } from '../../lib/utils'
import { Button } from '../ui/button'
import { Badge, Switch } from '../ui/primitives'
import { Card } from '../agents/charts'

export const AVAIL_LABEL: Record<CreativeAvailability, string> = {
  available: 'Aktif',
  disabled: 'Devre dışı',
  missing_deps: 'Bağımlılık eksik',
  not_integrated: 'Entegre değil',
  error: 'Hata'
}
const AVAIL_TONE: Record<CreativeAvailability, 'ok' | 'neutral' | 'warn' | 'danger'> = { available: 'ok', disabled: 'neutral', missing_deps: 'warn', not_integrated: 'neutral', error: 'danger' }
export const EXEC_LABEL = { local: 'Yerel', cloud: 'Bulut', hybrid: 'Hibrit' } as const
export const COST_LABEL = { free: 'Ücretsiz', paid: 'Ücretli', unknown: 'Maliyet bilinmiyor' } as const

/** Kayıt durumu (olaylarla canlı) — Creative Studio ve Ajan Merkezi ortak kullanır */
export function useCreative(): { st: CreativeStatus | null; err: string | null; load(rescan?: boolean): void; setEnabled(c: CreativeCapability, v: boolean): void } {
  const [st, setSt] = useState<CreativeStatus | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const load = useCallback((rescan = false): void => {
    void call('creative:status', { rescan })
      .then((s) => {
        setSt(s)
        setErr(null)
      })
      .catch((e) => setErr(errorMessage(e)))
  }, [])
  useEffect(() => {
    load()
    const off = subscribe('creative:event', () => load())
    const t = setInterval(() => load(), 5000)
    return () => {
      off()
      clearInterval(t)
    }
  }, [load])
  const setEnabled = (c: CreativeCapability, v: boolean): void => {
    void call('creative:setEnabled', { id: c.id, enabled: v })
      .then((s) => {
        setSt(s)
        toast.info(`${c.name} ${v ? 'etkinleştirildi' : 'devre dışı bırakıldı'}`)
      })
      .catch((e) => toast.error(errorMessage(e)))
  }
  return { st, err, load, setEnabled }
}

function Chip({ children, tone = 'neutral', title }: { children: React.ReactNode; tone?: 'neutral' | 'ok' | 'warn' | 'danger' | 'accent'; title?: string }) {
  return (
    <span title={title}>
      <Badge tone={tone}>{children}</Badge>
    </span>
  )
}

function CapabilityCard({ c, onToggle, onChecked }: { c: CreativeCapability; onToggle(v: boolean): void; onChecked(): void }) {
  const [open, setOpen] = useState(false)
  const [checking, setChecking] = useState<null | 'deps' | 'deep'>(null)
  const adapter = c.integration === 'adapter'
  const check = (deep: boolean): void => {
    setChecking(deep ? 'deep' : 'deps')
    void call('creative:check', { id: c.id, deep })
      .then((h) => (h.ok ? toast.success(`${c.name}: ${h.detail}`) : toast.error(`${c.name}: ${h.detail}`)))
      .catch((e) => toast.error(errorMessage(e)))
      .finally(() => {
        setChecking(null)
        onChecked()
      })
  }
  return (
    <div data-testid={`creative-cap-${c.id}`} data-availability={c.availability} className={cn('rounded-lg border border-border bg-panel p-3', !adapter && 'opacity-80')}>
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="truncate text-[13px] font-semibold" title={c.name}>
            {c.name}
          </div>
          <div className="text-[11px] text-subtle">{c.tasks.map((t) => CREATIVE_TASK_LABEL[t]).join(' · ')}</div>
        </div>
        <div className="flex items-center gap-2">
          <span data-testid={`creative-state-${c.id}`}>
            <Badge tone={AVAIL_TONE[c.availability]}>{AVAIL_LABEL[c.availability]}</Badge>
          </span>
          {adapter && <Switch checked={c.enabled} onCheckedChange={onToggle} id={`creative-toggle-${c.id}`} />}
        </div>
      </div>
      <p className="mt-1.5 text-[12px] leading-relaxed text-muted">{c.description}</p>
      <div className="mt-2 flex flex-wrap gap-1">
        <Chip tone={c.execMode === 'local' ? 'ok' : 'warn'}>{EXEC_LABEL[c.execMode]}</Chip>
        <Chip tone={c.cost === 'free' ? 'ok' : c.cost === 'paid' ? 'danger' : 'warn'}>{COST_LABEL[c.cost]}</Chip>
        <Chip tone={c.internet ? 'warn' : 'neutral'}>{c.internet ? 'İnternet gerekir' : 'İnternetsiz çalışır'}</Chip>
        <Chip tone={c.license.commercial === 'allowed' ? 'ok' : 'warn'} title={c.license.note}>
          Lisans: {c.license.id}
          {c.license.commercial === 'allowed' ? ' · ticari ✓' : c.license.commercial === 'restricted' ? ' · ticari kısıtlı' : ' · ticari ?'}
        </Chip>
        {c.resources.gpu && <Chip title={c.resources.basis}>GPU ≈{c.resources.vramMB >= 1024 ? `${(c.resources.vramMB / 1024).toFixed(1)} GB` : `${c.resources.vramMB} MB`}</Chip>}
        {c.styles !== null && <Chip tone="accent">{c.styles} stil</Chip>}
      </div>
      {c.reason && c.availability !== 'available' && (
        <div data-testid={`creative-reason-${c.id}`} className="mt-2 flex gap-1.5 break-words text-[11.5px] text-warning">
          <AlertTriangle className="mt-0.5 size-3.5 shrink-0" /> {c.reason}
        </div>
      )}
      {adapter && (
        <dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-0.5 text-[11.5px]">
          <dt className="text-muted">Bağlı model/servis</dt>
          <dd className="truncate text-right" title={c.models.join(', ')}>
            {c.models.join(', ') || '—'}
          </dd>
          <dt className="text-muted">Aktif görev</dt>
          <dd className="text-right tabular-nums">{c.stats.activeJobs}</dd>
          <dt className="text-muted">Son çalışma</dt>
          <dd className="text-right">{c.stats.lastRunAt ? `${relativeTime(c.stats.lastRunAt)}${c.stats.lastDurationMs !== null ? ` · ${(c.stats.lastDurationMs / 1000).toFixed(1)} sn` : ''}` : '—'}</dd>
          <dt className="text-muted">Çalıştırma / hata</dt>
          <dd className="text-right tabular-nums">
            {c.stats.runs} / {c.stats.failures}
          </dd>
          <dt className="text-muted">Sağlık</dt>
          <dd className="truncate text-right" title={c.health?.detail ?? ''}>
            {c.health ? `${c.health.ok ? '✓' : '✗'} ${c.health.level === 'deep' ? 'gerçek deneme' : 'bağımlılık'} · ${relativeTime(c.health.at)}` : 'denetlenmedi'}
          </dd>
        </dl>
      )}
      {c.stats.lastError && <div className="mt-1.5 break-words text-[11px] text-danger">Son hata: {c.stats.lastError}</div>}
      <div className="mt-2 flex flex-wrap items-center gap-1.5">
        <button className="flex items-center gap-1 text-[11.5px] text-muted hover:text-fg" onClick={() => setOpen(!open)} data-testid={`creative-deps-${c.id}`}>
          <ChevronDown className={cn('size-3.5 transition-transform', !open && '-rotate-90')} /> Bağımlılıklar ({c.dependencies.filter((d) => d.ok).length}/{c.dependencies.length})
        </button>
        <div className="flex-1" />
        {adapter && (
          <>
            <Button size="sm" variant="ghost" disabled={!!checking} onClick={() => check(false)} title="Dosya ve bağımlılıkları yeniden denetle">
              {checking === 'deps' ? <Loader2 className="animate-spin" /> : <Stethoscope />} Denetle
            </Button>
            {c.id !== 'z-image' && c.id !== 'composition-analysis' && (
              <Button size="sm" variant="ghost" data-testid={`creative-deep-${c.id}`} disabled={!!checking || c.availability === 'missing_deps'} onClick={() => check(true)} title="Kütüphanenin oluşturucusuyla gerçek, küçük bir kare üretir (geçici klasörde)">
                {checking === 'deep' ? <Loader2 className="animate-spin" /> : <CheckCircle2 />} Gerçek deneme
              </Button>
            )}
          </>
        )}
      </div>
      {open && (
        <ul className="mt-1.5 flex flex-col gap-0.5 text-[11.5px]">
          {c.dependencies.map((d) => (
            <li key={d.id} className="flex gap-1.5" data-dep={d.id} data-ok={String(d.ok)}>
              {d.ok ? <CheckCircle2 className="mt-0.5 size-3.5 shrink-0 text-ok" /> : <XCircle className={cn('mt-0.5 size-3.5 shrink-0', d.required ? 'text-danger' : 'text-subtle')} />}
              <span className="min-w-0 break-words">
                <span className="text-fg">{d.label}</span>
                {!d.required && <span className="text-subtle"> (isteğe bağlı)</span>}: <span className="text-muted">{d.detail}</span>
              </span>
            </li>
          ))}
          {c.location && <li className="break-all text-subtle">Konum: {c.location}</li>}
          <li className="break-words text-subtle">Lisans: {c.license.note}</li>
        </ul>
      )}
    </div>
  )
}

function RoutePreview({ caps }: { caps: CreativeCapability[] }) {
  const [task, setTask] = useState<CreativeTask>('social_visual')
  const [mode, setMode] = useState<'manual' | 'intelligent' | 'free'>('intelligent')
  const [d, setD] = useState<CreativeRouteDecision | null>(null)
  useEffect(() => {
    void call('creative:route', { task, mode })
      .then(setD)
      .catch((e) => toast.error(errorMessage(e)))
  }, [task, mode, caps])
  const name = (id: string | null): string => caps.find((c) => c.id === id)?.name ?? id ?? '—'
  return (
    <Card title="Yönlendirme önizlemesi" testId="creative-route">
      <div className="flex flex-wrap items-center gap-2 text-[12px]">
        <select data-testid="creative-route-task" value={task} onChange={(e) => setTask(e.target.value as CreativeTask)} className="h-7 rounded-md border border-border bg-panel-2 px-1.5 text-[12px] text-fg outline-none">
          {CREATIVE_TASKS.map((t) => (
            <option key={t} value={t}>
              {CREATIVE_TASK_LABEL[t]}
            </option>
          ))}
        </select>
        <select data-testid="creative-route-mode" value={mode} onChange={(e) => setMode(e.target.value as typeof mode)} className="h-7 rounded-md border border-border bg-panel-2 px-1.5 text-[12px] text-fg outline-none">
          <option value="manual">Manual</option>
          <option value="intelligent">Intelligent</option>
          <option value="free">Free</option>
        </select>
        {d && (
          <span data-testid="creative-route-chosen" data-chosen={d.chosen ?? ''} className={cn('font-medium', d.chosen ? 'text-fg' : 'text-warning')}>
            → {d.chosen ? name(d.chosen) : 'seçim yok'}
          </span>
        )}
      </div>
      {d && (
        <>
          <p data-testid="creative-route-note" className="mt-1.5 text-[11.5px] text-muted">
            {d.note}
          </p>
          {d.candidates.length > 0 && (
            <ul className="mt-1.5 flex flex-col gap-0.5 text-[11.5px]">
              {d.candidates.map((x) => (
                <li key={x.id} className={cn('break-words', x.eligible ? 'text-fg' : 'text-subtle line-through decoration-subtle/40')}>
                  {name(x.id)} — puan {x.score} · {x.reasons.join('; ')}
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </Card>
  )
}

function ManualChoices({ st, reload }: { st: CreativeStatus; reload(): void }) {
  const adapters = st.capabilities.filter((c) => c.integration === 'adapter')
  const tasks = CREATIVE_TASKS.filter((t) => adapters.some((c) => c.tasks.includes(t)))
  const set = (task: CreativeTask, id: string): void => {
    void call('creative:setManual', { task, id: id || null })
      .then(() => toast.info(`${CREATIVE_TASK_LABEL[task]}: ${id ? `Manual seçim ${id}` : 'Manual seçim kaldırıldı'}`))
      .catch((e) => toast.error(errorMessage(e)))
      .finally(reload)
  }
  return (
    <Card title="Manual mod görev seçimleri" testId="creative-manual">
      <p className="mb-2 text-[11.5px] text-muted">Manual modda yönlendirici seçim yapmaz; burada seçtiğiniz yetenek kullanılır ve kendiliğinden değiştirilmez. Seçim yoksa ajan yeteneği açıkça belirtmelidir.</p>
      <div className="grid grid-cols-1 gap-1.5 md:grid-cols-2">
        {tasks.map((t) => (
          <label key={t} className="flex items-center justify-between gap-2 text-[12px]">
            <span className="text-muted">{CREATIVE_TASK_LABEL[t]}</span>
            <select data-testid={`creative-manual-${t}`} value={st.settings.manual[t] ?? ''} onChange={(e) => set(t, e.target.value)} className="h-7 max-w-[220px] rounded-md border border-border bg-panel-2 px-1.5 text-[12px] text-fg outline-none">
              <option value="">— seçim yok —</option>
              {adapters
                .filter((c) => c.tasks.includes(t))
                .map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                    {c.availability !== 'available' ? ` (${AVAIL_LABEL[c.availability]})` : ''}
                  </option>
                ))}
            </select>
          </label>
        ))}
      </div>
    </Card>
  )
}

export function CreativeStudioView() {
  const { st, err, load, setEnabled } = useCreative()
  if (!st) return <div className="flex flex-1 items-center justify-center text-[13px] text-muted">{err ? `Yaratıcı yetenek kaydı alınamadı: ${err}` : 'Taranıyor…'}</div>
  const active = st.capabilities.filter((c) => c.integration === 'adapter' && c.availability === 'available').length
  const running = st.recent.filter((r) => r.status === 'running')
  return (
    <div data-testid="creative-view" className="min-h-0 flex-1 overflow-y-auto p-5">
      <div className="mx-auto flex max-w-6xl flex-col gap-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-[12px] text-muted">
            <Palette className="mr-1 inline size-3.5 text-accent" />
            {active} aktif yetenek · kayıtta {st.capabilities.length} yetenek · son tarama {relativeTime(st.scannedAt || Date.now())}. Kurulum ya da indirme yapılmaz; eksik bağımlılıklar yalnızca raporlanır.
          </p>
          <Button size="sm" variant="ghost" data-testid="creative-rescan" onClick={() => load(true)} title="Skill klasörlerini yeniden tara">
            <RefreshCw /> Yeniden tara
          </Button>
        </div>

        {running.length > 0 && (
          <Card title={`Çalışan yaratıcı işler (${running.length})`} testId="creative-running">
            {running.map((r) => (
              <div key={r.id} className="flex items-center justify-between text-[12px]">
                <span>
                  {r.capabilityId}
                  {r.task ? ` · ${CREATIVE_TASK_LABEL[r.task]}` : ''} · {relativeTime(r.startedAt)}
                </span>
                <Button size="sm" variant="ghost" onClick={() => void call('creative:cancel', { runId: r.id }).then(() => load())}>
                  <Square /> İptal
                </Button>
              </div>
            ))}
          </Card>
        )}

        {CREATIVE_CATEGORIES.map((cat) => {
          // Her yetenek yalnızca ANA kategorisinde kart olarak; diğer kategorilerinde kısa satır olarak görünür
          const caps = st.capabilities.filter((c) => c.categories.includes(cat))
          const allIntegrated = caps.filter((c) => c.integration === 'adapter')
          const integrated = allIntegrated.filter((c) => c.category === cat)
          const also = allIntegrated.filter((c) => c.category !== cat)
          const discovered = caps.filter((c) => c.integration !== 'adapter' && c.category === cat)
          const activeN = allIntegrated.filter((c) => c.availability === 'available').length
          return (
            <section key={cat} data-testid={`creative-cat-${cat}`} data-active={activeN}>
              <h3 className="mb-2 flex items-center gap-2 text-[13px] font-semibold">
                {CREATIVE_CATEGORY_LABEL[cat]}
                <span className="text-[11px] font-normal text-subtle">
                  {activeN} aktif / {allIntegrated.length} entegre
                </span>
              </h3>
              {also.length > 0 && (
                <div data-testid={`creative-also-${cat}`} className="mb-2 flex flex-wrap items-center gap-1.5 text-[12px] text-muted">
                  Bu kategoride de kullanılır:
                  {also.map((c) => (
                    <span key={c.id} data-cap={c.id} title={c.reason ?? c.description}>
                      <Badge tone={AVAIL_TONE[c.availability]}>
                        {c.name} · {AVAIL_LABEL[c.availability]}
                      </Badge>
                    </span>
                  ))}
                </div>
              )}
              {allIntegrated.length === 0 && (
                <div data-testid={`creative-empty-${cat}`} className="mb-2 rounded-lg border border-dashed border-border p-3 text-[12px] text-muted">
                  Bu kategoride entegre edilmiş yetenek yok.{CREATIVE_CATEGORY_GAP[cat] ? ` ${CREATIVE_CATEGORY_GAP[cat]}` : ''}
                </div>
              )}
              <div className="grid grid-cols-1 gap-2 lg:grid-cols-2">
                {integrated.map((c) => (
                  <CapabilityCard key={c.id} c={c} onToggle={(v) => setEnabled(c, v)} onChecked={() => load()} />
                ))}
              </div>
              {discovered.length > 0 && (
                <div className="mt-2">
                  <div className="mb-1 text-[11.5px] text-subtle">Keşfedildi, entegre edilmedi</div>
                  <div className="grid grid-cols-1 gap-2 lg:grid-cols-2">
                    {discovered.map((c) => (
                      <CapabilityCard key={c.id} c={c} onToggle={() => {}} onChecked={() => load()} />
                    ))}
                  </div>
                </div>
              )}
            </section>
          )
        })}

        <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
          <RoutePreview caps={st.capabilities} />
          <ManualChoices st={st} reload={() => load()} />
        </div>

        <Card title={`Son çalıştırmalar (${st.recent.length})`} testId="creative-recent">
          {st.recent.length === 0 ? (
            <p className="text-[12px] text-subtle">Henüz çalıştırma yok.</p>
          ) : (
            <ul className="flex flex-col gap-1 text-[12px]">
              {st.recent.map((r) => (
                <li key={r.id} className="flex flex-wrap gap-x-2 break-words">
                  <Badge tone={r.status === 'ok' ? 'ok' : r.status === 'running' ? 'accent' : r.status === 'cancelled' ? 'neutral' : 'danger'}>{r.status === 'ok' ? 'Tamam' : r.status === 'running' ? 'Çalışıyor' : r.status === 'cancelled' ? 'İptal' : 'Hata'}</Badge>
                  <span className="font-medium">{r.capabilityId}</span>
                  {r.task && <span className="text-muted">{CREATIVE_TASK_LABEL[r.task]}</span>}
                  <span className="text-subtle">{relativeTime(r.startedAt)}</span>
                  {r.finishedAt && <span className="text-subtle">{((r.finishedAt - r.startedAt) / 1000).toFixed(1)} sn</span>}
                  <span className="text-subtle">${r.costUsd.toFixed(2)}</span>
                  {r.outputs.length > 0 && <span className="text-muted">→ {r.outputs.slice(0, 3).join(', ')}{r.outputs.length > 3 ? ` +${r.outputs.length - 3}` : ''}</span>}
                  {r.error && <span className="text-danger">{r.error}</span>}
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </div>
  )
}

/** Ajan Yönetim Merkezi → Yaratıcı yetenekler sekmesi: kompakt tablo + etkinleştir/devre dışı bırak */
export function CreativeCapabilitiesTable() {
  const { st, err, setEnabled } = useCreative()
  if (!st) return <p className="p-6 text-[12px] text-subtle">{err ?? 'Yükleniyor…'}</p>
  return (
    <div data-testid="agents-creative" className="h-full overflow-auto p-4">
      <table className="w-full border-collapse text-[12px]">
        <thead>
          <tr className="border-b border-border text-left text-[11px] text-subtle">
            <th className="py-1.5 pr-2 font-medium">Yetenek / kategori</th>
            <th className="pr-2 font-medium">Durum</th>
            <th className="pr-2 font-medium">Bağlı model</th>
            <th className="pr-2 font-medium">Çalışma</th>
            <th className="pr-2 font-medium">Ücret</th>
            <th className="pr-2 font-medium">GPU/VRAM</th>
            <th className="pr-2 font-medium">Aktif</th>
            <th className="pr-2 font-medium">Son çalışma</th>
            <th className="pr-2 font-medium">Son hata</th>
            <th className="font-medium">Etkin</th>
          </tr>
        </thead>
        <tbody>
          {st.capabilities.map((c) => (
            <tr key={c.id} data-testid={`agents-creative-${c.id}`} data-availability={c.availability} className="border-b border-border/60 align-top">
              <td className="py-1.5 pr-2">
                <div className="font-medium">{c.name}</div>
                <div className="text-[11px] text-subtle">{c.categories.map((x) => CREATIVE_CATEGORY_LABEL[x]).join(', ')}</div>
              </td>
              <td className="pr-2" title={c.reason ?? ''}>
                <Badge tone={AVAIL_TONE[c.availability]}>{AVAIL_LABEL[c.availability]}</Badge>
              </td>
              <td className="max-w-[200px] truncate pr-2" title={c.models.join(', ')}>
                {c.models.join(', ') || '—'}
              </td>
              <td className="pr-2">{EXEC_LABEL[c.execMode]}</td>
              <td className="pr-2">{COST_LABEL[c.cost]}</td>
              <td className="pr-2" title={c.resources.basis}>
                {c.resources.gpu ? `≈${c.resources.vramMB} MB` : 'GPU yok'}
              </td>
              <td className="pr-2 tabular-nums">{c.stats.activeJobs}</td>
              <td className="pr-2">{c.stats.lastRunAt ? relativeTime(c.stats.lastRunAt) : '—'}</td>
              <td className="max-w-[220px] truncate pr-2 text-danger" title={c.stats.lastError ?? ''}>
                {c.stats.lastError ?? '—'}
              </td>
              <td>{c.integration === 'adapter' ? <Switch checked={c.enabled} onCheckedChange={(v) => setEnabled(c, v)} id={`agents-creative-toggle-${c.id}`} /> : <span className="text-[11px] text-subtle">—</span>}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
