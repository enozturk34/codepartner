// Hafif i18n çekirdeği (bağımlılıksız). Hem arayüz (renderer) hem ana süreç (bildirimler) kullanır.
// Türkçe sözlük (tr) kaynak/varsayılandır; İngilizce sözlük aynı anahtarları içermek zorundadır (tip denetimi).
import { tr, type MessageKey } from './tr'
import { en } from './en'

export type Lang = 'tr' | 'en'
export const LANGS: readonly Lang[] = ['tr', 'en']
export const DEFAULT_LANG: Lang = 'tr'
export const LANG_LABELS: Record<Lang, string> = { tr: 'Türkçe', en: 'English' }

export type { MessageKey }
export type Params = Record<string, string | number>

const DICTS: Record<Lang, Record<MessageKey, string>> = { tr, en }

export function isLang(v: unknown): v is Lang {
  return v === 'tr' || v === 'en'
}

/** `{ad}` yer tutucularını doldurur; bulunamayan parametre yer tutucu olarak kalır. */
export function translate(lang: Lang, key: MessageKey, params?: Params): string {
  const raw = DICTS[lang]?.[key] ?? tr[key] ?? key
  if (!params) return raw
  return raw.replace(/\{(\w+)\}/g, (m, name: string) => (name in params ? String(params[name]) : m))
}
