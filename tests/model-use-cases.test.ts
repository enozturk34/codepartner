import { describe, expect, it } from 'vitest'
import { classifyModel } from '../src/shared/model-use-cases'
import type { ModelInfo } from '../src/shared/types'

const mk = (id: string, o: { desc?: string; ctx?: number; tools?: boolean; vision?: boolean; reasoning?: boolean; prompt?: number; completion?: number } = {}): ModelInfo =>
  ({
    providerId: 'openrouter',
    id,
    displayName: id,
    description: o.desc,
    free: false,
    pricing: o.prompt !== undefined ? { prompt: o.prompt, completion: o.completion ?? o.prompt, currency: 'USD', fetchedAt: 0 } : undefined,
    capabilities: {
      text: true,
      streaming: 'yes',
      tools: o.tools ? 'yes' : 'no',
      vision: o.vision ? 'yes' : 'no',
      reasoning: o.reasoning ? 'yes' : 'no',
      contextLength: o.ctx
    }
  }) as ModelInfo

describe('classifyModel', () => {
  it('kod odaklı modeli yazılım olarak işaretler', () => {
    expect(classifyModel(mk('qwen/qwen3-coder', { tools: true, ctx: 262_000 }))).toContain('coding')
  })
  it('akıl yürütme destekli modeli matematik/mantık olarak işaretler', () => {
    expect(classifyModel(mk('deepseek/deepseek-r1', { reasoning: true, ctx: 64_000 }))).toContain('math')
  })
  it('amiral gemisi + araç + geniş bağlam → mimari/planlama ve ajan', () => {
    const r = classifyModel(mk('anthropic/claude-sonnet-4', { tools: true, reasoning: true, ctx: 200_000 }))
    expect(r).toEqual(expect.arrayContaining(['coding', 'architecture', 'agent']))
  })
  it('küçük model mimari/ajan sayılmaz, hızlı sayılır', () => {
    const r = classifyModel(mk('openai/gpt-5-mini', { tools: true, reasoning: true, ctx: 400_000 }))
    expect(r).toContain('fast')
    expect(r).not.toContain('architecture')
    expect(r).not.toContain('agent')
  })
  it('görsel ve uzun bağlam yeteneklerden türetilir', () => {
    const r = classifyModel(mk('google/gemini-2.0-flash', { vision: true, ctx: 1_000_000 }))
    expect(r).toEqual(expect.arrayContaining(['vision', 'longContext', 'fast']))
  })
  it('belirgin bir sinyali olmayan model boş döner', () => {
    expect(classifyModel(mk('acme/plain-model', { ctx: 8_000 }))).toEqual([])
  })
})
