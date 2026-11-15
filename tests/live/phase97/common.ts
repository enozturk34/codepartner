// Aşama 9.7 gerçek sağlayıcı testleri için ortak yardımcılar.
// Kurallar: API anahtarları YALNIZCA ortam değişkeninden okunur; hiçbir dosyaya, loga veya sonuç JSON'una yazılmaz
// (sonuç dosyası yazılmadan önce anahtar geçip geçmediği denetlenir). Her ücretli istekten önce en kötü durum maliyeti
// tahmin edilir; toplam önceden belirlenen bütçeyi aşacaksa istek gönderilmez.
import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'

export type Verdict = 'PASS' | 'FAIL' | 'NOT TESTED' | 'BLOCKED'

export interface CheckResult {
  id: string
  title: string
  verdict: Verdict
  detail: string
  data?: Record<string, unknown>
}

export class LiveReport {
  readonly checks: CheckResult[] = []
  readonly meta: Record<string, unknown> = {}
  constructor(
    readonly suite: string,
    private readonly secrets: string[]
  ) {}

  add(c: CheckResult): CheckResult {
    this.checks.push(c)
    console.log(`  [${c.verdict}] ${c.title} — ${this.mask(c.detail)}`)
    return c
  }

  mask(s: string): string {
    let t = s
    for (const k of this.secrets) if (k) t = t.split(k).join('***')
    return t
  }

  write(): string {
    const out = path.resolve(import.meta.dirname, 'results', `${this.suite}.json`)
    mkdirSync(path.dirname(out), { recursive: true })
    const json = JSON.stringify({ suite: this.suite, at: new Date().toISOString(), meta: this.meta, checks: this.checks }, null, 2)
    for (const k of this.secrets) if (k && json.includes(k)) throw new Error('Sonuç dosyasında API anahtarı bulundu; yazılmadı')
    writeFileSync(out, json)
    return out
  }
}

/** Önceden belirlenen harcama sınırı. Bilinmeyen maliyetli istek reddedilir (sınır doğrulanamaz). */
export class SpendGuard {
  spent = 0
  constructor(readonly maxUsd: number) {}

  /** En kötü durum tahmini sınırı aşıyorsa hata fırlatır */
  reserve(worstCaseUsd: number | null, what: string): void {
    if (worstCaseUsd === null || !Number.isFinite(worstCaseUsd)) throw new Error(`${what}: maliyet üst sınırı hesaplanamadı; bütçe korunamayacağı için istek gönderilmedi`)
    if (this.spent + worstCaseUsd > this.maxUsd) {
      throw new Error(`${what}: tahmini en kötü maliyet ($${worstCaseUsd.toFixed(5)}) bütçeyi aşar (harcanan $${this.spent.toFixed(5)} / $${this.maxUsd})`)
    }
  }

  add(actualUsd: number | null | undefined, fallbackWorstCase: number): void {
    this.spent += typeof actualUsd === 'number' && Number.isFinite(actualUsd) ? actualUsd : fallbackWorstCase
  }
}

export function env(name: string): string | null {
  const v = process.env[name]?.trim()
  return v ? v : null
}

export function num(name: string, def: number): number {
  const v = Number(process.env[name])
  return Number.isFinite(v) && v > 0 ? v : def
}

/** Önbellek testleri için sabit, deterministik önek (yaklaşık token sayısı ~ karakter/4) */
export function stablePrefix(approxTokens: number): string {
  const lines: string[] = ['# CodePartner önbellek testi için sabit bağlam belgesi', 'Bu metin her istekte birebir aynıdır; değiştirilmemelidir.']
  let i = 0
  while (lines.join('\n').length < approxTokens * 4) {
    i++
    lines.push(`Madde ${i}: Proje kuralı ${i} — dosya adları küçük harfle yazılır, fonksiyonlar en fazla ${20 + (i % 30)} satırdır, testler tests/ altındadır ve her modül kendi README bölümüne sahiptir.`)
  }
  return lines.join('\n')
}
