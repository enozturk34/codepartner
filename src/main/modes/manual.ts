// Manual mod (Aşama 10.6): görev başında seçili modelin talebi karşılayıp karşılamadığı denetlenir. Karşılamıyorsa kullanıcı
// BİLGİLENDİRİLİR; görev sessizce başka modele devredilmez (Manual'da otomatik geçiş yoktur).
import type { ModelInfo } from '@shared/types'
import type { RoutingAnalysis } from '@shared/routing-types'
import { MODEL_CAP_LABEL } from '@shared/routing-types'

export interface ManualCheckInput {
  analysis: Pick<RoutingAnalysis, 'requiredCaps' | 'engineCap' | 'unsupportedReason'>
  model: ModelInfo | null
  modelLabel: string
  toolsEnabled: boolean
  media: { tts: boolean; image: boolean; video: boolean }
}

const ENGINE: Partial<Record<string, { key: 'tts' | 'image' | 'video'; label: string }>> = {
  tts: { key: 'tts', label: 'Türkçe ses (yerel TTS)' },
  audio_output: { key: 'tts', label: 'Türkçe ses (yerel TTS)' },
  image_generation: { key: 'image', label: 'Görsel üretimi (yerel Z-Image Turbo)' },
  image_editing: { key: 'image', label: 'Görsel üretimi (yerel Z-Image Turbo)' },
  video_generation: { key: 'video', label: 'Anlatımlı video (yerel FFmpeg hattı)' }
}

/** Seçili modelin eksik kaldığı yetenekler için kullanıcıya gösterilecek notlar (boş → sorun yok) */
export function manualCapabilityNotes(i: ManualCheckInput): string[] {
  const notes: string[] = []
  const caps = i.model?.capabilities
  if (i.analysis.unsupportedReason) notes.push(`Bu talep bu kurulumda tam karşılanamıyor: ${i.analysis.unsupportedReason}`)
  if (i.analysis.engineCap) {
    const e = ENGINE[i.analysis.engineCap]
    if (e && !i.media[e.key]) notes.push(`${e.label} kapalı veya kurulu değil; ${i.modelLabel} bu çıktıyı kendi başına üretemez. Ayarlar'dan etkinleştirebilirsiniz.`)
    if (e && i.media[e.key] && i.toolsEnabled && caps?.tools === 'no') notes.push(`${i.modelLabel} tool calling desteklemiyor; medya aracı metin protokolüyle çağrılmaya çalışılacak (başarısız olabilir).`)
  }
  for (const k of i.analysis.requiredCaps) {
    const v = k === 'vision' ? caps?.vision : k === 'reasoning' ? caps?.reasoning : k === 'tool_calling' ? caps?.tools : undefined
    if (v === 'no') notes.push(`${i.modelLabel} şu yeteneği desteklemiyor: ${MODEL_CAP_LABEL[k]}.`)
  }
  if (notes.length) notes.push('Manual modda görev başka modele devredilmez; seçili modelle devam edilir. Modeli siz değiştirebilir veya Intelligent/Free moda geçebilirsiniz.')
  return notes
}
