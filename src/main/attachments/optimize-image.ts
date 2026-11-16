// Sohbet resimlerini gönderime hazırlar (1.0.4): uzun kenarı 2000 pikseli ya da boyutu 1,5 MB'ı aşan fotoğraflar Electron'un
// yerleşik nativeImage'ıyla küçültülür (yeni bağımlılık yok). Görsel modeller zaten bu çözünürlüğe ölçekler; küçültmek token ve
// ücret harcamasını düşürür, sağlayıcıların resim boyutu sınırlarına (ör. Anthropic 5 MB) takılmayı önler. Metin okunabilir kalır.
import { nativeImage } from 'electron'

export const MAX_EDGE = 2000
export const MAX_BYTES = 1_500_000

export function optimizeChatImage(bytes: Buffer, mime: string): { bytes: Buffer; mime: string } | null {
  // GIF (animasyon) ve WebP (nativeImage çözemeyebilir) olduğu gibi kalır
  if (mime !== 'image/png' && mime !== 'image/jpeg') return null
  const img = nativeImage.createFromBuffer(bytes)
  if (img.isEmpty()) return null
  const { width, height } = img.getSize()
  const edge = Math.max(width, height)
  if (edge <= MAX_EDGE && bytes.length <= MAX_BYTES) return null
  const scale = Math.min(1, MAX_EDGE / edge)
  const resized = scale < 1 ? img.resize({ width: Math.round(width * scale), height: Math.round(height * scale), quality: 'best' }) : img
  // PNG ekran görüntüleri keskin kalsın: küçültülmüş PNG yeterince küçükse PNG, değilse JPEG (kalite 88)
  if (mime === 'image/png') {
    const png = resized.toPNG()
    if (png.length <= MAX_BYTES) return png.length < bytes.length ? { bytes: png, mime: 'image/png' } : null
  }
  const jpg = resized.toJPEG(88)
  return jpg.length < bytes.length ? { bytes: jpg, mime: 'image/jpeg' } : null
}
