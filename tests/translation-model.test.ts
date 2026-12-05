import { describe, it, expect } from 'vitest'
import { pickTranslationModel } from '../src/renderer/src/components/chat/ModelBrowser'
import type { ModelInfo, ProviderStatus } from '../src/shared/types'

const st = (providerId: string, models: string[], connected = true) => ({ providerId, enabled: true, connected, models: models.map((id) => ({ id })) }) as unknown as ProviderStatus
const cat = (ids: string[]) => ids.map((id) => ({ id, free: id.endsWith(':free') })) as unknown as ModelInfo[]

describe('çeviri modeli seçimi', () => {
  it('yerel model önceliklidir (Ollama, tercihen Gemma)', () => {
    expect(pickTranslationModel([st('ollama', ['qwen3:8b', 'gemma4:12b']), st('openrouter', [])], cat(['x/y:free']))).toEqual({ providerId: 'ollama', modelId: 'gemma4:12b' })
  })
  it('yerel yoksa OpenRouter ücretsiz modeli; ücretli ve görsel modeller seçilmez', () => {
    const c = cat(['google/gemma-3-27b-it', 'qwen/qwen2.5-vl-72b-instruct:free', 'meta-llama/llama-3.3-70b-instruct:free', 'google/gemma-3-27b-it:free'])
    expect(pickTranslationModel([st('ollama', [], false), st('openrouter', [])], c)).toEqual({ providerId: 'openrouter', modelId: 'google/gemma-3-27b-it:free' })
    expect(pickTranslationModel([st('openrouter', [])], cat(['a/b', 'qwen/qwen2.5-vl-72b-instruct:free']))).toBeNull()
  })
  it('OpenRouter bağlı değilse model yok', () => {
    expect(pickTranslationModel([st('openrouter', [], false)], cat(['google/gemma-3-27b-it:free']))).toBeNull()
  })
})
