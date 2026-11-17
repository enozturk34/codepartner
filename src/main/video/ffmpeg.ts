// FFmpeg bulma ve çalıştırma (Aşama 10.3). FFmpeg kullanıcı tarafından kurulur (ör. winget Gyan.FFmpeg);
// uygulama açıkken kurulduysa süreç PATH'inde görünmez — kayıt defterindeki PATH ve winget paket klasörü de taranır.
import { execFile, spawn, type ChildProcess } from 'node:child_process'
import { existsSync, readdirSync } from 'node:fs'
import path from 'node:path'

export interface FfmpegInfo {
  ffmpeg: string
  ffprobe: string
  version: string
}

const exe = (n: string): string => (process.platform === 'win32' ? `${n}.exe` : n)

function regPath(hive: 'HKCU\\Environment' | 'HKLM\\SYSTEM\\CurrentControlSet\\Control\\Session Manager\\Environment'): Promise<string> {
  return new Promise((resolve) => {
    if (process.platform !== 'win32') return resolve('')
    execFile('reg', ['query', hive, '/v', 'Path'], { windowsHide: true, timeout: 5000 }, (err, out) => {
      if (err) return resolve('')
      const m = /Path\s+REG_(?:EXPAND_)?SZ\s+(.*)/i.exec(out)
      resolve((m?.[1] ?? '').replace(/%([^%]+)%/g, (_, v: string) => process.env[v] ?? `%${v}%`))
    })
  })
}

// 1.0.6: Kurulum merkezinin uygulama klasörüne açtığı FFmpeg (userData/runtimes/ffmpeg/bin) — önce o aranır
const extraDirs: string[] = []
export function addFfmpegDir(dir: string): void {
  if (!extraDirs.includes(dir)) extraDirs.push(dir)
}

/** Aday klasörler: uygulamanın kendi FFmpeg'i, süreç PATH'i, kayıt defterindeki kullanıcı/sistem PATH'i, winget paketleri */
export async function ffmpegCandidates(): Promise<string[]> {
  const dirs = new Set<string>(extraDirs)
  const add = (s: string): void => {
    for (const d of s.split(path.delimiter)) if (d.trim()) dirs.add(d.trim())
  }
  add(process.env.PATH ?? process.env.Path ?? '')
  add(await regPath('HKCU\\Environment'))
  add(await regPath('HKLM\\SYSTEM\\CurrentControlSet\\Control\\Session Manager\\Environment'))
  const local = process.env.LOCALAPPDATA
  if (local) {
    dirs.add(path.join(local, 'Microsoft', 'WinGet', 'Links'))
    const pk = path.join(local, 'Microsoft', 'WinGet', 'Packages')
    try {
      for (const p of readdirSync(pk).filter((n) => /^Gyan\.FFmpeg/i.test(n))) {
        for (const sub of readdirSync(path.join(pk, p))) dirs.add(path.join(pk, p, sub, 'bin'))
      }
    } catch {
      /* winget yok */
    }
  }
  return [...dirs]
}

function version(file: string): Promise<string | null> {
  return new Promise((resolve) => {
    execFile(file, ['-hide_banner', '-version'], { windowsHide: true, timeout: 10_000 }, (err, out) => {
      if (err) return resolve(null)
      resolve(/ffmpeg version (\S+)/.exec(out)?.[1] ?? null)
    })
  })
}

let cached: FfmpegInfo | null = null
/** Son aramanın sonucu (eşzamanlı; araç sunumu için) */
export function ffmpegCached(): FfmpegInfo | null {
  return cached
}
export async function findFfmpeg(refresh = false): Promise<FfmpegInfo | null> {
  if (cached && !refresh) return cached
  for (const d of await ffmpegCandidates()) {
    const f = path.join(d, exe('ffmpeg'))
    const p = path.join(d, exe('ffprobe'))
    if (!existsSync(f) || !existsSync(p)) continue
    const v = await version(f)
    if (v) return (cached = { ffmpeg: f, ffprobe: p, version: v })
  }
  return null
}

// Aşama 10.7: kaynak yöneticisi kancaları — FFmpeg işleri ortak zamanlayıcıdan izin alır (CPU işi, GPU kuyruğuna girmez)
// ve çalışan süreçler CPU/RAM izlemesi için kaydedilir.
type FfmpegGate = (label: string, signal?: AbortSignal) => Promise<{ release(outcome?: 'ok' | 'failed' | 'cancelled'): void }>
let gate: FfmpegGate | null = null
const active = new Map<number, ChildProcess>()
export function setFfmpegGate(g: FfmpegGate | null): void {
  gate = g
}
export function activeFfmpegPids(): number[] {
  return [...active.keys()]
}
/** Uygulama kapanırken: çalışan FFmpeg süreçlerini sonlandır */
export function killActiveFfmpeg(): number {
  const n = active.size
  for (const p of active.values()) {
    try {
      p.kill()
    } catch {
      /* zaten kapalı */
    }
  }
  return n
}

/** FFmpeg'i argv ile çalıştırır (kabuk yok); iptal edilirse süreç sonlandırılır */
export async function runFfmpeg(file: string, args: string[], opts: { cwd?: string; signal?: AbortSignal; label?: string } = {}): Promise<void> {
  const lease = gate ? await gate(opts.label ?? 'FFmpeg', opts.signal) : null
  let outcome: 'ok' | 'failed' | 'cancelled' = 'failed'
  try {
    await spawnFfmpeg(file, args, opts)
    outcome = 'ok'
  } catch (err) {
    if (opts.signal?.aborted) outcome = 'cancelled'
    throw err
  } finally {
    lease?.release(outcome)
  }
}

function spawnFfmpeg(file: string, args: string[], opts: { cwd?: string; signal?: AbortSignal }): Promise<void> {
  return new Promise((resolve, reject) => {
    const p = spawn(file, ['-hide_banner', '-loglevel', 'error', '-nostdin', '-y', ...args], { windowsHide: true, cwd: opts.cwd })
    if (p.pid) active.set(p.pid, p)
    let err = ''
    p.stderr.on('data', (d: Buffer) => (err = (err + d.toString('utf8')).slice(-3000)))
    const onAbort = (): void => {
      p.kill()
    }
    opts.signal?.addEventListener('abort', onAbort, { once: true })
    p.on('error', reject)
    p.on('close', (code) => {
      if (p.pid) active.delete(p.pid)
      opts.signal?.removeEventListener('abort', onAbort)
      if (opts.signal?.aborted) return reject(new Error('İptal edildi'))
      if (code === 0) resolve()
      else reject(new Error(`FFmpeg hatası (çıkış ${code}): ${err.trim().slice(-600)}`))
    })
  })
}

export interface ProbeInfo {
  durationSec: number
  video: { codec: string; width: number; height: number; fps: number } | null
  audio: { codec: string; sampleRate: number; channels: number } | null
}

export function probe(ffprobe: string, file: string): Promise<ProbeInfo> {
  return new Promise((resolve, reject) => {
    execFile(ffprobe, ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', file], { windowsHide: true, timeout: 30_000 }, (err, out) => {
      if (err) return reject(err)
      const j = JSON.parse(out) as { format?: { duration?: string }; streams?: Array<Record<string, string | number>> }
      const v = j.streams?.find((s) => s.codec_type === 'video')
      const a = j.streams?.find((s) => s.codec_type === 'audio')
      const fps = v ? String(v.r_frame_rate ?? '0/1').split('/').map(Number) : [0, 1]
      resolve({
        durationSec: Number(j.format?.duration ?? 0),
        video: v ? { codec: String(v.codec_name), width: Number(v.width), height: Number(v.height), fps: Math.round((fps[0]! / (fps[1] || 1)) * 100) / 100 } : null,
        audio: a ? { codec: String(a.codec_name), sampleRate: Number(a.sample_rate), channels: Number(a.channels) } : null
      })
    })
  })
}
