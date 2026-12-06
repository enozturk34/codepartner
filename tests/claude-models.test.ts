// Model seçici: Claude sürüm adları canlı katalogdan; OpenRouter hesap engeli için anlaşılır hata.
import { describe, it, expect } from 'vitest'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import { claudeChoices, claudeLabel, claudeModelRejected, parseClaudeId, resolveClaudeModel } from '../src/shared/claude-models'
import { streamChat } from '../src/main/providers/openai-compatible'
import { ACCOUNT_POLICY_RE } from '../src/main/agent/routing/service'

describe('Claude sürümleri (canlı katalogdan)', () => {
  it('aile başına en yeni sürüm; bilinen aileler takma adla (her zaman en yeni), yeni aile tam kimlikle', () => {
    const ids = [
      'anthropic/claude-opus-5.5',
      'anthropic/claude-opus-4.6',
      'anthropic/claude-fable-5.2',
      'anthropic/claude-fable-5.2:batch',
      'anthropic/claude-sonnet-5.5',
      'anthropic/claude-3.5-sonnet',
      'anthropic/claude-haiku-5.5',
      'anthropic/claude-lyric-1',
      'openai/gpt-x'
    ]
    expect(claudeChoices(ids)).toEqual([
      { id: 'fable', family: 'fable', version: '5.2', label: 'Claude Fable 5.2' },
      { id: 'opus', family: 'opus', version: '5.5', label: 'Claude Opus 5.5' },
      { id: 'sonnet', family: 'sonnet', version: '5.5', label: 'Claude Sonnet 5.5' },
      { id: 'haiku', family: 'haiku', version: '5.5', label: 'Claude Haiku 5.5' },
      { id: 'claude-lyric-1', family: 'lyric', version: '1', label: 'Claude Lyric 1' }
    ])
    expect(parseClaudeId('anthropic/claude-3.5-sonnet')).toEqual({ family: 'sonnet', version: '3.5' })
    expect(parseClaudeId('anthropic/claude-opus-5.5:thinking')).toBeNull()
  })

  it('katalog yoksa ya da Claude içermiyorsa aileler sürüm uydurulmadan "en güncel" olarak listelenir', () => {
    for (const c of [null, [], ['openai/gpt-x']]) {
      const r = claudeChoices(c)
      expect(r.map((x) => x.id)).toEqual(['fable', 'opus', 'sonnet', 'haiku'])
      expect(r.every((x) => x.version === null && /en güncel/.test(x.label))).toBe(true)
    }
  })

  it('seçili modelin adı: takma ad, ayardaki model, tam kimlik', () => {
    const ch = claudeChoices(['anthropic/claude-opus-5.5'])
    expect(claudeLabel('opus', ch, '')).toBe('Claude Opus 5.5')
    expect(claudeLabel('default', ch, '')).toBe('Claude Code (CLI varsayılanı)')
    expect(claudeLabel('default', ch, 'sonnet')).toBe('Claude Code (sonnet)')
    expect(claudeLabel('claude-opus-5-5', [], '')).toBe('Claude Opus 5.5')
  })
})

describe('OpenRouter hesap gizlilik engeli', () => {
  it('ham JSON yerine anlaşılır Türkçe mesaj ve ayar adresi; yönlendirici yine tanır', async () => {
    const server = http.createServer((_req, res) => {
      res.writeHead(404, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ error: { message: '0 endpoints out of 1 requested are available matching your guardrail restrictions and data policy. We removed them for the following reasons:\nFree model training violation (account settings): 1 endpoint excluded; configurable at https://openrouter.ai/settings/privacy', code: 404 } }))
    })
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`
    try {
      let msg = ''
      try {
        for await (const _ of streamChat({ baseUrl: url, model: 'x:free', messages: [{ role: 'user', content: 'merhaba' }], signal: new AbortController().signal })) void _
      } catch (err) {
        msg = (err as Error).message
      }
      expect(msg).toMatch(/^OpenRouter hesabınızın gizlilik ayarı bu modeli engelliyor/)
      expect(msg).toContain('Ücretsiz modellerin girdileri eğitimde kullanmasına izin verilmemiş')
      expect(msg).toContain('https://openrouter.ai/settings/privacy')
      expect(msg).not.toContain('{"error"')
      expect(ACCOUNT_POLICY_RE.test(msg)).toBe(true)
      expect(/free model training/i.test(msg)).toBe(true)
    } finally {
      server.closeAllConnections()
      server.close()
    }
  })
})

describe('resolveClaudeModel (1.0.14)', () => {
  it('takma adı en yeni tam kimliğe çevirir', () => {
    expect(resolveClaudeModel('sonnet')).toBe('claude-sonnet-5-5')
    expect(resolveClaudeModel('haiku')).toBe('claude-haiku-5-5')
    expect(resolveClaudeModel('opus')).toBe('claude-opus-5-5')
    expect(resolveClaudeModel('fable')).toBe('claude-fable-5-2')
  })
  it('katalogda daha yeni sürüm varsa onu, daha eskisi varsa tabanı kullanır', () => {
    expect(resolveClaudeModel('sonnet', ['anthropic/claude-sonnet-6', 'anthropic/claude-sonnet-5', 'openai/gpt-5'])).toBe('claude-sonnet-6')
    expect(resolveClaudeModel('haiku', ['anthropic/claude-haiku-4.5', 'anthropic/claude-haiku-5.5:free'])).toBe('claude-haiku-5-5')
  })
  it('tam kimlik, default ve bilinmeyen adlar değişmez', () => {
    expect(resolveClaudeModel('claude-sonnet-5')).toBe('claude-sonnet-5')
    expect(resolveClaudeModel('default')).toBe('default')
    expect(resolveClaudeModel('mythos')).toBe('mythos')
  })
  it('hesabın kabul etmediği kimlikte takma ad kalır', () => {
    expect(resolveClaudeModel('haiku', [], new Set(['claude-haiku-5-5']))).toBe('haiku')
  })
  it('CLI model hatasını tanır', () => {
    expect(claudeModelRejected("There's an issue with the selected model (claude-haiku-5-5). It may not exist or you may not have access to it.")).toBe(true)
    expect(claudeModelRejected("API Error: 400 Claude Code 2.1.251 does not support this model; version 2.1.280 or newer is required. Run 'claude update'")).toBe(true)
    expect(claudeModelRejected('API Error: 529 overloaded')).toBe(false)
  })
})
