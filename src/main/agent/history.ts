// Kalıcı mesajlardan LLM geçmişi oluşturur ve bağlam bütçesine sığdırır.
import type { Message } from '@shared/types'
import type { ChatMessageIn } from '../providers/openai-compatible'
import { formatToolCallBlock, formatToolResult } from './text-protocol'

export type HistoryProtocol = 'native' | 'text' | 'none'

export const estimateTokens = (s: string): number => Math.ceil(s.length / 4)

const OLD_TOOL_OUTPUT_CHARS = 600
const KEEP_RECENT = 8

/**
 * Native tool calling'de araç sonuçları, onları isteyen asistan mesajının hemen ardından gelmelidir.
 * Ajan çalışırken araya giren kullanıcı mesajları bu nedenle bekleyen araç sonuçlarından sonraya alınır.
 */
function reorder(messages: Message[]): Message[] {
  const out: Message[] = []
  const held: Message[] = []
  const pending = new Set<string>()
  for (const m of messages) {
    if (m.role === 'assistant') {
      out.push(...held.splice(0))
      pending.clear()
      out.push(m)
      for (const c of m.meta?.toolCalls ?? []) pending.add(c.id)
    } else if (m.role === 'tool') {
      out.push(m)
      if (m.meta?.toolCallId) pending.delete(m.meta.toolCallId)
      if (pending.size === 0) out.push(...held.splice(0))
    } else if (pending.size > 0) {
      held.push(m)
    } else {
      out.push(m)
    }
  }
  out.push(...held)
  return out
}

function convert(messages: Message[], protocol: HistoryProtocol): ChatMessageIn[] {
  const out: ChatMessageIn[] = []
  const answered = new Set(messages.filter((m) => m.role === 'tool' && m.meta?.toolCallId).map((m) => m.meta!.toolCallId!))
  const requested = new Set(messages.flatMap((m) => m.meta?.toolCalls?.map((c) => c.id) ?? []))

  for (const m of messages) {
    if (m.role === 'user') {
      out.push({ role: 'user', content: m.content })
    } else if (m.role === 'assistant') {
      const calls = m.meta?.toolCalls ?? []
      if (protocol === 'native' && calls.length) {
        out.push({
          role: 'assistant',
          content: m.content || null,
          tool_calls: calls.map((c) => ({ id: c.id, type: 'function', function: { name: c.name, arguments: c.args } }))
        })
        // Sonucu kaydedilmemiş çağrılar (iptal vb.) için sentetik sonuç — API sıralama kuralı gereği
        for (const c of calls) if (!answered.has(c.id)) out.push({ role: 'tool', tool_call_id: c.id, content: '(çalıştırılmadı: işlem iptal edildi)' })
      } else if (protocol === 'text' && calls.length) {
        out.push({ role: 'assistant', content: [m.content, ...calls.map((c) => formatToolCallBlock(c.name, c.args))].filter(Boolean).join('\n\n') })
      } else if (m.content.trim()) {
        out.push({ role: 'assistant', content: m.content })
      }
    } else if (m.role === 'tool') {
      const name = m.meta?.toolName ?? 'araç'
      if (protocol === 'native' && m.meta?.toolCallId && requested.has(m.meta.toolCallId)) {
        out.push({ role: 'tool', tool_call_id: m.meta.toolCallId, content: m.content })
      } else {
        const text = formatToolResult(name, m.content, !!m.meta?.isError)
        const prev = out[out.length - 1]
        // Ardışık araç sonuçları tek kullanıcı mesajında birleştirilir
        if (prev && prev.role === 'user' && prev.content.startsWith('<tool_result')) prev.content += `\n${text}`
        else out.push({ role: 'user', content: text })
      }
    }
  }
  return out
}

function size(msgs: ChatMessageIn[]): number {
  let n = 0
  for (const m of msgs) {
    n += estimateTokens(typeof m.content === 'string' ? m.content : '') + 4
    if (m.role === 'assistant' && m.tool_calls) for (const c of m.tool_calls) n += estimateTokens(c.function.arguments) + 8
  }
  return n
}

export interface BuiltHistory {
  messages: ChatMessageIn[]
  estimatedTokens: number
  compacted: boolean
}

export function buildHistory(all: Message[], protocol: HistoryProtocol, system: string, budgetTokens: number): BuiltHistory {
  let msgs = reorder(all.filter((m) => m.role !== 'system'))
  if (protocol === 'none') msgs = msgs.filter((m) => m.role === 'user' || (m.role === 'assistant' && !m.meta?.toolCalls?.length))
  let compacted = false
  const sysTokens = estimateTokens(system)

  const build = (): ChatMessageIn[] => convert(msgs, protocol)
  let conv = build()

  // 1) Eski araç çıktılarını kısalt
  if (sysTokens + size(conv) > budgetTokens) {
    const cutoff = msgs.length - KEEP_RECENT
    msgs = msgs.map((m, i) =>
      m.role === 'tool' && i < cutoff && m.content.length > OLD_TOOL_OUTPUT_CHARS
        ? { ...m, content: `${m.content.slice(0, OLD_TOOL_OUTPUT_CHARS)}\n… (eski araç çıktısı bağlam sınırı nedeniyle kısaltıldı)` }
        : m
    )
    conv = build()
    compacted = true
  }
  // 2) En eski konuşma turlarını çıkar (son tur her zaman korunur)
  while (sysTokens + size(conv) > budgetTokens) {
    const starts = msgs.map((m, i) => (m.role === 'user' && !m.meta?.interjection ? i : -1)).filter((i) => i >= 0)
    if (starts.length < 2) break
    msgs = msgs.slice(starts[1])
    conv = build()
    compacted = true
  }
  const sys = compacted ? `${system}\n\n(Not: Önceki konuşmanın bir kısmı bağlam sınırı nedeniyle kısaltıldı veya çıkarıldı.)` : system
  return { messages: [{ role: 'system', content: sys }, ...conv], estimatedTokens: estimateTokens(sys) + size(conv), compacted }
}
