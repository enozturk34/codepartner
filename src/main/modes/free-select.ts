// Free Mode model seçimi (Aşama 10.6): görev analizi ve puanlama yönlendiriciden (10.5) gelir; aday kümesi Free Mode
// güvenlik katmanıyla süzülür. Sıra: önce yerel modeller, yoksa fiyatı $0 doğrulanmış bulut modelleri (kullanıcı izin
// verdiyse). Seçilen bulut modeli seçimden önce uç nokta fiyatlarıyla doğrulanır; doğrulanamazsa elenir ve yeniden seçilir.
// Uygun model yoksa ASLA ücretliye geçilmez: karar boş döner ve şartnamedeki mesaj gösterilir.
import type { ModelInfo, ModelRef } from '@shared/types'
import type { RegistryEntry, RoutingDecision } from '@shared/routing-types'
import { FREE_NO_MODEL_MESSAGE } from '@shared/mode-types'
import type { DecideInput, ModelRouter } from '../agent/routing/service'
import type { FreeModeGuard } from './free-guard'

export interface FreeSelectDeps {
  router: ModelRouter
  guard: FreeModeGuard
  orCatalog: () => Promise<ModelInfo[]>
  allowCloud: () => boolean
}

const off = (e: RegistryEntry, reason: string): RegistryEntry => ({ ...e, available: false, availabilityReason: `Free Mode: ${reason}` })

/** Kayıt girdilerini Free Mode kurallarıyla süzer (elenenler gerekçesiyle "kullanılamaz" görünür → açıklanabilirlik) */
export async function freeRegistry(d: FreeSelectDeps, registry?: RegistryEntry[]): Promise<RegistryEntry[]> {
  const reg = registry ?? (await d.router.registry(false))
  const hasOr = reg.some((e) => e.ref.providerId === 'openrouter')
  const catalog = hasOr ? await d.orCatalog().catch(() => null) : null
  return reg.map((e) => {
    if (e.kind !== 'llm') return e.locality === 'local' ? e : off(e, 'bulut medya motoru')
    if (!e.available) return e
    const v = d.guard.precheckEntry(e, catalog)
    return v.ok ? e : off(e, v.reason ?? 'doğrulanamadı')
  })
}

export async function freeDecide(d: FreeSelectDeps, input: DecideInput, signal?: AbortSignal): Promise<RoutingDecision> {
  let reg = await freeRegistry(d)
  const pinFilter = (ref: ModelRef): string | null => {
    const e = reg.find((x) => x.ref.providerId === ref.providerId && x.ref.modelId === ref.modelId)
    if (!e) return 'Free Mode: sabit model kayıtta yok'
    return e.available ? null : (e.availabilityReason ?? 'Free Mode: uygun değil')
  }
  const header = 'Free Mode: yalnızca yerel modeller ve tüm fiyat alanları sağlayıcıdan $0 doğrulanmış modeller değerlendirildi (ücretli yedek yok).'
  // Elle seçilen model (ör. plan onayında görev modeli) ancak doğrulanırsa kullanılır
  if (input.manual && !pinFilter(input.manual)) {
    const v = await d.guard.verify(input.manual, signal)
    if (v.ok) {
      const dm = await d.router.decide({ ...input, pinFilter, autoCloudProviders: d.allowCloud() ? ['openrouter'] : [] }, reg)
      if (dm.chosen) {
        dm.rationale.unshift(header, `Elle seçilen model doğrulandı: ${v.basis ?? '$0'}`)
        return dm
      }
    }
  }
  const base: DecideInput = { ...input, manual: null, pinFilter, autoCloudProviders: [] }

  // 1) Yerel modeller
  const localOnly = reg.map((e) => (e.kind === 'llm' && e.locality === 'cloud' && e.available ? off(e, 'önce yerel modeller denenir') : e))
  let dec = await d.router.decide(base, localOnly)
  if (dec.chosen) {
    dec.rationale.unshift(header, 'Uygun yerel model bulundu: API maliyeti yok ($0).')
    return dec
  }
  // 2) Doğrulanmış ücretsiz bulut modelleri (izin varsa); seçilen her aday uç nokta fiyatlarıyla doğrulanır
  if (d.allowCloud()) {
    for (let attempt = 0; attempt < 6; attempt++) {
      dec = await d.router.decide({ ...base, autoCloudProviders: ['openrouter'] }, reg)
      if (!dec.chosen) break
      const chosen = dec.chosen
      const v = await d.guard.verify(chosen, signal)
      if (v.ok) {
        dec.rationale.unshift(header, `Yerel uygun model yok; ücretsiz bulut modeli seçildi. Doğrulama: ${v.basis ?? '$0'}`)
        return dec
      }
      reg = reg.map((e) => (e.ref.providerId === chosen.providerId && e.ref.modelId === chosen.modelId ? off(e, v.reason ?? 'doğrulanamadı') : e))
    }
  }
  // 3) Uygun ücretsiz model yok → kontrollü durma (ücretliye geçiş yok)
  dec.chosen = null
  dec.chosenLabel = null
  dec.chosenProvider = null
  dec.chosenLocality = null
  dec.estimatedCostUsd = null
  dec.requiresApproval = false
  dec.approvalReason = FREE_NO_MODEL_MESSAGE
  dec.rationale.unshift(header, FREE_NO_MODEL_MESSAGE)
  if (!d.allowCloud()) dec.options = ['Yerel bir model kurun veya Ollama/LM Studio\'yu başlatın (Ajan Merkezi → Yerel modeller)', 'Free Mode ayarlarından doğrulanmış ücretsiz bulut modellerine izin verin', ...dec.options]
  return dec
}
