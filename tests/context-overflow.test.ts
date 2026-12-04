// Bağlam aşımı: hata tanıma, gerçek pencerenin ayrıştırılması ve geçmişin sert kırpılması.
import { describe, it, expect } from 'vitest'
import { isContextError, parseContextWindow } from '../src/main/agent/orchestrator/engine'
import { buildHistory } from '../src/main/agent/history'
import type { Message } from '../src/shared/types'

const MSG = 'Sağlayıcı hatası (HTTP 400): request (9541 tokens) exceeds the available context size (4096 tokens), try increasing it'

describe('bağlam aşımı', () => {
  it('llama.cpp tarzı hatayı tanır ve pencereyi ayrıştırır', () => {
    expect(isContextError(MSG)).toBe(true)
    expect(parseContextWindow(MSG)).toBe(4096)
    expect(parseContextWindow('başka hata')).toBeNull()
    expect(isContextError('rate limit')).toBe(false)
  })

  it('tek turdaki dev araç çıktılarını bütçeye sığacak şekilde kırpar', () => {
    const now = Date.now()
    const base = { sessionId: 's', createdAt: now, meta: null } as unknown as Message
    const all = [
      { ...base, id: 'u1', role: 'user', content: 'merhaba' },
      { ...base, id: 't1', role: 'tool', content: 'x'.repeat(30_000), meta: { toolCallId: 'c1', toolName: 'read' } }
    ] as unknown as Message[]
    const h = buildHistory(all, 'text', 'sistem', 2000)
    expect(h.compacted).toBe(true)
    expect(h.estimatedTokens).toBeLessThan(4000)
  })
})
