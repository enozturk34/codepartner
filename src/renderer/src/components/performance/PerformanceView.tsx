// Model Performansı (Aşama 9.1): yalnızca gerçek kullanımdan türetilen ölçümler ve kontrollü benchmark.
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Gauge, Play, RefreshCw, Square, AlertTriangle } from 'lucide-react'
import type { BenchmarkState, BenchmarkTask, ModelPerfRow, ModelRef, PerfHighlight, PerformanceReport, TaskCategory } from '@shared/types'
import { call, errorMessage } from '../../lib/api'
import { toast } from '../../stores/toast'
import { useApp } from '../../stores/app'
import { allModels, formatCost, useModels } from '../../stores/models'
import { cn, formatTokens } from '../../lib/utils'
import { t as tg, useT } from '../../lib/i18n'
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
const dur = (ms: number | null): string => (ms === null ? '—' : ms < 60_000 ? `${(ms / 1000).toFixed(1)} ${tg('common.secondsShort')}` : `${(ms / 60_000).toFixed(1)} ${tg('shell.ResourcesView.minShort')}`)
const money = (v: number | null): string => (v === null ? '—' : formatCost(v))
const tok = (v: number | null): string => (v === null ? '—' : formatTokens(Math.round(v)))

function Highlight({ title, h, fmt, note, testId }: { title: string; h: PerfHighlight | null; fmt: (v: number) => string; note: string; testId: string }) {
  const t = useT()
  return (
    <div data-testid={testId} className="rounded-lg border border-border bg-panel p-3">
      <div className="text-[11px] text-subtle">{title}</div>
      {h ? (
        <>
          <div className="mt-1 truncate text-[15px] font-semibold" title={`${h.providerId} / ${h.modelId}`}>
            {h.modelId}
          </div>
          <div className="text-[12px] text-accent">
            {fmt(h.value)} <span className="text-subtle">· {t('shell.PerformanceView.sample', { n: h.sample })}</span>
          </div>
        </>
      ) : (
        <div className="mt-1 text-[12px] text-muted">{t('shell.PerformanceView.noData')}</div>
      )}
      <div className="mt-1 text-[10.5px] text-subtle">{note}</div>
    </div>
  )
}

/** Maliyet / başarı dağılım grafiği (SVG) */
function CostSuccessChart({ rows }: { rows: ModelPerfRow[] }) {
  const t = useT()
  const pts = rows.filter((r) => r.successRate !== null && r.costPerCompletedTask !== null)
  if (!pts.length) return <p className="py-6 text-center text-[12px] text-subtle">{t('shell.PerformanceView.noChartData')}</p>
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
        {t('shell.PerformanceView.perCompletedTask', { v: formatCost(maxCost) })}
      </text>
      <text x={L} y={H - 8} fontSize={10} className="fill-subtle">
        $0
      </text>
      {pts.map((p) => {
        const x = L + (p.costPerCompletedTask! / maxCost) * (W - L - 16)
        const y = 8 + (1 - p.successRate!) * (H - B - 8)
        return (
          <g key={`${p.providerId}:${p.modelId}`}>
            <title>{t('shell.PerformanceView.pointTip', { model: p.modelId, rate: pct(p.successRate), cost: formatCost(p.costPerCompletedTask!), tasks: p.tasks })}</title>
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
  const t = useT()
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
  const th = report?.thresholds
  const headers = [
    t('shell.PerformanceView.colModel'),
    t('shell.PerformanceView.colTasks'),
    t('shell.PerformanceView.colSuccess'),
    t('shell.PerformanceView.colTestSuccess'),
    t('shell.PerformanceView.colToolSuccess'),
    t('shell.PerformanceView.colAvgTime'),
    t('shell.PerformanceView.colAvgIn'),
    t('shell.PerformanceView.colAvgOut'),
    t('shell.PerformanceView.colCacheHit'),
    t('shell.PerformanceView.colAvgCost'),
    t('shell.PerformanceView.colCostPerTask'),
    t('shell.PerformanceView.colRetries')
  ]
  return (
    <div data-testid="performance-view" className="flex min-h-0 flex-1 flex-col">
      <div className="flex flex-wrap items-center gap-2 border-b border-border px-4 py-2">
        <Gauge className="size-4 text-accent" />
        <h2 className="text-[14px] font-semibold">{t('shell.Sidebar.navPerformance')}</h2>
        <span className="text-[11.5px] text-subtle">{t('shell.PerformanceView.subtitle')}</span>
        <div className="flex-1" />
        <select data-testid="perf-project" value={projectId} onChange={(e) => setProjectId(e.target.value)} className="h-7 rounded-md border border-border bg-panel-2 px-1.5 text-[12px]">
          <option value="">{t('shell.PerformanceView.allProjects')}</option>
          {projects.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
        <select data-testid="perf-category" value={category} onChange={(e) => setCategory(e.target.value as TaskCategory | '')} className="h-7 rounded-md border border-border bg-panel-2 px-1.5 text-[12px]">
          <option value="">{t('shell.PerformanceView.allCategories')}</option>
          {(Object.keys(CATEGORY_LABEL) as TaskCategory[]).map((c) => (
            <option key={c} value={c}>
              {CATEGORY_LABEL[c]}
            </option>
          ))}
        </select>
        <Button size="sm" variant="ghost" onClick={() => void load()}>
          <RefreshCw className={cn(loading && 'animate-spin')} /> {t('common.refresh')}
        </Button>
      </div>
      <div className="min-h-0 flex-1 overflow-auto p-4">
        {!report ? (
          <p className="text-[12px] text-subtle">{t('shell.PerformanceView.loading')}</p>
        ) : (
          <>
            <div className="grid grid-cols-2 gap-2 xl:grid-cols-4">
              <Highlight testId="hl-success" title={t('shell.PerformanceView.hlSuccess')} h={report.highlights.mostSuccessful} fmt={(v) => t('shell.PerformanceView.successFmt', { v: pct(v) })} note={t('shell.PerformanceView.minTasksNote', { n: th!.minTasks })} />
              <Highlight testId="hl-economic" title={t('shell.PerformanceView.hlEconomic')} h={report.highlights.mostEconomical} fmt={(v) => t('shell.PerformanceView.perCompletedTask', { v: formatCost(v) })} note={t('shell.PerformanceView.econNote')} />
              <Highlight testId="hl-fastest" title={t('shell.PerformanceView.hlFastest')} h={report.highlights.fastest} fmt={(v) => t('shell.PerformanceView.avgFmt', { v: dur(v) })} note={t('shell.PerformanceView.minTasksNote', { n: th!.minTasks })} />
              <Highlight testId="hl-tools" title={t('shell.PerformanceView.hlTools')} h={report.highlights.bestToolCalling} fmt={(v) => t('shell.PerformanceView.toolsFmt', { v: pct(v) })} note={t('shell.PerformanceView.toolsNote', { n: th!.minToolCalls })} />
            </div>
            <Card title={t('shell.PerformanceView.compareTitle')} className="mt-3">
              {report.rows.length === 0 ? (
                <p data-testid="perf-empty" className="py-4 text-center text-[12px] text-subtle">
                  {t('shell.PerformanceView.emptyRows')}
                </p>
              ) : (
                <div className="overflow-auto">
                  <table data-testid="perf-table" className="w-full text-[11.5px]">
                    <thead className="text-left text-subtle">
                      <tr>
                        {headers.map((h) => (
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
                            <Badge tone={r.locality === 'local' ? 'ok' : 'accent'}>{r.locality === 'local' ? t('shell.PerformanceView.local') : t('shell.PerformanceView.cloud')}</Badge> {r.modelId}
                          </td>
                          <td className="pr-3" title={t('shell.PerformanceView.rowTasksTip', { completed: r.completed, failed: r.failed, cancelled: r.cancelled })}>
                            {r.completed}/{r.tasks}
                            {r.cancelled ? <span className="text-subtle"> {t('shell.PerformanceView.cancelledPlus', { n: r.cancelled })}</span> : null}
                          </td>
                          <td className="pr-3">{pct(r.successRate)}</td>
                          <td className="pr-3" title={t('shell.PerformanceView.testRunsTip', { n: r.testRuns })}>
                            {pct(r.testSuccessRate)}
                          </td>
                          <td className="pr-3" title={t('shell.PerformanceView.toolCallsTip', { n: r.toolCalls })}>
                            {pct(r.toolSuccessRate)}
                          </td>
                          <td className="pr-3">{dur(r.avgDurationMs)}</td>
                          <td className="pr-3">{tok(r.avgInputTokens)}</td>
                          <td className="pr-3">{tok(r.avgOutputTokens)}</td>
                          <td className="pr-3">{pct(r.cacheHitRate)}</td>
                          <td className="pr-3">{money(r.avgCostUsd)}</td>
                          <td className="pr-3" title={r.costUnknownTasks ? t('shell.PerformanceView.costUnknownTip', { n: r.costUnknownTasks }) : undefined}>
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
              <Card title={t('shell.PerformanceView.bestByCategory', { n: th!.minCategoryTasks })}>
                <table data-testid="perf-categories" className="w-full text-[12px]">
                  <tbody>
                    {report.bestByCategory.map((b) => (
                      <tr key={b.category} className="border-t border-border">
                        <td className="py-1 pr-2 text-muted">{CATEGORY_LABEL[b.category]}</td>
                        <td className="truncate">{b.best ? t('shell.PerformanceView.bestInfo', { model: b.best.modelId, pct: pct(b.best.value), n: b.best.sample }) : <span className="text-subtle">{t('shell.PerformanceView.insufficient')}</span>}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </Card>
              <Card title={t('shell.PerformanceView.costChartTitle')}>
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
  const t = useT()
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
    void call('benchmark:tasks').then((list) => {
      setTasks(list)
      setSelTasks(list.map((x) => x.id))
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
    if (!projectId) return void toast.error(t('shell.PerformanceView.needProject'))
    try {
      setState(await call('benchmark:start', { projectId, models: refs, taskIds: selTasks, budgetUsd: budget.trim() ? Number(budget.replace(',', '.')) : null, ack }))
      toast.success(t('shell.PerformanceView.started'))
    } catch (err) {
      toast.error(errorMessage(err))
    }
  }
  const toggle = (list: string[], set: (v: string[]) => void, v: string): void => set(list.includes(v) ? list.filter((x) => x !== v) : [...list, v])
  return (
    <Card title={t('shell.PerformanceView.benchTitle')} className="mt-3" testId="benchmark-panel">
      <p className="mb-2 text-[12px] text-muted">
        {t('shell.PerformanceView.benchIntro')}
      </p>
      <div className="grid gap-3 md:grid-cols-2">
        <div>
          <div className="mb-1 text-[11px] font-semibold text-subtle">{t('shell.PerformanceView.models')}</div>
          <div className="max-h-40 space-y-0.5 overflow-auto text-[12px]">
            {models.length === 0 && <p className="text-subtle">{t('shell.PerformanceView.noModels')}</p>}
            {models.map((m) => {
              const k = `${m.providerId}::${m.id}`
              return (
                <label key={k} className="flex items-center gap-1.5">
                  <input data-testid="bench-model" type="checkbox" checked={selModels.includes(k)} onChange={() => toggle(selModels, setSelModels, k)} />
                  <Badge tone={cloudIds.has(m.providerId) ? 'accent' : 'ok'}>{cloudIds.has(m.providerId) ? t('shell.PerformanceView.cloud') : t('shell.PerformanceView.local')}</Badge>
                  {m.displayName}
                </label>
              )
            })}
          </div>
        </div>
        <div>
          <div className="mb-1 text-[11px] font-semibold text-subtle">{t('shell.PerformanceView.tasks')}</div>
          {tasks.map((task) => (
            <label key={task.id} className="flex items-center gap-1.5 text-[12px]" title={task.prompt}>
              <input type="checkbox" checked={selTasks.includes(task.id)} onChange={() => toggle(selTasks, setSelTasks, task.id)} />
              {task.title} <span className="text-subtle">({CATEGORY_LABEL[task.category]})</span>
            </label>
          ))}
          <label className="mt-2 flex items-center gap-2 text-[12px]">
            {t('shell.PerformanceView.budget')}
            <Input data-testid="bench-budget" value={budget} onChange={(e) => setBudget(e.target.value)} placeholder={hasCloud ? t('shell.PerformanceView.budgetRequired') : t('shell.PerformanceView.budgetOptional')} className="h-7 w-28" />
          </label>
        </div>
      </div>
      {hasCloud && (
        <label className="mt-2 flex items-start gap-2 rounded-md border border-warning/40 bg-warning/10 p-2 text-[12px] text-warning">
          <input data-testid="bench-ack" type="checkbox" checked={ack} onChange={(e) => setAck(e.target.checked)} className="mt-0.5" />
          <span>
            <AlertTriangle className="mr-1 inline size-3.5" />
            {t('shell.PerformanceView.cloudWarnPre')} <b>{t('shell.PerformanceView.cloudWarnBold')}</b> {t('shell.PerformanceView.cloudWarnPost')}
          </span>
        </label>
      )}
      <div className="mt-2 flex gap-2">
        <Button data-testid="bench-start" size="sm" variant="primary" disabled={state?.running || !refs.length || !selTasks.length || (hasCloud && (!ack || !budget.trim()))} onClick={() => void start()}>
          <Play /> {t('shell.PerformanceView.startBench', { n: refs.length * selTasks.length })}
        </Button>
        {state?.running && (
          <Button size="sm" variant="danger" onClick={() => void call('benchmark:cancel').then(() => call('benchmark:status').then(setState))}>
            <Square /> {t('shell.PerformanceView.stop')}
          </Button>
        )}
      </div>
      {state && (
        <div className="mt-2 text-[12px]">
          <div className="text-muted">
            {t('shell.PerformanceView.statusLine', { state: state.running ? t('shell.PerformanceView.stateRunning') : t('shell.PerformanceView.stateDone'), cost: formatCost(state.spentUsd) })}
            {state.budgetUsd !== null ? ` / $${state.budgetUsd.toFixed(2)}` : ''}
          </div>
          <ul className="mt-1 space-y-0.5">
            {state.items.map((i) => (
              <li key={i.sessionId} data-testid="bench-item" data-status={i.status} className="flex gap-2">
                <Badge tone={i.status === 'completed' ? 'ok' : i.status === 'failed' ? 'danger' : i.status === 'running' ? 'accent' : 'neutral'}>{i.status}</Badge>
                <span className="truncate">
                  {i.modelId} — {tasks.find((task) => task.id === i.taskId)?.title ?? i.taskId}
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
