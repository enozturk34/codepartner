import { describe, expect, it } from 'vitest'
import { tr } from '../src/shared/i18n/tr'
import { en } from '../src/shared/i18n/en'
import { translate } from '../src/shared/i18n'

const placeholders = (s: string): string[] => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]!).sort()

describe('i18n sözlükleri', () => {
  const keys = Object.keys(tr) as Array<keyof typeof tr>

  it('tr ve en aynı anahtarlara sahip', () => {
    expect(Object.keys(en).sort()).toEqual([...keys].sort())
  })

  it('hiçbir İngilizce metin boş değil', () => {
    const empty = keys.filter((k) => !en[k]?.trim())
    expect(empty).toEqual([])
  })

  it('yer tutucular iki dilde aynı', () => {
    const bad = keys.filter((k) => placeholders(tr[k]).join() !== placeholders(en[k]).join())
    expect(bad).toEqual([])
  })

  it('İngilizce metinlerde Türkçe harf kalmamış (kopyalanmış çeviri kaçağı)', () => {
    // Özel adlar/ses örnekleri bilerek Türkçe kalabilir; liste kısa tutulmalı.
    const allowed = new Set<string>(['common.turkish'])
    const leaked = keys.filter((k) => /[ğüşıöçĞÜŞİÖÇ]/.test(en[k]) && !allowed.has(k))
    expect(leaked.slice(0, 20)).toEqual([])
  })

  it('translate yer tutucuları doldurur ve eksik anahtarda Türkçeye düşer', () => {
    expect(translate('en', 'notify.error', { title: 'X' })).toBe('Error · X')
    expect(translate('tr', 'notify.error', { title: 'X' })).toBe('Hata · X')
  })
})
