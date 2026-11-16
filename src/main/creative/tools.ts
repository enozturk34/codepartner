// Aşama 10.8: Yaratıcı yetenek araçları. Tek merkezi giriş: creative_catalog (keşif/yönlendirme/stil kılavuzu) ve
// creative_run (kayıttaki yeteneği çalıştırır). Her skill için ayrı araç yazılmaz.
import { z } from 'zod'
import { CREATIVE_TASKS, CREATIVE_CATEGORY_LABEL, CREATIVE_TASK_LABEL, type CreativeCapability, type CreativeTask } from '@shared/creative-types'
import { defineTool, ToolError, type ToolDefinition } from '../tools/types'
import { CreativeError } from './adapter'
import type { CreativeRegistry } from './registry'

let registry: CreativeRegistry | null = null
/** Ana süreç başlangıcında (ve testlerde) bağlanır; risk() ToolContext görmediği için gerekir */
export function setCreativeRegistry(r: CreativeRegistry | null): void {
  registry = r
}
export function creativeRegistry(): CreativeRegistry | null {
  return registry
}

const taskEnum = z.enum(CREATIVE_TASKS as [CreativeTask, ...CreativeTask[]])

function capLine(c: CreativeCapability): string {
  const state = c.availability === 'available' ? 'KULLANILABİLİR' : c.availability === 'not_integrated' ? 'ENTEGRE DEĞİL' : `KULLANILAMAZ (${c.availability})`
  return `- ${c.id} — ${c.name} [${state}; ${c.execMode === 'local' ? 'yerel' : c.execMode === 'cloud' ? 'bulut' : 'hibrit'}; ${c.cost === 'free' ? 'ücretsiz' : c.cost === 'paid' ? 'ücretli' : 'maliyet bilinmiyor'}] görevler: ${c.tasks.join(', ')}${c.styles ? `; ${c.styles} stil` : ''}${c.reason && c.availability !== 'available' ? `\n    neden: ${c.reason}` : ''}`
}

export const creativeCatalog = defineTool({
  name: 'creative_catalog',
  description:
    'Yaratıcı yetenek kaydı (Creative Studio). action="list": entegre yetenekler ve durumları. action="route" + task: görev için hangi yeteneğin seçildiği (çalışma moduna göre) ve girdi biçimi. ' +
    'action="styles" + capability: stil listesi. action="style" + capability + style: stil kılavuzunun tam metni. Yaratıcı bir işe başlamadan önce route ile yeteneği öğren; desteklenmeyen görevi yapabileceğini varsayma.',
  category: 'media',
  schema: z
    .object({
      action: z.enum(['list', 'route', 'styles', 'style']),
      task: taskEnum.optional(),
      capability: z.string().min(1).max(64).optional(),
      style: z.string().min(1).max(120).optional()
    })
    .strict(),
  risk: () => ({ kind: 'none', scope: 'project' }),
  summarize: (a) => `Creative Studio: ${a.action}${a.task ? ` ${a.task}` : ''}${a.capability ? ` ${a.capability}` : ''}${a.style ? ` › ${a.style}` : ''}`,
  async execute(a, ctx) {
    const c = ctx.creative
    if (!c) throw new ToolError('Yaratıcı yetenek kaydı bu bağlamda kullanılamıyor.')
    const reg = c.registry
    switch (a.action) {
      case 'list': {
        const caps = reg.list()
        const lines: string[] = [`Çalışma modu: ${c.mode}`]
        for (const cat of Object.keys(CREATIVE_CATEGORY_LABEL) as Array<keyof typeof CREATIVE_CATEGORY_LABEL>) {
          const inCat = caps.filter((x) => x.category === cat)
          lines.push(`\n## ${CREATIVE_CATEGORY_LABEL[cat]}`)
          lines.push(...(inCat.length ? inCat.map(capLine) : ['- (entegre yetenek yok)']))
        }
        return { output: lines.join('\n') }
      }
      case 'route': {
        if (!a.task) throw new ToolError('route için task gerekli')
        const d = await reg.route(a.task, c.mode)
        // Seçim varsa onun, yoksa (ör. Manual modda kullanıcı seçimi yok) uygun adayların girdi biçimi ve sayfa sözleşmesi
        const ids = d.chosen ? [d.chosen] : d.candidates.filter((x) => x.eligible).map((x) => x.id).slice(0, 3)
        const helps = ids.map((id) => [id, reg.inputHelp(id)] as const).filter((x): x is readonly [string, string] => !!x[1])
        return {
          output: [
            `${CREATIVE_TASK_LABEL[a.task]} → ${d.chosen ?? 'seçim yok'} (${d.note})`,
            ...d.candidates.map((x) => `- ${x.id}: ${x.eligible ? 'uygun' : 'uygun değil'}, puan ${x.score} — ${x.reasons.join('; ')}`),
            ...helps.map(([id, h]) => `\ncreative_run input biçimi (${id}):\n${h}`)
          ]
            .filter(Boolean)
            .join('\n')
        }
      }
      case 'styles': {
        if (!a.capability) throw new ToolError('styles için capability gerekli')
        const st = reg.styles(a.capability)
        return { output: st.length ? st.map((s) => `- ${s.id}: ${s.name}`).join('\n') : `${a.capability} için stil kataloğu yok` }
      }
      case 'style': {
        if (!a.capability || !a.style) throw new ToolError('style için capability ve style gerekli')
        const text = reg.readStyle(a.capability, a.style)
        if (text === null) throw new ToolError(`Stil bulunamadı: ${a.capability} › ${a.style} (önce action="styles")`)
        return { output: text.length > 24_000 ? `${text.slice(0, 24_000)}\n…(kısaltıldı)` : text }
      }
    }
  }
}) as ToolDefinition

export const creativeRun = defineTool({
  name: 'creative_run',
  description:
    'Yaratıcı yetenek kaydındaki bir yeteneği çalıştırır (ör. mg-styles / lemo-opuscar: proje içindeki HTML tasarım/film klasöründen kare ya da MP4; z-image: metinden görsel; composition-analysis: görsel inceleme). ' +
    'input biçimi yeteneğe göre değişir: önce creative_catalog action="route" ile öğren. Çıktılar yalnızca proje içinde YENİ dosyalar olabilir. ' +
    'Manual modda kullanıcının görev için seçtiği yetenek dışındakiler, Free Mode\'da ücretli ya da yerel olmayan yetenekler çalışmaz.',
  category: 'media',
  timeoutSec: 35 * 60,
  schema: z
    .object({
      capability: z.string().min(1).max(64),
      task: taskEnum.optional().describe('Hangi yaratıcı görev için (yönlendirme kuralları ve kayıt için)'),
      input: z.record(z.string(), z.unknown())
    })
    .strict(),
  risk: (a, c) => {
    if (!registry) return { kind: 'none', scope: 'project' }
    try {
      return registry.risk(a.capability, a.input, c.projectRoot)
    } catch (err) {
      // Geçersiz girdi/yol: izin motoru hata görür ve araç çalıştırılmaz
      throw err instanceof CreativeError ? new ToolError(err.message) : err
    }
  },
  summarize: (a) => `Creative: ${a.capability}${a.task ? ` (${a.task})` : ''}`,
  async execute(a, ctx) {
    const c = ctx.creative
    if (!c) throw new ToolError('Yaratıcı yetenek kaydı bu bağlamda kullanılamıyor.')
    try {
      const r = await c.registry.execute(
        a.capability,
        a.input,
        { ...c.runCtx, projectRoot: ctx.projectRoot, signal: ctx.signal, progress: (l) => ctx.progress?.(`${l}\n`) },
        { task: a.task ?? null, sessionId: ctx.sessionId, assertAllowed: (cap) => c.assertAllowed(cap, a.task ?? null) }
      )
      let first: string | undefined
      for (const p of r.outputs) {
        const ch = ctx.recordChange({ path: p, op: 'create', before: null, after: null })
        first ??= ch.id
      }
      return { output: r.output, fileChangeId: first, attachments: r.attachments }
    } catch (err) {
      if (err instanceof CreativeError) throw new ToolError(err.message)
      throw err
    }
  }
}) as ToolDefinition

export const CREATIVE_TOOLS: ToolDefinition[] = [creativeCatalog, creativeRun]
export const CREATIVE_TOOL_NAMES = new Set(CREATIVE_TOOLS.map((t) => t.name))
