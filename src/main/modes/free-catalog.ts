// Free Mode kataloğu (Aşama 10.6): ücretsiz seçenekler dinamik olarak sağlayıcılardan alınır (sabit liste yok).
// Yerel modeller (Ollama/LM Studio), fiyatı tüm alanlarda $0 doğrulanmış OpenRouter modelleri, reddedilen "ücretsiz görünen"
// modeller (gerekçeli), yerel medya motorları ve görev türüne göre ücretsiz öneri.
import type { AppSettings, ModelInfo } from '@shared/types'
import type { FreeCatalogEntry, FreeCatalogView, FreeMediaEntry } from '@shared/mode-types'
import { FREE_NO_MODEL_MESSAGE } from '@shared/mode-types'
import type { RegistryEntry, RoutingDecision } from '@shared/routing-types'
import type { FreeModeGuard } from './free-guard'

interface MediaState {
  enabled: boolean
  installed: boolean
  info: { engine: string; endpoint: string | null; local: boolean }
}

export interface FreeCatalogInput {
  settings: AppSettings
  /** Free Mode kurallarıyla süzülmüş kayıt (uygun olmayanlar available=false + gerekçe) */
  registry: RegistryEntry[]
  orCatalog: ModelInfo[]
  catalogError: string | null
  guard: FreeModeGuard
  /** true → bulut adaylarının uç nokta fiyatları da doğrulanır (ilk 20) */
  verifyCloud: boolean
  media: { tts: MediaState; image: MediaState; video: MediaState }
  decide: (text: string) => Promise<RoutingDecision>
}

const capOf = (e: RegistryEntry, k: 'tool_calling' | 'vision'): 'yes' | 'no' | 'unknown' => e.capabilities[k].value

function goodFor(e: RegistryEntry): string[] {
  const out: string[] = []
  if (e.capabilities.tool_calling.value === 'yes') out.push('ajan / kodlama (araç çağrısı)')
  if (e.capabilities.coding.value === 'yes') out.push('kodlama')
  if (e.capabilities.reasoning.value === 'yes') out.push('araştırma / akıl yürütme')
  if (e.capabilities.vision.value === 'yes') out.push('görsel girdi')
  return out
}

const toEntry = (e: RegistryEntry, verified: boolean, reason: string | null): FreeCatalogEntry => ({
  ref: e.ref,
  label: e.displayName,
  providerName: e.providerName,
  locality: e.locality,
  available: e.available,
  verified,
  reason,
  tools: capOf(e, 'tool_calling'),
  vision: capOf(e, 'vision'),
  contextLength: e.contextLength,
  goodFor: goodFor(e)
})

const TASKS: Array<{ task: string; text: string; media?: 'tts' | 'image' | 'video' }> = [
  { task: 'Karmaşık kodlama', text: 'Karmaşık bir kod tabanında mimari değişiklik yap, yeniden düzenle ve testleri güncelle' },
  { task: 'Günlük kodlama', text: 'Bu fonksiyondaki küçük hatayı düzelt' },
  { task: 'Araştırma', text: 'Proje dosyalarını araştır ve teknik bir rapor hazırla' },
  { task: 'Görsel', text: 'Ürün için bir tanıtım görseli üret', media: 'image' },
  { task: 'Ses (Türkçe TTS)', text: 'Bu metni Türkçe seslendir', media: 'tts' },
  { task: 'Video', text: 'Görseller ve Türkçe anlatımla kısa bir tanıtım videosu oluştur', media: 'video' }
]

export async function buildFreeCatalog(i: FreeCatalogInput): Promise<FreeCatalogView> {
  const llm = i.registry.filter((e) => e.kind === 'llm')
  const local = llm.filter((e) => e.locality === 'local').map((e) => toEntry(e, e.available, e.available ? null : e.availabilityReason))
  const cloud: FreeCatalogEntry[] = []
  const rejected: FreeCatalogEntry[] = []
  let verifiedCount = 0
  for (const e of llm.filter((x) => x.ref.providerId === 'openrouter')) {
    if (e.available) {
      if (i.verifyCloud && verifiedCount < 20) {
        verifiedCount++
        const v = await i.guard.verify(e.ref)
        if (v.ok) cloud.push(toEntry(e, true, null))
        else rejected.push(toEntry({ ...e, available: false }, false, v.reason))
      } else cloud.push(toEntry(e, false, 'Katalog fiyatı $0; uç nokta fiyatları kullanılmadan hemen önce doğrulanır'))
    } else {
      // Yalnızca "ücretsiz görünen" modelleri reddedilenler listesinde göster (adı :free/free içeren veya katalogda $0 görünen)
      const info = i.orCatalog.find((m) => m.id === e.ref.modelId)
      const looksFree = /free/i.test(e.ref.modelId) || !!info?.free || e.free
      if (looksFree && rejected.length < 40) rejected.push(toEntry(e, false, e.availabilityReason))
    }
  }
  const m = i.media
  const mediaEntry = (kind: FreeMediaEntry['kind'], label: string, st: MediaState): FreeMediaEntry => ({
    kind,
    label,
    engine: st.info.engine,
    local: st.info.local,
    available: st.enabled && st.installed && st.info.local,
    note: !st.info.local ? 'Yerel değil: Free Mode\'da engellenir' : !st.installed ? 'Kurulu değil' : !st.enabled ? 'Ayarlarda kapalı' : 'Bu bilgisayarda çalışır: API maliyeti yok ($0)'
  })
  const media: FreeMediaEntry[] = [
    mediaEntry('image', 'Görsel üretimi', m.image),
    mediaEntry('tts', 'Türkçe ses', m.tts),
    mediaEntry('video', 'Anlatımlı video', m.video),
    { kind: 'animation', label: 'Animasyon / hareketli grafik', engine: '—', local: true, available: false, note: 'CodePartner\'da yerel animasyon motoru yok (ör. MG-Styles-15 entegre değil). Video hattı görsel + ses + FFmpeg ile hareketli sunum üretebilir.' }
  ]
  const byTask: FreeCatalogView['byTask'] = []
  for (const t of TASKS) {
    if (t.media) {
      const me = media.find((x) => x.kind === t.media)!
      byTask.push({ task: t.task, choice: me.available ? me.engine : null, note: me.available ? 'Yerel motor ($0)' : `${me.note}. ${FREE_NO_MODEL_MESSAGE}` })
      continue
    }
    try {
      const d = await i.decide(t.text)
      byTask.push(
        d.chosen
          ? { task: t.task, choice: `${d.chosenLabel ?? d.chosen.modelId} (${d.chosenLocality === 'local' ? 'yerel' : 'ücretsiz bulut'})`, note: d.rationale.find((r) => r.startsWith('Uygun yerel') || r.startsWith('Yerel uygun')) ?? 'Doğrulandı ($0)' }
          : { task: t.task, choice: null, note: FREE_NO_MODEL_MESSAGE }
      )
    } catch (err) {
      byTask.push({ task: t.task, choice: null, note: err instanceof Error ? err.message : String(err) })
    }
  }
  return {
    fetchedAt: Date.now(),
    allowCloud: i.settings.modes.free.allowCloud,
    cloudAck: i.settings.modes.free.cloudAck,
    local,
    cloud,
    rejected,
    media,
    byTask,
    catalogError: i.catalogError
  }
}
