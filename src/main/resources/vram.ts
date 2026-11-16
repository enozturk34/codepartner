// VRAM tahmini ve önerileri (Aşama 10.7).
// Tahmin = ağırlıklar (GGUF dosya boyutu; niceleme zaten içinde) + KV önbelleği (mimari ve bağlam uzunluğundan) + çalışma payı.
// Ölçülen değer varsa (önceki yüklemede GPU farkı ya da Ollama'nın bildirdiği) planlamada o kullanılır.
import type { VramAdvice, VramEstimate, VramSuggestion } from '@shared/types'

/** Ağırlık başına yaklaşık bit (llama.cpp nicelemeleri) */
export const QUANT_BPW: Record<string, number> = {
  F32: 32,
  F16: 16,
  BF16: 16,
  Q8_0: 8.5,
  Q6_K: 6.56,
  Q5_K_M: 5.69,
  Q5_K_S: 5.54,
  Q5_0: 5.5,
  Q4_K_M: 4.85,
  Q4_K_S: 4.58,
  Q4_0: 4.55,
  IQ4_XS: 4.25,
  Q3_K_M: 3.91,
  Q3_K_S: 3.5,
  Q2_K: 3.35
}
const QUANT_LADDER = ['Q8_0', 'Q6_K', 'Q5_K_M', 'Q4_K_M', 'Q3_K_M', 'Q2_K']

/** Ollama /api/show model_info'dan KV önbelleği için gereken mimari bilgisi */
export interface ArchInfo {
  blockCount: number
  /** Katman başına KV başlığı (dizi ya da tek değer) */
  headCountKv: number[] | number
  headCount: number | null
  embeddingLength: number | null
  keyLength: number | null
  valueLength: number | null
  keyLengthSwa: number | null
  valueLengthSwa: number | null
  slidingWindow: number | null
  /** true = kayan pencereli (yerel) katman */
  slidingPattern: boolean[] | null
  maxContext: number | null
}

export function parseArchInfo(modelInfo: Record<string, unknown> | undefined): ArchInfo | null {
  if (!modelInfo) return null
  const arch = typeof modelInfo['general.architecture'] === 'string' ? (modelInfo['general.architecture'] as string) : null
  if (!arch) return null
  const g = (k: string): unknown => modelInfo[`${arch}.${k}`]
  const n = (k: string): number | null => (typeof g(k) === 'number' ? (g(k) as number) : null)
  const blockCount = n('block_count')
  const kv = g('attention.head_count_kv')
  const headCountKv = Array.isArray(kv) && kv.every((x) => typeof x === 'number') ? (kv as number[]) : typeof kv === 'number' ? kv : null
  if (!blockCount || headCountKv === null) return null
  const pat = g('attention.sliding_window_pattern')
  return {
    blockCount,
    headCountKv,
    headCount: n('attention.head_count'),
    embeddingLength: n('embedding_length'),
    keyLength: n('attention.key_length'),
    valueLength: n('attention.value_length'),
    keyLengthSwa: n('attention.key_length_swa'),
    valueLengthSwa: n('attention.value_length_swa'),
    slidingWindow: n('attention.sliding_window'),
    slidingPattern: Array.isArray(pat) && pat.every((x) => typeof x === 'boolean') ? (pat as boolean[]) : null,
    maxContext: n('context_length')
  }
}

/** f16 KV önbelleği (MB). Kayan pencereli katmanlarda bağlam pencereyle sınırlıdır. */
export function kvCacheMB(a: ArchInfo, ctx: number, bytesPerElem = 2): number {
  const headDim = a.headCount && a.embeddingLength ? a.embeddingLength / a.headCount : 128
  let bytes = 0
  for (let i = 0; i < a.blockCount; i++) {
    const heads = Array.isArray(a.headCountKv) ? (a.headCountKv[i] ?? a.headCountKv[0] ?? 0) : a.headCountKv
    const swa = !!a.slidingPattern?.[i] && !!a.slidingWindow
    const k = (swa ? a.keyLengthSwa : a.keyLength) ?? a.keyLength ?? headDim
    const v = (swa ? a.valueLengthSwa : a.valueLength) ?? a.valueLength ?? headDim
    const c = swa ? Math.min(ctx, a.slidingWindow!) : ctx
    bytes += c * heads * (k + v) * bytesPerElem
  }
  return bytes / 1048576
}

export const OVERHEAD_MB = 600

export function estimateOllamaVram(m: { sizeBytes: number; quantization: string | null; arch: ArchInfo | null; contextLength: number }): VramEstimate {
  const weightsMB = m.sizeBytes / 1048576
  const kv = m.arch ? kvCacheMB(m.arch, m.contextLength) : weightsMB * 0.2
  const totalMB = Math.round(weightsMB + kv + OVERHEAD_MB)
  return {
    weightsMB: Math.round(weightsMB),
    kvCacheMB: Math.round(kv),
    overheadMB: OVERHEAD_MB,
    totalMB,
    contextLength: m.contextLength,
    quantization: m.quantization,
    basis: m.arch ? `GGUF boyutu + ${m.contextLength} bağlam için mimariden KV önbelleği (f16) + ${OVERHEAD_MB} MB çalışma payı` : 'GGUF boyutu + %20 KV/bağlam payı (mimari bilgisi yok, kaba tahmin)'
  }
}

/** Aynı model başka nicelemeyle: ağırlıklar bit oranıyla ölçeklenir */
export function requantizedMB(e: VramEstimate, to: string): number | null {
  const from = e.quantization ? QUANT_BPW[e.quantization.toUpperCase()] : undefined
  const target = QUANT_BPW[to]
  if (!from || !target) return null
  return Math.round(e.weightsMB * (target / from) + e.kvCacheMB + e.overheadMB)
}

/** Sığan en büyük bağlam (4096'nın katı, ≥ 4096); yoksa null */
export function maxContextFitting(e: VramEstimate, arch: ArchInfo | null, availableMB: number): number | null {
  if (!arch) return null
  const base = e.weightsMB + e.overheadMB
  let best: number | null = null
  for (let ctx = 4096; ctx < e.contextLength; ctx += 4096) {
    if (base + kvCacheMB(arch, ctx) <= availableMB) best = ctx
    else break
  }
  return best
}

export interface AdviceInput {
  model: string
  needMB: number
  estimate: VramEstimate | null
  arch: ArchInfo | null
  /** Hedef sınırı içinde şu an boş VRAM (null = GPU bilgisi yok) */
  availableMB: number | null
  /** Pay: sığar ama bundan az kalırsa 'tight' */
  reserveMB?: number
  idle: Array<{ key: string; name: string; vramMB: number }>
  /** Kurulu diğer modeller ve tahmini ihtiyaçları */
  alternatives: Array<{ name: string; needMB: number }>
  /** Bizim çalışan işlerimiz bitince yer açılır mı */
  busyWillRelease: boolean
}

export function adviseVram(i: AdviceInput): VramAdvice {
  if (i.availableMB === null) return { verdict: 'unknown', needMB: i.needMB, availableMB: null, message: 'NVIDIA GPU bilgisi okunamadı; VRAM planlaması yapılamıyor.', suggestions: [] }
  const reserve = i.reserveMB ?? 512
  const after = i.availableMB - i.needMB
  if (after >= reserve) return { verdict: 'fits', needMB: i.needMB, availableMB: i.availableMB, message: `Sığar: yükleme sonrası ≈${Math.round(after)} MB pay kalır.`, suggestions: [] }
  if (after >= 0) return { verdict: 'tight', needMB: i.needMB, availableMB: i.availableMB, message: `Sınırda: yükleme sonrası yalnızca ≈${Math.round(after)} MB kalır.`, suggestions: [] }
  const s: VramSuggestion[] = []
  const deficit = i.needMB - i.availableMB
  const idleSum = i.idle.reduce((a, m) => a + m.vramMB, 0)
  if (i.idle.length) s.push({ kind: 'unload-idle', text: `Boştaki modeller boşaltılabilir: ${i.idle.map((m) => `${m.name} (≈${Math.round(m.vramMB)} MB)`).join(', ')}`, freesMB: Math.round(idleSum) })
  if (i.busyWillRelease) s.push({ kind: 'queue', text: 'Görev sıraya alınabilir: çalışan işler bitince bellek boşalır.' })
  const ctx = i.estimate ? maxContextFitting(i.estimate, i.arch, i.availableMB) : null
  if (ctx) s.push({ kind: 'reduce-context', text: `Bağlam uzunluğu ${ctx} belirteçe düşürülürse sığar (şu an ${i.estimate!.contextLength}).`, contextLength: ctx })
  if (i.estimate) {
    const cur = i.estimate.quantization?.toUpperCase() ?? ''
    const idx = QUANT_LADDER.indexOf(cur)
    for (const q of QUANT_LADDER.slice(idx >= 0 ? idx + 1 : QUANT_LADDER.length)) {
      const mb = requantizedMB(i.estimate, q)
      if (mb !== null && mb <= i.availableMB) {
        s.push({ kind: 'lower-quant', text: `${q} nicelemesiyle ≈${mb} MB gerekir (bu sürüm kurulu değil; indirmek sizin kararınız).`, model: q })
        break
      }
    }
  }
  const smaller = i.alternatives.filter((a) => a.name !== i.model && a.needMB <= (i.availableMB ?? 0)).sort((a, b) => b.needMB - a.needMB)[0]
  if (smaller) s.push({ kind: 'smaller-model', text: `Daha küçük kurulu model: ${smaller.name} (≈${Math.round(smaller.needMB)} MB). Model kendiliğinden değiştirilmez.`, model: smaller.name })
  return {
    verdict: 'insufficient',
    needMB: i.needMB,
    availableMB: i.availableMB,
    message: `VRAM yetersiz: gereken ≈${Math.round(i.needMB)} MB, kullanılabilir ${Math.round(i.availableMB)} MB (eksik ≈${Math.round(deficit)} MB). Model yüklenirse kısmen CPU'da çalışır ve yavaşlar.`,
    suggestions: s
  }
}
