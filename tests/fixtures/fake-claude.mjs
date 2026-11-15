// Testler için sahte Claude Code CLI: resmi stream-json çıktı biçimini (headless dokümanı) taklit eder.
// FAKE_CLAUDE_LOG: argümanların/ortamın kaydedileceği dosya. FAKE_CLAUDE_MODE: ok | hang | error
import { writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import path from 'node:path'

const args = process.argv.slice(2)
const mode = process.env.FAKE_CLAUDE_MODE ?? 'ok'
if (args[0] === '--version') {
  console.log('2.1.291 (Claude Code)')
  process.exit(0)
}
if (args[0] === 'auth' && args[1] === 'status') {
  console.log(JSON.stringify({ loggedIn: false, authMethod: 'none', apiProvider: 'firstParty', oauthAccessToken: 'GIZLI-TOKEN-SIZMAMALI' }))
  process.exit(1)
}
const key = process.env.ANTHROPIC_API_KEY ?? ''
if (process.env.FAKE_CLAUDE_LOG) {
  writeFileSync(
    process.env.FAKE_CLAUDE_LOG,
    JSON.stringify({
      args,
      cwd: process.cwd(),
      keyHash: key ? createHash('sha256').update(key).digest('hex') : null,
      hasOauthEnv: !!process.env.CLAUDE_CODE_OAUTH_TOKEN,
      hasAuthToken: !!process.env.ANTHROPIC_AUTH_TOKEN,
      cache1h: process.env.ENABLE_PROMPT_CACHING_1H ?? null
    })
  )
}
const out = (o) => process.stdout.write(JSON.stringify(o) + '\n')
out({ type: 'system', subtype: 'init', session_id: 'sess-1', model: 'claude-sonnet-x', tools: ['Read', 'Grep', 'Glob'] })
if (mode === 'hang') {
  setInterval(() => {}, 1000)
} else {
  out({ type: 'stream_event', event: { delta: { type: 'text_delta', text: 'README ' } }, parent_tool_use_id: null })
  out({ type: 'assistant', message: { id: 'm1', content: [{ type: 'tool_use', id: 'tu1', name: 'Read', input: { file_path: path.join(process.cwd(), 'README.md') } }], usage: { input_tokens: 10, output_tokens: 1 } }, parent_tool_use_id: null })
  out({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'tu1', content: '# demo', is_error: false }] }, parent_tool_use_id: null })
  out({ type: 'stream_event', event: { delta: { type: 'text_delta', text: 'okundu.' } }, parent_tool_use_id: null })
  out({ type: 'assistant', message: { id: 'm2', content: [{ type: 'text', text: 'README okundu.' }] }, parent_tool_use_id: null })
  out({
    type: 'result',
    subtype: mode === 'error' ? 'error_during_execution' : 'success',
    is_error: mode === 'error',
    result: mode === 'error' ? 'Kimlik doğrulama başarısız' : 'Özet: README bir demo projesi.',
    session_id: 'sess-1',
    total_cost_usd: 0.0123,
    num_turns: 2,
    usage: { input_tokens: 100, output_tokens: 50, cache_creation_input_tokens: 200, cache_read_input_tokens: 300 },
    modelUsage: { 'claude-sonnet-x': { inputTokens: 100, outputTokens: 50, cacheReadInputTokens: 300, cacheCreationInputTokens: 200, costUSD: 0.0123 } },
    permission_denials: []
  })
}
