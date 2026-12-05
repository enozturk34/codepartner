// Agent Dispatcher (Aşama 10.4): plan görevlerini bağımlılık sırasına göre alt ajanlara dağıtır.
// - Bir görev yalnızca tüm bağımlılıkları TAMAMLANDIYSA başlar; bağımlılığı başarısız/iptal/atlanmış/desteklenmeyen
//   görevler "skipped" olur (iş tekrarlanmaz, yarım girdiyle çalışılmaz).
// - 1.0.6: "yumuşak" bağımlılık — görsel/içerik (creative) ve araştırma görevlerinin başarısızlığı zinciri durdurmaz;
//   bağımlı görev, eksik girdiyi bilerek (ör. yer tutucu görsellerle) çalışır. Kod görevinin başarısızlığı yine durdurur.
// - Eşzamanlılık sınırı uygulanır; dosya yazan kod görevleri birbirleriyle aynı anda çalışmaz (dosya kilitleri ayrıca korunur);
//   aynı ajan anahtarına (yeniden kullanılan ajan) atanmış görevler sıralı çalışır.
// - Üst görevler (başka görevlerin parent'ı) gruplamadır, yürütülmez; durumu alt görevlerinden türetilir.
import type { PlanTask, PlanTaskStatus } from '@shared/orchestrator-types'
import { mt } from './i18n'

export interface TaskOutcome {
  status: 'completed' | 'failed' | 'cancelled'
  result: string | null
  error: string | null
}

export interface DispatchHooks {
  /** Görevi yürütür (alt ajan). `deps`: tamamlanmış doğrudan bağımlılıklar (grup bağımlılıkları alt görevlerine açılır);
   *  `missing`: tamamlanamamış yumuşak bağımlılıklar (görev bunlar olmadan devam eder) */
  run(task: PlanTask, deps: PlanTask[], missing: PlanTask[]): Promise<TaskOutcome>
  /** Görev durumları değişti (kalıcı kayıt + arayüz) */
  onChange(): void
  /** Yeni görev başlamadan önce: null → başla; metin → başlatma (ör. bütçe/ajan sınırı) ve görevi o gerekçeyle atla */
  gate(task: PlanTask): Promise<string | null>
  signal: AbortSignal
  maxConcurrent: number
}

const FAILED: readonly PlanTaskStatus[] = ['failed', 'cancelled', 'skipped', 'unsupported']
const PRIORITY = { high: 0, medium: 1, low: 2 } as const
/** İptalde uçuştaki görevler için azami bekleme (ms) */
const ABORT_GRACE_MS = 5000
const WRITERS = new Set(['code'])
/** Başarısızlığı bağımlı görevleri durdurmayan roller */
const SOFT = new Set(['creative', 'research'])
const blocks = (d: PlanTask): boolean => FAILED.includes(d.status) && !SOFT.has(d.role)
const settled = (d: PlanTask): boolean => d.status === 'completed' || (FAILED.includes(d.status) && SOFT.has(d.role))

/** Grup görevin alt görevleri (iç içe gruplar düzleştirilir) */
function leaves(tasks: PlanTask[], id: string, seen = new Set<string>()): PlanTask[] {
  if (seen.has(id)) return []
  seen.add(id)
  const kids = tasks.filter((t) => t.parentTaskId === id)
  if (!kids.length) return tasks.filter((t) => t.id === id)
  return kids.flatMap((k) => leaves(tasks, k.id, seen))
}

export function isGroupTask(tasks: PlanTask[], id: string): boolean {
  return tasks.some((t) => t.parentTaskId === id)
}

/** Grup durumunu alt görevlerinden türetir */
export function deriveGroupStatus(tasks: PlanTask[]): void {
  for (const g of tasks.filter((t) => isGroupTask(tasks, t.id))) {
    const ls = leaves(tasks, g.id)
    if (ls.every((l) => l.status === 'completed')) g.status = 'completed'
    else if (ls.some((l) => l.status === 'running')) g.status = 'running'
    else if (ls.every((l) => l.status !== 'pending' && l.status !== 'running')) g.status = ls.some((l) => l.status === 'cancelled') ? 'cancelled' : 'failed'
  }
}

export async function dispatch(tasks: PlanTask[], h: DispatchHooks): Promise<void> {
  const byId = new Map(tasks.map((t) => [t.id, t]))
  const running = new Map<string, Promise<void>>()
  const order = new Map(tasks.map((t, i) => [t.id, i]))
  const depLeaves = (t: PlanTask): PlanTask[] => t.dependencies.flatMap((d) => (isGroupTask(tasks, d) ? leaves(tasks, d) : [byId.get(d)!]))

  const settle = (): void => {
    // Bağımlılığı tamamlanamayan görevler atlanır (zincirleme)
    let changed = true
    while (changed) {
      changed = false
      for (const t of tasks) {
        if (t.status !== 'pending' || isGroupTask(tasks, t.id)) continue
        const bad = depLeaves(t).find(blocks)
        if (bad) {
          t.status = 'skipped'
          t.error = mt('mm1.disp.depFailed', { id: bad.id, status: bad.status })
          t.finishedAt = Date.now()
          changed = true
        }
      }
    }
    deriveGroupStatus(tasks)
  }

  const ready = (): PlanTask[] =>
    tasks
      .filter((t) => t.status === 'pending' && !isGroupTask(tasks, t.id) && depLeaves(t).every(settled))
      .sort((a, b) => PRIORITY[a.priority] - PRIORITY[b.priority] || order.get(a.id)! - order.get(b.id)!)

  let wake: (() => void) | null = null
  const kick = (): void => {
    const w = wake
    wake = null
    w?.()
  }
  h.signal.addEventListener('abort', kick, { once: true })

  settle()
  h.onChange()
  for (;;) {
    if (h.signal.aborted) {
      for (const t of tasks) {
        if (t.status === 'pending') {
          t.status = 'cancelled'
          t.error = mt('mm1.disp.cancelled')
          t.finishedAt = Date.now()
        }
      }
      deriveGroupStatus(tasks)
      h.onChange()
      // Uçuştaki görevlerin sonlanması için kısa süre beklenir; sinyale bağlı olmayan bir iş planı asılı bırakmaz
      let timer: ReturnType<typeof setTimeout> | undefined
      await Promise.race([Promise.allSettled(running.values()), new Promise<void>((r) => (timer = setTimeout(r, ABORT_GRACE_MS)))])
      clearTimeout(timer)
      for (const t of tasks) {
        if (t.status === 'running' && !isGroupTask(tasks, t.id)) {
          t.status = 'cancelled'
          t.error = mt('mm1.disp.cancelled')
          t.finishedAt = Date.now()
        }
      }
      deriveGroupStatus(tasks)
      h.onChange()
      break
    }
    for (const t of ready()) {
      if (running.size >= h.maxConcurrent) break
      const active = [...running.keys()].map((id) => byId.get(id)!)
      if (WRITERS.has(t.role) && active.some((a) => WRITERS.has(a.role))) continue
      if (active.some((a) => a.assignedAgent === t.assignedAgent)) continue
      // Çalışıyor olarak işaretle (gate beklenirken aynı görev tekrar seçilmez)
      t.status = 'running'
      t.startedAt = Date.now()
      const p = (async () => {
        const blocked = await h.gate(t)
        if (blocked) {
          t.status = 'skipped'
          t.error = blocked
          t.finishedAt = Date.now()
          return
        }
        h.onChange()
        let out: TaskOutcome
        try {
          const ds = depLeaves(t)
          out = await h.run(
            t,
            ds.filter((d) => d.status === 'completed'),
            ds.filter((d) => d.status !== 'completed')
          )
        } catch (err) {
          out = { status: h.signal.aborted ? 'cancelled' : 'failed', result: null, error: err instanceof Error ? err.message : String(err) }
        }
        t.status = out.status
        t.result = out.result
        t.error = out.error
        t.finishedAt = Date.now()
      })().finally(() => {
        running.delete(t.id)
        settle()
        h.onChange()
        kick()
      })
      running.set(t.id, p)
    }
    if (!running.size) break
    await new Promise<void>((r) => (wake = r))
  }
  // Kilitlenme (olmamalı): bekleyen görev kaldıysa atlanır
  for (const t of tasks) {
    if (t.status === 'pending' && !isGroupTask(tasks, t.id)) {
      t.status = 'skipped'
      t.error = t.error ?? mt('mm1.disp.depsUnmet')
      t.finishedAt = Date.now()
    }
  }
  deriveGroupStatus(tasks)
  h.onChange()
}
