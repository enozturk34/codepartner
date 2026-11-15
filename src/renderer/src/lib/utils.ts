import { clsx, type ClassValue } from 'clsx'
import { twMerge } from 'tailwind-merge'
import type { Message, ModelInfo } from '@shared/types'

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

const rtf = new Intl.RelativeTimeFormat('tr', { numeric: 'auto' })
export function relativeTime(ts: number): string {
  const diff = (ts - Date.now()) / 1000
  const abs = Math.abs(diff)
  if (abs < 60) return 'az önce'
  if (abs < 3600) return rtf.format(Math.round(diff / 60), 'minute')
  if (abs < 86400) return rtf.format(Math.round(diff / 3600), 'hour')
  if (abs < 86400 * 7) return rtf.format(Math.round(diff / 86400), 'day')
  return new Date(ts).toLocaleDateString('tr-TR')
}

/**
 * Kaba token tahmini (~4 karakter/token). Gerçek sayım sağlayıcının `usage` bilgisinden gelir;
 * bu değer yalnızca gösterge amaçlıdır ve arayüzde "~" ile belirtilir.
 */
export function estimateTokens(messages: Pick<Message, 'content'>[], extra = ''): number {
  const chars = messages.reduce((s, m) => s + m.content.length, 0) + extra.length
  return Math.ceil(chars / 4) + 120
}

export function modelKey(m: Pick<ModelInfo, 'providerId' | 'id'>): string {
  return `${m.providerId}::${m.id}`
}
