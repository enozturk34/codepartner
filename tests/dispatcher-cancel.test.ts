// İptal: dispatcher bekleyen görevleri 'cancelled' yapar ve sinyale bağlı olmayan görevi beklemeden döner.
import { describe, it, expect } from 'vitest'
import { dispatch } from '../src/main/agent/orchestrator/dispatcher'
import type { PlanTask } from '../src/shared/orchestrator-types'

const mk = (id: string, deps: string[] = []): PlanTask =>
  ({ id, title: id, description: '', parentTaskId: null, assignedAgent: `a-${id}`, role: 'research', requiredCapability: null, preferredModel: null, modelNote: null, dependencies: deps, expectedOutput: '', completionCriteria: '', priority: 'medium', estimatedCostUsd: null, status: 'pending', agentId: null, result: null, error: null, startedAt: null, finishedAt: null }) as PlanTask

describe('dispatcher iptali', () => {
  it('çalışan ve bekleyen görevler iptal edilir; dispatch asılı kalmaz', async () => {
    const tasks = [mk('T1'), mk('T2', ['T1'])]
    const ac = new AbortController()
    const started = Date.now()
    const p = dispatch(tasks, {
      run: () => new Promise(() => {}), // sinyali umursamayan görev
      onChange: () => {},
      gate: async () => null,
      signal: ac.signal,
      maxConcurrent: 2
    })
    setTimeout(() => ac.abort(), 20)
    await p
    expect(tasks.map((t) => t.status)).toEqual(['cancelled', 'cancelled'])
    expect(Date.now() - started).toBeLessThan(8000)
  }, 15_000)
})
