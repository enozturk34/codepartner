// 1.0.6 — Kurulum merkezinin indirdiği dosyalar. Sürümler sabittir; her dosya boyut + SHA-256 ile doğrulanır
// (özetler GitHub sürüm sayfalarının yayımladığı değerlerdir). Sürüm yükseltmek için bu dosya güncellenir.
import type { GpuInfo } from '@shared/types'

export interface PinnedDownload {
  name: string
  version: string
  url: string
  size: number
  sha256: string
}

/** uv (Astral, MIT/Apache-2.0): Python'u ve sanal ortamları kurar — bilgisayarda Python olması gerekmez */
export const UV: PinnedDownload = {
  name: 'uv-x86_64-pc-windows-msvc.zip',
  version: '0.13.6',
  url: 'https://github.com/astral-sh/uv/releases/download/0.13.6/uv-x86_64-pc-windows-msvc.zip',
  size: 15239500,
  sha256: 'a2a8820d5eea32f08ef467ef3b7f66883a9b076d5737a2fc2fbb5f458d1bb50f'
}

/** Ollama Windows kurucusu (MIT). Kullanıcı klasörüne kurulur, yönetici izni istemez; sonra kendini günceller. */
export const OLLAMA: PinnedDownload = {
  name: 'OllamaSetup.exe',
  version: '0.40.13',
  url: 'https://github.com/ollama/ollama/releases/download/v0.40.13/OllamaSetup.exe',
  size: 1676266440,
  sha256: '9e3c76e54e7184c68e88a2378b909bf59bbe454f83c076cb4f4a717e946ae719'
}

/** FFmpeg "essentials" derlemesi (gyan.dev, GPL-3.0). Uygulamanın kendi klasörüne açılır, PATH'e dokunulmaz. */
export const FFMPEG: PinnedDownload = {
  name: 'ffmpeg-9.0.2-essentials_build.zip',
  version: '9.0.2',
  url: 'https://github.com/GyanD/codexffmpeg/releases/download/9.0.2/ffmpeg-9.0.2-essentials_build.zip',
  size: 114768076,
  sha256: '60f467265b1e312373dbcd92200c2618a74850f98d3d078e94296bb3fa2047ba'
}

/** Sesli mesaj: faster-whisper (MIT) + Whisper "small" modeli (MIT, ≈480 MB) */
export const STT_PACKAGE = 'faster-whisper==1.2.1'
export const STT_MODEL = 'small'
/** uv'nin kuracağı Python (bilgisayarda uygun Python yoksa) */
export const PYTHON_VERSION = '3.12'

/** Claude Code CLI: winget paketi; winget yoksa Anthropic'in resmî kurulum betiği */
export const CLAUDE_WINGET_ID = 'Anthropic.ClaudeCode'
export const CLAUDE_INSTALL_PS1 = 'https://claude.ai/install.ps1'

/** Yerel model önerisi: görsel de okuyabilen Gemma 4; boyut ekran kartı belleğine göre seçilir */
export const MODEL_CHOICES = [
  { name: 'gemma4:12b', sizeGB: 8.0, minVramGB: 10 },
  { name: 'gemma4:e4b', sizeGB: 6.6, minVramGB: 7 },
  { name: 'gemma4:e2b', sizeGB: 4.6, minVramGB: 0 }
] as const

export function recommendedModel(gpus: GpuInfo[], ramGB: number): (typeof MODEL_CHOICES)[number] {
  const vram = Math.max(0, ...gpus.map((g) => g.totalMB / 1024))
  // GPU yoksa model CPU + RAM ile çalışır: 32 GB+ RAM'de orta boy makul, aksi halde en küçüğü
  if (vram === 0) return ramGB >= 32 ? MODEL_CHOICES[1] : MODEL_CHOICES[2]
  return MODEL_CHOICES.find((m) => vram >= m.minVramGB) ?? MODEL_CHOICES[2]
}
