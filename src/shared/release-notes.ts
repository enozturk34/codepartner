// Yama notları: GitHub yayın sayfası (güncel) ve uygulamaya gömülü CHANGELOG.md (çevrimdışı yedek) aynı biçime çevrilir.

export interface ReleaseNote {
  version: string
  /** YYYY-AA-GG (biliniyorsa) */
  date: string | null
  /** Markdown */
  body: string
}

const VERSION_RE = /^v?(\d+\.\d+\.\d+)$/

/** "1.0.12" > "1.0.9" sıralaması */
export function compareVersions(a: string, b: string): number {
  const pa = a.split('.').map(Number)
  const pb = b.split('.').map(Number)
  for (let i = 0; i < 3; i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0)
    if (d) return d
  }
  return 0
}

/** CHANGELOG.md → "## 1.2.3" başlıklı bölümler ("Yayımlanmamış" gibi sürümsüz başlıklar atlanır) */
export function parseChangelog(text: string): ReleaseNote[] {
  const out: ReleaseNote[] = []
  const parts = text.replace(/\r\n/g, '\n').split(/^## +/m).slice(1)
  for (const part of parts) {
    const nl = part.indexOf('\n')
    const head = (nl < 0 ? part : part.slice(0, nl)).trim()
    const m = VERSION_RE.exec(head)
    if (!m) continue
    let body = nl < 0 ? '' : part.slice(nl + 1).trim()
    const date = /^Tarih:\s*(\d{4}-\d{2}-\d{2})/m.exec(body)?.[1] ?? null
    // "Tarih: … · Önceki sürüm: … · Kurulum dosyası: …" satırı kullanıcıya gösterilmez
    body = body.replace(/^Tarih:.*\n*/m, '').trim()
    out.push({ version: m[1]!, date, body })
  }
  return out
}

/** GitHub yayın notundan kurulum talimatı eki atılır (her sürümde aynı metin) */
export function cleanReleaseBody(body: string): string {
  const s = body.replace(/\r\n/g, '\n')
  const i = s.search(/^### Kurulum\s*$/m)
  return (i >= 0 ? s.slice(0, i) : s).replace(/^Tarih:.*\n*/m, '').trim()
}

/** GitHub sürümleri öncelikli; GitHub'da olmayan sürümler gömülü günlükten tamamlanır; yeniden eskiye sıralanır */
export function mergeNotes(remote: ReleaseNote[] | null, local: ReleaseNote[]): ReleaseNote[] {
  const map = new Map<string, ReleaseNote>()
  for (const n of local) map.set(n.version, n)
  for (const n of remote ?? []) map.set(n.version, { ...n, date: n.date ?? map.get(n.version)?.date ?? null })
  return [...map.values()].sort((a, b) => compareVersions(b.version, a.version))
}
