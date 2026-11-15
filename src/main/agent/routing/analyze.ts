// Görev analizi (Aşama 10.5). LLM çağrısı yapmaz: açıklanabilir anahtar sözcük kuralları + Aşama 10.4 karmaşıklık tahmini.
// Çıktı: şartnamedeki SOFTWARE / CREATIVE / RESEARCH / MULTIMODAL kategorileri, zorunlu yetenekler, bağlam/çıktı tahmini,
// gizlilik, gecikme ve kalite tercihi, bütçe. Kurulu olmayan üretim yetenekleri yalnızca öneri olarak işaretlenir.
import type { CapabilityId, CapabilityStatus } from '@shared/orchestrator-types'
import type { SubagentRole } from '@shared/types'
import {
  QUALITY_TIERS,
  groupOf,
  type LatencyPreference,
  type ModelCapKey,
  type QualityPreference,
  type QualityTier,
  type RoutingAnalysis,
  type RoutingCategory
} from '@shared/routing-types'
import { estimateComplexity, matchCategories } from '../orchestrator/classify'

// Sıra önemlidir: daha özgül kategoriler önce
const RULES: Array<[RoutingCategory, RegExp]> = [
  ['music_generation', /(müzik|müziğ|muzik|muzig|şarkı|sarki|beste|melodi|\bmusic\b|\bsong\b|jingle)/i],
  ['sound_effects', /(ses efekti|efekt sesi|sound effect|\bsfx\b|ambiyans|ortam sesi)/i],
  ['asr', /(transkript|deşifre|sesi yazıya|konuşmayı metne|ses kaydını metne|speech[- ]to[- ]text|\basr\b|transcri|altyazı çıkar)/i],
  ['tts', /(seslendir|sesli oku|sese çevir|konuşmaya çevir|text[- ]to[- ]speech|\btts\b|dış ses|anlatım sesi)/i],
  ['image_editing', /(görseli düzenle|fotoğrafı düzenle|resmi düzenle|arka planı? (kaldır|sil|değiştir)|rötuş|inpaint|outpaint|image edit|upscale)/i],
  ['motion_design', /(motion design|motion graphic|hareketli grafik|kinetik tipografi|lottie)/i],
  ['video_generation', /(video|tanıtım filmi|\bklip\b|\breels?\b|\bshorts\b)/i],
  ['image_prompt_engineering', /((görsel|resim|image)\s*(istemi|prompt)|prompt (yaz|hazırla|oluştur).*(görsel|resim|image)|midjourney|stable diffusion)/i],
  ['image_generation', /(görsel üret|görsel oluştur|resim üret|resim oluştur|resim çiz|illüstrasyon|\blogo\b|ikon(?:lar)? (?:çiz|üret|oluştur)|generate (?:an )?image|banner görsel)/i],
  ['graphic_design', /(grafik tasarım|afiş|poster|broşür|kartvizit|graphic design|kapak görseli)/i],
  ['creative_direction', /(kreatif|creative direction|konsept (geliştir|öner|oluştur)|marka kimliği|moodboard|sanat yönetmen|art direction|kampanya fikri|yaratıcı yön)/i],
  ['animation', /(animasyon|animation|animate|keyframe)/i],
  ['deep_research', /(derinlemesine araştır|kapsamlı araştırma|deep research|literatür taraması|detaylı araştırma)/i],
  ['web_research', /(internette|web'de|webde|\bonline\b|google'da|güncel (bilgi|fiyat|sürüm)|son haber|web research|web araştırması)/i],
  ['testing', /(test yaz|testleri? (ekle|yaz|çalıştır|güncelle)|unit test|birim test|\be2e\b|test et\b|vitest|jest|pytest|test kapsam)/i],
  ['code_review', /(kod incele|kodu incele|code review|gözden geçir|pr(?:'ı|ı)? incele|değişiklikleri incele|\breview\b|kod incelemesi)/i],
  ['debugging', /(hata(?:yı|sı|ları)?|\bbug\b|düzelt|\bfix\b|çöküyor|crash|exception|çalışmıyor|stack trace|debug)/i],
  ['refactoring', /(refactor|yeniden düzenle|sadeleştir|yeniden yapılandır|kod tekrarını|rename)/i],
  ['architecture', /(mimari|architecture|sistem tasarımı|modül yapısı|veritabanı şeması|şema tasarla)/i],
  ['data_analysis', /(veri analizi|\bcsv\b|excel|istatistik|data analysis|grafiğe dök|veri setini|dataset)/i],
  ['document_analysis', /(\bpdf\b|(doküman|belge|sözleşme|rapor)(ı|u|yu|yi|ları|leri)? (analiz|incele|özetle|oku)|document analysis)/i],
  ['ui_ux', /(arayüz|\bui\b|\bux\b|kullanıcı deneyimi|ekran tasarımı|responsive|landing page|açılış sayfası)/i],
  ['technical_research', /(araştır|research|nedir|nasıl çalışıyor|açıkla|özetle|incele|karşılaştır|explain|\bnerede\b|hangi dosya)/i],
  ['routine_coding', /(ekle|oluştur|yaz|implement|geliştir|create|add|fonksiyon|metot|değiştir|güncelle)/i]
]

interface CategoryReq {
  /** Zorunlu model yetenekleri (ajan döngüsü araç kullanır → tool_calling) */
  caps: ModelCapKey[]
  strengths: ModelCapKey[]
  /** Medya motoru yeteneği */
  engine: ModelCapKey | null
  /** Kategori için en düşük kademe */
  floor: QualityTier
  output: string
  tools: string[]
  /** Kurulumdan bağımsız olarak bu sürümde karşılığı olmayan yetenek */
  never?: string
  limitation?: string
}

const CODE_TOOLS = ['read_file', 'search_in_files', 'write_file', 'edit_file', 'run_command']
const READ_TOOLS = ['read_file', 'search_in_files', 'list_directory']

export const CATEGORY_REQ: Record<RoutingCategory, CategoryReq> = {
  complex_coding: { caps: ['tool_calling'], strengths: ['coding', 'reasoning'], engine: null, floor: 'strong', output: 'Kod değişiklikleri, testler ve değişiklik raporu', tools: CODE_TOOLS },
  routine_coding: { caps: ['tool_calling'], strengths: ['coding'], engine: null, floor: 'light', output: 'Kod değişiklikleri ve kısa rapor', tools: CODE_TOOLS },
  debugging: { caps: ['tool_calling'], strengths: ['coding', 'reasoning'], engine: null, floor: 'light', output: 'Hata nedeni, düzeltme ve doğrulama', tools: CODE_TOOLS },
  refactoring: { caps: ['tool_calling'], strengths: ['coding'], engine: null, floor: 'light', output: 'Davranışı koruyan kod değişiklikleri', tools: CODE_TOOLS },
  architecture: { caps: ['tool_calling'], strengths: ['architecture', 'reasoning'], engine: null, floor: 'strong', output: 'Mimari rapor (dosya yollarıyla)', tools: READ_TOOLS },
  code_review: { caps: ['tool_calling'], strengths: ['coding', 'reasoning'], engine: null, floor: 'standard', output: 'Önem sırasına göre bulgular (dosya/satır)', tools: [...READ_TOOLS, 'git_diff'] },
  testing: { caps: ['tool_calling'], strengths: ['coding'], engine: null, floor: 'light', output: 'Test sonuçları / yeni testler', tools: ['read_file', 'run_command', 'write_file'] },
  creative_direction: { caps: ['tool_calling'], strengths: ['reasoning'], engine: null, floor: 'standard', output: 'Konsept, yön ve gerekçeler', tools: READ_TOOLS },
  ui_ux: { caps: ['tool_calling'], strengths: ['coding'], engine: null, floor: 'standard', output: 'Arayüz kodu ve tasarım kararları', tools: CODE_TOOLS },
  graphic_design: { caps: ['tool_calling'], strengths: ['reasoning'], engine: 'image_generation', floor: 'light', output: 'Proje içinde görsel dosyaları', tools: ['generate_image'] },
  image_prompt_engineering: { caps: [], strengths: ['reasoning'], engine: null, floor: 'light', output: 'Görsel üretim istemleri', tools: [] },
  motion_design: { caps: ['tool_calling'], strengths: [], engine: null, floor: 'standard', output: 'Hareketli grafik', tools: [], never: 'Kurulu motion design aracı/modeli yok (CSS/JS animasyonu kodlama görevi olarak yapılabilir)' },
  animation: { caps: ['tool_calling'], strengths: ['coding'], engine: null, floor: 'standard', output: 'Kod tabanlı animasyon (CSS/JS/Canvas)', tools: CODE_TOOLS, limitation: 'Animasyon üretim modeli yok: kod tabanlı animasyon (CSS/JS/Canvas) olarak yapılır' },
  web_research: { caps: ['tool_calling'], strengths: ['research'], engine: null, floor: 'standard', output: 'Kaynaklı araştırma raporu', tools: ['browser_navigate'] },
  deep_research: { caps: ['tool_calling'], strengths: ['research', 'reasoning'], engine: null, floor: 'strong', output: 'Kapsamlı araştırma raporu', tools: READ_TOOLS },
  technical_research: { caps: ['tool_calling'], strengths: ['research'], engine: null, floor: 'light', output: 'Dosya yollarıyla desteklenmiş teknik rapor', tools: READ_TOOLS },
  data_analysis: { caps: ['tool_calling'], strengths: ['reasoning'], engine: null, floor: 'standard', output: 'Analiz raporu ve gerekirse betik/çıktı', tools: ['read_file', 'run_command', 'write_file'] },
  document_analysis: { caps: ['tool_calling'], strengths: ['research'], engine: null, floor: 'standard', output: 'Doküman özeti ve bulgular', tools: READ_TOOLS },
  image_generation: { caps: ['tool_calling'], strengths: [], engine: 'image_generation', floor: 'light', output: 'Proje içinde görsel dosyaları', tools: ['generate_image'] },
  image_editing: { caps: ['tool_calling'], strengths: [], engine: 'image_editing', floor: 'light', output: 'Düzenlenmiş görsel', tools: [] },
  video_generation: { caps: ['tool_calling'], strengths: [], engine: 'video_generation', floor: 'light', output: 'Proje içinde anlatımlı MP4 video', tools: ['create_video'], limitation: 'Metinden video modeli yok: anlatımlı video (görsel + Türkçe ses + FFmpeg) üretilir' },
  tts: { caps: ['tool_calling'], strengths: [], engine: 'tts', floor: 'light', output: 'Proje içinde WAV ses dosyası', tools: ['text_to_speech'] },
  asr: { caps: [], strengths: [], engine: 'asr', floor: 'light', output: 'Transkript', tools: [] },
  music_generation: { caps: [], strengths: [], engine: 'music', floor: 'light', output: 'Müzik dosyası', tools: [] },
  sound_effects: { caps: [], strengths: [], engine: null, floor: 'light', output: 'Ses efekti dosyası', tools: [], never: 'Kurulu ses efekti üretim modeli yok' }
}

const ENGINE_HINT: Partial<Record<ModelCapKey, string>> = {
  image_generation: 'Ayarlar → Görsel üretimi (ComfyUI + Z-Image Turbo)',
  video_generation: 'Ayarlar → Video üretimi (FFmpeg + Türkçe ses)',
  tts: 'Ayarlar → Ses (Türkçe TTS)',
  image_editing: 'Kurulu görsel düzenleme iş akışı yok',
  asr: 'Kurulu konuşma tanıma (ASR) modeli yok',
  music: 'Kurulu müzik üretim modeli yok'
}
export const engineHint = (k: ModelCapKey): string => ENGINE_HINT[k] ?? 'Kurulu motor yok'

const rank = (t: QualityTier): number => QUALITY_TIERS.indexOf(t)
export const maxTier = (a: QualityTier, b: QualityTier): QualityTier => (rank(a) >= rank(b) ? a : b)
export const shiftTier = (t: QualityTier, d: number): QualityTier => QUALITY_TIERS[Math.min(QUALITY_TIERS.length - 1, Math.max(0, rank(t) + d))]!

export function matchRoutingCategory(text: string): { category: RoutingCategory | null; signals: string[] } {
  const signals: string[] = []
  for (const [cat, re] of RULES) {
    const m = re.exec(text)
    if (m) {
      signals.push(`"${m[0].trim()}" → ${cat}`)
      return { category: cat, signals }
    }
  }
  return { category: null, signals }
}

export interface AnalyzeInput {
  text: string
  /** Plan görevinin rolü (alt ajan) — kategori ipucu */
  role?: SubagentRole | null
  /** Plan görevinin yeteneği (10.4) */
  capability?: CapabilityId | null
  /** Dış karmaşıklık bilgisi (ör. orchestrator analizi) */
  complexity?: 'simple' | 'moderate' | 'complex'
  historyTokens: number
  /** Kurulumun yetenek durumu (web erişimi vb.) */
  systemCaps?: CapabilityStatus[]
  preferLocal: boolean
  quality: QualityPreference
  latency: LatencyPreference
  budgetUsd: number | null
  /** Ajan araç kullanıyor mu (kapalıysa tool calling zorunlu değil) */
  toolsEnabled: boolean
}

function roleCategory(role: SubagentRole, capability: CapabilityId | null | undefined, text: string, complex: boolean): RoutingCategory {
  if (capability === 'image_generation') return 'image_generation'
  if (capability === 'narrated_video') return 'video_generation'
  if (capability === 'text_to_speech') return 'tts'
  if (capability === 'music_generation') return 'music_generation'
  if (capability === 'audio_generation') return 'sound_effects'
  if (capability === 'motion_design') return 'motion_design'
  if (capability === 'ai_video_model') return 'video_generation'
  const found = matchRoutingCategory(text).category
  switch (role) {
    case 'test':
      return 'testing'
    case 'review':
      return 'code_review'
    case 'research':
      return found && groupOf(found) === 'research' ? found : found === 'architecture' ? 'architecture' : 'technical_research'
    case 'creative':
      return found && (groupOf(found) === 'creative' || groupOf(found) === 'multimodal') ? found : 'creative_direction'
    case 'code':
    default:
      if (found && groupOf(found) === 'software' && found !== 'testing' && found !== 'code_review') return complex && found === 'routine_coding' ? 'complex_coding' : found
      if (found === 'ui_ux' || found === 'animation') return found
      return complex ? 'complex_coding' : 'routine_coding'
  }
}

const TIER_BY_COMPLEXITY: Record<'simple' | 'moderate' | 'complex', QualityTier> = { simple: 'light', moderate: 'standard', complex: 'strong' }

export function analyzeTask(i: AnalyzeInput): RoutingAnalysis {
  const text = i.text.trim()
  const complexity = i.complexity ?? estimateComplexity(text, matchCategories(text))
  const complex = complexity === 'complex'
  const matched = matchRoutingCategory(text)
  let category: RoutingCategory
  const signals = [...matched.signals]
  if (i.role) {
    category = roleCategory(i.role, i.capability, text, complex)
    signals.push(`rol: ${i.role}${i.capability ? `, yetenek: ${i.capability}` : ''}`)
  } else {
    category = matched.category ?? 'technical_research'
    // Çok parçalı büyük yazılım işi: test/hata/arayüz sözcükleri geçse de bütün iş karmaşık kodlamadır
    if (complex && (groupOf(category) === 'software' || category === 'ui_ux') && category !== 'architecture' && category !== 'code_review') category = 'complex_coding'
  }
  signals.push(`karmaşıklık: ${complexity}`)
  const req = CATEGORY_REQ[category]
  const requiredCaps = new Set<ModelCapKey>(req.caps)
  if (!i.toolsEnabled) requiredCaps.delete('tool_calling')
  if (/(ekran görüntüsü|screenshot|görseli (incele|analiz|oku)|resimdeki|görseldeki)/i.test(text)) requiredCaps.add('vision')
  let minTier = maxTier(TIER_BY_COMPLEXITY[complexity], req.floor)
  if (i.quality === 'economy') minTier = shiftTier(minTier, -1)
  if (i.quality === 'max') minTier = shiftTier(minTier, 1)
  const taskTokens = Math.ceil(text.length / 3.5)
  // Sistem istemi + araç tanımları (~6k) + görev büyüklüğüne göre okunacak bağlam
  const extra = complex ? 20_000 : complexity === 'moderate' ? 8_000 : 3_000
  const outTokens = complex ? 6_000 : complexity === 'moderate' ? 3_000 : 1_500
  const limitations: string[] = []
  if (req.limitation) limitations.push(req.limitation)
  const capOf = (id: CapabilityId): CapabilityStatus | undefined => i.systemCaps?.find((c) => c.id === id)
  if (category === 'web_research' && i.systemCaps && !capOf('web_browser')?.available) {
    limitations.push('Web erişimi (tarayıcı) kapalı: araştırma proje dosyaları ve modelin bilgisiyle sınırlı kalır (Ayarlar → Computer Use → tarayıcı)')
  }
  return {
    category,
    group: groupOf(category),
    complexity,
    requiredCaps: [...requiredCaps],
    strengths: req.strengths,
    engineCap: req.engine,
    minTier,
    estimatedInputTokens: i.historyTokens + taskTokens + 6_000 + extra,
    requiredContextTokens: i.historyTokens + taskTokens + 6_000,
    estimatedOutputTokens: outTokens,
    expectedOutput: req.output,
    tools: i.toolsEnabled ? req.tools : [],
    privacy: i.preferLocal ? 'local_only' : 'cloud_allowed',
    latency: i.latency,
    quality: i.quality,
    budgetUsd: i.budgetUsd,
    unsupportedReason: req.never ?? null,
    limitations,
    signals
  }
}
