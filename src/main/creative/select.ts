// Aşama 10.8: Yaratıcı görev yönlendiricisi (saf fonksiyon). Görev uyumu, kalite, kullanılabilirlik, GPU/VRAM
// uygunluğu, süre, maliyet ve çalışma modu ile aday puanlar.
// - Manual: kullanıcının görev için seçtiği yetenek DEĞİŞTİRİLMEZ; seçim yoksa otomatik seçim yapılmaz.
// - Intelligent: en yüksek puanlı uygun yetenek.
// - Free: yalnızca ücretsiz (cost 'free') ve yerel yetenekler; ücretli/fiyatı doğrulanmamış hiçbiri aday olamaz.
import type { CreativeCapability, CreativeRouteCandidate, CreativeRouteDecision, CreativeTask } from '@shared/creative-types'
import { CREATIVE_TASK_LABEL } from '@shared/creative-types'
import { TASK_GAPS } from './discovered'

export interface RouteInput {
  task: CreativeTask
  mode: 'manual' | 'intelligent' | 'free'
  caps: CreativeCapability[]
  manual: Partial<Record<CreativeTask, string>>
  /** Şu an kullanılabilir VRAM (MB); bilinmiyorsa null */
  freeVramMB: number | null
  now?: number
}

/** Free Mode'da çalışabilir mi (backend kuralı; Free guard da aynı koşulu uygular) */
export function freeEligible(c: Pick<CreativeCapability, 'cost' | 'execMode'>): boolean {
  return c.cost === 'free' && c.execMode === 'local'
}

export function scoreCandidate(c: CreativeCapability, i: RouteInput): CreativeRouteCandidate {
  const reasons: string[] = []
  let eligible = true
  if (c.integration !== 'adapter') {
    eligible = false
    reasons.push(`entegre değil: ${c.reason ?? ''}`.trim())
  } else if (c.availability !== 'available') {
    eligible = false
    reasons.push(`kullanılamaz (${c.availability})${c.reason ? `: ${c.reason}` : ''}`)
  }
  if (i.mode === 'free' && !freeEligible(c)) {
    eligible = false
    reasons.push(`Free Mode: ${c.cost === 'paid' ? 'ücretli' : c.cost === 'unknown' ? 'fiyatı doğrulanmamış' : 'yerel değil'} — çalıştırılamaz`)
  }
  let score = c.quality[i.task] ?? 0.5
  reasons.push(`görev uyumu ${score.toFixed(2)}`)
  if (c.resources.gpu && i.freeVramMB !== null && c.resources.vramMB > i.freeVramMB) {
    score -= 0.3
    reasons.push(`VRAM yetersiz (gereken ≈${c.resources.vramMB} MB, kullanılabilir ≈${Math.round(i.freeVramMB)} MB) — iş sıraya girer`)
  } else if (c.resources.gpu) reasons.push(`GPU ≈${c.resources.vramMB} MB${i.freeVramMB === null ? ' (boş VRAM bilinmiyor)' : ' sığar'}`)
  const dur = Math.min(0.15, c.resources.typicalSec / 1200)
  score -= dur
  if (c.cost === 'paid') {
    score -= 0.2
    reasons.push('ücretli')
  } else if (c.cost === 'unknown') {
    score -= 0.3
    reasons.push('maliyet bilinmiyor')
  } else reasons.push('ücretsiz')
  const now = i.now ?? Date.now()
  if (c.stats.lastErrorAt && now - c.stats.lastErrorAt < 30 * 60_000 && (c.stats.lastRunAt ?? 0) <= c.stats.lastErrorAt) {
    score -= 0.1
    reasons.push('son çalıştırma hatayla bitti')
  }
  return { id: c.id, name: c.name, score: Math.round(score * 1000) / 1000, eligible, reasons }
}

export function routeCreative(i: RouteInput): CreativeRouteDecision {
  const label = CREATIVE_TASK_LABEL[i.task]
  const supporting = i.caps.filter((c) => c.tasks.includes(i.task))
  const candidates = supporting.map((c) => scoreCandidate(c, i)).sort((a, b) => Number(b.eligible) - Number(a.eligible) || b.score - a.score)
  const gap = TASK_GAPS[i.task]
  const base = { task: i.task, mode: i.mode, candidates }
  if (!candidates.some((c) => c.eligible)) {
    const why = gap ?? (supporting.length ? 'destekleyen yetenekler şu an kullanılamıyor' : 'bu görevi destekleyen yetenek yok')
    return { ...base, chosen: null, source: 'none', note: `${label}: uygun yetenek yok — ${why}` }
  }
  if (i.mode === 'manual') {
    const pin = i.manual[i.task]
    if (!pin) {
      return { ...base, chosen: null, source: 'none', note: `Manual mod: ${label} için otomatik seçim yapılmaz. Creative Studio'dan bir yetenek seçin ya da capability'yi açıkça belirtin.` }
    }
    const c = candidates.find((x) => x.id === pin)
    if (!c || !c.eligible) {
      return { ...base, chosen: null, source: 'manual_pin', note: `Manual mod: seçtiğiniz "${pin}" şu an kullanılamıyor${c ? ` (${c.reasons[0]})` : ''}; başka bir yeteneğe kendiliğinden geçilmez.` }
    }
    return { ...base, chosen: pin, source: 'manual_pin', note: `Manual mod: kullanıcının seçimi (${c.name})` }
  }
  const best = candidates.find((c) => c.eligible)!
  return { ...base, chosen: best.id, source: 'auto', note: `${i.mode === 'free' ? 'Free' : 'Intelligent'}: ${best.name} seçildi (puan ${best.score})` }
}
