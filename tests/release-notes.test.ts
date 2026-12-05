import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { cleanReleaseBody, compareVersions, mergeNotes, parseChangelog } from '../src/shared/release-notes'
import { fetchReleaseNotes, parseGithubReleases, resetReleaseNotesCache } from '../src/main/update/release-notes'

describe('Yama notları', () => {
  it('gömülü CHANGELOG ayrıştırılır; güncel sürüm (package.json) içinde ve tarih satırı gizlenir', () => {
    const notes = parseChangelog(readFileSync(path.join(__dirname, '..', 'CHANGELOG.md'), 'utf8'))
    const { version } = JSON.parse(readFileSync(path.join(__dirname, '..', 'package.json'), 'utf8')) as { version: string }
    const cur = notes.find((n) => n.version === version)
    expect(cur, `CHANGELOG'da ${version} bölümü olmalı`).toBeTruthy()
    expect(cur!.date).toMatch(/^\d{4}-\d{2}-\d{2}$/)
    expect(cur!.body).not.toMatch(/^Tarih:/m)
    expect(cur!.body.length).toBeGreaterThan(20)
    expect(notes.some((n) => n.version === '1.0.10')).toBe(true)
  })

  it('sürüm sıralaması sayısal; GitHub notu öncelikli, eksikler yerelden tamamlanır', () => {
    expect(compareVersions('1.0.12', '1.0.9')).toBeGreaterThan(0)
    const merged = mergeNotes(
      [{ version: '1.0.12', date: '2026-12-05', body: 'uzak' }],
      [
        { version: '1.0.12', date: null, body: 'yerel' },
        { version: '1.0.9', date: '2026-11-30', body: 'eski' }
      ]
    )
    expect(merged.map((n) => [n.version, n.body])).toEqual([
      ['1.0.12', 'uzak'],
      ['1.0.9', 'eski']
    ])
  })

  it('GitHub yanıtı: taslak/ön sürüm ve sürümsüz etiket atlanır; kurulum eki kesilir', () => {
    const notes = parseGithubReleases([
      { tag_name: 'v1.0.12', body: '### Yeni\n- a\n\n### Kurulum\n- indir', published_at: '2026-12-05T20:57:34Z' },
      { tag_name: 'v1.0.13', body: 'x', draft: true },
      { tag_name: 'deneme', body: 'x' }
    ])
    expect(notes).toEqual([{ version: '1.0.12', date: '2026-12-05', body: '### Yeni\n- a' }])
    expect(cleanReleaseBody('Tarih: 2026 · x\n\n- b')).toBe('- b')
  })

  it('ağ hatasında null döner (arayüz gömülü notlara düşer); başarılı yanıt önbelleğe alınır', async () => {
    resetReleaseNotesCache()
    expect(await fetchReleaseNotes((() => Promise.reject(new Error('ağ yok'))) as never)).toBeNull()
    let calls = 0
    const ok = (async () => {
      calls++
      return new Response(JSON.stringify([{ tag_name: 'v1.0.12', body: '- a' }]), { status: 200 })
    }) as unknown as typeof fetch
    expect((await fetchReleaseNotes(ok, 1000))?.[0]?.version).toBe('1.0.12')
    await fetchReleaseNotes(ok, 2000)
    expect(calls).toBe(1)
    resetReleaseNotesCache()
  })
})
