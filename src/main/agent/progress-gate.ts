// İlerleme kapısı: ajan tek turda aynı dosyaları/komutları tekrar tekrar okuyup hiçbir şey yazmadan dönerse (ör. qwen4 +
// 32K pencere: uzun turda eski araç çıktıları kırpılınca model okuduğunu unutup baştan okuyordu — 150 dk, 166 okuma,
// 311 komut, sıfır yazma) görev sessizce saatlerce sürmez: önce modele "bunu zaten okudun, yazmaya başla" notu gider,
// yine ilerleme yoksa ajan açık bir mesajla durur. Yalnızca TEKRARLAR sayılır: ilk kez okunan dosya/aralık ya da yeni komut
// ilerleme sayılmasa da ceza almaz (salt inceleme görevleri etkilenmez). Başarılı her yazma sayaçları sıfırlar.

const WRITE_TOOLS = new Set(['create_file', 'write_file', 'append_file', 'edit_file', 'apply_patch', 'delete_file', 'rename_file', 'move_file'])
const COMMAND_TOOLS = new Set(['run_command', 'send_terminal_input', 'start_terminal_session'])
// Komutla dosyaya yazma da ilerlemedir (ör. `cat > a.ts`, `Set-Content`, `npm install`, `git commit`)
// Tırnak içleri önce atılır (ör. rg "Promise<void>", node -e "a>b" yazma sayılmasın); rm/cp/mv/… yalnızca komut başında sayılır
const WRITING_CMD = /(?<![>\d=-])>{1,2}\s*(?!&|\/dev\/null|\$null|nul\b)[^\s|>]|\b(Set-Content|Add-Content|Out-File|New-Item|Copy-Item|Move-Item|Remove-Item|sed\s+-i|npm\s+(i|install|add)|pnpm\s+(i|install|add)|yarn\s+add|pip\s+install|git\s+(commit|add|apply|checkout|restore))\b|(?:^|[;&|(]\s*)(?:sudo\s+)?(?:mv|cp|rm|mkdir|touch|tee)\s/i
const unquoted = (cmd: string): string => cmd.replace(/"(?:[^"\\]|\\.)*"|'[^']*'/g, '""')

/** Not eşikleri (ilerlemesiz tekrar sayısı) ve durma eşiği */
export const PROGRESS_NUDGE_AT = [6, 14, 24] as const
export const PROGRESS_STOP_AT = 36
/** Yalnızca sayıları farklı aynı komut kalıbının cezasız çeşit sayısı */
export const SHAPE_FREE = 5

export type ProgressVerdict = { kind: 'nudge'; level: number; repeats: number; targets: string[]; say?: boolean } | { kind: 'stop'; repeats: number; targets: string[]; say?: boolean } | null

/** Aynı açıklamayı ("Eksik } ekliyorum") tekrar tekrar yazıp aynı düzeltmeyi deneme döngüsü: yazma olsa da sayılır */
export const SAY_NUDGE_AT = [3, 5] as const
export const SAY_STOP_AT = 7

function parse(args: string): Record<string, unknown> {
  try {
    const o = JSON.parse(args || '{}') as unknown
    return o && typeof o === 'object' ? (o as Record<string, unknown>) : {}
  } catch {
    return {}
  }
}

const norm = (p: unknown): string => String(p ?? '').replace(/\\/g, '/').replace(/^\.\//, '')

/** Tekrarı tanımak için çağrının hedefi; null: tekrar sayılmaz (yazma, plan vb.) */
function targetOf(name: string, args: string): string | null {
  const a = parse(args)
  if (name === 'read_file' || name === 'inspect_file') {
    const range = a.offset != null || a.limit != null || a.start_line != null ? `:${a.offset ?? a.start_line ?? 1}+${a.limit ?? a.end_line ?? ''}` : ''
    return `${norm(a.path)}${range}`
  }
  if (name === 'list_files') return `list ${norm(a.path ?? '.')}`
  if (name === 'search_files' || name === 'search_in_files') return `search ${String(a.query ?? a.pattern ?? '')} ${norm(a.path ?? '')}`
  if (COMMAND_TOOLS.has(name)) {
    const cmd = String(a.command ?? a.input ?? '').trim().replace(/\s+/g, ' ')
    return cmd ? `$ ${cmd.slice(0, 200)}` : null
  }
  return null
}

export class ProgressGate {
  private seen = new Map<string, number>()
  /** Rakamları atılmış komut kalıbı: `tail -n +74`, `+76`, `+78`… gibi yalnızca sayısı değişen okuma döngüsü */
  private shapes = new Map<string, number>()
  private repeats = 0
  private nudges = 0
  /** Yazılan içerikler (yol + içerik): aynı içeriği yeniden yazmak ilerleme değildir */
  private written = new Set<string>()
  /** Yazması başarısız olan dosyalar: ardından gelen yeniden okumalar meşrudur, tekrar sayılmaz */
  private forgiven = new Set<string>()
  /** Asistan açıklamaları (normalize): yazmalar bunu sıfırlamaz */
  private said = new Map<string, number>()
  private sayNudges = 0

  /** Her asistan yanıtından sonra (metin varsa) */
  onAssistant(text: string): void {
    const k = text.toLowerCase().replace(/[`*_"'.,:;!?()\[\]{}]/g, '').replace(/\d+/g, '#').replace(/\s+/g, ' ').trim()
    if (k.length < 15) return
    this.said.set(k, (this.said.get(k) ?? 0) + 1)
  }

  /** Her araç çağrısından sonra (sonucu kaydedilirken) */
  onTool(name: string, args: string, isError: boolean): void {
    if (WRITE_TOOLS.has(name)) {
      const a = parse(args)
      const p = norm(a.path ?? a.from ?? '')
      if (isError) {
        if (p) this.forgiven.add(p)
        return
      }
      const key = `${p}\u0000${String(a.content ?? a.new_string ?? a.patch ?? '')}`
      if (this.written.has(key)) {
        // Aynı dosyaya aynı içerik: değişiklik yok, tekrar sayılır
        this.repeats++
        return
      }
      this.written.add(key)
      this.reset()
      return
    }
    const t = targetOf(name, args)
    // Dosya yazan komut ilerlemedir — ama AYNI komutun tekrarı değildir (ör. her denemede Out-File probe.txt yazıp aynı yolu okuma)
    if (COMMAND_TOOLS.has(name) && !isError && !(t && this.seen.has(t)) && WRITING_CMD.test(unquoted(String(parse(args).command ?? parse(args).input ?? '')))) {
      // seen korunur: aynı yazan komut tekrar gelirse aşağıda tekrar sayılır
      this.forgiven.clear()
      this.repeats = 0
      this.nudges = 0
      if (t) this.seen.set(t, 1)
      return
    }
    if (!t) return
    const n = (this.seen.get(t) ?? 0) + 1
    this.seen.set(t, n)
    const file = name === 'read_file' || name === 'inspect_file' ? norm(parse(args).path) : ''
    let shapeRepeat = false
    if (COMMAND_TOOLS.has(name)) {
      // Parça parça okuma (ör. 200'er satır) meşrudur: aynı kalıbın ilk SHAPE_FREE çeşidi ceza almaz
      const shape = t.replace(/\d+/g, '#')
      const k = (this.shapes.get(shape) ?? 0) + 1
      this.shapes.set(shape, k)
      shapeRepeat = n === 1 && k > SHAPE_FREE
      if (shapeRepeat) this.seen.set(`${shape} (sayısı değişen)`, k)
    }
    if ((n > 1 || shapeRepeat) && !(file && this.forgiven.has(file))) this.repeats++
  }

  /** Adımın araç çağrıları işlendikten sonra: not mu, durma mı, hiçbir şey mi */
  check(): ProgressVerdict {
    const top = [...this.said.entries()].sort((a, b) => b[1] - a[1])[0]
    if (top) {
      const [text, n] = top
      const targets = [`"${text.slice(0, 120)}" (${n} kez)`]
      if (n >= SAY_STOP_AT) return { kind: 'stop', repeats: n, targets, say: true }
      const at = SAY_NUDGE_AT[this.sayNudges]
      if (at != null && n >= at) {
        this.sayNudges++
        return { kind: 'nudge', level: this.sayNudges, repeats: n, targets, say: true }
      }
    }
    if (this.repeats >= PROGRESS_STOP_AT) return { kind: 'stop', repeats: this.repeats, targets: this.topTargets() }
    const next = PROGRESS_NUDGE_AT[this.nudges]
    if (next != null && this.repeats >= next) {
      this.nudges++
      return { kind: 'nudge', level: this.nudges, repeats: this.repeats, targets: this.topTargets() }
    }
    return null
  }

  private topTargets(): string[] {
    return [...this.seen.entries()]
      .filter(([, n]) => n > 1)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 6)
      .map(([t, n]) => `${t} (${n} kez)`)
  }

  private reset(): void {
    this.forgiven.clear()
    this.seen.clear()
    this.shapes.clear()
    this.repeats = 0
    this.nudges = 0
  }
}

export function progressNudgeText(v: { level: number; repeats: number; targets: string[]; say?: boolean }): string {
  if (v.say)
    return `İlerleme notu: aynı açıklamayı ${v.repeats} kez yazdın (${v.targets[0]}) ve aynı düzeltmeyi tekrar tekrar deniyorsun; sorun çözülmüyor. Aynı değişikliği bir daha yapma. Önce sorunu doğrula: dosyanın ilgili bölümünü read_file ile baştan sona oku ve derleyiciyi/testi çalıştırıp GERÇEK hata satırını gör. Sonra farklı bir çözüm uygula (ör. bozuk bölümü edit_file ile bütünüyle yeniden yaz).${v.level > 1 ? ' Bu son uyarı; döngü sürerse görev durdurulacak.' : ''}`
  const list = v.targets.length ? ` Tekrar okunanlar: ${v.targets.join(', ')}.` : ''
  if (v.level === 1)
    return `İlerleme notu: bu turda ${v.repeats} kez daha önce okuduğun dosyayı/komutu tekrar çalıştırdın ve henüz hiçbir dosya yazmadın.${list} İçeriği zaten biliyorsun; okumayı bırak ve eldeki bilgiyle değişikliği şimdi yap (write_file/edit_file). Gerçekten eksik bir bilgi varsa yalnızca o satır aralığını oku.`
  if (v.level === 2)
    return `İlerleme notu (2): hâlâ aynı dosyaları tekrar okuyorsun (${v.repeats} tekrar), yazma yok.${list} Bir sonraki adımda dosyaları yeniden okuma: ya ilk değişikliği yaz ya da neyin eksik olduğunu kısaca açıklayıp dur. Büyük dosyayı tek seferde yazmak yerine küçük bir parçayla (tek fonksiyon) başla.`
  return `Son ilerleme uyarısı: ${v.repeats} tekrar okuma, hiç yazma yok.${list} Okumaya devam edersen görev durdurulacak. Şimdi ya bir dosya değişikliği yap ya da yapamıyorsan nedenini yazıp bitir.`
}

export function progressStopText(v: { repeats: number; targets: string[]; say?: boolean }): string {
  if (v.say)
    return `Görev durduruldu: model aynı açıklamayı ve aynı düzeltmeyi ${v.repeats} kez tekrarladı, iki uyarıya rağmen sorun çözülmedi (döngüye girdi).

Tekrarlanan: ${v.targets[0]}

Öneri: hatalı dosyayı git ile geri alıp görevi daha küçük bir parçayla yeniden verin ya da başka bir model seçin.`
  const list = v.targets.length ? `\n\nTekrar okunanlar: ${v.targets.join(', ')}.` : ''
  return `Görev durduruldu: model ilerleme kaydetmeden aynı dosyaları/komutları ${v.repeats} kez tekrar okudu ve üç uyarıya rağmen hiçbir dosya yazmadı (döngüye girdi).${list}\n\nÖneri: görevi daha küçük bir parçayla yeniden verin (ör. "runner.ts içindeki yalnızca X metodunu yaz"), yeni bir sohbette başlatın ya da daha geniş bağlamlı bir model seçin.`
}
