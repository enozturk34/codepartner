// Prompt önbelleği ayarları ve analitiği (Aşama 9.3).
import { useEffect, useMemo, useState } from 'react'
import type { CacheAnalytics } from '@shared/types'
import { call, errorMessage } from '../../lib/api'
import { toast } from '../../stores/toast'
import { useApp } from '../../stores/app'
import { formatCost } from '../../stores/models'
import { formatTokens } from '../../lib/utils'
import { Input } from '../ui/primitives'
import { Card, Row, Segmented, Title } from './parts'

/** Anthropic çarpanlarıyla TTL karşılaştırması (main/prompt-cache.ts ttlComparison ile aynı formül) */
function ttlCompare(price: number, prefix: number, requests: number, gaps5: number, gaps60: number) {
  const base = price * prefix
  const none = base * requests
  const w5 = Math.min(requests, 1 + gaps5)
  const w60 = Math.min(requests, 1 + gaps60)
  return { none, t5: w5 * base * 1.25 + (requests - w5) * base * 0.1, t60: w60 * base * 2 + (requests - w60) * base * 0.1 }
}

export function CachingSection() {
  const mode = useApp((s) => s.settings?.caching.mode ?? 'automatic')
  const update = useApp((s) => s.updateSettings)
  const [a, setA] = useState<CacheAnalytics | null>(null)
  const [price, setPrice] = useState('3')
  const [prefix, setPrefix] = useState('20000')
  const [requests, setRequests] = useState('10')
  const [gaps5, setGaps5] = useState('2')
  useEffect(() => {
    void call('cache:analytics', { filters: {} }).then(setA).catch((e) => toast.error(errorMessage(e)))
  }, [])
  const cmp = useMemo(() => ttlCompare(Number(price) / 1_000_000, Number(prefix), Math.max(1, Number(requests)), Number(gaps5), 0), [price, prefix, requests, gaps5])
  return (
    <>
      <Title desc="Sağlayıcının desteklediği prompt önbelleği yöntemleri kullanılır; desteklemeyen modellere önbellek parametresi gönderilmez.">Prompt önbelleği</Title>
      <Card>
        <Row
          label="Mod"
          desc={
            mode === 'automatic'
              ? 'Otomatik: çok adımlı ajan görevlerinde ve devam eden sohbetlerde önbellek kullanılır; tek seferlik kısa isteklerde yazma primi geri kazanılamayacağı için kapalı.'
              : mode === 'aggressive'
                ? 'Agresif: uygun her istekte önbellek yazılır; Anthropic modellerinde 1 saatlik TTL istenir (yazma 2x). Claude Agent için ENABLE_PROMPT_CACHING_1H ayarlanır.'
                : 'Kapalı: önbellek parametresi ve yapışkan oturum kimliği gönderilmez. (Sağlayıcının kendi otomatik önbelleği — ör. OpenAI — yine de devrede olabilir; Claude Agent önbelleği CLI tarafından yönetilir.)'
          }
        >
          <div data-testid="cache-mode">
            <Segmented
              value={mode}
              options={[
                { value: 'automatic', label: 'Otomatik' },
                { value: 'aggressive', label: 'Agresif' },
                { value: 'disabled', label: 'Kapalı' }
              ]}
              onChange={(v) => void update({ caching: { mode: v } })}
            />
          </div>
        </Row>
      </Card>
      <div className="mt-3 rounded-lg border border-border bg-panel p-4 text-[12px] text-muted">
        <div className="mb-1 font-semibold text-fg">Sağlayıcı desteği (OpenRouter dokümanına göre)</div>
        <ul className="list-disc space-y-0.5 pl-4">
          <li>Anthropic (anthropic/*): istek düzeyinde cache_control; 5 dk (yazma 1.25x) veya 1 sa (yazma 2x), okuma 0.1x.</li>
          <li>Gemini (google/gemini*) ve Qwen: sistem istemine açık kırılma noktası.</li>
          <li>OpenAI, DeepSeek, Grok, Moonshot, Groq, Z.AI: sağlayıcıda otomatik; parametre gönderilmez.</li>
          <li>OpenRouter isteklerinde ajan/oturum başına sabit session_id ile yapışkan yönlendirme.</li>
          <li>Yerel modeller (Ollama, LM Studio) ve özel sağlayıcılar: parametre gönderilmez.</li>
          <li>İstem sırası: sabit sistem → araç tanımları → proje talimatları → sabit proje bağlamı → geçmiş → güncel istek (+ ilgili dosyalar) → araç çıktıları.</li>
        </ul>
      </div>
      <h3 className="mb-2 mt-6 text-[13px] font-semibold">Önbellek analitiği</h3>
      {!a ? (
        <p className="text-[12px] text-subtle">Yükleniyor…</p>
      ) : (
        <div data-testid="cache-analytics" className="grid grid-cols-2 gap-2 text-[12px] md:grid-cols-4">
          {[
            ['Giriş tokenı', formatTokens(a.promptTokens)],
            ['Önbellek okuma', formatTokens(a.cachedRead)],
            ['Önbellek yazma', formatTokens(a.cacheWrite)],
            ['Önbelleksiz', formatTokens(a.uncached)],
            ['İsabet oranı', a.hitRate === null ? 'bildirilmedi' : `%${Math.round(a.hitRate * 100)}`],
            ['Normal / yazma / okuma maliyeti', `${formatCost(a.normalCost)} / ${formatCost(a.writeCost)} / ${formatCost(a.readCost)}`],
            ['Tasarruf', a.savingsUsd === null ? 'bilinmiyor' : `${formatCost(a.savingsUsd)}${a.savingsEstimated ? ' (tahmini)' : ''}`],
            ['Önbellek bilgisi bildiren çağrı', `${a.callsWithCacheInfo} / ${a.calls}`]
          ].map(([k, v]) => (
            <div key={k} className="rounded-md border border-border bg-panel p-2">
              <div className="text-[11px] text-subtle">{k}</div>
              <div className="mt-0.5 font-semibold">{v}</div>
            </div>
          ))}
          {a.byStrategy.length > 0 && (
            <div className="col-span-full text-[11.5px] text-muted">
              Strateji/TTL dağılımı: {a.byStrategy.map((s) => `${s.strategy}${s.ttl ? ` (${s.ttl})` : ''}: ${s.calls} çağrı`).join(' · ')}
            </div>
          )}
        </div>
      )}
      <h3 className="mb-2 mt-6 text-[13px] font-semibold">TTL maliyet karşılaştırması (örnek hesap)</h3>
      <div className="rounded-lg border border-border bg-panel p-3 text-[12px]">
        <div className="flex flex-wrap gap-2">
          <label className="flex items-center gap-1">
            Giriş fiyatı ($/1M) <Input value={price} onChange={(e) => setPrice(e.target.value)} className="h-7 w-16" />
          </label>
          <label className="flex items-center gap-1">
            Önek token <Input value={prefix} onChange={(e) => setPrefix(e.target.value)} className="h-7 w-20" />
          </label>
          <label className="flex items-center gap-1">
            İstek <Input value={requests} onChange={(e) => setRequests(e.target.value)} className="h-7 w-14" />
          </label>
          <label className="flex items-center gap-1">
            5 dk'dan uzun ara <Input value={gaps5} onChange={(e) => setGaps5(e.target.value)} className="h-7 w-14" />
          </label>
        </div>
        <div data-testid="ttl-compare" className="mt-2 text-muted">
          Önbelleksiz: <b className="text-fg">{formatCost(cmp.none)}</b> · 5 dk TTL: <b className="text-fg">{formatCost(cmp.t5)}</b> · 1 sa TTL: <b className="text-fg">{formatCost(cmp.t60)}</b>
          <span className="ml-1 text-subtle">(Anthropic çarpanları; 1 saat içinde ara yok varsayımı)</span>
        </div>
      </div>
    </>
  )
}
