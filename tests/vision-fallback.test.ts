import { describe, it, expect } from 'vitest'
import { DEFAULT_VISION_FALLBACK_MODEL, pickVisionDescriber, supportsVision } from '../src/main/agent/vision-fallback'

describe('vision fallback', () => {
  it('supportsVision yalnızca "yes" için true', () => {
    expect(supportsVision({ capabilities: { vision: 'yes' } })).toBe(true)
    expect(supportsVision({ capabilities: { vision: 'no' } })).toBe(false)
    expect(supportsVision({ capabilities: { vision: 'unknown' } })).toBe(false)
    expect(supportsVision(null)).toBe(false)
  })

  it('yerel vision modeli varsa fallback devreye girmez', () => {
    const local = { providerId: 'ollama', modelId: 'gemma3:12b' }
    expect(pickVisionDescriber({ local, fallbackAvailable: true })).toEqual({ kind: 'local', ref: local })
  })

  it('yerel model yoksa OpenRouter ücretsiz vision modeli kullanılır', () => {
    expect(pickVisionDescriber({ local: null, fallbackAvailable: true })).toEqual({ kind: 'fallback', ref: DEFAULT_VISION_FALLBACK_MODEL })
    expect(DEFAULT_VISION_FALLBACK_MODEL.modelId).toMatch(/:free$/)
  })

  it('fallback da kullanılamıyorsa none + neden döner (çökmez)', () => {
    const r = pickVisionDescriber({ local: null, fallbackAvailable: false, fallbackUnavailableReason: 'OpenRouter API anahtarı ayarlanmamış' })
    expect(r).toEqual({ kind: 'none', reason: 'OpenRouter API anahtarı ayarlanmamış' })
  })
})
