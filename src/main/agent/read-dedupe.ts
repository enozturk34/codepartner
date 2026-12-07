// 2.1: Gereksiz tekrar okumaları azaltma. Aynı ajan döngüsünde aynı dosya aynı aralıkla kısa süre önce okunduysa ve içerik
// (sha256) değişmediyse model içeriği yeniden almaz; kısa bir not alır. Güvenli tarafta kalmak için:
// - yalnızca read_file sonuçları kısaltılır; hata sonuçları hiç kısaltılmaz,
// - salt okunur olmayan HER araç (dosya yazma, komut çalıştırma, git değişikliği…) kaydı tamamen sıfırlar,
// - önceki tam içerik ancak son `window` araç sonucu içindeyse (geçmiş kırpmasıyla kısaltılmamış olması için) not verilir.
import { createHash } from 'node:crypto'

const READ_ONLY = new Set(['read_file', 'list_files', 'inspect_file', 'search_files', 'search_in_files', 'git_status', 'git_diff', 'git_log', 'update_plan', 'web_search', 'web_fetch'])

export class ReadDedupe {
  private readonly seen = new Map<string, { hash: string; at: number }>()
  private n = 0
  /** Kısaltılan okuma sayısı ve atlanan karakter (ölçüm/rapor için) */
  saved = { reads: 0, chars: 0 }
  /** Geçmiş kırpılmışken kapatılır: önceki tam içerik modelin gördüğü geçmişte artık tam olmayabilir */
  enabled = true

  constructor(private readonly window = 4) {}

  process(name: string, args: string, output: string, isError: boolean): string {
    this.n++
    if (!READ_ONLY.has(name)) {
      this.seen.clear()
      return output
    }
    if (name !== 'read_file' || isError) return output
    const key = canonicalArgs(args)
    const hash = createHash('sha256').update(output).digest('hex')
    const prev = this.seen.get(key)
    if (this.enabled && prev && prev.hash === hash && this.n - prev.at <= this.window) {
      this.saved.reads++
      this.saved.chars += output.length
      return `(Bu dosya aynı aralıkla ${this.n - prev.at} araç çağrısı önce okundu ve o zamandan beri değişmedi; yukarıdaki read_file çıktısını kullan. İçerik ${output.length} karakter, tekrar gönderilmedi.)`
    }
    this.seen.set(key, { hash, at: this.n })
    return output
  }
}

function canonicalArgs(args: string): string {
  try {
    const o = JSON.parse(args || '{}') as Record<string, unknown>
    return JSON.stringify([String(o.path ?? '').replace(/\\/g, '/').replace(/^\.\//, ''), o.offset ?? 1, o.limit ?? 2000])
  } catch {
    return args
  }
}
