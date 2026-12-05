import { create } from 'zustand'
import { DEFAULT_LANG, translate, type Lang, type MessageKey, type Params } from '@shared/i18n'

interface LangState {
  lang: Lang
  setLang(lang: Lang): void
}

/** Geçerli arayüz dili. Kalıcı değer AppSettings.ui.language'dır; main.tsx bu store'u ayarlarla eşitler. */
export const useLang = create<LangState>((set, get) => ({
  lang: DEFAULT_LANG,
  setLang(lang) {
    if (get().lang !== lang) set({ lang })
  }
}))

/** Bileşen dışında (store, olay işleyicisi, toast) kullanılabilen çeviri fonksiyonu. */
export function t(key: MessageKey, params?: Params): string {
  return translate(useLang.getState().lang, key, params)
}

/** Bileşenlerde: dil değişince bileşeni yeniden çizer. */
export function useT(): (key: MessageKey, params?: Params) => string {
  const lang = useLang((s) => s.lang)
  return (key, params) => translate(lang, key, params)
}

export type { Lang, MessageKey }
