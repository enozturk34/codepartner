import { clsx, type ClassValue } from 'clsx'
import { twMerge } from 'tailwind-merge'
import type { Message, ModelInfo } from '@shared/types'
import { estimateTextTokens } from '@shared/token-estimate'
import { t, useLang } from './i18n'

export function cn(...inputs: ClassValue[]): string {
  return twMerge(clsx(inputs))
}

export function formatBytes(n?: number): string {
  if (!n) return ''
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  let i = 0
  let v = n
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024
    i++
  }
  return `${v.toFixed(v >= 10 || i === 0 ? 0 : 1)} ${units[i]}`
}

export function formatTokens(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`
  if (n >= 1000) return `${(n / 1000).toFixed(n >= 10_000 ? 0 : 1)}k`
  return String(n)
}

export function relativeTime(ts: number): string {
  const lang = useLang.getState().lang
  const rtf = new Intl.RelativeTimeFormat(lang, { numeric: 'auto' })
  const diff = (ts - Date.now()) / 1000
  const abs = Math.abs(diff)
  if (abs < 60) return t('misc.utils.justNow')
  if (abs < 3600) return rtf.format(Math.round(diff / 60), 'minute')
  if (abs < 86400) return rtf.format(Math.round(diff / 3600), 'hour')
  if (abs < 86400 * 7) return rtf.format(Math.round(diff / 86400), 'day')
  return new Date(ts).toLocaleDateString(lang === 'en' ? 'en-US' : 'tr-TR')
}

/**
 * Yaklaşık token tahmini (dile duyarlı; Türkçede karakter/4 yarı yarıya düşük kalıyordu). Gerçek sayım sağlayıcının
 * `usage` bilgisinden gelir; bu değer yalnızca gösterge amaçlıdır ve arayüzde "~" ile belirtilir.
 */
export function estimateTokens(messages: Pick<Message, 'content'>[], extra = ''): number {
  return messages.reduce((s, m) => s + estimateTextTokens(m.content), 0) + estimateTextTokens(extra) + 120
}

export function modelKey(m: Pick<ModelInfo, 'providerId' | 'id'>): string {
  return `${m.providerId}::${m.id}`
}
