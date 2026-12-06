import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { BadgeCheck, Brain, Cloud, Database, Eye, Loader2, RefreshCw, Search, Wrench } from 'lucide-react'
import type { ModelInfo, ModelRef, ProviderStatus } from '@shared/types'
import { classifyModel, USE_CASES, type UseCase } from '@shared/model-use-cases'
import { inPriceBand, inSizeBand, paramBillions, PRICE_BANDS, SIZE_BANDS, type PriceBand, type SizeBand } from '@shared/model-filters'
import { call } from '../../lib/api'
import { useLang, useT } from '../../lib/i18n'
import { selectActiveSession, useApp } from '../../stores/app'
import { formatCost, formatPrice, useModels } from '../../stores/models'
import { cacheReadDiscount, cacheWriteMultiplier, type ModelCacheInfo } from '@shared/cache-info'
import type { ModelPerfRow } from '@shared/types'
import { historyOf, useModelHistory } from '../../lib/model-history'
import { cn, formatTokens } from '../../lib/utils'
import { Button } from '../ui/button'
import { Dialog, Input } from '../ui/primitives'

type Sort = 'name' | 'price' | 'context' | 'size'
const MAX_ROWS = 250
/** Üzerine gelinen modelle birlikte çevrilen sonraki açıklama sayısı (tek yerel model çağrısı) */
const TR_LOOKAHEAD = 4
/** Ana süreçteki 240 sn'lik sınırdan biraz uzun; arayüz bu süreden sonra beklemeyi bırakır */
const TR_CLIENT_TIMEOUT_MS = 250_000

/** Çeviride tercih edilen ücretsiz bulut model aileleri (Türkçesi iyi olanlar önce) */
const FREE_PREF = [/gemma/i, /llama-3\.3-70b|llama-4/i, /qwen/i, /deepseek/i, /mistral/i]

/**
 * Açıklama çevirisi için model: önce yerel (Ollama, tercihen Gemma; sonra LM Studio).
 * Yerel model yoksa ve OpenRouter bağlıysa ücretsiz (":free") bir OpenRouter modeli. Ücretli model asla seçilmez.
 */
export function pickTranslationModel(statuses: ProviderStatus[], catalog: ModelInfo[] | null = null): ModelRef | null {
  for (const pid of ['ollama', 'lmstudio']) {
    const s = statuses.find((x) => x.providerId === pid && x.enabled && x.connected)
    if (!s || s.models.length === 0) continue
    const m = s.models.find((x) => /gemma/i.test(x.id)) ?? s.models[0]!
    return { providerId: pid, modelId: m.id }
  }
  const or = statuses.find((x) => x.providerId === 'openrouter' && x.enabled && x.connected)
  if (!or) return null
  const free = (catalog ?? []).filter((m) => m.id.endsWith(':free') && !/vision|-vl\b|embed|guard/i.test(m.id))
  for (const re of FREE_PREF) {
    const m = free.find((x) => re.test(x.id))
    if (m) return { providerId: 'openrouter', modelId: m.id }
  }
  return free[0] ? { providerId: 'openrouter', modelId: free[0].id } : null
}

/** OpenRouter'ın dinamik kataloğunda arama/filtreleme yapılan model tarayıcısı */
export function ModelBrowser() {
  const t = useT()
  const { browserOpen, setBrowserOpen, orCatalog, orLoading, loadCatalog } = useModels()
  const statuses = useModels((s) => s.statuses)
  const requestModel = useApp((s) => s.requestModel)
  const session = useApp(selectActiveSession)
  const [q, setQ] = useState('')
  const [free, setFree] = useState(false)
  const [tools, setTools] = useState(false)
  const [vision, setVision] = useState(false)
  const [useCase, setUseCase] = useState<UseCase | null>(null)
  const [sort, setSort] = useState<Sort>('name')
  const [price, setPrice] = useState<PriceBand>('any')
  const [size, setSize] = useState<SizeBand>('any')
  // Türkçe arayüzde açıklamalar her zaman Türkçeye çevrilir (yerel model ya da ücretsiz bulut modeli); önbellek ana süreçte
  const turkish = useLang((s) => s.lang) === 'tr'
  const [tr, setTr] = useState<Record<string, string>>({})
  const [trBusy, setTrBusy] = useState<Set<string>>(new Set())
  const [hover, setHover] = useState<ModelInfo | null>(null)
  const history = useModelHistory()
  const trModel = useMemo(() => pickTranslationModel(statuses, orCatalog), [statuses, orCatalog])
  const queue = useRef<{ running: boolean; next: ModelInfo[] | null }>({ running: false, next: null })

  // Kullanım alanı sınıflandırması katalog değişince bir kez hesaplanır
  const cases = useMemo(() => {
    const map = new Map<string, UseCase[]>()
    for (const m of orCatalog ?? []) map.set(m.id, classifyModel(m))
    return map
  }, [orCatalog])
  const caseCounts = useMemo(() => {
    const counts: Partial<Record<UseCase, number>> = {}
    for (const list of cases.values()) for (const u of list) counts[u] = (counts[u] ?? 0) + 1
    return counts
  }, [cases])

  const filtered = useMemo(() => {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean)
    const list = (orCatalog ?? []).filter((m) => {
      if (free && !m.free) return false
      if (tools && m.capabilities.tools !== 'yes') return false
      if (vision && m.capabilities.vision !== 'yes') return false
      if (useCase && !cases.get(m.id)?.includes(useCase)) return false
      if (!inPriceBand(m, price) || !inSizeBand(m, size)) return false
      const hay = `${m.id} ${m.displayName}`.toLowerCase()
      return words.every((w) => hay.includes(w))
    })
    const priceOf = (m: ModelInfo): number => (m.pricing ? m.pricing.prompt + m.pricing.completion : Number.POSITIVE_INFINITY)
    const sizeOf = (m: ModelInfo): number => paramBillions(m) ?? -1
    return list.sort((a, b) =>
      sort === 'size' ? sizeOf(b) - sizeOf(a) : sort === 'price' ? priceOf(a) - priceOf(b) : sort === 'context' ? (b.capabilities.contextLength ?? 0) - (a.capabilities.contextLength ?? 0) : a.displayName.localeCompare(b.displayName)
    )
  }, [orCatalog, cases, q, free, tools, vision, useCase, sort, price, size])

  // Görünen satırların önbellekteki çevirileri (model çağrısı yapılmaz)
  useEffect(() => {
    if (!browserOpen || !turkish) return
    const items = filtered
      .slice(0, MAX_ROWS)
      .filter((m) => m.description && !tr[m.id])
      .map((m) => ({ id: m.id, text: m.description! }))
    if (items.length === 0) return
    const t = setTimeout(() => {
      void call('catalog:translateDescriptions', { model: null, items })
        .then((r) => setTr((p) => ({ ...p, ...r.translations })))
        .catch(() => {})
    }, 150)
    return () => clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [browserOpen, turkish, filtered])

  // Tek seferde bir çeviri isteği; bekleyen en son istek sonra çalışır
  const translate = async (batch: ModelInfo[]): Promise<void> => {
    if (!trModel || batch.length === 0) return
    if (queue.current.running) {
      queue.current.next = batch
      return
    }
    queue.current.running = true
    setTrBusy(new Set(batch.map((m) => m.id)))
    let guard: ReturnType<typeof setTimeout> | undefined
    try {
      // Ana süreç yanıt vermese bile durum sonsuza dek "çevriliyor" kalmasın
      const timeout = new Promise<never>((_, reject) => {
        guard = setTimeout(() => reject(new Error(t('chat2.ModelBrowser.trTimeout'))), TR_CLIENT_TIMEOUT_MS)
      })
      const r = await Promise.race([call('catalog:translateDescriptions', { model: trModel, items: batch.map((m) => ({ id: m.id, text: m.description! })) }), timeout])
      setTr((p) => ({ ...p, ...r.translations }))
    } catch {
      // 1.0.14: çeviri hatası (kota, hız sınırı, zaman aşımı) ekrana yazılmaz; İngilizce açıklama görünmeye devam eder
    } finally {
      if (guard) clearTimeout(guard)
      setTrBusy(new Set())
      queue.current.running = false
      const next = queue.current.next
      queue.current.next = null
      if (next) void translate(next.filter((m) => !trRef.current[m.id]))
    }
  }
  const trRef = useRef(tr)
  trRef.current = tr

  // Üzerine gelinen model (kısa bekleme sonrası) ve listede ardından gelen birkaç model birlikte çevrilir
  useEffect(() => {
    if (!hover || !turkish || !hover.description || tr[hover.id]) return
    const t = setTimeout(() => {
      const i = filtered.findIndex((m) => m.id === hover.id)
      const after = filtered.slice(i + 1, i + 1 + 3 * TR_LOOKAHEAD).filter((m) => m.description && !trRef.current[m.id]).slice(0, TR_LOOKAHEAD)
      void translate([hover, ...after])
    }, 300)
    return () => clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hover, turkish, trModel])

  const chip = (active: boolean, onClick: () => void, children: React.ReactNode, testId?: string) => (
    <button
      data-testid={testId}
      onClick={onClick}
      className={cn('flex items-center gap-1 rounded-md border px-2 py-1 text-[12px]', active ? 'border-accent/50 bg-accent/10 text-accent' : 'border-border text-muted hover:text-fg')}
    >
      {children}
    </button>
  )

  return (
    <Dialog wide open={browserOpen} onOpenChange={setBrowserOpen} title={t('chat2.ModelBrowser.title')} description={t('chat2.ModelBrowser.description')}>
      <div className="-mx-5 -mb-5 flex h-[min(70vh,640px)] w-[min(860px,92vw)] flex-col">
        <div className="flex flex-wrap items-center gap-2 border-b border-border px-5 pb-3">
          <div className="relative min-w-[220px] flex-1">
            <Search className="pointer-events-none absolute left-2.5 top-2 size-4 text-subtle" />
            <Input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('chat2.ModelBrowser.searchPlaceholder')} className="pl-8" data-testid="model-search" />
          </div>
          {chip(free, () => setFree(!free), t('chat2.ModelBrowser.free'), 'filter-free')}
          {chip(tools, () => setTools(!tools), <><Wrench className="size-3" /> {t('chat2.ModelBrowser.tools')}</>)}
          {chip(vision, () => setVision(!vision), <><Eye className="size-3" /> {t('chat2.ModelBrowser.vision')}</>)}
          <select
            value={price}
            onChange={(e) => setPrice(e.target.value as PriceBand)}
            className={cn('h-8 rounded-md border border-border bg-panel-2 px-2 text-[12px] text-fg focus:outline-none', price !== 'any' && 'border-accent/50 text-accent')}
            aria-label={t('chat2.ModelBrowser.price')}
            title={t('chat2.ModelBrowser.priceHint')}
            data-testid="filter-price"
          >
            {PRICE_BANDS.filter((b) => b.id !== 'free').map((b) => (
              <option key={b.id} value={b.id}>
                {t(`chat2.ModelBrowser.price.${b.id as Exclude<PriceBand, 'free'>}`)}
              </option>
            ))}
          </select>
          <select
            value={size}
            onChange={(e) => setSize(e.target.value as SizeBand)}
            className={cn('h-8 rounded-md border border-border bg-panel-2 px-2 text-[12px] text-fg focus:outline-none', size !== 'any' && 'border-accent/50 text-accent')}
            aria-label={t('chat2.ModelBrowser.size')}
            title={t('chat2.ModelBrowser.sizeHint')}
            data-testid="filter-size"
          >
            {SIZE_BANDS.map((b) => (
              <option key={b.id} value={b.id}>
                {t(`chat2.ModelBrowser.size.${b.id}`)}
              </option>
            ))}
          </select>
          <select
            value={sort}
            onChange={(e) => setSort(e.target.value as Sort)}
            className="h-8 rounded-md border border-border bg-panel-2 px-2 text-[12px] text-fg focus:outline-none"
            aria-label={t('chat2.ModelBrowser.sort')}
          >
            <option value="name">{t('chat2.ModelBrowser.sortName')}</option>
            <option value="price">{t('chat2.ModelBrowser.sortPrice')}</option>
            <option value="context">{t('chat2.ModelBrowser.sortContext')}</option>
            <option value="size">{t('chat2.ModelBrowser.sortSize')}</option>
          </select>
          <Button size="icon-sm" variant="ghost" onClick={() => void loadCatalog(true)} disabled={orLoading} title={t('chat2.ModelBrowser.refresh')}>
            <RefreshCw className={cn(orLoading && 'animate-spin')} />
          </Button>
        </div>
        <div className="flex flex-wrap items-center gap-1.5 border-b border-border px-5 py-2" data-testid="usecase-filters">
          <span className="mr-1 text-[11px] text-subtle">{t('chat2.ModelBrowser.byUse')}</span>
          {USE_CASES.map((u) => (
            <button
              key={u.id}
              title={t(`chat2.ModelBrowser.uc.${u.id}.hint`)}
              data-testid={`usecase-${u.id}`}
              onClick={() => setUseCase(useCase === u.id ? null : u.id)}
              className={cn('rounded-full border px-2 py-0.5 text-[11.5px]', useCase === u.id ? 'border-accent/50 bg-accent/10 text-accent' : 'border-border text-muted hover:text-fg')}
            >
              {t(`chat2.ModelBrowser.uc.${u.id}.label`)} <span className="text-subtle">{caseCounts[u.id] ?? 0}</span>
            </button>
          ))}
        </div>
        <div className="px-5 py-1.5 text-[11px] text-subtle">
          {useCase && <span className="mr-2 text-accent">{t(`chat2.ModelBrowser.uc.${useCase}.hint`)}</span>}
          {orCatalog
            ? t(filtered.length > MAX_ROWS ? 'chat2.ModelBrowser.countCapped' : 'chat2.ModelBrowser.count', { shown: filtered.length, total: orCatalog.length, max: MAX_ROWS })
            : orLoading
              ? t('chat2.ModelBrowser.loading')
              : t('chat2.ModelBrowser.failed')}
          {!session && t('chat2.ModelBrowser.noSession')}
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-3 pb-3">
          {filtered.slice(0, MAX_ROWS).map((m) => (
            <button
              key={m.id}
              data-testid="catalog-row"
              onClick={() => {
                setBrowserOpen(false)
                requestModel({ providerId: 'openrouter', modelId: m.id })
              }}
              onMouseEnter={() => setHover(m)}
              onFocus={() => setHover(m)}
              className={cn('flex w-full items-center gap-3 rounded-md px-2 py-2 text-left hover:bg-hover', hover?.id === m.id && 'bg-hover')}
            >
              <Cloud className="size-4 shrink-0 text-subtle" />
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5 text-[13px]">
                  <span className="truncate font-medium">{m.displayName}</span>
                  {m.capabilities.tools === 'yes' && <Wrench className="size-3 shrink-0 text-subtle" aria-label={t('chat2.ModelBrowser.tools')} />}
                  {m.capabilities.vision === 'yes' && <Eye className="size-3 shrink-0 text-subtle" aria-label={t('chat2.ModelBrowser.vision')} />}
                  {m.capabilities.reasoning === 'yes' && <Brain className="size-3 shrink-0 text-subtle" aria-label={t('chat2.ModelBrowser.reasoning')} />}
                </div>
                <div className="flex items-center gap-1.5 truncate text-[11px] text-subtle">
                  <span className="truncate font-mono">{m.id}</span>
                  {(cases.get(m.id) ?? []).slice(0, 3).map((u) => (
                    <span key={u} className="shrink-0 rounded bg-panel-2 px-1 text-[10px] text-muted">
                      {t(`chat2.ModelBrowser.uc.${u}.label`)}
                    </span>
                  ))}
                </div>
              </div>
              <span className="w-12 shrink-0 text-right text-[11px] text-muted" title={t('chat2.ModelBrowser.size')}>{fmtParams(paramBillions(m))}</span>
              <span className="w-16 shrink-0 text-right text-[11px] text-muted">{m.capabilities.contextLength ? formatTokens(m.capabilities.contextLength) : '—'}</span>
              <span className={cn('flex w-36 shrink-0 flex-col items-end font-mono text-[11px]', m.free ? 'text-ok' : 'text-muted')}>
                <span>{m.free ? t('chat2.ModelBrowser.priceFree') : m.pricing ? `${formatPrice(m.pricing.prompt)} / ${formatPrice(m.pricing.completion)}` : t('chat2.ModelBrowser.priceVariable')}</span>
                <CacheBadge m={m} h={historyOf(history, m.providerId, m.id)} />
              </span>
            </button>
          ))}
        </div>
        <ModelDescription
          history={hover ? historyOf(history, hover.providerId, hover.id) : null}
          m={hover}
          turkish={turkish}
          text={hover ? tr[hover.id] : undefined}
          busy={!!hover && trBusy.has(hover.id)}
          cloud={trModel?.providerId === 'openrouter'}
          noModel={!trModel}
        />
      </div>
    </Dialog>
  )
}

/** 70 → "70B", 1500 → "1.5T", 0.5 → "500M", bilinmiyorsa — */
const fmtParams = (b: number | null): string => (b === null ? '—' : b >= 1000 ? `${+(b / 1000).toFixed(1)}T` : b < 1 ? `${Math.round(b * 1000)}M` : `${+b.toFixed(1)}B`)

/** Katalog altındaki açıklama alanı: üzerine gelinen modelin açıklaması (Türkçe çeviri hazırsa Türkçe) */
/**
 * 2.1: katalog satırında iki aşamalı önbellek rozeti.
 * - Liste: sağlayıcının bildirdiği cache okuma fiyatının giriş fiyatına göre indirimi (test gerektirmez).
 * - Ölçülen: bu bilgisayarda bu modelle yapılan görevlerde gerçekleşen önbellek isabet oranı (yalnızca veri varsa).
 */
function CacheBadge({ m, h }: { m: ModelInfo; h: ModelPerfRow | null }) {
  const t = useT()
  if (m.free) return null
  const d = m.pricing && m.pricing.cacheRead !== undefined ? cacheReadDiscount(m.pricing.prompt, m.pricing.cacheRead) : null
  const hit = h?.cacheHitRate ?? null
  if (d === null && hit === null) return null
  return (
    <span className="flex items-center gap-1.5 text-[10px]">
      {d !== null && m.pricing && (
        <span
          data-testid="catalog-cache-badge"
          className={cn('inline-flex items-center gap-0.5', d >= 0.25 ? 'text-ok' : 'text-subtle')}
          title={t('chat2.ModelBrowser.cacheBadgeTitle', { read: formatPrice(m.pricing.cacheRead!), prompt: formatPrice(m.pricing.prompt) })}
        >
          <Database className="h-2.5 w-2.5" />
          {d > 0.005 ? t('chat2.ModelBrowser.cacheBadge', { pct: Math.round(d * 100) }) : t('chat2.ModelBrowser.cacheNoDiscount')}
        </span>
      )}
      {hit !== null && h && (
        <span
          data-testid="catalog-cache-measured"
          className={cn('inline-flex items-center gap-0.5', hit >= 0.25 ? 'text-accent' : 'text-subtle')}
          title={t('chat2.ModelBrowser.cacheMeasuredTitle', { pct: Math.round(hit * 100), n: h.tasks })}
        >
          <BadgeCheck className="h-2.5 w-2.5" />
          {t('chat2.ModelBrowser.cacheMeasured', { pct: Math.round(hit * 100) })}
        </span>
      )}
    </span>
  )
}

/** 2.1: sağlayıcı bazlı önbellek bilgisi (uç nokta API'si; üzerine gelince yüklenir). Alınamazsa "bilinmiyor". */
function CacheInfoLine({ m }: { m: ModelInfo }) {
  const t = useT()
  const [info, setInfo] = useState<ModelCacheInfo | null | 'error'>(null)
  useEffect(() => {
    setInfo(null)
    if (m.providerId !== 'openrouter' || m.free) return
    let live = true
    const timer = setTimeout(() => {
      call('catalog:cacheInfo', { modelId: m.id })
        .then((r) => live && setInfo(r))
        .catch(() => live && setInfo('error'))
    }, 250)
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [m.providerId, m.id, m.free])
  if (m.providerId !== 'openrouter' || m.free) return null
  if (info === null) return <div className="text-[11px] text-subtle">{t('chat2.ModelBrowser.cacheLoading')}</div>
  if (info === 'error' || info.method === 'unknown') return <div data-testid="catalog-cache-info" className="text-[11px] text-subtle">{t('chat2.ModelBrowser.cacheUnknown')}</div>
  if (info.method === 'none') return <div data-testid="catalog-cache-info" className="text-[11px] text-subtle">{t('chat2.ModelBrowser.cacheNone', { n: info.endpoints.length })}</div>
  // En ucuz okuma fiyatlı uç nokta özetlenir; kaç sağlayıcının önbellek fiyatı bildirdiği ayrıca yazılır
  const priced = info.endpoints.filter((e) => e.cacheRead !== null)
  const best = priced.slice().sort((a, b) => (cacheReadDiscount(b.prompt, b.cacheRead) ?? -1) - (cacheReadDiscount(a.prompt, a.cacheRead) ?? -1))[0]
  const parts: string[] = [t(info.method === 'explicit' ? 'chat2.ModelBrowser.cacheExplicit' : 'chat2.ModelBrowser.cacheImplicit')]
  if (best) {
    const d = cacheReadDiscount(best.prompt, best.cacheRead)
    parts.push(t('chat2.ModelBrowser.cacheRead', { price: formatPrice(best.cacheRead!), pct: d !== null ? Math.round(d * 100) : '?' }))
    const w = cacheWriteMultiplier(best.prompt, best.cacheWrite)
    if (best.cacheWrite !== null) parts.push(t('chat2.ModelBrowser.cacheWrite', { price: formatPrice(best.cacheWrite), x: w !== null ? w.toFixed(2) : '?' }))
    else parts.push(t('chat2.ModelBrowser.cacheWriteFree'))
    if (best.cacheWrite1h !== null) parts.push(t('chat2.ModelBrowser.cacheWrite1h', { price: formatPrice(best.cacheWrite1h) }))
  }
  parts.push(t('chat2.ModelBrowser.cacheProviders', { n: priced.length, total: info.endpoints.length }))
  return (
    <div data-testid="catalog-cache-info" className="text-[11px] text-muted" title={info.endpoints.map((e) => `${e.provider}: ${e.cacheRead !== null ? formatPrice(e.cacheRead) : '—'}${e.implicit ? ' (auto)' : ''}`).join('\n')}>
      {parts.join(' · ')}
    </div>
  )
}

/** 2.1: bu bilgisayarda bu modelle yapılan görevlerin gerçekleşen maliyeti ve önbellek verimliliği */
function HistoryLine({ h }: { h: ModelPerfRow }) {
  const t = useT()
  const parts = [t('chat2.ModelBrowser.histTasks', { n: h.tasks, done: h.completed })]
  if (h.costPerCompletedTask !== null) parts.push(t('chat2.ModelBrowser.histCost', { cost: formatCost(h.costPerCompletedTask) }))
  else if (h.avgCostUsd !== null) parts.push(t('chat2.ModelBrowser.histAvgCost', { cost: formatCost(h.avgCostUsd) }))
  if (h.cacheHitRate !== null) parts.push(t('chat2.ModelBrowser.histCache', { pct: Math.round(h.cacheHitRate * 100) }))
  if (h.costUnknownTasks) parts.push(t('chat2.ModelBrowser.histUnknown', { n: h.costUnknownTasks }))
  return (
    <div data-testid="catalog-history" className="text-[11px] text-accent">
      {parts.join(' · ')}
    </div>
  )
}

function ModelDescription({ m, turkish, text, busy, cloud, noModel, history }: { m: ModelInfo | null; turkish: boolean; text?: string; busy: boolean; cloud: boolean; noModel: boolean; history: ModelPerfRow | null }) {
  const t = useT()
  // Markdown bağlantıları [metin](adres) yalnızca metin olarak gösterilir
  const plain = (s: string): string => s.replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
  let body: ReactNode
  let note: string | null = null
  if (!m) body = <span className="text-subtle">{t('chat2.ModelBrowser.hoverHint')}</span>
  else if (!m.description) body = <span className="text-subtle">{t('chat2.ModelBrowser.noDescription')}</span>
  else if (!turkish) body = plain(m.description)
  else if (text) body = text
  else {
    body = <span className="text-muted">{plain(m.description)}</span>
    note = noModel
      ? t('chat2.ModelBrowser.noTrModel')
      : busy
        ? t(cloud ? 'chat2.ModelBrowser.translatingCloud' : 'chat2.ModelBrowser.translating')
        : null
  }
  return (
    <div data-testid="catalog-description" className="h-[116px] shrink-0 overflow-y-auto border-t border-border bg-panel-2 px-5 py-2 text-[12px] leading-relaxed">
      {m && <div className="mb-0.5 text-[12px] font-medium text-fg">{m.displayName}</div>}
      {m && <CacheInfoLine m={m} />}
      {history && <HistoryLine h={history} />}
      {note && (
        <div data-testid="catalog-description-note" className={cn('mb-0.5 text-[11px]', busy ? 'text-accent' : 'text-subtle')}>
          {busy && <Loader2 className="mr-1 inline size-3 animate-spin" />}
          {note}
        </div>
      )}
      <div data-testid="catalog-description-text" className="text-fg/90">
        {body}
      </div>
    </div>
  )
}

/** Yerel modelden bulut modeline geçerken gösterilen veri gizliliği onayı */
export function CloudConsentDialog() {
  const t = useT()
  const pending = useApp((s) => s.pendingCloudModel)
  const resolve = useApp((s) => s.resolveCloudModel)
  const statuses = useModels((s) => s.statuses)
  const provider = statuses.find((s) => s.providerId === pending?.providerId)
  const name = provider?.name ?? (pending?.providerId === 'openrouter' ? 'OpenRouter' : pending?.providerId === 'claude-agent' ? 'Claude Code (Anthropic)' : t('chat2.ModelBrowser.consentProviderFallback'))
  return (
    <Dialog
      open={!!pending}
      onOpenChange={(v) => !v && resolve(false)}
      title={t('chat2.ModelBrowser.consentTitle')}
      description={t('chat2.ModelBrowser.consentDesc', { model: pending?.modelId ?? '', name })}
      footer={
        <>
          <Button variant="ghost" onClick={() => resolve(false)}>
            {t('chat2.ModelBrowser.cancel')}
          </Button>
          <Button variant="primary" onClick={() => resolve(true)} data-testid="cloud-consent-confirm">
            <Cloud /> {t('chat2.ModelBrowser.consentConfirm')}
          </Button>
        </>
      }
    >
      <div className="space-y-2 text-[12.5px] text-muted">
        <p className="rounded-md border border-warning/30 bg-warning/5 p-2.5 text-fg">
          {t('chat2.ModelBrowser.warnPre')}
          <b>{name}</b>
          {t('chat2.ModelBrowser.warnPost')}
        </p>
        <ul className="list-disc space-y-1 pl-5">
          <li>{t('chat2.ModelBrowser.li1')}</li>
          <li>{t('chat2.ModelBrowser.li2')}</li>
          <li>{t('chat2.ModelBrowser.li3')}</li>
          <li>{t('chat2.ModelBrowser.li4')}</li>
        </ul>
      </div>
    </Dialog>
  )
}
