// Kontrollü benchmark (Aşama 9.1). Görevler salt okunurdur (araştırma/inceleme rolünün araçları: dosya
// değiştirme ve komut çalıştırma yok). Bulut modeller için ücretli kullanım/veri paylaşımı onayı ve
// kesin bütçe sınırı zorunludur; sınır aşılınca kalan görevler çalıştırılmaz.
import { randomUUID } from 'node:crypto'
import type { BenchmarkState, BenchmarkTask, ModelRef } from '@shared/types'
import type { Repos } from '../persistence/repositories'
import type { AgentRuntime } from '../agent/runtime'
import type { ProviderRegistry } from '../providers/registry'
import type { ModelCatalog } from '../providers/catalog'

export const BENCHMARK_TASKS: BenchmarkTask[] = [
  {
    id: 'summary',
    title: 'Proje özeti',
    category: 'research',
    prompt: 'Bu projenin kök dizinini ve README dosyasını incele; projenin amacını ve ana bileşenlerini en fazla 5 maddede özetle. Hiçbir dosyayı değiştirme.'
  },
  {
    id: 'architecture',
    title: 'Mimari analizi',
    category: 'architecture',
    prompt: 'Projenin klasör yapısını ve ana kaynak dosyalarını incele; katmanları/modülleri ve aralarındaki ilişkiyi kısaca açıkla. Hiçbir dosyayı değiştirme.'
  },
  {
    id: 'review',
    title: 'Kod incelemesi',
    category: 'review',
    prompt: 'Projedeki önemli kaynak dosyalarından birini seç, oku ve olası hataları ve iyileştirme noktalarını dosya ve satır belirterek önem sırasıyla listele. Hiçbir dosyayı değiştirme.'
  }
]

export class BenchmarkError extends Error {
  constructor(
    message: string,
    readonly code: string
  ) {
    super(message)
  }
}

export class BenchmarkRunner {
  private state: BenchmarkState | null = null
  private runIds: string[] = []
  private cancelled = false
  private currentRequest: string | null = null

  constructor(
    private readonly repos: Repos,
    private readonly agent: AgentRuntime,
    private readonly providers: ProviderRegistry,
    private readonly catalog: Pick<ModelCatalog, 'find'>
  ) {}

  status(): BenchmarkState | null {
    if (!this.state) return null
    return { ...this.state, spentUsd: this.repos.usage.spendByRuns(this.runIds).costUsd, items: this.state.items.map((i) => ({ ...i })) }
  }

  async start(p: { projectId: string; models: ModelRef[]; taskIds: string[]; budgetUsd: number | null; ack: boolean }): Promise<BenchmarkState> {
    if (this.state?.running) throw new BenchmarkError('Bir benchmark zaten çalışıyor.', 'BUSY')
    this.repos.projects.get(p.projectId)
    const tasks = BENCHMARK_TASKS.filter((t) => p.taskIds.includes(t.id))
    if (!tasks.length) throw new BenchmarkError('En az bir benchmark görevi seçin.', 'NO_TASKS')
    if (!p.models.length) throw new BenchmarkError('En az bir model seçin.', 'NO_MODELS')
    const cloud = p.models.filter((m) => this.providers.isCloud(m.providerId))
    if (cloud.length) {
      if (!p.ack) throw new BenchmarkError('Bulut modelleri ücretli kullanım oluşturur ve proje içeriği sağlayıcıya gönderilir; açık onay gerekir.', 'ACK_REQUIRED')
      if (!p.budgetUsd || p.budgetUsd <= 0) throw new BenchmarkError('Bulut modelleriyle benchmark için bütçe sınırı (USD) zorunludur.', 'BUDGET_REQUIRED')
      // Maliyeti hiç hesaplanamayacak bulut modelleri bütçe denetlenemeyeceği için kabul edilmez
      for (const m of cloud) {
        const info = await this.catalog.find(m).catch(() => null)
        if (m.providerId !== 'openrouter' && !info?.pricing) {
          throw new BenchmarkError(`${m.modelId} için fiyat bilgisi yok; maliyet denetlenemeyeceğinden benchmark'a alınamaz.`, 'NO_PRICING')
        }
      }
    }
    for (const m of p.models) {
      const prov = this.providers.resolve(m.providerId)
      if (!prov.enabled) throw new BenchmarkError(`${prov.name} devre dışı.`, 'PROVIDER_DISABLED')
    }
    this.cancelled = false
    this.runIds = []
    const items: BenchmarkState['items'] = []
    for (const m of p.models) {
      for (const t of tasks) {
        const s = this.repos.sessions.create(p.projectId, `[Benchmark] ${t.title} — ${m.modelId}`.slice(0, 200), m.providerId, m.modelId)
        items.push({ providerId: m.providerId, modelId: m.modelId, taskId: t.id, sessionId: s.id, status: 'pending', agentId: null, error: null })
      }
    }
    this.state = { id: randomUUID(), projectId: p.projectId, budgetUsd: p.budgetUsd, spentUsd: 0, running: true, startedAt: Date.now(), finishedAt: null, items }
    void this.loop(tasks)
    return this.status()!
  }

  /** Bütçe aşıldıysa nedeni döndürür (model çağrısından önce denetlenir) */
  private exceeded(): string | null {
    const st = this.state
    if (!st || st.budgetUsd === null) return null
    const spend = this.repos.usage.spendByRuns(this.runIds)
    if (spend.unknownCloud > 0) return 'Bir bulut çağrısının maliyeti bilinmiyor; bütçe denetlenemediği için durduruldu.'
    if (spend.costUsd >= st.budgetUsd) return `Benchmark bütçesi aşıldı ($${spend.costUsd.toFixed(4)} / $${st.budgetUsd.toFixed(2)}).`
    return null
  }

  private async loop(tasks: BenchmarkTask[]): Promise<void> {
    const st = this.state!
    for (const item of st.items) {
      if (this.cancelled) {
        item.status = 'cancelled'
        continue
      }
      const reason = this.exceeded()
      if (reason) {
        item.status = 'skipped'
        item.error = reason
        continue
      }
      const t = tasks.find((x) => x.id === item.taskId)!
      item.status = 'running'
      try {
        const r = await this.agent.runBenchmark(
          item.sessionId,
          { role: t.category === 'review' ? 'review' : 'research', prompt: t.prompt, category: t.category },
          () => this.exceeded(),
          (requestId) => {
            this.runIds.push(requestId)
            this.currentRequest = requestId
          }
        )
        item.agentId = r.agentId
        item.status = r.status
        item.error = r.error
      } catch (err) {
        item.status = 'failed'
        item.error = err instanceof Error ? err.message : String(err)
      } finally {
        this.currentRequest = null
      }
    }
    st.running = false
    st.finishedAt = Date.now()
  }

  cancel(): boolean {
    if (!this.state?.running) return false
    this.cancelled = true
    if (this.currentRequest) this.agent.cancel(this.currentRequest)
    return true
  }
}
