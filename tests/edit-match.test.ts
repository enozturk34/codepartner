import { describe, it, expect } from 'vitest'
import { matchEdit, stripLineNumbers } from '../src/main/tools/edit-match'

const apply = (file: string, o: string, n: string): string | null => {
  const m = matchEdit(file, o, n, false)
  return m.ok ? file.slice(0, m.start) + m.newText + file.slice(m.end) : null
}

describe('edit_file hoşgörülü eşleştirme', () => {
  const file = 'export function A() {\n    const x = 1\n    return x\n}\n'
  it('birebir eşleşme', () => {
    expect(apply(file, 'const x = 1', 'const x = 2')).toBe(file.replace('const x = 1', 'const x = 2'))
  })
  it('read_file çıktısından kopyalanan satır numaraları atılır', () => {
    expect(stripLineNumbers('2\t    const x = 1\n3\t    return x')).toBe('    const x = 1\n    return x')
    expect(apply(file, '2\t    const x = 1\n3\t    return x', '2\t    const x = 5\n3\t    return x')).toBe(file.replace('const x = 1', 'const x = 5'))
  })
  it('eksik girinti: dosyadaki girinti yeni metne de eklenir', () => {
    expect(apply(file, 'const x = 1\nreturn x', 'const x = 3\nreturn x + 1')).toBe('export function A() {\n    const x = 3\n    return x + 1\n}\n')
  })
  it('CRLF dosyada satır sonları korunur', () => {
    const crlf = file.replace(/\n/g, '\r\n')
    expect(apply(crlf, 'const x = 1  \nreturn x', 'const y = 1\nreturn y')).toBe('export function A() {\r\n    const y = 1\r\n    return y\r\n}\r\n')
  })
  it('belirsiz eşleşme değiştirilmez; bulunamayınca en yakın bölüm gösterilir', () => {
    const dup = 'a()\n  b()\na()\n  b()\n'
    expect(matchEdit(dup, 'a()\nb()', 'x', false)).toMatchObject({ ok: false, reason: 'multi', count: 2 })
    const m = matchEdit(file, 'const xyz = 1', 'q', false)
    expect(m.ok).toBe(false)
    if (!m.ok) expect(m.hint).toContain('2\t    const x = 1')
  })
})
