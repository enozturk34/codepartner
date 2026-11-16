// Donanım izleme (Aşama 10.7): GPU (nvidia-smi), CPU, RAM, disk ve yapay zekâ süreçleri.
// Kural: veri alınamıyorsa sahte değer gösterilmez — alan null olur ve nedeni not edilir.
// - GPU: nvidia-smi CSV (NVML'in komut satırı arayüzü). Süreç başına VRAM Windows WDDM'de verilmez ("[N/A]") → null.
// - CPU sıcaklığı: Windows'ta yalnızca ACPI termal bölgesi (WMI, yönetici izni ister); okunamazsa null + not.
// - Süreçler: Ollama, ComfyUI, TTS ve FFmpeg; PowerShell Get-Process ile (çalışma kümesi + toplam CPU zamanı).
import { execFile } from 'node:child_process'
import os from 'node:os'
import { statfs } from 'node:fs/promises'
import path from 'node:path'
import type { AiProcess, GpuSample, HardwareSnapshot } from '@shared/types'

const GPU_FIELDS = 'index,name,memory.total,memory.used,memory.free,utilization.gpu,utilization.memory,temperature.gpu,power.draw,power.limit,driver_version'

function num(s: string | undefined): number | null {
  if (!s) return null
  const t = s.trim()
  return /^-?\d+(\.\d+)?$/.test(t) ? Number(t) : null
}

/** nvidia-smi --query-gpu çıktısı; "[N/A]" / "[Not Supported]" alanlar null */
export function parseGpuCsv(csv: string): GpuSample[] {
  const out: GpuSample[] = []
  for (const line of csv.split(/\r?\n/)) {
    const p = line.split(',').map((s) => s.trim())
    if (p.length < 11) continue
    const [idx, name, total, used, free, util, memUtil, temp, power, limit, driver] = p
    const totalMB = num(total)
    if (!name || totalMB === null) continue
    const usedMB = num(used)
    out.push({
      index: num(idx) ?? out.length,
      name,
      totalMB,
      usedMB: usedMB ?? 0,
      freeMB: num(free) ?? Math.max(0, totalMB - (usedMB ?? 0)),
      utilization: num(util),
      memUtilization: num(memUtil),
      temperatureC: num(temp),
      powerW: num(power),
      powerLimitW: num(limit),
      driver: driver || null
    })
  }
  return out
}

export type Exec = (file: string, args: string[], timeoutMs: number) => Promise<string>

export const execText: Exec = (file, args, timeoutMs) =>
  new Promise((resolve, reject) => {
    execFile(file, args, { windowsHide: true, timeout: timeoutMs, maxBuffer: 4 * 1024 * 1024 }, (err, stdout) => (err ? reject(err) : resolve(String(stdout))))
  })

export async function readGpuSamples(exec: Exec = execText): Promise<{ gpus: GpuSample[]; error: string | null }> {
  try {
    const gpus = parseGpuCsv(await exec('nvidia-smi', [`--query-gpu=${GPU_FIELDS}`, '--format=csv,noheader,nounits'], 5000))
    return { gpus, error: gpus.length ? null : 'nvidia-smi GPU bilgisi döndürmedi' }
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code
    return { gpus: [], error: code === 'ENOENT' ? 'NVIDIA sürücüsü / nvidia-smi bulunamadı' : `nvidia-smi okunamadı: ${err instanceof Error ? err.message.slice(0, 160) : String(err)}` }
  }
}

/** CPU kullanımı: os.cpus() zaman sayaçlarının iki örnek arasındaki farkı */
export class CpuMeter {
  private last: { idle: number; total: number } | null = null
  private times(): { idle: number; total: number } {
    let idle = 0
    let total = 0
    for (const c of os.cpus()) {
      const t = c.times
      idle += t.idle
      total += t.user + t.nice + t.sys + t.idle + t.irq
    }
    return { idle, total }
  }
  /** İlk çağrıda null (fark için ikinci örnek gerekir) */
  sample(): number | null {
    const now = this.times()
    const prev = this.last
    this.last = now
    if (!prev) return null
    const dt = now.total - prev.total
    if (dt <= 0) return null
    return Math.max(0, Math.min(100, Math.round((1 - (now.idle - prev.idle) / dt) * 1000) / 10))
  }
}

/** ACPI termal bölgesi (onda bir Kelvin) → °C; geçersizse null */
export function parseAcpiTemp(out: string): number | null {
  const v = num(out.split(/\r?\n/).find((l) => l.trim())?.trim())
  if (v === null || v <= 0) return null
  const c = Math.round((v / 10 - 273.15) * 10) / 10
  return c > 0 && c < 130 ? c : null
}

export interface ProcRow {
  pid: number
  name: string
  workingSet: number
  cpuMs: number
}

/** "pid,ad,çalışmaKümesi,cpuMs" satırları */
export function parseProcRows(out: string): ProcRow[] {
  const rows: ProcRow[] = []
  for (const line of out.split(/\r?\n/)) {
    const p = line.trim().split(',')
    if (p.length < 4) continue
    const pid = num(p[0])
    const ws = num(p[2])
    const cpu = num(p[3]?.replace(/\s/g, ''))
    if (pid === null || !p[1]) continue
    rows.push({ pid, name: p[1], workingSet: ws ?? 0, cpuMs: cpu ?? 0 })
  }
  return rows
}

export interface KnownProcesses {
  comfyui?: number | null
  tts?: number | null
  ffmpeg?: number[]
}

export interface HardwareMonitorOptions {
  exec?: Exec
  /** Disk kullanımı gösterilecek klasörler (ör. kullanıcı verisi, Ollama modelleri) */
  diskPaths?: () => Array<{ label: string; path: string }>
  known?: () => KnownProcesses
  platform?: NodeJS.Platform
  now?: () => number
}

/** Örnekleri kısa süre önbelleğe alır (panel 2 sn'de bir sorar; zamanlayıcı da aynı örneği kullanır) */
export class HardwareMonitor {
  private readonly cpu = new CpuMeter()
  private readonly exec: Exec
  private cache: { at: number; snap: HardwareSnapshot } | null = null
  private inflight: Promise<HardwareSnapshot> | null = null
  private prevProc = new Map<number, { cpuMs: number; at: number }>()
  private cpuTemp: { checked: boolean; supported: boolean; note: string | null } = { checked: false, supported: false, note: null }
  private lastTemp: { at: number; value: number | null } | null = null

  constructor(private readonly opts: HardwareMonitorOptions = {}) {
    this.exec = opts.exec ?? execText
    this.cpu.sample()
  }

  private now(): number {
    return this.opts.now?.() ?? Date.now()
  }

  /** Yalnızca GPU (zamanlayıcının hızlı ölçümü) */
  async gpus(): Promise<{ gpus: GpuSample[]; error: string | null }> {
    const c = this.cache
    if (c && this.now() - c.at < 800) return { gpus: c.snap.gpus, error: c.snap.gpuError }
    return readGpuSamples(this.exec)
  }

  async snapshot(maxAgeMs = 1000): Promise<HardwareSnapshot> {
    const c = this.cache
    if (c && this.now() - c.at < maxAgeMs) return c.snap
    this.inflight ??= this.take().finally(() => {
      this.inflight = null
    })
    return this.inflight
  }

  private async take(): Promise<HardwareSnapshot> {
    const [gpu, procs, temp, disks] = await Promise.all([readGpuSamples(this.exec), this.processes(), this.cpuTemperature(), this.disks()])
    const total = os.totalmem()
    const free = os.freemem()
    const cpus = os.cpus()
    const snap: HardwareSnapshot = {
      at: this.now(),
      gpus: gpu.gpus,
      gpuError: gpu.error,
      cpu: { model: cpus[0]?.model.trim() ?? 'bilinmiyor', cores: cpus.length, percent: this.cpu.sample(), temperatureC: temp.value, temperatureNote: temp.note },
      ram: { totalMB: Math.round(total / 1048576), usedMB: Math.round((total - free) / 1048576), percent: Math.round(((total - free) / total) * 1000) / 10 },
      disks,
      processes: procs.list,
      processesNote: procs.note
    }
    this.cache = { at: snap.at, snap }
    return snap
  }

  private async disks(): Promise<HardwareSnapshot['disks']> {
    const seen = new Set<string>()
    const out: HardwareSnapshot['disks'] = []
    for (const d of this.opts.diskPaths?.() ?? []) {
      const root = path.parse(path.resolve(d.path)).root.toLowerCase()
      if (seen.has(root)) continue
      seen.add(root)
      try {
        const s = await statfs(d.path)
        out.push({ label: d.label, path: path.parse(path.resolve(d.path)).root, totalGB: Math.round(((s.blocks * s.bsize) / 1e9) * 10) / 10, freeGB: Math.round(((s.bavail * s.bsize) / 1e9) * 10) / 10 })
      } catch {
        /* klasör yoksa atla */
      }
    }
    return out
  }

  /** CPU sıcaklığı: bir kez denenir; desteklenmiyorsa bir daha süreç başlatılmaz. Destekleniyorsa 30 sn'de bir okunur. */
  private async cpuTemperature(): Promise<{ value: number | null; note: string | null }> {
    const platform = this.opts.platform ?? process.platform
    if (platform !== 'win32') return { value: null, note: 'Bu platformda CPU sıcaklığı okunmuyor' }
    if (this.cpuTemp.checked && !this.cpuTemp.supported) return { value: null, note: this.cpuTemp.note }
    if (this.lastTemp && this.now() - this.lastTemp.at < 30_000) return { value: this.lastTemp.value, note: this.cpuTemp.note }
    try {
      const out = await this.exec('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', '(Get-CimInstance -Namespace root/wmi -ClassName MSAcpi_ThermalZoneTemperature -ErrorAction Stop | Select-Object -First 1).CurrentTemperature'], 8000)
      const v = parseAcpiTemp(out)
      this.cpuTemp = { checked: true, supported: v !== null, note: v === null ? 'ACPI termal bölgesi değer döndürmedi' : 'ACPI termal bölgesi (anakart sensörü; çekirdek sıcaklığından farklı olabilir)' }
      this.lastTemp = { at: this.now(), value: v }
      return { value: v, note: this.cpuTemp.note }
    } catch (err) {
      const denied = /access denied|erişim engellendi|0x80041003/i.test(err instanceof Error ? err.message : String(err))
      this.cpuTemp = { checked: true, supported: false, note: denied ? 'CPU sıcaklığı Windows\'ta yönetici izni olmadan okunamıyor' : 'CPU sıcaklık sensörü desteklenmiyor' }
      return { value: null, note: this.cpuTemp.note }
    }
  }

  private async processes(): Promise<{ list: AiProcess[]; note: string | null }> {
    const platform = this.opts.platform ?? process.platform
    if (platform !== 'win32') return { list: [], note: 'Süreç izleme yalnızca Windows\'ta' }
    const known = this.opts.known?.() ?? {}
    const ids = [known.comfyui, known.tts, ...(known.ffmpeg ?? [])].filter((x): x is number => typeof x === 'number' && x > 0)
    const fmt = "ForEach-Object { '{0},{1},{2},{3}' -f $_.Id,$_.ProcessName,$_.WorkingSet64,[long]$_.TotalProcessorTime.TotalMilliseconds }"
    const cmd = `$p=@(Get-Process -Name ollama* -ErrorAction SilentlyContinue)${ids.length ? `; $p+=@(Get-Process -Id ${ids.join(',')} -ErrorAction SilentlyContinue)` : ''}; $p | ${fmt}`
    let rows: ProcRow[]
    try {
      rows = parseProcRows(await this.exec('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', cmd], 6000))
    } catch (err) {
      return { list: [], note: `Süreç bilgisi okunamadı: ${err instanceof Error ? err.message.slice(0, 120) : String(err)}` }
    }
    const t = this.now()
    const cores = os.cpus().length || 1
    const seen = new Set<number>()
    const list: AiProcess[] = []
    for (const r of rows) {
      if (seen.has(r.pid)) continue
      seen.add(r.pid)
      const role: AiProcess['role'] | null = r.pid === known.comfyui ? 'comfyui' : r.pid === known.tts ? 'tts' : known.ffmpeg?.includes(r.pid) ? 'ffmpeg' : /^ollama/i.test(r.name) ? 'ollama' : null
      if (!role) continue
      const prev = this.prevProc.get(r.pid)
      const cpuPercent = prev && t > prev.at ? Math.max(0, Math.round(((r.cpuMs - prev.cpuMs) / (t - prev.at) / cores) * 1000) / 10) : null
      this.prevProc.set(r.pid, { cpuMs: r.cpuMs, at: t })
      list.push({ pid: r.pid, name: r.name, role, ramMB: r.workingSet ? Math.round(r.workingSet / 1048576) : null, cpuPercent, vramMB: null })
    }
    for (const pid of [...this.prevProc.keys()]) if (!seen.has(pid)) this.prevProc.delete(pid)
    return { list, note: 'Süreç başına VRAM Windows (WDDM) sürücüsünde raporlanmıyor; model VRAM\'i Ollama/ComfyUI ve GPU farkından ölçülür' }
  }
}
