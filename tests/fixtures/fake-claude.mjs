// Testler için sahte Claude Code CLI: resmi stream-json çıktı biçimini (headless dokümanı) taklit eder ve
// `--mcp-config` ile verilen CodePartner MCP köprüsünü GERÇEK MCP istemcisiyle (Streamable HTTP) çağırır.
// FAKE_CLAUDE_LOG: argümanların/ortamın kaydedileceği dosya.
// FAKE_CLAUDE_MODE: ok (read_file) | write (create_file + run_command) | forbidden (role kapalı araç) | hang | error | reject-full
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'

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
// 1.0.4: resimli/uzun istem standart girdiden stream-json mesajı olarak gelir (--input-format stream-json)
const stdinText = args.includes('--input-format') ? readFileSync(0, 'utf8') : null
const cfgPath = args[args.indexOf('--mcp-config') + 1]
const cfg = cfgPath ? JSON.parse(readFileSync(cfgPath, 'utf8')) : null
// 1.0.14: reject-full — hesap tam model kimliğini kabul etmiyormuş gibi (gerçek CLI hata metni); denenen modeller FAKE_CLAUDE_MODELS'e
const modelArg = args.includes('--model') ? args[args.indexOf('--model') + 1] : null
if (process.env.FAKE_CLAUDE_MODELS) appendFileSync(process.env.FAKE_CLAUDE_MODELS, `${modelArg}` + String.fromCharCode(10))
if (mode === 'reject-full' && modelArg && modelArg.startsWith('claude-')) {
  const msg = `There's an issue with the selected model (${modelArg}). It may not exist or you may not have access to it. Run /model to pick a different model.`
  console.log(JSON.stringify({ type: 'result', subtype: 'success', is_error: true, result: msg, session_id: 'sess-r', num_turns: 1, usage: { input_tokens: 0, output_tokens: 0 } }))
  process.exit(1)
}
const log = (extra = {}) => {
  if (!process.env.FAKE_CLAUDE_LOG) return
  writeFileSync(
    process.env.FAKE_CLAUDE_LOG,
    JSON.stringify({
      args,
      cwd: process.cwd(),
      keyHash: key ? createHash('sha256').update(key).digest('hex') : null,
      hasOauthEnv: !!process.env.CLAUDE_CODE_OAUTH_TOKEN,
      hasAuthToken: !!process.env.ANTHROPIC_AUTH_TOKEN,
      cache1h: process.env.ENABLE_PROMPT_CACHING_1H ?? null,
      mcpConfig: cfg,
      stdin: stdinText,
      ...extra
    })
  )
}
const out = (o) => process.stdout.write(JSON.stringify(o) + '\n')
// 1.0.6: FAKE_CLAUDE_PLAN — planlayıcı çağrısında (sistem isteminde "mode" şeması) bu JSON planı döndürülür;
// FAKE_CLAUDE_CALLS — her çağrı (model, planlayıcı mı, istem başı) bu dosyaya satır satır eklenir
const sysPrompt = args.includes('--append-system-prompt') ? args[args.indexOf('--append-system-prompt') + 1] : ''
const promptArg = args.includes('-p') ? args[args.indexOf('-p') + 1] : ''
const planOut = process.env.FAKE_CLAUDE_PLAN && /"mode"/.test(sysPrompt) ? process.env.FAKE_CLAUDE_PLAN : null
if (process.env.FAKE_CLAUDE_CALLS) {
  const { appendFileSync } = await import('node:fs')
  appendFileSync(process.env.FAKE_CLAUDE_CALLS, JSON.stringify({ model: args.includes('--model') ? args[args.indexOf('--model') + 1] : null, planner: !!planOut, prompt: (promptArg || stdinText || '').slice(0, 300) }) + '\n')
}

let client = null
let tools = []
if (cfg?.mcpServers?.codepartner) {
  const s = cfg.mcpServers.codepartner
  client = new Client({ name: 'fake-claude', version: '0.0.0' })
  await client.connect(new StreamableHTTPClientTransport(new URL(s.url), { requestInit: { headers: s.headers } }))
  tools = (await client.listTools()).tools.map((t) => t.name)
}
log({ tools })
out({ type: 'system', subtype: 'init', session_id: 'sess-1', model: 'claude-sonnet-x', tools: tools.map((t) => `mcp__codepartner__${t}`) })

let n = 0
async function useTool(name, input) {
  const id = `tu${++n}`
  out({ type: 'assistant', message: { id: `m${n}`, content: [{ type: 'tool_use', id, name: `mcp__codepartner__${name}`, input }] }, parent_tool_use_id: null })
  const r = await client.callTool({ name, arguments: input })
  const text = (r.content ?? []).map((c) => c.text ?? '').join('')
  out({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id, content: text, is_error: r.isError === true }] }, parent_tool_use_id: null })
  return { text, isError: r.isError === true }
}

if (mode === 'hang') {
  setInterval(() => {}, 1000)
} else {
  const results = []
  out({ type: 'stream_event', event: { delta: { type: 'text_delta', text: 'README ' } }, parent_tool_use_id: null })
  if (client) {
    results.push(await useTool('read_file', { path: 'README.md' }))
    if (mode === 'write') {
      results.push(await useTool('create_file', { path: 'NOTES.md', content: 'Claude köprü notu\n' }))
      results.push(await useTool('run_command', { command: 'node -e "console.log(4242)"' }))
    }
    if (mode === 'forbidden') results.push(await useTool('delete_file', { path: 'README.md' }))
  }
  log({ tools, results })
  out({ type: 'stream_event', event: { delta: { type: 'text_delta', text: 'okundu.' } }, parent_tool_use_id: null })
  out({ type: 'assistant', message: { id: 'mz', content: [{ type: 'text', text: 'README okundu.' }] }, parent_tool_use_id: null })
  // Gerçek CLI şemasındaki abonelik kotası olayı (resetsAt: unix saniye, utilization: 0–1)
  const nowSec = Math.floor(Date.now() / 1000)
  out({ type: 'rate_limit_event', uuid: 'rl-1', session_id: 'sess-1', rate_limit_info: { status: 'allowed', rateLimitType: 'five_hour', utilization: 0.36, resetsAt: nowSec + 7200, unifiedWindows: { five_hour: { utilization: 0.36, resetsAt: nowSec + 7200 }, seven_day: { utilization: 0.33, resetsAt: nowSec + 3 * 86400 } } } })
  out({
    type: 'result',
    subtype: mode === 'error' ? 'error_during_execution' : 'success',
    is_error: mode === 'error',
    result: mode === 'error' ? 'Kimlik doğrulama başarısız' : (planOut ?? process.env.FAKE_CLAUDE_RESULT ?? 'Özet: README bir demo projesi.'),
    session_id: 'sess-1',
    total_cost_usd: 0.0123,
    num_turns: 2,
    usage: { input_tokens: 100, output_tokens: 50, cache_creation_input_tokens: 200, cache_read_input_tokens: 300 },
    modelUsage: { 'claude-sonnet-x': { inputTokens: 100, outputTokens: 50, cacheReadInputTokens: 300, cacheCreationInputTokens: 200, costUSD: 0.0123 } },
    permission_denials: []
  })
  await client?.close()
}
