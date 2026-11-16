import { useMemo, useState } from 'react'
import { Brain, Cloud, Eye, RefreshCw, Search, Wrench } from 'lucide-react'
import type { ModelInfo } from '@shared/types'
import { selectActiveSession, useApp } from '../../stores/app'
import { formatPrice, useModels } from '../../stores/models'
import { cn, formatTokens } from '../../lib/utils'
import { Button } from '../ui/button'
import { Dialog, Input } from '../ui/primitives'

type Sort = 'name' | 'price' | 'context'
const MAX_ROWS = 250

/** OpenRouter'ın dinamik kataloğunda arama/filtreleme yapılan model tarayıcısı */
export function ModelBrowser() {
  const { browserOpen, setBrowserOpen, orCatalog, orLoading, loadCatalog } = useModels()
  const requestModel = useApp((s) => s.requestModel)
  const session = useApp(selectActiveSession)
  const [q, setQ] = useState('')
  const [free, setFree] = useState(false)
  const [tools, setTools] = useState(false)
  const [vision, setVision] = useState(false)
  const [sort, setSort] = useState<Sort>('name')

  const filtered = useMemo(() => {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean)
    const list = (orCatalog ?? []).filter((m) => {
      if (free && !m.free) return false
      if (tools && m.capabilities.tools !== 'yes') return false
      if (vision && m.capabilities.vision !== 'yes') return false
      const hay = `${m.id} ${m.displayName}`.toLowerCase()
      return words.every((w) => hay.includes(w))
    })
    const priceOf = (m: ModelInfo): number => (m.pricing ? m.pricing.prompt + m.pricing.completion : Number.POSITIVE_INFINITY)
    return list.sort((a, b) =>
      sort === 'price' ? priceOf(a) - priceOf(b) : sort === 'context' ? (b.capabilities.contextLength ?? 0) - (a.capabilities.contextLength ?? 0) : a.displayName.localeCompare(b.displayName)
    )
  }, [orCatalog, q, free, tools, vision, sort])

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
    <Dialog wide open={browserOpen} onOpenChange={setBrowserOpen} title="OpenRouter model kataloğu" description="Liste OpenRouter API'sinden dinamik olarak alınır. Fiyatlar 1 milyon token başınadır (giriş / çıkış).">
      <div className="-mx-5 -mb-5 flex h-[min(70vh,640px)] w-[min(860px,92vw)] flex-col">
        <div className="flex flex-wrap items-center gap-2 border-b border-border px-5 pb-3">
          <div className="relative min-w-[220px] flex-1">
            <Search className="pointer-events-none absolute left-2.5 top-2 size-4 text-subtle" />
            <Input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Model ara (ör. gemma, claude, qwen coder)" className="pl-8" data-testid="model-search" />
          </div>
          {chip(free, () => setFree(!free), 'Ücretsiz', 'filter-free')}
          {chip(tools, () => setTools(!tools), <><Wrench className="size-3" /> Araç çağırma</>)}
          {chip(vision, () => setVision(!vision), <><Eye className="size-3" /> Görsel</>)}
          <select
            value={sort}
            onChange={(e) => setSort(e.target.value as Sort)}
            className="h-8 rounded-md border border-border bg-panel-2 px-2 text-[12px] text-fg focus:outline-none"
            aria-label="Sıralama"
          >
            <option value="name">Ada göre</option>
            <option value="price">Fiyata göre</option>
            <option value="context">Bağlama göre</option>
          </select>
          <Button size="icon-sm" variant="ghost" onClick={() => void loadCatalog(true)} disabled={orLoading} title="Kataloğu yenile">
            <RefreshCw className={cn(orLoading && 'animate-spin')} />
          </Button>
        </div>
        <div className="px-5 py-1.5 text-[11px] text-subtle">
          {orCatalog ? `${filtered.length} / ${orCatalog.length} model${filtered.length > MAX_ROWS ? ` · ilk ${MAX_ROWS} gösteriliyor, aramayı daraltın` : ''}` : orLoading ? 'Katalog yükleniyor…' : 'Katalog alınamadı.'}
          {!session && ' · Açık oturum yok: seçim yeni oturumların varsayılanı olur.'}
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
              className="flex w-full items-center gap-3 rounded-md px-2 py-2 text-left hover:bg-hover"
              title={m.description}
            >
              <Cloud className="size-4 shrink-0 text-subtle" />
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5 text-[13px]">
                  <span className="truncate font-medium">{m.displayName}</span>
                  {m.capabilities.tools === 'yes' && <Wrench className="size-3 shrink-0 text-subtle" aria-label="Araç çağırma" />}
                  {m.capabilities.vision === 'yes' && <Eye className="size-3 shrink-0 text-subtle" aria-label="Görsel" />}
                  {m.capabilities.reasoning === 'yes' && <Brain className="size-3 shrink-0 text-subtle" aria-label="Akıl yürütme" />}
                </div>
                <div className="truncate font-mono text-[11px] text-subtle">{m.id}</div>
              </div>
              <span className="w-16 shrink-0 text-right text-[11px] text-muted">{m.capabilities.contextLength ? formatTokens(m.capabilities.contextLength) : '—'}</span>
              <span className={cn('w-36 shrink-0 text-right font-mono text-[11px]', m.free ? 'text-ok' : 'text-muted')}>
                {m.free ? 'ücretsiz' : m.pricing ? `${formatPrice(m.pricing.prompt)} / ${formatPrice(m.pricing.completion)}` : 'değişken'}
              </span>
            </button>
          ))}
        </div>
      </div>
    </Dialog>
  )
}

/** Yerel modelden bulut modeline geçerken gösterilen veri gizliliği onayı */
export function CloudConsentDialog() {
  const pending = useApp((s) => s.pendingCloudModel)
  const resolve = useApp((s) => s.resolveCloudModel)
  const statuses = useModels((s) => s.statuses)
  const provider = statuses.find((s) => s.providerId === pending?.providerId)
  const name = provider?.name ?? (pending?.providerId === 'openrouter' ? 'OpenRouter' : pending?.providerId === 'claude-agent' ? 'Claude Code (Anthropic)' : 'bulut sağlayıcı')
  return (
    <Dialog
      open={!!pending}
      onOpenChange={(v) => !v && resolve(false)}
      title="Bulut modeline geçilsin mi?"
      description={`Seçilen model: ${pending?.modelId ?? ''} (${name})`}
      footer={
        <>
          <Button variant="ghost" onClick={() => resolve(false)}>
            Vazgeç
          </Button>
          <Button variant="primary" onClick={() => resolve(true)} data-testid="cloud-consent-confirm">
            <Cloud /> Anladım, geçiş yap
          </Button>
        </>
      }
    >
      <div className="space-y-2 text-[12.5px] text-muted">
        <p className="rounded-md border border-warning/30 bg-warning/5 p-2.5 text-fg">
          Bu oturumdan sonraki istekler bilgisayarınızdan çıkarak <b>{name}</b> sunucularına gönderilecek.
        </p>
        <ul className="list-disc space-y-1 pl-5">
          <li>Konuşma geçmişi, ajanın okuduğu dosya içerikleri ve komut çıktıları modele iletilir.</li>
          <li>.env, anahtar ve kimlik bilgisi dosyaları yine gönderilmez (erişime kapalı).</li>
          <li>Kullanım sağlayıcının fiyatlandırmasına göre ücretlendirilebilir; tahmini maliyet mesajlarda gösterilir.</li>
          <li>İstediğiniz an model seçiciden yerel bir modele geri dönebilirsiniz.</li>
        </ul>
      </div>
    </Dialog>
  )
}
