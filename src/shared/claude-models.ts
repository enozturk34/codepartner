// Claude Code model seçenekleri: sürüm adları (ör. "Claude Opus 5.5") canlı model kataloğundan çözülür.
// - Bilinen aileler (fable, opus, sonnet, haiku) CLI takma adıyla seçilir: CLI takma adı her zaman o ailenin en yeni
//   sürümünü çalıştırır, bu yüzden yeni sürüm çıktığında seçim kendiliğinden güncellenir; etiket katalogdan gelir.
// - Katalogda yeni bir aile görünürse tam model kimliğiyle (claude-<aile>-<sürüm>) listelenir.
// - Katalog yoksa aileler "en güncel" etiketiyle gösterilir (sürüm uydurulmaz).

import { translate, type Lang } from './i18n'

export const CLAUDE_ALIASES = ['fable', 'opus', 'sonnet', 'haiku'] as const

export interface ClaudeChoice {
  /** Oturum modeline yazılacak kimlik: takma ad ya da claude-<aile>-<sürüm> */
  id: string
  family: string
  version: string | null
  label: string
}

const cap = (s: string): string => s.charAt(0).toLocaleUpperCase('tr-TR') + s.slice(1)

function cmpVersion(a: string, b: string): number {
  const pa = a.split(/[.-]/).map(Number)
  const pb = b.split(/[.-]/).map(Number)
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0)
    if (d) return d
  }
  return 0
}

/** "anthropic/claude-opus-5.5" ya da eski biçim "anthropic/claude-3.5-sonnet" → { family, version } */
export function parseClaudeId(id: string): { family: string; version: string } | null {
  const bare = id.replace(/^anthropic\//, '')
  if (bare.includes(':')) return null // :batch, :free vb. varyantlar
  let m = bare.match(/^claude-([a-z]+)-(\d+(?:[.-]\d+){0,2})$/)
  if (m) return { family: m[1]!, version: m[2]!.replace(/-/g, '.') }
  m = bare.match(/^claude-(\d+(?:\.\d+){0,2})-([a-z]+)$/)
  if (m) return { family: m[2]!, version: m[1]! }
  return null
}

export function claudeChoices(catalogIds: readonly string[] | null, lang: Lang = 'tr'): ClaudeChoice[] {
  const best = new Map<string, string>()
  for (const id of catalogIds ?? []) {
    if (!id.startsWith('anthropic/')) continue
    const p = parseClaudeId(id)
    if (!p) continue
    const cur = best.get(p.family)
    if (!cur || cmpVersion(p.version, cur) > 0) best.set(p.family, p.version)
  }
  const known = CLAUDE_ALIASES as readonly string[]
  // Katalogda hiç Claude yoksa (katalog yüklenmemiş/erişilemiyor) bilinen aileler sürümsüz gösterilir
  const families = [...known.filter((f) => best.has(f) || best.size === 0), ...[...best.keys()].filter((f) => !known.includes(f)).sort()]
  return families.map((family) => {
    const version = best.get(family) ?? null
    const alias = known.includes(family)
    return {
      id: alias ? family : `claude-${family}-${version!.replace(/\./g, '-')}`,
      family,
      version,
      label: version ? `Claude ${cap(family)} ${version}` : `Claude ${cap(family)} ${translate(lang, 'lbl.claude.latest')}`
    }
  })
}

/** Seçili Claude Code modelinin görünen adı */
export function claudeLabel(modelId: string, choices: readonly ClaudeChoice[], settingsModel: string, lang: Lang = 'tr'): string {
  if (modelId === 'default') return settingsModel ? `Claude Code (${settingsModel})` : translate(lang, 'lbl.claude.cliDefault')
  const c = choices.find((x) => x.id === modelId)
  if (c) return c.label
  const p = parseClaudeId(modelId.replace(/^claude-([a-z]+)-(\d+)-(\d+)$/, 'claude-$1-$2.$3'))
  return p ? `Claude ${cap(p.family)} ${p.version}` : `Claude ${cap(modelId)}`
}

/**
 * 1.0.14: Bilinen en yeni sürümler (katalog yoksa ya da eskiyse taban). CLI takma adı (sonnet, haiku…) hangi sürüme
 * gideceğini CLI'ın kendi kuralıyla seçer; eski CLI ya da bazı hesaplarda bu eski sürüm olabiliyor (ör. sonnet →
 * claude-sonnet-5, haiku → claude-haiku-4-5). Bu yüzden CLI'a takma ad yerine en yeni tam kimlik verilir.
 */
export const CLAUDE_LATEST: Readonly<Record<(typeof CLAUDE_ALIASES)[number], string>> = { haiku: '5.5', sonnet: '5.5', opus: '5.5', fable: '5.2' }

/**
 * CLI'a verilecek model: bilinen takma ad → o ailenin en yeni tam kimliği (katalog ile tabandan büyüğü,
 * ör. sonnet → claude-sonnet-5-5). Hesap o modeli kabul etmediyse (rejected) takma ad aynen kalır.
 * 'default', tam kimlik ve bilinmeyen adlar değişmez.
 */
export function resolveClaudeModel(model: string, catalogIds: readonly string[] = [], rejected: ReadonlySet<string> = new Set()): string {
  const family = model.trim().toLowerCase()
  if (!(CLAUDE_ALIASES as readonly string[]).includes(family)) return model
  let best = CLAUDE_LATEST[family as (typeof CLAUDE_ALIASES)[number]]
  for (const id of catalogIds) {
    if (!id.startsWith('anthropic/')) continue
    const p = parseClaudeId(id)
    if (p && p.family === family && cmpVersion(p.version, best) > 0) best = p.version
  }
  const full = `claude-${family}-${best.replace(/\./g, '-')}`
  return rejected.has(full) ? model : full
}

/** CLI hata metni: seçilen model yok, hesabın erişimi yok ya da CLI sürümü bu modeli desteklemiyor (takma ada geri dönülür) */
export function claudeModelRejected(text: string): boolean {
  return /issue with the selected model|may not exist or you may not have access|model_not_found|ask your admin to enable this model|does not support this model/i.test(text)
}
