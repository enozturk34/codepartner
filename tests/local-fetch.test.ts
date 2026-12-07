// Zaman aşımsız yerel fetch: geç gelen başlık + akan gövde okunur, iptal sinyali isteği keser.
import { describe, it, expect, afterEach } from 'vitest'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import { noTimeoutFetch } from '../src/main/providers/local-fetch'

let server: http.Server | null = null
afterEach(() => new Promise<void>((r) => (server ? server.close(() => r()) : r())))

function serve(handler: http.RequestListener): Promise<string> {
  return new Promise((r) => {
    server = http.createServer(handler).listen(0, '127.0.0.1', () => r(`http://127.0.0.1:${(server!.address() as AddressInfo).port}`))
  })
}

describe('noTimeoutFetch', () => {
  it('başlık geç gelse de istek kopmaz; gövde akış olarak okunur; POST gövdesi iletilir', async () => {
    let got = ''
    const url = await serve((req, res) => {
      req.on('data', (c) => (got += c))
      req.on('end', () => {
        setTimeout(() => {
          res.writeHead(200, { 'Content-Type': 'application/x-ndjson' })
          res.write('{"a":1}\n')
          setTimeout(() => res.end('{"b":2}\n'), 50)
        }, 300)
      })
    })
    const r = await noTimeoutFetch(`${url}/api/chat`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"x":1}' })
    expect(r.status).toBe(200)
    expect(await r.text()).toBe('{"a":1}\n{"b":2}\n')
    expect(got).toBe('{"x":1}')
  })

  it('iptal sinyali bekleyen isteği keser', async () => {
    const url = await serve(() => {
      /* hiç yanıt verme */
    })
    const ac = new AbortController()
    setTimeout(() => ac.abort(new Error('iptal')), 100)
    await expect(noTimeoutFetch(url, { signal: ac.signal })).rejects.toThrow(/iptal/)
  })
})
