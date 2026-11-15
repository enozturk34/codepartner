import { z } from 'zod'
import { defineTool, type ToolDefinition } from './types'
import { FILE_TOOLS } from './file-tools'
import { TERMINAL_TOOLS } from './terminal-tools'
import { GIT_TOOLS } from './git-tools'
import { BROWSER_TOOLS, DESKTOP_TOOLS } from './computer-tools'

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

export interface OpenAIToolSpec {
  type: 'function'
  function: { name: string; description: string; parameters: Record<string, unknown> }
}

export class ToolRegistry {
  private readonly tools = new Map<string, ToolDefinition>()

  constructor(defs: ToolDefinition[]) {
    for (const d of defs) {
      if (this.tools.has(d.name)) throw new Error(`Yinelenen araç adı: ${d.name}`)
      if (!/^[a-z][a-z0-9_]{1,63}$/.test(d.name)) throw new Error(`Geçersiz araç adı: ${d.name}`)
      this.tools.set(d.name, d)
    }
  }

  get(name: string): ToolDefinition | undefined {
    return this.tools.get(name)
  }

  list(filter?: (t: ToolDefinition) => boolean): ToolDefinition[] {
    const all = [...this.tools.values()]
    return filter ? all.filter(filter) : all
  }

  /** Zod şemalarından modele gönderilecek JSON Schema tanımları */
  toOpenAI(filter?: (t: ToolDefinition) => boolean): OpenAIToolSpec[] {
    return this.list(filter).map((t) => {
      const schema = z.toJSONSchema(t.schema, { io: 'input', unrepresentable: 'any' }) as Record<string, unknown>
      delete schema.$schema
      return { type: 'function', function: { name: t.name, description: t.description, parameters: schema } }
    })
  }
}

export function createDefaultRegistry(): ToolRegistry {
  return new ToolRegistry([...FILE_TOOLS, ...TERMINAL_TOOLS, ...GIT_TOOLS, updatePlan as ToolDefinition, ...BROWSER_TOOLS, ...DESKTOP_TOOLS])
}
