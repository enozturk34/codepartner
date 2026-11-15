// Rol profilleri (Aşama 10.5). Örnek model tercihleri (Fable 5.2, Opus 5.5, Sonnet 5.5) yalnızca ad desenidir:
// katalogda gerçekten bulunan bir modelle eşleşirse küçük bir tercih puanı verir; yoksa hiçbir etkisi yoktur.
// Kullanıcı rol başına model sabitleyebilir (Ayarlar → Model Yönlendirici); merkezi model `orchestrator.centralModel`'dir.
import type { ModelRef, AppSettings } from '@shared/types'
import type { PinnableRole, RoleProfileId, RoutingAnalysis, RoutingCategory } from '@shared/routing-types'

export interface RoleProfile {
  id: RoleProfileId
  description: string
  /** Bu rolün sabit modeli hangi ayardan gelir */
  pinKey: PinnableRole | 'central' | null
  /** Katalogda varsa tercih edilen model adları (deseni) */
  preferNames: RegExp[]
}

const v = (family: string, ver: string): RegExp => new RegExp(`${family}[\\s._-]*${ver.replace('.', '[\\s._-]*')}(?![0-9])`, 'i')

export const ROLE_PROFILES: Record<RoleProfileId, RoleProfile> = {
  orchestrator: { id: 'orchestrator', description: 'Planlama, dağıtım ve sentez', pinKey: 'central', preferNames: [v('fable', '5.2'), v('opus', '5.5')] },
  senior_coder: { id: 'senior_coder', description: 'Karmaşık kodlama, mimari, kod incelemesi', pinKey: 'senior_coder', preferNames: [v('opus', '5.5'), v('fable', '5.2')] },
  routine_coder: { id: 'routine_coder', description: 'Rutin kodlama, küçük düzeltmeler', pinKey: 'routine_coder', preferNames: [v('sonnet', '5.5')] },
  researcher: { id: 'researcher', description: 'Teknik, web ve doküman araştırması', pinKey: 'researcher', preferNames: [v('sonnet', '5.5')] },
  creative_director: { id: 'creative_director', description: 'Yaratıcı yön, UI/UX, görsel istemleri', pinKey: 'creative_director', preferNames: [v('opus', '5.5'), v('sonnet', '5.5')] },
  tester: { id: 'tester', description: 'Test yazma ve çalıştırma', pinKey: 'tester', preferNames: [v('sonnet', '5.5')] },
  image_generator: { id: 'image_generator', description: 'Görsel üretimi (motor + aracı çağıran model)', pinKey: 'creative_director', preferNames: [] },
  video_generator: { id: 'video_generator', description: 'Anlatımlı video üretimi', pinKey: 'creative_director', preferNames: [] },
  tts: { id: 'tts', description: 'Türkçe seslendirme', pinKey: 'creative_director', preferNames: [] }
}

const SENIOR: RoutingCategory[] = ['complex_coding', 'architecture', 'code_review']

export function profileFor(a: Pick<RoutingAnalysis, 'category' | 'complexity' | 'group'>): RoleProfileId {
  const c = a.category
  if (c === 'image_generation' || c === 'image_editing' || c === 'graphic_design') return 'image_generator'
  if (c === 'video_generation') return 'video_generator'
  if (c === 'tts') return 'tts'
  if (c === 'testing') return 'tester'
  if (SENIOR.includes(c) || (c === 'debugging' && a.complexity === 'complex')) return 'senior_coder'
  if (a.group === 'software') return 'routine_coder'
  if (a.group === 'research') return 'researcher'
  return 'creative_director'
}

/** Rolün sabit modeli (yoksa null) */
export function pinFor(profile: RoleProfileId, s: Pick<AppSettings, 'routing' | 'orchestrator'>): ModelRef | null {
  const key = ROLE_PROFILES[profile].pinKey
  if (!key) return null
  if (key === 'central') return s.orchestrator.centralModel
  return s.routing.pins[key] ?? null
}

export function matchesPreferredName(profile: RoleProfileId, name: string): boolean {
  return ROLE_PROFILES[profile].preferNames.some((re) => re.test(name))
}
