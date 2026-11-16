import { z } from 'zod'
import { defineTool, type ToolDefinition } from './types'
import { FILE_TOOLS } from './file-tools'
import { TERMINAL_TOOLS } from './terminal-tools'
import { GIT_TOOLS } from './git-tools'
import { BROWSER_TOOLS, DESKTOP_TOOLS } from './computer-tools'
import { MEDIA_TOOLS } from './media-tools'
import { CREATIVE_TOOLS } from '../creative/tools'
import { ROLE_LABEL } from '../agent/subagents'

const updatePlan = defineTool({
  name: 'update_plan',
  description:
    'Çok adımlı görevlerde görev planını oluşturur/günceller. Her çağrıda planın TAMAMINI gönderin. Aynı anda en fazla bir adım "in_progress" olmalı.',
  category: 'agent',
  schema: z.object({
    steps: z
      .array(z.object({ title: z.string().min(1).max(200), status: z.enum(['pending', 'in_progress', 'done']) }))
      .min(1)
      .max(30)
  }),
  risk: () => ({ kind: 'none', scope: 'project' }),
  summarize: (a) => `Plan: ${a.steps.length} adım`,
  async execute(a, ctx) {
    ctx.setPlan(a.steps)
    return { output: 'Plan güncellendi.' }
  }
})

// Skill yükleme: SKILL.md içeriği ve (istenirse) skill klasöründeki bir dosya
export const useSkill = defineTool({
  name: 'use_skill',
  description: 'Sistem istemindeki "Skills" listesinden bir skill\'in talimatlarını (SKILL.md) yükler. file verilirse skill klasöründeki o dosyayı (ör. references/x.md) okur.',
  category: 'agent',
  schema: z.object({ name: z.string().min(1).max(64), file: z.string().max(300).optional().describe('Skill klasörüne göre göreli dosya yolu') }),
  risk: () => ({ kind: 'none', scope: 'project' }),
  summarize: (a) => `Skill: ${a.name}${a.file ? ` › ${a.file}` : ''}`,
  async execute(a, ctx) {
    if (!ctx.skills) return { output: 'Skills bu bağlamda kullanılamıyor.', isError: true }
    try {
      const r = ctx.skills.read(a.name, a.file)
      if (!r) return { output: `Skill bulunamadı ya da kapalı: ${a.name}`, isError: true }
      const others = r.files.filter((f) => f !== 'SKILL.md')
      return {
        output: [
          a.file ? `# ${a.name} › ${a.file}` : `# Skill: ${a.name}`,
          `(Skill klasörü: ${r.dir})`,
          '',
          r.content,
          ...(!a.file && others.length ? ['', `Skill klasöründeki diğer dosyalar (use_skill ile file vererek okuyabilirsin): ${others.slice(0, 40).join(', ')}`] : [])
        ].join('\n')
      }
    } catch (err) {
      return { output: err instanceof Error ? err.message : String(err), isError: true }
    }
  }
})

// Aşama 10.7+: kullanıcıya seçenekli soru (arayüzde soru kartı; önerilen seçenek ilk sırada, "Diğer" ile serbest yanıt)
export const askUser = defineTool({
  name: 'ask_user',
  description:
    'Yalnızca kullanıcının vermesi gereken gerçek bir karar varsa (yaklaşım seçimi, onay, belirsiz gereksinim) kullanıcıya kısa bir soru sorar ve yanıtı bekler. ' +
    '2–4 seçenek ver; önerdiğin seçeneği İLK sıraya koy ve recommended: true yap. Kod/ortamdan öğrenebileceğin şeyleri sorma. Kullanıcı seçeneklerin dışında serbest yanıt da verebilir.',
  category: 'agent',
  // Kullanıcının düşünmesi zaman alabilir: genel araç süre sınırı (varsayılan 5 dk) bu araçta 24 saat
  timeoutSec: 24 * 3600,
  schema: z.object({
    question: z.string().min(3).max(300).describe('Tek, kendi başına anlaşılır soru'),
    header: z.string().max(24).optional().describe('Kısa etiket (ör. "Yaklaşım")'),
    context: z.string().max(600).optional().describe('Kararı vermek için gereken kısa bağlam (1–3 cümle)'),
    options: z
      .array(z.object({ label: z.string().min(1).max(60), description: z.string().max(200).optional(), recommended: z.boolean().optional() }))
      .min(2)
      .max(4)
  }),
  risk: () => ({ kind: 'none', scope: 'project' }),
  summarize: (a) => `Soru: ${a.question.slice(0, 80)}`,
  async execute(a, ctx) {
    if (!ctx.askUser) return { output: 'Bu bağlamda kullanıcıya soru sorulamıyor (alt ajan / arka plan görevi). En makul varsayımla devam et ve bunu raporunda belirt.', isError: true }
    const answer = (await ctx.askUser(ctx.toolCallId, ctx.signal)).trim()
    const picked = a.options.find((o) => o.label === answer)
    return { output: picked ? `Kullanıcı seçti: ${picked.label}` : `Kullanıcının yanıtı (seçenek dışı): ${answer}` }
  }
})

const spawnSubagent = defineTool({
  name: 'spawn_subagent',
  description:
    'Bir alt göreve özel alt ajan başlatır ve raporunu döndürür. role: research (kodu inceler, değiştirmez), code (değişiklik yapar), test (testleri çalıştırır), review (değişiklikleri inceler), creative (kurulu medya araçlarıyla seslendirme/görsel/anlatımlı video üretir). Görev tanımı kendi başına anlaşılır olmalı.',
  category: 'agent',
  schema: z.object({
    role: z.enum(['research', 'code', 'test', 'review', 'creative']),
    task: z.string().min(10).max(8000).describe('Alt ajanın yapacağı iş — net ve kendi başına anlaşılır'),
    files: z.array(z.string().max(1000)).max(30).optional().describe('İlgili dosya yolları'),
    context: z.string().max(8000).optional().describe('Ana ajanın bildiği ek bağlam')
  }),
  // Alt ajanın her araç çağrısı ayrıca izin denetiminden geçer
  risk: () => ({ kind: 'none', scope: 'project' }),
  summarize: (a) => `${ROLE_LABEL[a.role]}: ${a.task.replace(/\s+/g, ' ').slice(0, 90)}`,
  async execute() {
    throw new Error('spawn_subagent çalışma zamanı tarafından yürütülür')
  }
})

const memorySave = defineTool({
  name: 'memory_save',
  description:
    'Proje hakkında gelecekteki oturumlarda da işe yarayacak kalıcı bir bilgiyi proje hafızasına kaydeder (ör. "Testler `npm test` ile çalışır", "UI metinleri Türkçe olmalı"). kind=instruction kullanıcının kalıcı talimatları için.',
  category: 'agent',
  schema: z.object({ content: z.string().trim().min(5).max(2000), kind: z.enum(['fact', 'instruction']).default('fact') }),
  risk: () => ({ kind: 'write', scope: 'project' }),
  summarize: (a) => `Hafızaya kaydet: ${a.content.slice(0, 80)}`,
  async execute(a, ctx) {
    if (!ctx.memory) throw new Error('Proje hafızası kullanılamıyor')
    ctx.memory.save(a.kind, a.content)
    return { output: 'Proje hafızasına kaydedildi.' }
  }
})

export interface OpenAIToolSpec {
  type: 'function'
  function: { name: string; description: string; parameters: Record<string, unknown> }
}

export class ToolRegistry {
  private readonly tools = new Map<string, ToolDefinition>()
  /** Çalışma anında değişen araçlar (MCP sunucuları) */
  private dynamic: () => ToolDefinition[] = () => []

  constructor(defs: ToolDefinition[]) {
    for (const d of defs) {
      if (this.tools.has(d.name)) throw new Error(`Yinelenen araç adı: ${d.name}`)
      if (!/^[a-z][a-z0-9_]{1,63}$/.test(d.name)) throw new Error(`Geçersiz araç adı: ${d.name}`)
      this.tools.set(d.name, d)
    }
  }

  setDynamicSource(fn: () => ToolDefinition[]): void {
    this.dynamic = fn
  }

  get(name: string): ToolDefinition | undefined {
    return this.tools.get(name) ?? this.dynamic().find((t) => t.name === name)
  }

  list(filter?: (t: ToolDefinition) => boolean): ToolDefinition[] {
    const all = [...this.tools.values(), ...this.dynamic().filter((t) => !this.tools.has(t.name))]
    return filter ? all.filter(filter) : all
  }

  /** Zod şemalarından (veya MCP'nin JSON Schema'sından) modele gönderilecek tanımlar */
  toOpenAI(filter?: (t: ToolDefinition) => boolean): OpenAIToolSpec[] {
    return this.list(filter).map((t) => {
      if (t.jsonSchema) return { type: 'function', function: { name: t.name, description: t.description, parameters: t.jsonSchema } }
      const schema = z.toJSONSchema(t.schema, { io: 'input', unrepresentable: 'any' }) as Record<string, unknown>
      delete schema.$schema
      return { type: 'function', function: { name: t.name, description: t.description, parameters: schema } }
    })
  }
}

export function createDefaultRegistry(): ToolRegistry {
  return new ToolRegistry([
    ...FILE_TOOLS,
    ...TERMINAL_TOOLS,
    ...GIT_TOOLS,
    updatePlan as ToolDefinition,
    askUser as ToolDefinition,
    useSkill as ToolDefinition,
    spawnSubagent as ToolDefinition,
    memorySave as ToolDefinition,
    ...BROWSER_TOOLS,
    ...DESKTOP_TOOLS,
    ...MEDIA_TOOLS,
    ...CREATIVE_TOOLS
  ])
}
