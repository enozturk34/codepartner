// Model Performansı (Aşama 9.1): yalnızca gerçek kullanımdan türetilen ölçümler ve kontrollü benchmark.
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Gauge, Play, RefreshCw, Square, AlertTriangle } from 'lucide-react'
import type { BenchmarkState, BenchmarkTask, ModelPerfRow, ModelRef, PerfHighlight, PerformanceReport, TaskCategory } from '@shared/types'
import { call, errorMessage } from '../../lib/api'
import { toast } from '../../stores/toast'
import { useApp } from '../../stores/app'
import { allModels, formatCost, useModels } from '../../stores/models'
import { cn, formatTokens } from '../../lib/utils'
import { Button } from '../ui/button'
import { Badge, Input } from '../ui/primitives'
import { Card } from '../agents/charts'

export const CATEGORY_LABEL: Record<TaskCategory, string> = {
  architecture: 'Software Architecture',
  codegen: 'Code Generation',
  bugfix: 'Bug Fixing',
  refactor: 'Refactoring',
  review: 'Code Review',
  testing: 'Testing',
  research: 'Research',
  docs: 'Documentation',
  browser: 'Browser Automation',
  computer: 'Computer Use'
}

const pct = (v: number | null): string => (v === null ? '—' : `%${Math.round(v * 100)}`)
const dur = (ms: number | null): string => (ms === null ? '—' : ms < 60_000 ? `${(ms / 1000).toFixed(1)} sn` : `${(ms / 60_000).toFixed(1)} dk`)
const money = (v: number | null): string => (v === null ? '—' : formatCost(v))
const tok = (v: number | null): string => (v === null ? '—' : formatTokens(Math.round(v)))

function Highlight({ title, h, fmt, note, testId }: { title: string; h: PerfHighlight | null; fmt: (v: number) => string; note: string; testId: string }) {
  return (
    <div data-testid={testId} className="rounded-lg border border-border bg-panel p-3">
      <div className="text-[11px] text-subtle">{title}</div>
      {h ? (
        <>
          <div className="mt-1 truncate text-[15px] font-semibold" title={`${h.providerId} / ${h.modelId}`}>
            {h.modelId}
          </div>
          <div className="text-[12px] text-accent">
            {fmt(h.value)} <span className="text-subtle">· örneklem {h.sample}</span>
          </div>
        </>
      ) : (
        <div className="mt-1 text-[12px] text-muted">Yeterli veri yok</div>
      )}
      <div className="mt-1 text-[10.5px] text-subtle">{note}</div>
    </div>
  )
}

/** Maliyet / başarı dağılım grafiği (SVG) */
function CostSuccessChart({ rows }: { rows: ModelPerfRow[] }) {
  const pts = rows.filter((r) => r.successRate !== null && r.costPerCompletedTask !== null)
  if (!pts.length) return <p className="py-6 text-center text-[12px] text-subtle">Hem başarı oranı hem maliyeti bilinen model yok</p>
  const maxCost = Math.max(...pts.map((p) => p.costPerCompletedTask!), 0.0001)
  const W = 520
  const H = 200
  const L = 48
  const B = 26
  return (
    <svg data-testid="chart-cost-success" viewBox={`0 0 ${W} ${H}`} className="w-full">
      <line x1={L} y1={H - B} x2={W - 8} y2={H - B} className="stroke-border" />
      <line x1={L} y1={8} x2={L} y2={H - B} className="stroke-border" />
      <text x={L - 6} y={14} textAnchor="end" fontSize={10} className="fill-subtle">
        %100
      </text>
      <text x={L - 6} y={H - B} textAnchor="end" fontSize={10} className="fill-subtle">
        %0
      </text>
      <text x={W - 8} y={H - 8} textAnchor="end" fontSize={10} className="fill-subtle">
        {formatCost(maxCost)} / tamamlanan görev
      </text>
      <text x={L} y={H - 8} fontSize={10} className="fill-subtle">
        $0
      </text>
      {pts.map((p) => {
        const x = L + (p.costPerCompletedTask! / maxCost) * (W - L - 16)
        const y = 8 + (1 - p.successRate!) * (H - B - 8)
        return (
          <g key={`${p.providerId}:${p.modelId}`}>
            <title>{`${p.modelId}: başarı ${pct(p.successRate)}, ${formatCost(p.costPerCompletedTask!)}/görev, ${p.tasks} görev`}</title>
            <circle cx={x} cy={y} r={Math.min(10, 3 + p.tasks)} className={p.locality === 'local' ? 'fill-ok/70' : 'fill-accent/70'} />
            <text x={x > W - 150 ? x - 8 : x + 8} y={y + 3} fontSize={10} textAnchor={x > W - 150 ? 'end' : 'start'} className="fill-muted">
              {p.modelId.length > 22 ? `${p.modelId.slice(0, 21)}…` : p.modelId}
            </text>
          </g>
        )
      })}
    </svg>
  )
}

export function PerformanceView() {
  const projects = useApp((s) => s.projects)
  const activeProjectId = useApp((s) => s.activeProjectId)
  const [projectId, setProjectId] = useState<string>('')
  const [category, setCategory] = useState<TaskCategory | ''>('')
  const [report, setReport] = useState<PerformanceReport | null>(null)
  const [loading, setLoading] = useState(false)
  const load = useCallback(async () => {
    setLoading(true)
    try {
      setReport(await call('performance:report', { filters: { ...(projectId ? { projectId } : {}), ...(category ? { category } : {}) } }))
    } catch (err) {
      toast.error(errorMessage(err))
    } finally {
      setLoading(false)
    }
  }, [projectId, category])
  useEffect(() => {
    void load()
  }, [load])
  const t = report?.thresholds
  return (
    <div data-testid="performance-view" className="flex min-h-0 flex-1 flex-col">
      <div className="flex flex-wrap items-center gap-2 border-b border-border px-4 py-2">
        <Gauge className="size-4 text-accent" />
        <h2 className="text-[14px] font-semibold">Model Performansı</h2>
        <span className="text-[11.5px] text-subtle">Yalnızca gerçek görevlerden ölçülür; veri yoksa tahmin yapılmaz.</span>
        <div className="flex-1" />
        <select data-testid="perf-project" value={projectId} onChange={(e) => setProjectId(e.target.value)} className="h-7 rounded-md border border-border bg-panel-2 px-1.5 text-[12px]">
          <option value="">Tüm projeler</option>
          {projects.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
        <select data-testid="perf-category" value={category} onChange={(e) => setCategory(e.target.value as TaskCategory | '')} className="h-7 rounded-md border border-border bg-panel-2 px-1.5 text-[12px]">
          <option value="">Tüm görev türleri</option>
          {(Object.keys(CATEGORY_LABEL) as TaskCategory[]).map((c) => (
            <option key={c} value={c}>
              {CATEGORY_LABEL[c]}
            </option>
          ))}
        </select>
        <Button size="sm" variant="ghost" onClick={() => void load()}>
          <RefreshCw className={cn(loading && 'animate-spin')} /> Yenile
        </Button>
      </div>
      <div className="min-h-0 flex-1 overflow-auto p-4">
        {!report ? (
          <p className="text-[12px] text-subtle">Yükleniyor…</p>
        ) : (
          <>
            <div className="grid grid-cols-2 gap-2 xl:grid-cols-4">
              <Highlight testId="hl-success" title="En başarılı" h={report.highlights.mostSuccessful} fmt={(v) => `başarı ${pct(v)}`} note={`en az ${t!.minTasks} sonuçlanan görev`} />
              <Highlight testId="hl-economic" title="En ekonomik" h={report.highlights.mostEconomical} fmt={(v) => `${formatCost(v)} / tamamlanan görev`} note="API maliyeti; yerel modellerde donanım/enerji maliyeti dahil değil" />
              <Highlight testId="hl-fastest" title="En hızlı" h={report.highlights.fastest} fmt={(v) => `ort. ${dur(v)}`} note={`en az ${t!.minTasks} sonuçlanan görev`} />
              <Highlight testId="hl-tools" title="En iyi tool calling" h={report.highlights.bestToolCalling} fmt={(v) => `araç başarısı ${pct(v)}`} note={`en az ${t!.minToolCalls} araç çağrısı`} />
            </div>
            <Card title="Model karşılaştırması" className="mt-3">
              {report.rows.length === 0 ? (
                <p data-testid="perf-empty" className="py-4 text-center text-[12px] text-subtle">
                  Henüz sonuçlanmış görev yok. Sohbette görev verin veya aşağıdan kontrollü benchmark başlatın.
                </p>
              ) : (
                <div className="overflow-auto">
                  <table data-testid="perf-table" className="w-full text-[11.5px]">
                    <thead className="text-left text-subtle">
                      <tr>
                        {['Model', 'Görev', 'Başarı', 'Test başarısı', 'Araç başarısı', 'Ort. süre', 'Ort. giriş', 'Ort. çıkış', 'Önbellek isabeti', 'Ort. maliyet', 'Maliyet/görev', 'Tekrar'].map((h) => (
                          <th key={h} className="whitespace-nowrap pr-3 font-medium">
                            {h}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {report.rows.map((r) => (
                        <tr key={`${r.providerId}:${r.modelId}`} data-testid="perf-row" className="border-t border-border">
                          <td className="max-w-[220px] truncate py-1 pr-3" title={`${r.providerId} / ${r.modelId}`}>
                            <Badge tone={r.locality === 'local' ? 'ok' : 'accent'}>{r.locality === 'local' ? 'yerel' : 'bulut'}</Badge> {r.modelId}
                          </td>
                          <td className="pr-3" title={`${r.completed} tamamlandı, ${r.failed} başarısız, ${r.cancelled} iptal`}>
                            {r.completed}/{r.tasks}
                            {r.cancelled ? <span className="text-subtle"> (+{r.cancelled} iptal)</span> : null}
                          </td>
                          <td className="pr-3">{pct(r.successRate)}</td>
                          <td className="pr-3" title={`${r.testRuns} test/derleme komutu`}>
                            {pct(r.testSuccessRate)}
                          </td>
                          <td className="pr-3" title={`${r.toolCalls} araç çağrısı`}>
                            {pct(r.toolSuccessRate)}
                          </td>
                          <td className="pr-3">{dur(r.avgDurationMs)}</td>
                          <td className="pr-3">{tok(r.avgInputTokens)}</td>
                          <td className="pr-3">{tok(r.avgOutputTokens)}</td>
                          <td className="pr-3">{pct(r.cacheHitRate)}</td>
                          <td className="pr-3">{money(r.avgCostUsd)}</td>
                          <td className="pr-3" title={r.costUnknownTasks ? `${r.costUnknownTasks} görevin maliyeti bilinmiyor` : undefined}>
                            {money(r.costPerCompletedTask)}
                            {r.costUnknownTasks ? ' ?' : ''}
                          </td>
                          <td className="pr-3">{r.retries}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </Card>
            <div className="mt-3 grid gap-3 xl:grid-cols-2">
              <Card title={`Görev türüne göre en iyi model (en az ${t!.minCategoryTasks} görev)`}>
                <table data-testid="perf-categories" className="w-full text-[12px]">
                  <tbody>
                    {report.bestByCategory.map((b) => (
                      <tr key={b.category} className="border-t border-border">
                        <td className="py-1 pr-2 text-muted">{CATEGORY_LABEL[b.category]}</td>
                        <td className="truncate">{b.best ? `${b.best.modelId} — ${pct(b.best.value)} (${b.best.sample} görev)` : <span className="text-subtle">yetersiz veri</span>}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </Card>
              <Card title="Maliyet / başarı karşılaştırması">
                <CostSuccessChart rows={report.rows} />
              </Card>
            </div>
            <BenchmarkPanel projectId={projectId || activeProjectId} onDone={() => void load()} />
          </>
        )}
      </div>
    </div>
  )
}

function BenchmarkPanel({ projectId, onDone }: { projectId: string | null; onDone: () => void }) {
  const statuses = useModels((s) => s.statuses)
  const models = useMemo(() => allModels(statuses).filter((m) => m.capabilities.tools !== 'no'), [statuses])
  const cloudIds = useMemo(() => new Set(statuses.filter((s) => s.locality === 'cloud').map((s) => s.providerId)), [statuses])
  const [tasks, setTasks] = useState<BenchmarkTask[]>([])
  const [selModels, setSelModels] = useState<string[]>([])
  const [selTasks, setSelTasks] = useState<string[]>([])
  const [budget, setBudget] = useState('')
  const [ack, setAck] = useState(false)
  const [state, setState] = useState<BenchmarkState | null>(null)
  useEffect(() => {
    void call('benchmark:tasks').then((t) => {
      setTasks(t)
      setSelTasks(t.map((x) => x.id))
    })
    void call('benchmark:status').then(setState)
  }, [])
  useEffect(() => {
    if (!state?.running) return
    const id = setInterval(async () => {
      const s = await call('benchmark:status').catch(() => null)
      setState(s)
      if (s && !s.running) onDone()
    }, 1500)
    return () => clearInterval(id)
  }, [state?.running, onDone])
  const refs: ModelRef[] = selModels.map((k) => {
    const [providerId, ...rest] = k.split('::')
    return { providerId: providerId!, modelId: rest.join('::') }
  })
  const hasCloud = refs.some((r) => cloudIds.has(r.providerId))
  const start = async (): Promise<void> => {
    if (!projectId) return void toast.error('Önce bir proje açın veya seçin.')
    try {
      setState(await call('benchmark:start', { projectId, models: refs, taskIds: selTasks, budgetUsd: budget.trim() ? Number(budget.replace(',', '.')) : null, ack }))
      toast.success('Benchmark başlatıldı.')
    } catch (err) {
      toast.error(errorMessage(err))
    }
  }
  const toggle = (list: string[], set: (v: string[]) => void, v: string): void => set(list.includes(v) ? list.filter((x) => x !== v) : [...list, v])
  return (
    <Card title="Kontrollü benchmark" className="mt-3" testId="benchmark-panel">
      <p className="mb-2 text-[12px] text-muted">
        Seçilen modeller aynı salt okunur görevleri (dosya değiştirme ve komut çalıştırma yok) ayrı oturumlarda sırayla çalıştırır; sonuçlar yukarıdaki ölçümlere gerçek görev olarak eklenir.
      </p>
      <div className="grid gap-3 md:grid-cols-2">
        <div>
          <div className="mb-1 text-[11px] font-semibold text-subtle">Modeller</div>
          <div className="max-h-40 space-y-0.5 overflow-auto text-[12px]">
            {models.length === 0 && <p className="text-subtle">Kullanılabilir model yok.</p>}
            {models.map((m) => {
              const k = `${m.providerId}::${m.id}`
              return (
                <label key={k} className="flex items-center gap-1.5">
                  <input data-testid="bench-model" type="checkbox" checked={selModels.includes(k)} onChange={() => toggle(selModels, setSelModels, k)} />
                  <Badge tone={cloudIds.has(m.providerId) ? 'accent' : 'ok'}>{cloudIds.has(m.providerId) ? 'bulut' : 'yerel'}</Badge>
                  {m.displayName}
                </label>
              )
            })}
          </div>
        </div>
        <div>
          <div className="mb-1 text-[11px] font-semibold text-subtle">Görevler</div>
          {tasks.map((t) => (
            <label key={t.id} className="flex items-center gap-1.5 text-[12px]" title={t.prompt}>
              <input type="checkbox" checked={selTasks.includes(t.id)} onChange={() => toggle(selTasks, setSelTasks, t.id)} />
              {t.title} <span className="text-subtle">({CATEGORY_LABEL[t.category]})</span>
            </label>
          ))}
          <label className="mt-2 flex items-center gap-2 text-[12px]">
            Bütçe sınırı ($)
            <Input data-testid="bench-budget" value={budget} onChange={(e) => setBudget(e.target.value)} placeholder={hasCloud ? 'zorunlu' : 'yerel: isteğe bağlı'} className="h-7 w-28" />
          </label>
        </div>
      </div>
      {hasCloud && (
        <label className="mt-2 flex items-start gap-2 rounded-md border border-warning/40 bg-warning/10 p-2 text-[12px] text-warning">
          <input data-testid="bench-ack" type="checkbox" checked={ack} onChange={(e) => setAck(e.target.checked)} className="mt-0.5" />
          <span>
            <AlertTriangle className="mr-1 inline size-3.5" />
            Bulut modelleri <b>ücretli kullanım</b> oluşturur ve proje dosyalarının içeriği seçilen sağlayıcıya gönderilir. Bütçe sınırına ulaşılınca kalan görevler çalıştırılmaz
            (sürmekte olan çağrı tamamlanır). Onaylıyorum.
          </span>
        </label>
      )}
      <div className="mt-2 flex gap-2">
        <Button data-testid="bench-start" size="sm" variant="primary" disabled={state?.running || !refs.length || !selTasks.length || (hasCloud && (!ack || !budget.trim()))} onClick={() => void start()}>
          <Play /> Benchmark başlat ({refs.length * selTasks.length} görev)
        </Button>
        {state?.running && (
          <Button size="sm" variant="danger" onClick={() => void call('benchmark:cancel').then(() => call('benchmark:status').then(setState))}>
            <Square /> Durdur
          </Button>
        )}
      </div>
      {state && (
        <div className="mt-2 text-[12px]">
          <div className="text-muted">
            {state.running ? 'Çalışıyor' : 'Bitti'} · harcanan {formatCost(state.spentUsd)}
            {state.budgetUsd !== null ? ` / $${state.budgetUsd.toFixed(2)}` : ''}
          </div>
          <ul className="mt-1 space-y-0.5">
            {state.items.map((i) => (
              <li key={i.sessionId} data-testid="bench-item" data-status={i.status} className="flex gap-2">
                <Badge tone={i.status === 'completed' ? 'ok' : i.status === 'failed' ? 'danger' : i.status === 'running' ? 'accent' : 'neutral'}>{i.status}</Badge>
                <span className="truncate">
                  {i.modelId} — {tasks.find((t) => t.id === i.taskId)?.title ?? i.taskId}
                </span>
                {i.error && <span className="truncate text-subtle">{i.error}</span>}
              </li>
            ))}
          </ul>
        </div>
      )}
    </Card>
  )
}
