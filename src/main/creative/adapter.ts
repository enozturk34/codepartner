// Aşama 10.8: Standart yaratıcı yetenek adaptörü. Her skill/servis bu arayüzü uygular; kayıt (registry) keşif,
// bağımlılık, kullanılabilirlik, girdi doğrulama, kaynak kapısı, istatistik ve hata yalıtımını MERKEZİ olarak yapar.
// Adaptör yalnızca kendi işini bilir: ne gerektiğini (discover) ve nasıl çalıştığını (run).
import { spawn } from 'node:child_process'
import type { z } from 'zod'
import type { ToolRisk } from '@shared/types'
import type {
  CreativeCategory,
  CreativeCost,
  CreativeDependency,
  CreativeExecMode,
  CreativeLicense,
  CreativeResourceNeed,
  CreativeStyle,
  CreativeTask
} from '@shared/creative-types'
import { killTree } from '../tools/terminal-tools'

export interface AdapterInfo {
  id: string
  name: string
  description: string
  category: CreativeCategory
  categories: CreativeCategory[]
  tasks: CreativeTask[]
  models: string[]
  execMode: CreativeExecMode
  cost: CreativeCost
  internet: boolean
  resources: CreativeResourceNeed
  /** Görev uyumu için kalite puanı (0–1); yönlendirici görev başına kullanır */
  quality: Partial<Record<CreativeTask, number>>
  /** Servis kendi kaynak kapısından geçiyorsa (ör. ComfyUI gateImage) kayıt ayrıca kapı açmaz */
  selfGated?: boolean
}

export interface Discovery {
  /** Skill/kütüphane klasörü; bulunamadıysa null */
  location: string | null
  license: CreativeLicense
  dependencies: CreativeDependency[]
  styles: CreativeStyle[]
}

export interface AdapterImageContext {
  generate(req: { prompt: string; width: number; height: number; steps: number; seed?: number }, signal?: AbortSignal): Promise<{ png: Buffer; result: { width: number; height: number; model: string; steps: number; seed: number; elapsedSec: number } }>
  settings: { width: number; height: number; steps: number }
}

export interface AdapterRunContext {
  /** Proje kökü (realpath) — tüm girdi/çıktı yolları bunun içinde olmalı */
  projectRoot: string
  signal: AbortSignal
  progress(line: string): void
  /** Kayıt: yetenek bu bağlamdan hangi yerel servisleri kullanabilir (runtime, Free Mode sarmalıyla verir) */
  image?: AdapterImageContext
  /** Görseli ek olarak saklar (vision modele gönderim için) */
  saveImage?(png: Buffer): string
  /** Oturum modelinin görsel girdi desteği */
  vision?: 'yes' | 'no' | 'unknown'
}

export interface AdapterResult {
  output: string
  /** Proje köküne göre oluşturulan dosyalar */
  outputs: string[]
  attachments?: string[]
  costUsd: number
}

export interface CreativeAdapter<S extends z.ZodType = z.ZodType> {
  readonly info: AdapterInfo
  /** Ucuz, eşzamanlı keşif: dosyalar, lisans, bağımlılıklar (önbelleğe alınır) */
  discover(): Discovery
  /** Girdi şeması (creative_run.input); kayıt doğrular */
  readonly schema: S
  /** creative_catalog'da modele gösterilen girdi açıklaması */
  readonly inputHelp: string
  /** İzin motoru girdisi; yol doğrulaması burada da yapılır */
  risk(input: z.infer<S>, projectRoot: string, d: Discovery): ToolRisk
  /** Çalıştırma zamanı ön koşulu (ör. oturum modelinin vision desteği); null = uygun */
  precheck?(ctx: AdapterRunContext): string | null
  /** Gerçek küçük bir çalıştırma ile derin sağlık kontrolü */
  deepCheck?(d: Discovery, signal: AbortSignal): Promise<string>
  run(input: z.infer<S>, ctx: AdapterRunContext, d: Discovery): Promise<AdapterResult>
  /** Stil kılavuzunu okur (yalnızca kütüphane içinden) */
  readStyle?(d: Discovery, styleId: string): string | null
}

export class CreativeError extends Error {
  constructor(
    message: string,
    readonly code: 'not_found' | 'disabled' | 'unavailable' | 'invalid_input' | 'blocked' | 'manual_pin' | 'failed' | 'cancelled'
  ) {
    super(message)
  }
}

export interface ProcResult {
  code: number | null
  stdout: string
  stderr: string
  cancelled: boolean
  timedOut: boolean
}

/**
 * Dış süreç çalıştırıcı (kütüphanenin kendi oluşturucusu). Kabuk KULLANILMAZ (argümanlar dizi); iptal ve zaman
 * aşımında süreç ağacı (headless Chrome dahil) sonlandırılır. Çıktı satır satır ilerleme olarak aktarılır.
 */
export function runProcess(
  exe: string,
  args: string[],
  o: { cwd: string; env?: NodeJS.ProcessEnv; signal: AbortSignal; timeoutMs: number; onLine?: (line: string) => void }
): Promise<ProcResult> {
  return new Promise((resolve) => {
    if (o.signal.aborted) return resolve({ code: null, stdout: '', stderr: '', cancelled: true, timedOut: false })
    const child = spawn(exe, args, { cwd: o.cwd, env: o.env ?? process.env, windowsHide: true, shell: false })
    let stdout = ''
    let stderr = ''
    let cancelled = false
    let timedOut = false
    let buf = ''
    const keep = (s: string, add: string): string => (s + add).slice(-64_000)
    const feed = (chunk: string): void => {
      buf += chunk
      const lines = buf.split(/\r?\n/)
      buf = lines.pop() ?? ''
      for (const l of lines) if (l.trim()) o.onLine?.(l)
    }
    child.stdout.setEncoding('utf8')
    child.stderr.setEncoding('utf8')
    child.stdout.on('data', (c: string) => {
      stdout = keep(stdout, c)
      feed(c)
    })
    child.stderr.on('data', (c: string) => {
      stderr = keep(stderr, c)
      feed(c)
    })
    const kill = (): void => {
      if (child.pid) void killTree(child.pid)
    }
    const onAbort = (): void => {
      cancelled = true
      kill()
    }
    o.signal.addEventListener('abort', onAbort, { once: true })
    const timer = setTimeout(() => {
      timedOut = true
      kill()
    }, o.timeoutMs)
    const done = (code: number | null): void => {
      clearTimeout(timer)
      o.signal.removeEventListener('abort', onAbort)
      if (buf.trim()) o.onLine?.(buf)
      resolve({ code, stdout, stderr, cancelled, timedOut })
    }
    child.on('error', (err) => {
      stderr = keep(stderr, String(err))
      done(null)
    })
    child.on('close', (code) => done(code))
  })
}

/** Süreç hatasından kullanıcıya gösterilebilir kısa özet (son anlamlı satırlar) */
export function procError(r: ProcResult, what: string): string {
  if (r.cancelled) return `${what} iptal edildi`
  if (r.timedOut) return `${what} zaman aşımına uğradı`
  const tail = (r.stderr || r.stdout)
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .slice(-4)
    .join(' | ')
  return `${what} başarısız (çıkış kodu ${r.code ?? '—'})${tail ? `: ${tail.slice(0, 600)}` : ''}`
}
