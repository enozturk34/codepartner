import { describe, expect, it } from 'vitest'
import { LOCAL_MODEL_CATALOG, localModelFit, modelNeedMB } from '../src/shared/local-model-catalog'

describe('yerel model kataloğu', () => {
  it('benzersiz adlar ve boyuta göre sıralı', () => {
    const names = LOCAL_MODEL_CATALOG.map((m) => m.name)
    expect(new Set(names).size).toBe(names.length)
    const sizes = LOCAL_MODEL_CATALOG.map((m) => m.sizeGB)
    expect([...sizes].sort((a, b) => a - b)).toEqual(sizes)
  })

  it('uygunluk kartın toplam belleğine göre: 12 GB kart', () => {
    const fit = (n: string): string => localModelFit(LOCAL_MODEL_CATALOG.find((m) => m.name === n)!.sizeGB, 12282)
    expect(fit('qwen3:8b')).toBe('gpu')
    expect(fit('gemma4:12b')).toBe('gpu')
    expect(fit('qwen3:14b')).toBe('gpu')
    expect(fit('gpt-oss:20b')).toBe('partial')
  })

  it('8 GB kartta 14B modeller kısmen CPU, GPU yoksa hepsi CPU', () => {
    expect(localModelFit(9.28, 8192)).toBe('partial')
    expect(localModelFit(5.23, 8192)).toBe('gpu')
    expect(localModelFit(2.5, null)).toBe('cpu')
    expect(localModelFit(2.5, 0)).toBe('cpu')
  })

  it('gereken bellek: boyut + %20 pay (MiB)', () => {
    expect(Math.round(modelNeedMB(5.23))).toBe(Math.round((5.23e9 / 1048576) * 1.2))
  })
})
