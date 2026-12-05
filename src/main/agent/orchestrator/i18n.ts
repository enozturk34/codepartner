// Orchestrator / yönlendirici modüllerinde kullanıcıya görünen metinlerin çevirisi.
// Dil, uygulama açılışında ayarlardan bir getter ile bağlanır (setOrchestratorLang); bağlanmamışsa (ör. birim testleri) Türkçe.
import { DEFAULT_LANG, translate, type Lang, type MessageKey, type Params } from '@shared/i18n'

let getLang: () => Lang = () => DEFAULT_LANG

/** Arayüz dili getter'ını bağlar (ör. () => settings.get().ui.language) */
export function setOrchestratorLang(fn: () => Lang): void {
  getLang = fn
}

export function currentLang(): Lang {
  try {
    return getLang()
  } catch {
    return DEFAULT_LANG
  }
}

/** Anahtarı geçerli arayüz diline çevirir */
export function mt(key: MessageKey, params?: Params): string {
  return translate(currentLang(), key, params)
}
