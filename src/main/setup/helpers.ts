// 1.0.6 — Kurulum yardımcıları: süreç çalıştırma (argv, kabuk yok), zip açma, uv ve Python temini.
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, renameSync, rmSync } from 'node:fs'
import path from 'node:path'
import { mt } from '../agent/orchestrator/i18n'
import { downloadVerified } from '../image/comfy-install'
import { findBasePython } from '../voice/tts-install'
import { PYTHON_VERSION, UV, type PinnedDownload } from './manifest'

export type LogFn = (line: string) => void
export type ProgressFn = (label: string, done: number, total: number) => void

export interface RunOpts {
  env: Record<string, string>
  cwd?: string
  signal?: AbortSignal
  onLog?: LogFn
}

/** Süreci çalıştırır, çıktıyı satır satır bildirir; çıkış kodunu döndürür (bulunamazsa -1) */
export function runProcess(file: string, args: string[], o: RunOpts): Promise<{ code: number; out: string }> {
  return new Promise((resolve) => {
    let out = ''
    let p
    try {
      p = spawn(file, args, { windowsHide: true, env: o.env, cwd: o.cwd, signal: o.signal })
    } catch {
      return resolve({ code: -1, out: '' })
    }
    const feed = (d: Buffer): void => {
      const s = d.toString('utf8')
      out = (out + s).slice(-20_000)
      for (const l of s.split(/\r?\n/)) if (l.trim()) o.onLog?.(l.slice(0, 500))
    }
    p.stdout?.on('data', feed)
    p.stderr?.on('data', feed)
    p.on('error', () => resolve({ code: -1, out }))
    p.on('close', (code) => resolve({ code: code ?? 1, out }))
  })
}

export async function runOrThrow(title: string, file: string, args: string[], o: RunOpts): Promise<string> {
  o.onLog?.(`▶ ${title}`)
  const r = await runProcess(file, args, o)
  if (o.signal?.aborted) throw new Error(mt('mm2.setup.cancelled'))
  if (r.code !== 0) throw new Error(mt('mm2.setup.helpers.failed', { title, code: r.code }) + (r.code === -1 ? mt('mm2.setup.helpers.programNotFound') : ''))
  return r.out
}

/** Windows'un yerleşik tar.exe'si (bsdtar) zip açabilir — ek araç gerekmez */
export function systemTar(): string {
  return process.platform === 'win32' ? path.join(process.env.SystemRoot ?? process.env.SYSTEMROOT ?? 'C:\\Windows', 'System32', 'tar.exe') : 'tar'
}

export async function extractZip(zip: string, dest: string, o: RunOpts): Promise<void> {
  mkdirSync(dest, { recursive: true })
  await runOrThrow(mt('mm2.setup.helpers.extracting', { name: path.basename(zip) }), systemTar(), ['-xf', zip, '-C', dest], o)
}

/** Zip içinde tek bir üst klasör varsa onun yolunu döndürür (ör. ffmpeg-9.0.2-essentials_build/) */
export function singleRoot(dir: string): string {
  const entries = readdirSync(dir, { withFileTypes: true })
  return entries.length === 1 && entries[0]!.isDirectory() ? path.join(dir, entries[0]!.name) : dir
}

/** Doğrulanmış indirme; kullanıcıya MB cinsinden ilerleme */
export function fetchPinned(f: PinnedDownload, dir: string, onProgress: ProgressFn | undefined, signal?: AbortSignal, fetchImpl?: typeof fetch): Promise<string> {
  const dest = path.join(dir, f.name)
  return downloadVerified(f, dest, (d, t) => onProgress?.(f.name, d, t), signal, fetchImpl).then(() => dest)
}

export interface Dirs {
  /** userData/runtimes */
  runtimes: string
  /** Geçici indirmeler (kurulumdan sonra silinir) */
  downloads: string
}

export const uvExe = (d: Dirs): string => path.join(d.runtimes, 'uv', process.platform === 'win32' ? 'uv.exe' : 'uv')

/** uv'nin kendi Python'unu ve önbelleğini uygulama klasöründe tutması için ortam; sistemdeki Python kullanılmaz (her PC'de aynı sonuç) */
export function uvEnv(d: Dirs, env: Record<string, string>): Record<string, string> {
  return { ...env, UV_PYTHON_INSTALL_DIR: path.join(d.runtimes, 'python'), UV_CACHE_DIR: path.join(d.runtimes, 'uv-cache'), UV_NO_PROGRESS: '1', UV_PYTHON_PREFERENCE: 'only-managed' }
}

export async function ensureUv(d: Dirs, o: RunOpts & { onProgress?: ProgressFn; fetchImpl?: typeof fetch }): Promise<string> {
  const exe = uvExe(d)
  if (existsSync(exe)) return exe
  o.onLog?.(mt('mm2.setup.helpers.uvDownloading', { version: UV.version, mb: (UV.size / 1e6).toFixed(0) }))
  const zip = await fetchPinned(UV, d.downloads, o.onProgress, o.signal, o.fetchImpl)
  const tmp = path.join(d.runtimes, 'uv.tmp')
  rmSync(tmp, { recursive: true, force: true })
  await extractZip(zip, tmp, o)
  const root = singleRoot(tmp)
  if (!existsSync(path.join(root, path.basename(exe)))) throw new Error(mt('mm2.setup.helpers.uvMissing'))
  rmSync(path.dirname(exe), { recursive: true, force: true })
  renameSync(root, path.dirname(exe))
  rmSync(tmp, { recursive: true, force: true })
  rmSync(zip, { force: true })
  return exe
}

export interface BasePython {
  file: string
  args: string[]
  version: string
}

/** Bilgisayardaki Python 3.11–3.13; yoksa uv ile uygulama klasörüne Python 3.12 kurulur */
export async function ensureBasePython(d: Dirs, o: RunOpts & { onProgress?: ProgressFn; fetchImpl?: typeof fetch }, find = findBasePython): Promise<BasePython> {
  const sys = await find(o.env)
  if (sys) return sys
  const uv = await ensureUv(d, o)
  const env = uvEnv(d, o.env)
  await runOrThrow(mt('mm2.setup.helpers.pythonInstalling', { version: PYTHON_VERSION }), uv, ['python', 'install', PYTHON_VERSION], { ...o, env })
  const out = await runOrThrow('Python yolu okunuyor', uv, ['python', 'find', PYTHON_VERSION], { ...o, env, onLog: undefined })
  const file = out.trim().split(/\r?\n/).pop()?.trim() ?? ''
  if (!file || !existsSync(file)) throw new Error('uv Python yolunu bildirmedi')
  return { file, args: [], version: PYTHON_VERSION }
}

/** git yoksa ComfyUI kaynak arşivi zip olarak indirilir (sabit etiket) */
export async function gitAvailable(env: Record<string, string>): Promise<boolean> {
  return (await runProcess('git', ['--version'], { env })).code === 0
}
