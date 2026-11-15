// Sohbette sesli okuma: markdown → konuşulabilir metin ve konuşma parçaları.
import { describe, it, expect } from 'vitest'
import { splitForSpeech, toSpeechText } from '../src/shared/speech-text'

describe('toSpeechText', () => {
  it('kod bloklarını, adresleri ve biçim işaretlerini okumaz', () => {
    const md = [
      '## Özet',
      '',
      'Dosyayı **güncelledim** ve `npm test` komutunu çalıştırdım.',
      '',
      '```ts',
      'const gizli = "okunmamalı"',
      '```',
      '',
      '- Birinci madde',
      '- [x] Tamamlanan görev',
      '1. Sıralı adım',
      '> Alıntı satırı',
      '',
      'Ayrıntı için [belgeye bakın](https://example.com/docs) veya https://example.com/a?b=1 adresine gidin.',
      '![ekran görüntüsü](a.png)',
      '---',
      '| Ad | Süre |',
      '|---|---|',
      '| test | 2 sn |'
    ].join('\n')
    const t = toSpeechText(md)
    expect(t).not.toMatch(/okunmamalı|```|\*\*|`|https?:|\]\(|^#|\|/m)
    expect(t).toContain('Özet.')
    expect(t).toContain('Dosyayı güncelledim ve npm test komutunu çalıştırdım.')
    expect(t).toContain('(kod bloğu)')
    expect(t).toContain('Birinci madde.')
    expect(t).toContain('Tamamlanan görev.')
    expect(t).toContain('1. Sıralı adım.')
    expect(t).toContain('Alıntı satırı.')
    expect(t).toContain('Ayrıntı için belgeye bakın veya bağlantı adresine gidin.')
    expect(t).toContain('ekran görüntüsü.')
    expect(t).toContain('test, 2 sn.')
  })

  it('metin protokolü araç bloklarını ve düşünce etiketlerini atlar', () => {
    const t = toSpeechText('Önce okuyorum.\n```tool_call\n{"name":"read_file"}\n```\n<think>iç düşünce</think>Bitti.')
    expect(t).not.toMatch(/read_file|iç düşünce|kod bloğu/)
    expect(t).toMatch(/Önce okuyorum\.[\s\S]*Bitti\./)
  })

  it('kapanmamış kod bloğu (akış ortasında kesilmiş) da okunmaz', () => {
    expect(toSpeechText('Şöyle:\n```js\nconsole.log(1)')).not.toMatch(/console/)
  })

  it('boş veya yalnızca kod içeren yanıt', () => {
    expect(toSpeechText('')).toBe('')
    // Duraklama için satır sonuna nokta eklenir
    expect(toSpeechText('```\nx\n```')).toBe('(kod bloğu).')
  })

  it('Türkçe karakterler ve sayılar korunur (normalleştirme TTS motorunda)', () => {
    expect(toSpeechText('Ücret 1.250 TL; randevu 14.10.2026 09:30.')).toBe('Ücret 1.250 TL; randevu 14.10.2026 09:30.')
  })
})

describe('splitForSpeech', () => {
  it('cümle sınırlarında böler, ilk parça kısa tutulur', () => {
    const s = Array.from({ length: 12 }, (_, i) => `Bu ${i + 1}. cümle biraz uzunca bir açıklama içeriyor ve okunacak.`).join(' ')
    const parts = splitForSpeech(s, 200, 80)
    expect(parts.length).toBeGreaterThan(3)
    expect(parts[0]!.length).toBeLessThanOrEqual(80)
    expect(parts.every((p) => p.length <= 200)).toBe(true)
    expect(parts.join(' ')).toBe(s)
    expect(parts.every((p) => /[.!?…]$/.test(p))).toBe(true)
  })

  it('ondalıklı sayıyı ve tarihi cümle sonu saymaz… ama sınır aşılmaz', () => {
    const parts = splitForSpeech('Merhaba! Nasılsın? İyiyim…', 400, 160)
    expect(parts).toEqual(['Merhaba! Nasılsın? İyiyim…'])
  })

  it('çok uzun cümleyi virgül veya boşlukta keser; içerik kaybolmaz', () => {
    const long = Array.from({ length: 60 }, (_, i) => `öğe${i}`).join(', ')
    const parts = splitForSpeech(long, 100, 100)
    expect(parts.every((p) => p.length <= 101)).toBe(true)
    expect(parts.join(' ').replace(/\s+/g, ' ')).toBe(long)
  })

  it('paragraflar ayrı cümle olarak ele alınır; boş metin boş liste', () => {
    expect(splitForSpeech('Başlık.\nİkinci paragraf.', 400, 160)).toEqual(['Başlık. İkinci paragraf.'])
    expect(splitForSpeech('')).toEqual([])
  })
})
