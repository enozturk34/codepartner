// Türkçe ses ortamının kurulumu (Aşama 10.1). Yalnızca kullanıcı arayüzden "Kur" dediğinde çalışır.
// Adımlar: uygun Python (3.11–3.13) bul → venv → CPU torch → ema-lightning (sabit sürüm) + soundfile +
// huggingface_hub → Ahenk (trnorm) deposu SABİT commit'ten. İndirme ≈250–300 MB, disk ≈1 GB.
import { spawn } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import path from 'node:path'

export const TTS_PACKAGES = {
  torchIndex: 'https://download.pytorch.org/whl/cpu',
  ema: 'ema-lightning==1.1.2',
  extra: ['soundfile', 'huggingface_hub'],
  ahenk: 'git+https://github.com/ozguradmin/ahenk-turkish-tts@8981df9354a6dc95a3a2b4730b7fbff196dda219'
} as const

export interface InstallStep {
  title: string
  file: string
  args: string[]
}

/** Kurulum komutları (argv; kabuk kullanılmaz) */
export function installPlan(basePython: { file: string; args: string[] }, runtimeDir: string): InstallStep[] {
  const venv = path.join(runtimeDir, 'venv')
  const py = process.platform === 'win32' ? path.join(venv, 'Scripts', 'python.exe') : path.join(venv, 'bin', 'python')
  const pip = (...a: string[]): string[] => ['-m', 'pip', 'install', '--disable-pip-version-check', '--no-input', ...a]
  return [
    { title: 'Sanal ortam oluşturuluyor', file: basePython.file, args: [...basePython.args, '-m', 'venv', venv] },
    { title: 'pip güncelleniyor', file: py, args: pip('--upgrade', 'pip') },
    { title: 'PyTorch (CPU) indiriliyor', file: py, args: pip('torch', '--index-url', TTS_PACKAGES.torchIndex) },
    { title: 'EMA Lightning ve yardımcı paketler', file: py, args: pip(TTS_PACKAGES.ema, ...TTS_PACKAGES.extra) },
    { title: 'Ahenk (Türkçe metin normalleştirici)', file: py, args: pip(TTS_PACKAGES.ahenk) }
  ]
}

function run(file: string, args: string[], env: Record<string, string>, onLog: (l: string) => void, signal?: AbortSignal): Promise<number> {
  return new Promise((resolve, reject) => {
    const p = spawn(file, args, { windowsHide: true, env, signal })
    const feed = (d: Buffer): void => {
      for (const l of d.toString('utf8').split(/\r?\n/)) if (l.trim()) onLog(l.slice(0, 500))
    }
    p.stdout.on('data', feed)
    p.stderr.on('data', feed)
    p.on('error', reject)
    p.on('close', (code) => resolve(code ?? 1))
  })
}

/** Python 3.11–3.13 bulur: önce Windows `py` başlatıcısı, sonra PATH'teki python */
export async function findBasePython(env: Record<string, string>): Promise<{ file: string; args: string[]; version: string } | null> {
  const candidates: Array<{ file: string; args: string[] }> =
    process.platform === 'win32'
      ? [
          { file: 'py', args: ['-3.12'] },
          { file: 'py', args: ['-3.13'] },
          { file: 'py', args: ['-3.11'] },
          { file: 'python', args: [] }
        ]
      : [{ file: 'python3', args: [] }]
  for (const c of candidates) {
    const version = await new Promise<string | null>((resolve) => {
      let out = ''
      try {
        const p = spawn(c.file, [...c.args, '-c', 'import sys;print("%d.%d.%d"%sys.version_info[:3])'], { windowsHide: true, env })
        p.stdout.on('data', (d: Buffer) => (out += d.toString()))
        p.on('error', () => resolve(null))
        p.on('close', (code) => resolve(code === 0 ? out.trim() : null))
      } catch {
        resolve(null)
      }
    })
    const m = version ? /^3\.(\d+)\./.exec(version) : null
    if (m && Number(m[1]) >= 11 && Number(m[1]) <= 13) return { ...c, version: version! }
  }
  return null
}

export async function installTtsRuntime(
  runtimeDir: string,
  env: Record<string, string>,
  onLog: (line: string) => void,
  signal?: AbortSignal,
  /** 1.0.6: Kurulum merkezi Python'u sağlar (yoksa uv ile kurar) */
  basePython?: () => Promise<{ file: string; args: string[]; version: string }>
): Promise<void> {
  const base = basePython ? await basePython() : await findBasePython(env)
  if (!base) throw new Error('Python 3.11–3.13 bulunamadı. Kurulum ekranından "Türkçe ses"i kurun ya da python.org adresinden Python 3.12 kurup yeniden deneyin.')
  onLog(`Python ${base.version} kullanılacak`)
  mkdirSync(runtimeDir, { recursive: true })
  for (const step of installPlan(base, runtimeDir)) {
    onLog(`▶ ${step.title}`)
    const code = await run(step.file, step.args, env, onLog, signal)
    if (code !== 0) throw new Error(`${step.title} başarısız (çıkış kodu ${code})`)
  }
  onLog('✔ Türkçe ses ortamı kuruldu')
}
