// Yetenek kaydı (Aşama 10.4). Bir yetenek yalnızca onu sağlayan araç bu kurulumda GERÇEKTEN sunulabiliyorsa
// "kullanılabilir" olur (ayar açık + bileşen kurulu). Model/araç karşılığı olmayan yetenekler (müzik, ses efekti üretimi,
// motion design, video modeli) her zaman kullanılamaz olarak listelenir ve plana alınırsa görev "unsupported" olur.
import type { CapabilityId, CapabilityStatus, OrchestratorCategory } from '@shared/orchestrator-types'
import type { SubagentRole } from '@shared/types'
import type { CreativeTask } from '@shared/creative-types'
import type { MessageKey } from '@shared/i18n'
import { mt } from './i18n'

export interface CapabilityProbe {
  /** Araç şu an modele sunulabilir mi (runtime.toolEnabled) */
  toolEnabled(t: { name: string; category: string }): boolean
  /** Merkezi modelin görsel girdi desteği */
  vision: 'yes' | 'no' | 'unknown'
  /** Aşama 10.8: yaratıcı yetenek kaydı — görev için entegre ve kullanılabilir yetenek var mı */
  creative?(task: CreativeTask): { available: boolean; reason: string | null }
}

interface Def {
  id: CapabilityId
  /** Çeviri anahtarı (kullanıcıya görünen ad) */
  label: MessageKey
  tools: Array<{ name: string; category: string }>
  role: SubagentRole | null
  /** Bu sürümde karşılığı yoksa gerekçe (çeviri anahtarı) */
  unsupported?: MessageKey
  /** Kullanılamadığında gösterilecek kurulum/ayar ipucu (çeviri anahtarı) */
  hint?: MessageKey
  /** Aşama 10.8: kullanılabilirliği yaratıcı yetenek kaydından gelir */
  creative?: CreativeTask
}

const CREATIVE_TOOLS = [
  { name: 'creative_catalog', category: 'media' },
  { name: 'creative_run', category: 'media' }
]

const DEFS: Def[] = [
  { id: 'code_read', label: 'mm1.cap.code_read', tools: [{ name: 'read_file', category: 'file' }, { name: 'search_in_files', category: 'file' }], role: 'research' },
  { id: 'code_write', label: 'mm1.cap.code_write', tools: [{ name: 'write_file', category: 'file' }, { name: 'edit_file', category: 'file' }], role: 'code' },
  { id: 'terminal', label: 'mm1.cap.terminal', tools: [{ name: 'run_command', category: 'terminal' }], role: 'test' },
  { id: 'git', label: 'mm1.cap.git', tools: [{ name: 'git_diff', category: 'git' }], role: 'review' },
  { id: 'web_browser', label: 'mm1.cap.web_browser', tools: [{ name: 'browser_navigate', category: 'browser' }], role: null, hint: 'mm1.cap.hint.browser' },
  { id: 'desktop_control', label: 'mm1.cap.desktop_control', tools: [{ name: 'desktop_list_windows', category: 'desktop' }], role: null, hint: 'mm1.cap.hint.desktop' },
  { id: 'vision', label: 'mm1.cap.vision', tools: [], role: null },
  { id: 'text_to_speech', label: 'mm1.cap.text_to_speech', tools: [{ name: 'text_to_speech', category: 'media' }], role: 'creative', hint: 'mm1.cap.hint.voice' },
  { id: 'image_generation', label: 'mm1.cap.image_generation', tools: [{ name: 'generate_image', category: 'media' }], role: 'creative', hint: 'mm1.cap.hint.image' },
  { id: 'narrated_video', label: 'mm1.cap.narrated_video', tools: [{ name: 'create_video', category: 'media' }], role: 'creative', hint: 'mm1.cap.hint.video' },
  { id: 'ai_video_model', label: 'mm1.cap.ai_video_model', tools: [], role: null, unsupported: 'mm1.cap.unsup.videoModel' },
  // Aşama 10.8: motion design artık yaratıcı kayıttaki koddan film kütüphanelerine (mg-styles, Lemo-Opuscar) bağlı
  { id: 'motion_design', label: 'mm1.cap.motion_design', tools: CREATIVE_TOOLS, role: 'creative', creative: 'motion_design', hint: 'mm1.cap.hint.creative' },
  { id: 'design_styling', label: 'mm1.cap.design_styling', tools: CREATIVE_TOOLS, role: 'creative', creative: 'design_styling', hint: 'mm1.cap.hint.creative' },
  { id: 'ad_creative', label: 'mm1.cap.ad_creative', tools: CREATIVE_TOOLS, role: 'creative', creative: 'ad_creative', hint: 'mm1.cap.hint.creative' },
  { id: 'social_visual', label: 'mm1.cap.social_visual', tools: CREATIVE_TOOLS, role: 'creative', creative: 'social_visual', hint: 'mm1.cap.hint.creative' },
  { id: 'brand_design', label: 'mm1.cap.brand_design', tools: CREATIVE_TOOLS, role: 'creative', creative: 'brand_design', hint: 'mm1.cap.hint.creative' },
  { id: 'creative_analysis', label: 'mm1.cap.creative_analysis', tools: CREATIVE_TOOLS, role: 'creative', creative: 'composition_analysis', hint: 'mm1.cap.hint.creative' },
  { id: 'image_editing', label: 'mm1.cap.image_editing', tools: CREATIVE_TOOLS, role: 'creative', creative: 'image_editing', hint: 'mm1.cap.hint.creative' },
  { id: 'style_transfer', label: 'mm1.cap.style_transfer', tools: CREATIVE_TOOLS, role: 'creative', creative: 'style_transfer', hint: 'mm1.cap.hint.creative' },
  { id: 'audio_generation', label: 'mm1.cap.audio_generation', tools: [], role: null, unsupported: 'mm1.cap.unsup.audioModel' },
  { id: 'music_generation', label: 'mm1.cap.music_generation', tools: [], role: null, unsupported: 'mm1.cap.unsup.musicModel' }
]

export const CAPABILITY_IDS: readonly CapabilityId[] = DEFS.map((d) => d.id)

export function capabilityStatus(p: CapabilityProbe): CapabilityStatus[] {
  return DEFS.map((d) => {
    let available: boolean
    let reason: string | null = null
    if (d.unsupported) {
      available = false
      reason = mt(d.unsupported)
    } else if (d.creative) {
      const c = p.creative?.(d.creative) ?? { available: false, reason: mt('mm1.cap.noCreativeRegistry', { name: d.creative.replace(/_/g, ' ') }) }
      available = c.available && d.tools.every((t) => p.toolEnabled(t))
      reason = available ? null : (c.reason ?? mt('mm1.cap.creativeOff'))
    } else if (d.id === 'vision') {
      available = p.vision === 'yes'
      if (!available) reason = p.vision === 'no' ? mt('mm1.cap.visionNo') : mt('mm1.cap.visionUnknown')
    } else {
      available = d.tools.every((t) => p.toolEnabled(t))
      if (!available) reason = d.hint ? mt('mm1.cap.offWithHint', { hint: mt(d.hint) }) : mt('mm1.cap.off')
    }
    return { id: d.id, label: mt(d.label), available, reason, tools: d.tools.map((t) => t.name), role: d.role }
  })
}

/** Kategori → varsayılan gerekli yetenekler (sınıflandırıcı ve plan doğrulaması kullanır) */
export const CATEGORY_CAPABILITIES: Record<OrchestratorCategory, CapabilityId[]> = {
  complex_engineering: ['code_read', 'code_write', 'terminal'],
  routine_coding: ['code_read', 'code_write'],
  debugging: ['code_read', 'code_write', 'terminal'],
  refactoring: ['code_read', 'code_write'],
  research: ['code_read'],
  architecture: ['code_read'],
  ui_ux: ['code_read', 'code_write'],
  graphic_design: ['image_generation'],
  image_generation: ['image_generation'],
  video_generation: ['narrated_video'],
  motion_design: ['motion_design'],
  text_to_speech: ['text_to_speech'],
  audio_generation: ['audio_generation'],
  music_generation: ['music_generation'],
  documentation: ['code_read', 'code_write'],
  data_analysis: ['code_read', 'terminal'],
  computer_use: ['web_browser'],
  image_editing: ['image_editing'],
  style_transfer: ['style_transfer'],
  ad_creative: ['ad_creative'],
  social_visual: ['social_visual'],
  brand_design: ['brand_design'],
  creative_analysis: ['creative_analysis']
}

/** Yeteneği kullanabilen rol; rolü olmayan (ör. tarayıcı) yetenekler yalnızca ana ajanda çalışır */
export function roleForCapability(id: CapabilityId | null): SubagentRole | null {
  if (!id) return null
  return DEFS.find((d) => d.id === id)?.role ?? null
}

export function toolsOf(ids: CapabilityId[]): string[] {
  return [...new Set(ids.flatMap((id) => DEFS.find((d) => d.id === id)?.tools.map((t) => t.name) ?? []))]
}
