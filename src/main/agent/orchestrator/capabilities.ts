// Yetenek kaydı (Aşama 10.4). Bir yetenek yalnızca onu sağlayan araç bu kurulumda GERÇEKTEN sunulabiliyorsa
// "kullanılabilir" olur (ayar açık + bileşen kurulu). Model/araç karşılığı olmayan yetenekler (müzik, ses efekti üretimi,
// motion design, video modeli) her zaman kullanılamaz olarak listelenir ve plana alınırsa görev "unsupported" olur.
import type { CapabilityId, CapabilityStatus, OrchestratorCategory } from '@shared/orchestrator-types'
import type { SubagentRole } from '@shared/types'

export interface CapabilityProbe {
  /** Araç şu an modele sunulabilir mi (runtime.toolEnabled) */
  toolEnabled(t: { name: string; category: string }): boolean
  /** Merkezi modelin görsel girdi desteği */
  vision: 'yes' | 'no' | 'unknown'
}

interface Def {
  id: CapabilityId
  label: string
  tools: Array<{ name: string; category: string }>
  role: SubagentRole | null
  /** Bu sürümde karşılığı yoksa gerekçe */
  unsupported?: string
  /** Kullanılamadığında gösterilecek kurulum/ayar ipucu */
  hint?: string
}

const DEFS: Def[] = [
  { id: 'code_read', label: 'Kod okuma ve arama', tools: [{ name: 'read_file', category: 'file' }, { name: 'search_in_files', category: 'file' }], role: 'research' },
  { id: 'code_write', label: 'Kod yazma/düzenleme', tools: [{ name: 'write_file', category: 'file' }, { name: 'edit_file', category: 'file' }], role: 'code' },
  { id: 'terminal', label: 'Terminal komutları (test, derleme)', tools: [{ name: 'run_command', category: 'terminal' }], role: 'test' },
  { id: 'git', label: 'Git (durum, fark, geçmiş)', tools: [{ name: 'git_diff', category: 'git' }], role: 'review' },
  { id: 'web_browser', label: 'Tarayıcı otomasyonu', tools: [{ name: 'browser_navigate', category: 'browser' }], role: null, hint: 'Ayarlar → Computer Use → tarayıcı' },
  { id: 'desktop_control', label: 'Masaüstü kontrolü', tools: [{ name: 'desktop_list_windows', category: 'desktop' }], role: null, hint: 'Ayarlar → Computer Use → masaüstü' },
  { id: 'vision', label: 'Görsel anlama (vision)', tools: [], role: null },
  { id: 'text_to_speech', label: 'Türkçe seslendirme (text_to_speech)', tools: [{ name: 'text_to_speech', category: 'media' }], role: 'creative', hint: 'Ayarlar → Ses (Türkçe)' },
  { id: 'image_generation', label: 'Görsel üretimi (generate_image)', tools: [{ name: 'generate_image', category: 'media' }], role: 'creative', hint: 'Ayarlar → Görsel üretimi' },
  { id: 'narrated_video', label: 'Anlatımlı video (create_video, FFmpeg)', tools: [{ name: 'create_video', category: 'media' }], role: 'creative', hint: 'Ayarlar → Video üretimi' },
  { id: 'ai_video_model', label: 'Yapay zekâ video modeli (metinden video)', tools: [], role: null, unsupported: 'Kurulu video üretim modeli yok' },
  { id: 'motion_design', label: 'Motion design (animasyon üretim modeli)', tools: [], role: null, unsupported: 'Kurulu motion design aracı/modeli yok (CSS/JS animasyonu kod yeteneğidir)' },
  { id: 'audio_generation', label: 'Ses efekti / ses üretimi', tools: [], role: null, unsupported: 'Kurulu ses üretim modeli yok' },
  { id: 'music_generation', label: 'Müzik üretimi', tools: [], role: null, unsupported: 'Kurulu müzik üretim modeli yok' }
]

export const CAPABILITY_IDS: readonly CapabilityId[] = DEFS.map((d) => d.id)

export function capabilityStatus(p: CapabilityProbe): CapabilityStatus[] {
  return DEFS.map((d) => {
    let available: boolean
    let reason: string | null = null
    if (d.unsupported) {
      available = false
      reason = d.unsupported
    } else if (d.id === 'vision') {
      available = p.vision === 'yes'
      if (!available) reason = p.vision === 'no' ? 'Merkezi model görsel girdi desteklemiyor' : 'Merkezi modelin vision desteği bilinmiyor'
    } else {
      available = d.tools.every((t) => p.toolEnabled(t))
      if (!available) reason = d.hint ? `Kapalı veya kurulu değil (${d.hint})` : 'Kapalı'
    }
    return { id: d.id, label: d.label, available, reason, tools: d.tools.map((t) => t.name), role: d.role }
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
  computer_use: ['web_browser']
}

/** Yeteneği kullanabilen rol; rolü olmayan (ör. tarayıcı) yetenekler yalnızca ana ajanda çalışır */
export function roleForCapability(id: CapabilityId | null): SubagentRole | null {
  if (!id) return null
  return DEFS.find((d) => d.id === id)?.role ?? null
}

export function toolsOf(ids: CapabilityId[]): string[] {
  return [...new Set(ids.flatMap((id) => DEFS.find((d) => d.id === id)?.tools.map((t) => t.name) ?? []))]
}
