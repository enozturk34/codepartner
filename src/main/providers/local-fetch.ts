// Yerel model sunucusu (Ollama) için zaman aşımı olmayan fetch. Node'un yerleşik fetch'i (undici) yanıt başlığı için varsayılan
// olarak 300 sn bekler; Ollama başlığı istemi işledikten SONRA gönderir. GPU başka bir uygulamayla (oyun) paylaşılınca istem
// işleme 5 dakikayı aşıyor ve istek "fetch failed" ile kopuyordu (gerçek ölçüm: 21:15, 500 / 5m0s). Bekleme süreleri çağıran
// tarafın kendi zamanlayıcılarıyla (bağlantı/boşta kalma) ve iptal sinyaliyle denetlenir.
import http from 'node:http'
import https from 'node:https'
import { Readable } from 'node:stream'

export function noTimeoutFetch(url: string, init: { method?: string; headers?: Record<string, string>; body?: string; signal?: AbortSignal }): Promise<Response> {
  return new Promise((resolve, reject) => {
    const u = new URL(url)
    const lib = u.protocol === 'https:' ? https : http
    if (init.signal?.aborted) {
      reject(init.signal.reason ?? new Error('aborted'))
      return
    }
    const req = lib.request(
      u,
      { method: init.method ?? 'GET', headers: { ...(init.headers ?? {}), ...(init.body !== undefined ? { 'Content-Length': Buffer.byteLength(init.body) } : {}) } },
      (res) => {
        const headers = new Headers()
        for (const [k, v] of Object.entries(res.headers)) if (v !== undefined) headers.set(k, Array.isArray(v) ? v.join(', ') : v)
        const status = res.statusCode ?? 500
        const body = status === 204 || status === 304 ? null : (Readable.toWeb(res) as unknown as ReadableStream<Uint8Array>)
        resolve(new Response(body, { status, statusText: res.statusMessage ?? '', headers }))
      }
    )
    const onAbort = (): void => {
      req.destroy(init.signal?.reason instanceof Error ? init.signal.reason : new Error('aborted'))
    }
    init.signal?.addEventListener('abort', onAbort, { once: true })
    req.on('error', (err) => {
      init.signal?.removeEventListener('abort', onAbort)
      reject(err)
    })
    req.on('close', () => init.signal?.removeEventListener('abort', onAbort))
    if (init.body !== undefined) req.write(init.body)
    req.end()
  })
}
