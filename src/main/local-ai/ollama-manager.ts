// Ollama model yöneticisi (Aşama 10.1): kurulu ve yüklü modeller, indirme (ilerlemeli), belleğe yükleme/boşaltma, silme.
// Silme geri alınamaz; IPC katmanı yalnızca açık kullanıcı onayıyla çağırır. Ajan araçlarına açılmaz.
import { fetchJson } from '../providers/openai-compatible'
import type { LocalModelEntry, OllamaPullProgress } from '@shared/types'

/** Ollama model adı: ad[:etiket], isteğe bağlı ad alanı (ör. library/gemma4:12b, hf.co/kullanıcı/repo:Q4_K_M) */
export const OLLAMA_MODEL_RE = /^[a-z0-9][a-z0-9._-]*(\/[a-zA-Z0-9][a-zA-Z0-9._-]*){0,3}(:[a-zA-Z0-9][a-zA-Z0-9._-]{0,127})?$/

export function validModelName(name: string): boolean {
  return name.length <= 300 && OLLAMA_MODEL_RE.test(name)
}

interface Tag {
  name: string
  size?: number
  digest?: string
  modified_at?: string
  details?: { family?: string; parameter_size?: string; quantization_level?: string; context_length?: number }
}
interface Ps {
  name: string
  size?: number
  size_vram?: number
  context_length?: number
  expires_at?: string
}

export class OllamaManager {
  /** numCtx: modeli ajanın kullanacağı pencereyle yükler; farklı pencereyle yüklenen model ilk istekte yeniden yüklenirdi */
  constructor(
    private readonly baseUrl: () => string,
    private readonly numCtx?: (sizeBytes: number | null, name: string) => number
  ) {}

  private root(): string {
    return this.baseUrl().replace(/\/v1\/?$/, '').replace(/\/$/, '')
  }

  async version(signal?: AbortSignal): Promise<string | null> {
    try {
      return (await fetchJson<{ version: string }>(`${this.root()}/api/version`, { signal, timeoutMs: 2500 })).version
    } catch {
      return null
    }
  }

  async list(signal?: AbortSignal): Promise<LocalModelEntry[]> {
    const [{ models: tags }, { models: ps }] = await Promise.all([
      fetchJson<{ models: Tag[] }>(`${this.root()}/api/tags`, { signal, timeoutMs: 5000 }),
      fetchJson<{ models: Ps[] }>(`${this.root()}/api/ps`, { signal, timeoutMs: 5000 }).catch(() => ({ models: [] as Ps[] }))
    ])
    const running = new Map((ps ?? []).map((p) => [p.name, p]))
    return (tags ?? []).map((t) => {
      const r = running.get(t.name)
      return {
        name: t.name,
        sizeBytes: t.size ?? null,
        digest: t.digest?.slice(0, 12) ?? null,
        modifiedAt: t.modified_at ? Date.parse(t.modified_at) : null,
        family: t.details?.family ?? null,
        parameterSize: t.details?.parameter_size ?? null,
        quantization: t.details?.quantization_level ?? null,
        loaded: r
          ? {
              // Ollama 0.40'ta size/size_vram bazı çalıştırıcılarda modelin tamamını yansıtmıyor; ham değer gösterilir
              sizeBytes: r.size ?? null,
              vramBytes: r.size_vram ?? null,
              contextLength: r.context_length ?? null,
              expiresAt: r.expires_at ? Date.parse(r.expires_at) : null
            }
          : null
      }
    })
  }

  /** Bellekteki modeller (Ollama /api/ps) */
  async ps(signal?: AbortSignal): Promise<Array<{ name: string; sizeBytes: number | null; vramBytes: number | null; contextLength: number | null; expiresAt: number | null }>> {
    const { models } = await fetchJson<{ models: Ps[] }>(`${this.root()}/api/ps`, { signal, timeoutMs: 3000 })
    return (models ?? []).map((p) => ({ name: p.name, sizeBytes: p.size ?? null, vramBytes: p.size_vram ?? null, contextLength: p.context_length ?? null, expiresAt: p.expires_at ? Date.parse(p.expires_at) : null }))
  }

  /** Model ayrıntıları (mimari bilgisi VRAM tahmini için; model yüklenmez) */
  async show(name: string, signal?: AbortSignal): Promise<{ modelInfo: Record<string, unknown>; quantization: string | null; capabilities: string[] }> {
    if (!validModelName(name)) throw new Error('Geçersiz model adı')
    const j = await fetchJson<{ model_info?: Record<string, unknown>; details?: { quantization_level?: string }; capabilities?: string[] }>(`${this.root()}/api/show`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: name }),
      signal,
      timeoutMs: 5000
    })
    return { modelInfo: j.model_info ?? {}, quantization: j.details?.quantization_level ?? null, capabilities: j.capabilities ?? [] }
  }

  /** Modelin disk boyutu (/api/tags); bilinmiyorsa null — otomatik bağlam penceresi seçimi için */
  private async sizeOf(name: string): Promise<number | null> {
    try {
      const r = await fetchJson<{ models?: Array<{ name: string; size?: number }> }>(`${this.root()}/api/tags`, { timeoutMs: 5000 })
      return r.models?.find((m) => m.name === name)?.size ?? null
    } catch {
      return null
    }
  }

  /** Modeli belleğe yükler (boş istem) ve keepAlive süresince tutar */
  async load(name: string, keepAlive: string | number = '10m', signal?: AbortSignal): Promise<void> {
    if (!validModelName(name)) throw new Error('Geçersiz model adı')
    await fetchJson(`${this.root()}/api/generate`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ model: name, keep_alive: keepAlive, ...(this.numCtx ? { options: { num_ctx: this.numCtx(await this.sizeOf(name), name) } } : {}) }), signal, timeoutMs: 10 * 60_000 })
  }

  /** Modeli bellekten boşaltır (VRAM'i serbest bırakır); dosya silinmez */
  async unload(name: string, signal?: AbortSignal): Promise<void> {
    if (!validModelName(name)) throw new Error('Geçersiz model adı')
    await fetchJson(`${this.root()}/api/generate`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ model: name, keep_alive: 0 }), signal, timeoutMs: 60_000 })
  }

  /** Model dosyasını siler — geri alınamaz; yalnızca kullanıcı onayıyla */
  async remove(name: string, signal?: AbortSignal): Promise<void> {
    if (!validModelName(name)) throw new Error('Geçersiz model adı')
    const res = await fetch(`${this.root()}/api/delete`, { method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ model: name }), signal })
    if (!res.ok) throw new Error(`Silinemedi: HTTP ${res.status} ${(await res.text()).slice(0, 200)}`)
  }

  /** Modeli indirir; NDJSON ilerleme olaylarını onProgress'e verir */
  async pull(name: string, onProgress: (p: OllamaPullProgress) => void, signal?: AbortSignal): Promise<void> {
    if (!validModelName(name)) throw new Error('Geçersiz model adı')
    const res = await fetch(`${this.root()}/api/pull`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ model: name, stream: true }), signal })
    if (!res.ok || !res.body) throw new Error(`İndirme başlatılamadı: HTTP ${res.status} ${(await res.text().catch(() => '')).slice(0, 200)}`)
    const reader = res.body.getReader()
    const dec = new TextDecoder()
    let buf = ''
    let lastErr: string | null = null
    let success = false
    for (;;) {
      const { value, done } = await reader.read()
      if (done) break
      buf += dec.decode(value, { stream: true })
      let i: number
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i).trim()
        buf = buf.slice(i + 1)
        if (!line) continue
        const p = parsePullLine(line)
        if (!p) continue
        if (p.error) lastErr = p.error
        if (p.status === 'success') success = true
        onProgress(p)
      }
    }
    if (lastErr) throw new Error(lastErr)
    if (!success) throw new Error('İndirme tamamlanmadan bağlantı kapandı')
  }
}

export function parsePullLine(line: string): OllamaPullProgress | null {
  try {
    const j = JSON.parse(line) as { status?: string; digest?: string; total?: number; completed?: number; error?: string }
    return { status: j.error ? 'error' : (j.status ?? ''), digest: j.digest ?? null, total: j.total ?? null, completed: j.completed ?? null, error: j.error ?? null }
  } catch {
    return null
  }
}
