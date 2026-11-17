// Görsel üretimi ortamının kurulumu (Aşama 10.2). Yalnızca kullanıcı arayüzden "Kur" dediğinde çalışır.
// ComfyUI (GPL-3.0) ayrı bir süreç olarak çalıştırılır; CodePartner ona yalnızca 127.0.0.1 HTTP API'siyle bağlanır.
// Adımlar: ComfyUI sabit sürüm (git) → venv → CUDA PyTorch → gereksinimler → model dosyaları (sabit revizyon,
// SHA-256 doğrulamalı). Komutlar argv ile çalışır, kabuk kullanılmaz.
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createWriteStream, existsSync, mkdirSync, renameSync, rmSync, statSync } from 'node:fs'
import path from 'node:path'
import { findBasePython } from '../voice/tts-install'

export const COMFY_VERSION = 'v0.45.4'
export const COMFY_REPO = 'https://github.com/comfyanonymous/ComfyUI'
export const TORCH_INDEX = 'https://download.pytorch.org/whl/cu130'
const HF_REPO = 'Comfy-Org/z_image_turbo'
const HF_REV = '6fc90a3b1b653e935a0d175e260736de25b84df5'

export interface ModelFile {
  /** ComfyUI/models altındaki klasör */
  dir: 'diffusion_models' | 'text_encoders' | 'vae'
  name: string
  url: string
  size: number
  sha256: string
}

const hf = (p: string): string => `https://huggingface.co/${HF_REPO}/resolve/${HF_REV}/split_files/${p}`

/** Z-Image Turbo (Apache-2.0), 12 GB VRAM için: int8 difüzyon + fp8 metin kodlayıcı */
export const ZIMAGE_FILES: ModelFile[] = [
  { dir: 'diffusion_models', name: 'z_image_turbo_int8_convrot.safetensors', url: hf('diffusion_models/z_image_turbo_int8_convrot.safetensors'), size: 6201001296, sha256: 'be517ebd47c912a5626a588e1aeea43e6be4a43c0cdcd2b48a2a780d9f358635' },
  { dir: 'text_encoders', name: 'qwen_3_4b_fp8_mixed.safetensors', url: hf('text_encoders/qwen_3_4b_fp8_mixed.safetensors'), size: 5631994051, sha256: '72450b19758172c5a7273cf7de729d1c17e7f434a104a00167624cba94f68f15' },
  { dir: 'vae', name: 'ae.safetensors', url: hf('vae/ae.safetensors'), size: 335304388, sha256: 'afc8e28272cd15db3919bacdb6918ce9c1ed22e96cb12c4d5ed0fba823529e38' }
]

export interface InstallStep {
  title: string
  file: string
  args: string[]
  cwd?: string
}

export function comfyPaths(runtimeDir: string): { app: string; venv: string; python: string; models: string } {
  const app = path.join(runtimeDir, 'ComfyUI')
  const venv = path.join(runtimeDir, 'venv')
  return {
    app,
    venv,
    python: process.platform === 'win32' ? path.join(venv, 'Scripts', 'python.exe') : path.join(venv, 'bin', 'python'),
    models: path.join(app, 'models')
  }
}

export function comfyInstallPlan(basePython: { file: string; args: string[] }, runtimeDir: string, haveApp: boolean): InstallStep[] {
  const p = comfyPaths(runtimeDir)
  const pip = (...a: string[]): string[] => ['-m', 'pip', 'install', '--disable-pip-version-check', '--no-input', ...a]
  return [
    ...(haveApp ? [] : [{ title: `ComfyUI ${COMFY_VERSION} indiriliyor`, file: 'git', args: ['clone', '--depth', '1', '--branch', COMFY_VERSION, COMFY_REPO, p.app] }]),
    { title: 'Sanal ortam oluşturuluyor', file: basePython.file, args: [...basePython.args, '-m', 'venv', p.venv] },
    { title: 'pip güncelleniyor', file: p.python, args: pip('--upgrade', 'pip') },
    // --index-url (extra değil): Windows'ta PyPI'daki torch yalnızca CPU'dur; pip onu seçebilir
    torchStep(p.python, false),
    { title: 'ComfyUI gereksinimleri', file: p.python, args: pip('-r', path.join(p.app, 'requirements.txt')), cwd: p.app }
  ]
}

export function torchStep(python: string, reinstall: boolean): InstallStep {
  return {
    title: reinstall ? 'PyTorch CUDA sürümüyle yeniden kuruluyor (≈3 GB)' : 'PyTorch (CUDA) indiriliyor (≈3 GB)',
    file: python,
    args: ['-m', 'pip', 'install', '--disable-pip-version-check', '--no-input', ...(reinstall ? ['--force-reinstall', '--no-deps'] : []), 'torch', 'torchvision', 'torchaudio', '--index-url', TORCH_INDEX]
  }
}

/** Kurulu torch CUDA ile derlenmiş mi (torch.version.cuda) */
export function torchCuda(python: string, env: Record<string, string>): Promise<string | null> {
  return new Promise((resolve) => {
    let out = ''
    const p = spawn(python, ['-c', 'import torch;print(torch.version.cuda or "")'], { windowsHide: true, env })
    p.stdout.on('data', (d: Buffer) => (out += d.toString()))
    p.on('error', () => resolve(null))
    p.on('close', (code) => resolve(code === 0 && out.trim() ? out.trim() : null))
  })
}

function run(step: InstallStep, env: Record<string, string>, onLog: (l: string) => void, signal?: AbortSignal): Promise<number> {
  return new Promise((resolve, reject) => {
    const proc = spawn(step.file, step.args, { windowsHide: true, env, signal, cwd: step.cwd })
    const feed = (d: Buffer): void => {
      for (const l of d.toString('utf8').split(/\r?\n/)) if (l.trim()) onLog(l.slice(0, 500))
    }
    proc.stdout.on('data', feed)
    proc.stderr.on('data', feed)
    proc.on('error', reject)
    proc.on('close', (code) => resolve(code ?? 1))
  })
}

/** Dosyayı .part olarak indirir, SHA-256'yı akış sırasında hesaplar, doğruysa yerine taşır */
export async function downloadVerified(
  f: { url: string; size: number; sha256: string },
  dest: string,
  onProgress: (done: number, total: number) => void,
  signal?: AbortSignal,
  fetchImpl: typeof fetch = fetch
): Promise<'downloaded' | 'present'> {
  if (existsSync(dest) && statSync(dest).size === f.size) return 'present'
  mkdirSync(path.dirname(dest), { recursive: true })
  const part = `${dest}.part`
  rmSync(part, { force: true })
  const res = await fetchImpl(f.url, { signal, redirect: 'follow' })
  if (!res.ok || !res.body) throw new Error(`İndirilemedi (${path.basename(dest)}): HTTP ${res.status}`)
  const hash = createHash('sha256')
  const out = createWriteStream(part)
  let done = 0
  let last = 0
  try {
    const reader = res.body.getReader()
    for (;;) {
      const { value, done: end } = await reader.read()
      if (end) break
      hash.update(value)
      done += value.byteLength
      if (!out.write(value)) await new Promise<void>((r) => out.once('drain', () => r()))
      if (done - last > 32 * 1024 * 1024 || done === f.size) {
        last = done
        onProgress(done, f.size)
      }
    }
    await new Promise<void>((resolve, reject) => out.end((err?: Error | null) => (err ? reject(err) : resolve())))
  } catch (e) {
    out.destroy()
    rmSync(part, { force: true })
    throw e
  }
  const digest = hash.digest('hex')
  if (done !== f.size || digest !== f.sha256) {
    rmSync(part, { force: true })
    throw new Error(`Doğrulama başarısız (${path.basename(dest)}): boyut ${done}/${f.size}, SHA-256 ${digest.slice(0, 12)}…`)
  }
  renameSync(part, dest)
  onProgress(f.size, f.size)
  return 'downloaded'
}

export function modelsInstalled(runtimeDir: string, files: ModelFile[] = ZIMAGE_FILES): boolean {
  const { models } = comfyPaths(runtimeDir)
  return files.every((f) => {
    const p = path.join(models, f.dir, f.name)
    return existsSync(p) && statSync(p).size === f.size
  })
}

export async function installComfyRuntime(
  runtimeDir: string,
  env: Record<string, string>,
  onLog: (line: string) => void,
  onDownload: (name: string, done: number, total: number) => void,
  signal?: AbortSignal,
  /** 1.0.6: Kurulum merkezi Python'u sağlar (yoksa uv ile kurar) ve git yoksa ComfyUI'yi zip olarak indirir */
  opts: { basePython?: () => Promise<{ file: string; args: string[]; version: string }>; ensureApp?: (appDir: string) => Promise<void> } = {}
): Promise<void> {
  const p = comfyPaths(runtimeDir)
  mkdirSync(runtimeDir, { recursive: true })
  if (!existsSync(path.join(p.app, 'main.py')) && opts.ensureApp) await opts.ensureApp(p.app)
  if (!existsSync(p.python)) {
    const base = opts.basePython ? await opts.basePython() : await findBasePython(env)
    if (!base) throw new Error('Python 3.11–3.13 bulunamadı. Kurulum ekranından "Görsel üretimi"ni kurun ya da python.org adresinden Python 3.12 kurup yeniden deneyin.')
    onLog(`Python ${base.version} kullanılacak`)
    for (const step of comfyInstallPlan(base, runtimeDir, existsSync(path.join(p.app, 'main.py')))) {
      onLog(`▶ ${step.title}`)
      const code = await run(step, env, onLog, signal)
      if (code !== 0) throw new Error(`${step.title} başarısız (çıkış kodu ${code})`)
    }
  } else onLog('Python ortamı zaten kurulu')
  // GPU olmadan görsel üretimi pratik değil: torch CUDA'lı değilse CUDA sürümü kurulur
  let cuda = await torchCuda(p.python, env)
  if (!cuda) {
    const step = torchStep(p.python, true)
    onLog(`▶ ${step.title}`)
    const code = await run(step, env, onLog, signal)
    if (code !== 0) throw new Error(`${step.title} başarısız (çıkış kodu ${code})`)
    cuda = await torchCuda(p.python, env)
    if (!cuda) throw new Error('PyTorch CUDA desteğiyle kurulamadı')
  }
  onLog(`PyTorch CUDA ${cuda}`)
  for (const f of ZIMAGE_FILES) {
    onLog(`▶ ${f.name} (${(f.size / 1e9).toFixed(2)} GB)`)
    const r = await downloadVerified(f, path.join(p.models, f.dir, f.name), (d, t) => onDownload(f.name, d, t), signal)
    onLog(r === 'present' ? `  zaten var: ${f.name}` : `  ✔ doğrulandı (SHA-256): ${f.name}`)
  }
  onLog('✔ Görsel üretimi ortamı kuruldu')
}
