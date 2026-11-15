// Native tool calling desteklemeyen modeller için metin protokolü adaptörü.
// Model YALNIZCA ```tool_call bloğu içinde katı JSON üretirse araç çağrısı sayılır;
// serbest metin asla komut olarak yorumlanmaz. Ayrıştırılan çağrılar native yol ile aynı
// doğrulama (Zod) ve izin kontrolünden geçer.
import type { OpenAIToolSpec } from '../tools/registry'

const BLOCK = /```tool_call[ \t]*\r?\n([\s\S]*?)```/g

export interface ParsedTextCalls {
  content: string
  calls: Array<{ name: string; args: string }>
  errors: string[]
}

export function buildTextProtocolPrompt(tools: OpenAIToolSpec[]): string {
  const defs = tools
    .map((t) => `### ${t.function.name}\n${t.function.description}\nParametreler (JSON Schema): ${JSON.stringify(t.function.parameters)}`)
    .join('\n\n')
  return [
    '# Araç kullanımı (metin protokolü)',
    'Bir araç çağırmak için yanıtında TAM OLARAK şu biçimde bir blok yaz ve bloktan sonra dur:',
    '```tool_call',
    '{"name": "araç_adı", "arguments": { ... }}',
    '```',
    'Kurallar: blok içinde yalnızca geçerli JSON olsun; aynı yanıtta birden fazla blok yazabilirsin; araç sonucunu uydurma —',
    'sonuç sana <tool_result> etiketiyle bir sonraki mesajda gelecek. Görev bitince blok yazmadan normal yanıt ver.',
    '',
    '## Kullanılabilir araçlar',
    defs
  ].join('\n')
}

export function parseTextToolCalls(text: string): ParsedTextCalls {
  const calls: ParsedTextCalls['calls'] = []
  const errors: string[] = []
  for (const m of text.matchAll(BLOCK)) {
    const raw = m[1]!.trim()
    try {
      const obj = JSON.parse(raw) as { name?: unknown; arguments?: unknown }
      if (typeof obj.name !== 'string' || !obj.name) {
        errors.push('tool_call bloğunda "name" alanı yok')
        continue
      }
      const args = obj.arguments === undefined ? {} : obj.arguments
      calls.push({ name: obj.name, args: typeof args === 'string' ? args : JSON.stringify(args) })
    } catch (err) {
      errors.push(`tool_call bloğu geçerli JSON değil: ${(err as Error).message}`)
    }
  }
  const content = text.replace(BLOCK, '').replace(/\n{3,}/g, '\n\n').trim()
  return { content, calls, errors }
}

export function formatToolCallBlock(name: string, args: string): string {
  let parsed: unknown = {}
  try {
    parsed = JSON.parse(args)
  } catch {
    parsed = args
  }
  return '```tool_call\n' + JSON.stringify({ name, arguments: parsed }) + '\n```'
}

export function formatToolResult(name: string, output: string, isError: boolean): string {
  return `<tool_result name="${name}" status="${isError ? 'error' : 'ok'}">\n${output}\n</tool_result>`
}
