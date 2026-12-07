import type { Message } from './types'
import { estimateTextTokens } from './token-estimate'

/** Arayüzdeki tahminle aynı: içerik tahmini + sabit ek (sistem istemi payı) */
const estimateTokens = (messages: Pick<Message, 'content'>[], extra = ''): number =>
  messages.reduce((s, m) => s + estimateTextTokens(m.content), 0) + estimateTextTokens(extra) + 120

/**
 * Modele gerçekte giden bağlam: son yanıtın sağlayıcının bildirdiği istem token'ı (sistem istemi + araçlar + kırpılmış geçmiş)
 * ve sonrasında eklenen mesajlar. Oturumun tüm mesajları toplanmaz (uzun turda geçmiş kırpılır/özetlenir; toplam sonsuza
 * kadar büyüyüp pencereyi "aşmış" görünüyordu). Pencere: o istekte kullanılan gerçek pencere (yerel modelde num_ctx).
 */
export function contextUse(list: Message[], streaming: string, modelId: string | null): { used: number; window: number | null } {
  let sIdx = -1
  for (let i = list.length - 1; i >= 0; i--) if (list[i]!.role === 'system' && list[i]!.meta?.summary) {
    sIdx = i
    break
  }
  const upTo = sIdx >= 0 ? list.findIndex((m) => m.id === list[sIdx]!.meta!.summary!.upTo) : -1
  let aIdx = -1
  for (let i = list.length - 1; i >= 0; i--) if (list[i]!.role === 'assistant' && list[i]!.meta?.usage?.promptTokens) {
    aIdx = i
    break
  }
  const a = aIdx >= 0 ? list[aIdx]! : null
  const window = a?.meta?.contextWindow && (!modelId || a.meta.modelId === modelId) ? a.meta.contextWindow : null
  // Son gerçek ölçümden sonra sıkıştırma olduysa ölçüm eskidir: özetten sonraki mesajlar tahmin edilir
  if (!a || sIdx > aIdx) {
    const live = list.filter((m, i) => i > upTo && m.role !== 'system')
    return { used: estimateTokens(live, streaming) + (sIdx >= 0 ? estimateTokens([list[sIdx]!]) : 0), window }
  }
  const tail = list.slice(aIdx + 1)
  const extra = tail.length || streaming ? Math.max(0, estimateTokens(tail, streaming) - 120) : 0
  return { used: a.meta!.usage!.promptTokens + a.meta!.usage!.completionTokens + extra, window }
}
