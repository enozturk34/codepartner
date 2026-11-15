// Aşama 9.7 — Gerçek Anthropic API testi (resmi @anthropic-ai/sdk). Claude aboneliği testinden ayrıdır.
//   npm run test:real -- anthropic --model claude-opus-5-5 --max-usd 0.05
// ANTHROPIC_API_KEY ortamda olmalı (anahtar yazdırılmaz/kaydedilmez).
// Doğrulanan: gerçek bağlantı, kullanım metrikleri (input/output, cache_creation/cache_read) ve prompt önbelleği
// (system bloğunda cache_control; aynı önekle iki istek: 1. yazma, 2. okuma).
import { describe, it, afterAll, expect } from 'vitest'
import Anthropic from '@anthropic-ai/sdk'
import { LiveReport, SpendGuard, env, num, stablePrefix } from './common'

const KEY = env('ANTHROPIC_API_KEY')
const MODEL = env('CP_ANTHROPIC_MODEL') ?? 'claude-opus-5-5'
const guard = new SpendGuard(num('CP_MAX_USD', 0.05))
const report = new LiveReport('anthropic', [KEY ?? ''])
report.meta.model = MODEL
report.meta.maxUsd = guard.maxUsd

// Fiyatlar (USD/token): claude-api referansı, önbellek tarihi 2026-11-03. Okuma/yazma çarpanları prompt caching dokümanından:
// yazma 5 dk 1.25x, okuma ~0.1x (Opus 5.5 ve Sonnet 5.5'te okuma fiyatı tabloda ayrıca verilmiştir).
const PRICES: Record<string, { input: number; output: number; read: number }> = {
  'claude-opus-5-5': { input: 4e-6, output: 20e-6, read: 0.2e-6 },
  'claude-sonnet-5-5': { input: 2e-6, output: 10e-6, read: 0.1e-6 },
  'claude-haiku-5-5': { input: 0.1e-6, output: 0.5e-6, read: 0.01e-6 }
}

describe.skipIf(!KEY)('Anthropic API (gerçek)', () => {
  it('bağlantı, kullanım metrikleri ve prompt önbelleği (yazma → okuma)', async () => {
    const price = PRICES[MODEL]
    if (!price) {
      report.add({ id: 'price', title: 'Bütçe ön kontrolü', verdict: 'BLOCKED', detail: `${MODEL} için fiyat tablosu yok; bütçe korunamayacağı için istek gönderilmedi` })
      return
    }
    const client = new Anthropic({ apiKey: KEY! })
    const system = stablePrefix(2000)
    const maxTokens = 256
    const worst = (system.length / 3) * price.input * 1.25 + maxTokens * price.output
    const shot = async (n: number): Promise<Anthropic.Message> => {
      guard.reserve(worst, `Anthropic isteği ${n}`)
      const r = await client.messages.create({
        model: MODEL,
        max_tokens: maxTokens,
        system: [{ type: 'text', text: system, cache_control: { type: 'ephemeral' } }],
        messages: [{ role: 'user', content: 'Bu belgede kaç madde var? Yalnızca sayıyı yaz.' }]
      })
      const u = r.usage
      const cost = (u.input_tokens * price.input + (u.cache_creation_input_tokens ?? 0) * price.input * 1.25 + (u.cache_read_input_tokens ?? 0) * price.read + u.output_tokens * price.output)
      guard.add(cost, worst)
      return r
    }
    const a = await shot(1)
    const b = await shot(2)
    const u1 = a.usage
    const u2 = b.usage
    report.add({ id: 'connect', title: 'Gerçek Anthropic API bağlantısı', verdict: a.id ? 'PASS' : 'FAIL', detail: `id=${a.id}, model=${a.model}, stop=${a.stop_reason}` })
    report.add({ id: 'usage', title: 'Kullanım metrikleri (API yanıtından)', verdict: u1.input_tokens >= 0 && u1.output_tokens > 0 ? 'PASS' : 'FAIL', detail: `1: input ${u1.input_tokens}, cache_creation ${u1.cache_creation_input_tokens}, cache_read ${u1.cache_read_input_tokens}, output ${u1.output_tokens} | 2: input ${u2.input_tokens}, cache_creation ${u2.cache_creation_input_tokens}, cache_read ${u2.cache_read_input_tokens}, output ${u2.output_tokens}`, data: { first: u1, second: u2 } })
    const wrote = (u1.cache_creation_input_tokens ?? 0) > 0 || (u1.cache_read_input_tokens ?? 0) > 0
    const read = (u2.cache_read_input_tokens ?? 0) > 0
    report.add({ id: 'cache-write', title: '1. istekte önbellek yazma', verdict: wrote ? 'PASS' : 'FAIL', detail: wrote ? `${u1.cache_creation_input_tokens} token yazıldı (${u1.cache_read_input_tokens} okundu — önceki çalıştırmadan sıcak olabilir)` : 'cache_creation_input_tokens = 0 (önek en küçük önbellek boyutunun altında olabilir)' })
    report.add({ id: 'cache-read', title: '2. istekte gerçek önbellek okuma', verdict: read ? 'PASS' : 'FAIL', detail: read ? `${u2.cache_read_input_tokens} token önbellekten okundu` : 'cache_read_input_tokens = 0' })
    if (read) {
      const saved = (u2.cache_read_input_tokens ?? 0) * (price.input - price.read)
      report.add({ id: 'savings', title: 'Önbellek tasarrufu (2. istek)', verdict: 'PASS', detail: `≈$${saved.toFixed(6)} (doküman fiyatlarıyla; 1. istekteki yazma primi ${((u1.cache_creation_input_tokens ?? 0) * price.input * 0.25).toFixed(6)} USD)` })
    }
    expect(a.id).toBeTruthy()
  }, 120_000)
})

afterAll(() => {
  if (!KEY) report.add({ id: 'all', title: 'Gerçek Anthropic API testi', verdict: 'NOT TESTED', detail: 'ANTHROPIC_API_KEY ortamda yok (kullanıcının API erişimi bekleniyor)' })
  report.meta.spentUsd = guard.spent
  console.log(`Sonuç: ${report.write()} · harcanan ≈ $${guard.spent.toFixed(5)}`)
})

it('düzenek yüklenir', () => expect(true).toBe(true))
