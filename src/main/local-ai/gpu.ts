// GPU/VRAM durumu (Aşama 10.1): nvidia-smi'den okunur (yalnızca okuma). NVIDIA yoksa null.
import { execFile } from 'node:child_process'
import type { GpuInfo, VramPlan } from '@shared/types'

export function parseNvidiaSmi(csv: string): GpuInfo[] {
  const out: GpuInfo[] = []
  for (const line of csv.split(/\r?\n/)) {
    const p = line.split(',').map((s) => s.trim())
    if (p.length < 6) continue
    const [name, total, used, free, util, driver] = p
    const n = (s: string | undefined): number | null => (s && /^\d+(\.\d+)?$/.test(s) ? Number(s) : null)
    if (!name || n(total) === null) continue
    out.push({ name, totalMB: n(total)!, usedMB: n(used) ?? 0, freeMB: n(free) ?? Math.max(0, n(total)! - (n(used) ?? 0)), utilization: n(util), driver: driver || null })
  }
  return out
}

export function readGpus(timeoutMs = 5000): Promise<GpuInfo[]> {
  return new Promise((resolve) => {
    execFile(
      'nvidia-smi',
      ['--query-gpu=name,memory.total,memory.used,memory.free,utilization.gpu,driver_version', '--format=csv,noheader,nounits'],
      { windowsHide: true, timeout: timeoutMs },
      (err, stdout) => resolve(err ? [] : parseNvidiaSmi(stdout))
    )
  })
}

/**
 * Bir modelin yüklenmesinin VRAM'e etkisi. needMB: ağırlık + çalışma payı.
 * - fits: yüklendikten sonra ≥ reserveMB boş kalır
 * - tight: sığar ama pay kalmaz (masaüstü/oyun takılabilir)
 * - partial: sığmaz; motor katmanların bir kısmını CPU'ya bırakır (yavaş)
 */
export function planVram(needMB: number, gpu: GpuInfo | null, reserveMB = 800): VramPlan {
  if (!gpu) return { verdict: 'unknown', needMB, freeMB: null, message: 'NVIDIA GPU bilgisi okunamadı; model CPU ile çalışabilir.' }
  const after = gpu.freeMB - needMB
  if (after >= reserveMB) return { verdict: 'fits', needMB, freeMB: gpu.freeMB, message: `Sığar: yükleme sonrası ≈${Math.round(after)} MB boş kalır.` }
  if (after >= 0) return { verdict: 'tight', needMB, freeMB: gpu.freeMB, message: `Sınırda: yükleme sonrası yalnızca ≈${Math.round(after)} MB kalır; diğer uygulamalar takılabilir.` }
  return {
    verdict: 'partial',
    needMB,
    freeMB: gpu.freeMB,
    message: `Boş VRAM yetersiz (gereken ≈${Math.round(needMB)} MB, boş ${Math.round(gpu.freeMB)} MB). Model kısmen CPU'da çalışır ve yavaşlar; GPU kullanan uygulamaları (oyun, Unreal vb.) kapatmak hızı artırır.`
  }
}

/** Ollama modeli için kaba gereksinim: dosya boyutu + bağlam/KV için %20 pay */
export function estimateModelVramMB(sizeBytes: number): number {
  return (sizeBytes / (1024 * 1024)) * 1.2
}

/**
 * Görsel üretiminden önce VRAM aç: boş VRAM needMB'den azsa bellekteki Ollama modellerini boşaltır.
 * Döndürür: boşaltılan model adları (Ollama sonraki istekte modeli yeniden yükler).
 */
export async function freeVramFor(
  needMB: number,
  deps: { gpus: () => Promise<GpuInfo[]>; loadedModels: () => Promise<string[]>; unload: (name: string) => Promise<void> }
): Promise<string[]> {
  const gpu = (await deps.gpus())[0]
  if (!gpu || gpu.freeMB >= needMB) return []
  const loaded = await deps.loadedModels()
  for (const m of loaded) await deps.unload(m)
  return loaded
}
