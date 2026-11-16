// Sezgisel görev sınıflandırıcı (Aşama 10.4). LLM çağrısı yapmaz; açıklanabilir anahtar sözcük kuralları kullanır.
// Amaç: basit işlerde planlama çağrısı bile yapmadan merkezi modelin işi doğrudan yapmasını sağlamak ve
// modelin planı geçersiz olduğunda kontrollü bir yedek analiz sunmak.
import type { CapabilityId, CapabilityStatus, Complexity, OrchestratorCategory, TaskAnalysis } from '@shared/orchestrator-types'
import { CATEGORY_CAPABILITIES, toolsOf } from './capabilities'

// Sıra önemlidir: daha özgül kategoriler önce
const RULES: Array<[OrchestratorCategory, RegExp]> = [
  ['music_generation', /(müzik|müziğ|muzik|muzig|şarkı|sarki|beste|melodi|\bmusic\b|\bsong\b|jingle)/i],
  ['audio_generation', /(ses efekti|efekt sesi|sound effect|\bsfx\b|ambiyans|ortam sesi|audio generation)/i],
  ['motion_design', /(motion design|motion graphic|hareketli grafik|kinetik tipografi|lottie)/i],
  // Aşama 10.8: yaratıcı görevler (video/görsel kurallarından ÖNCE; daha özgül)
  ['creative_analysis', /(kompozisyon(?:unu|u)? (?:analiz|incele|değerlendir)|kompozisyon analizi|(?:görsel(?:i|in)?|tasarım(?:ı|ın)?|afiş(?:i)?|kreatif(?:i)?) (?:analiz et|incele|değerlendir|eleştir)|creative review|composition analysis)/i],
  ['image_editing', /(görsel(?:i|deki)? düzenle|fotoğraf(?:ı|taki)? düzenle|resm(?:i|i) düzenle|arka ?plan(?:ını|ı)? (?:kaldır|değiştir|sil|temizle)|rötuş|inpaint|img2img|image editing|edit (?:the |this )?(?:image|photo))/i],
  ['style_transfer', /(stil(?:ini)? (?:dönüştür|aktar)|stiline çevir|tarzına (?:çevir|dönüştür)|stilinde yeniden çiz|style transfer)/i],
  ['brand_design', /(marka kimliğ|kurumsal kimli|marka renkler|marka(?:mız)?a uygun|brand identity|brand guideline)/i],
  ['ad_creative', /(reklam kreatif|reklam görsel|reklam banner|kampanya görsel|ad creative|ad banner)/i],
  ['social_visual', /(sosyal medya (?:görsel|gönderi|postu|paylaşım)|instagram (?:gönderi|post|görsel|story)|linkedin görsel|story görsel|post görseli|paylaşım görseli)/i],
  ['text_to_speech', /(seslendir|sesli oku|sese çevir|konuşmaya çevir|text[- ]to[- ]speech|\btts\b|dış ses|anlatım sesi)/i],
  ['video_generation', /(video|tanıtım filmi|klip|\breels?\b|\bshorts\b)/i],
  ['image_generation', /(görsel üret|görsel oluştur|resim üret|resim oluştur|resim çiz|illüstrasyon|logo|ikon(?:lar)? (?:çiz|üret|oluştur)|generate (?:an )?image|banner görsel)/i],
  ['graphic_design', /(grafik tasarım|afiş|poster|broşür|kartvizit|graphic design|kapak görseli)/i],
  ['computer_use', /(masaüstü|desktop|pencere(?:yi|sinde)?|tarayıcı(?:da|yı)?|browser|web sayfasını aç|siteye gir|computer use)/i],
  ['data_analysis', /(veri analizi|csv|excel|istatistik|data analysis|grafiğe dök|veri setini|dataset|analiz et.*veri)/i],
  ['debugging', /(hata(?:yı|sı|ları)?|\bbug\b|düzelt|\bfix\b|çöküyor|crash|exception|çalışmıyor|stack trace|debug)/i],
  ['refactoring', /(refactor|yeniden düzenle|sadeleştir|yeniden yapılandır|kod tekrarını|rename)/i],
  ['architecture', /(mimari|architecture|sistem tasarımı|modül yapısı|veritabanı şeması|şema tasarla)/i],
  ['ui_ux', /(arayüz|\bui\b|\bux\b|kullanıcı deneyimi|tasarımını|ekran tasarımı|responsive|animasyon|landing page|açılış sayfası)/i],
  // Doküman sözcüğü tek başına yetmez ("README'yi oku" araştırmadır): yazma/güncelleme fiili gerekir
  ['documentation', /((doküman|dokümantasyon|documentation|readme|kılavuz|changelog)[\s\S]{0,60}(yaz|oluştur|güncelle|ekle|hazırla|write|update)|açıklama yaz|jsdoc|yorum ekle)/i],
  ['research', /(araştır|research|nedir|nasıl çalışıyor|açıkla|özetle|incele|karşılaştır|explain|\bnerede\b|hangi dosya)/i],
  ['routine_coding', /(ekle|oluştur|yaz|implement|geliştir|create|add|fonksiyon|metot|değiştir|güncelle)/i]
]

const MULTI_DELIVERABLE = /(\bve\b.*\bve\b|ayrıca|bunun yanında|sonra da|ardından|uçtan uca|end[- ]to[- ]end|baştan sona|tam (?:bir|kapsamlı)|eksiksiz)/i
const BIG_SCOPE = /(uygulama(?:sı)?|web sitesi|\bsite(?:si)?\b|platform|sistem(?:i)?|proje(?:si)? (?:oluştur|kur|geliştir)|full[- ]stack|e-ticaret|dashboard|panel(?:i)? (?:oluştur|geliştir))/i

export interface ClassifyInput {
  task: string
  /** Oturum geçmişinin tahmini token sayısı */
  historyTokens: number
  capabilities: CapabilityStatus[]
  /** Kullanıcı yalnızca yerel model tercih ediyorsa (yönlendirici gizlilik tercihi) */
  preferLocal: boolean
  /** Merkezi model yerel mi */
  centralLocal: boolean
}

/** Metindeki tüm eşleşen kategoriler (sırayla); hiçbiri yoksa research */
export function matchCategories(task: string): OrchestratorCategory[] {
  const out: OrchestratorCategory[] = []
  for (const [cat, re] of RULES) if (re.test(task)) out.push(cat)
  return out
}

export function estimateComplexity(task: string, cats: OrchestratorCategory[]): Complexity {
  const len = task.trim().length
  const listItems = (task.match(/^\s*(?:[-*•]|\d+[.)])\s+/gm) ?? []).length
  const media = cats.filter((c) =>
    ['image_generation', 'video_generation', 'text_to_speech', 'graphic_design', 'motion_design', 'music_generation', 'audio_generation', 'image_editing', 'style_transfer', 'ad_creative', 'social_visual', 'brand_design', 'creative_analysis'].includes(c)
  ).length
  const engineering = cats.filter((c) => ['routine_coding', 'debugging', 'refactoring', 'architecture', 'ui_ux', 'documentation', 'data_analysis'].includes(c)).length
  let score = 0
  if (len > 600) score += 2
  else if (len > 250) score += 1
  if (listItems >= 3) score += 2
  if (MULTI_DELIVERABLE.test(task)) score += 1
  if (BIG_SCOPE.test(task)) score += 2
  if (media && engineering) score += 2
  if (media >= 2) score += 1
  if (cats.length >= 4) score += 1
  return score >= 4 ? 'complex' : score >= 2 ? 'moderate' : 'simple'
}

export function heuristicAnalysis(i: ClassifyInput): TaskAnalysis {
  const cats = matchCategories(i.task)
  const complexity = estimateComplexity(i.task, cats)
  let taskType: OrchestratorCategory = cats[0] ?? 'research'
  if (complexity === 'complex' && cats.some((c) => ['routine_coding', 'ui_ux', 'architecture', 'debugging'].includes(c))) taskType = 'complex_engineering'
  const required = new Set<CapabilityId>()
  for (const c of cats.length ? cats : (['research'] as OrchestratorCategory[])) for (const cap of CATEGORY_CAPABILITIES[c]) required.add(cap)
  if (taskType === 'complex_engineering') for (const cap of CATEGORY_CAPABILITIES.complex_engineering) required.add(cap)
  const requiredCapabilities = [...required]
  const byId = new Map(i.capabilities.map((c) => [c.id, c]))
  const unsupported = requiredCapabilities.filter((c) => !byId.get(c)?.available)
  const taskTokens = Math.ceil(i.task.length / 3.5)
  const extra = complexity === 'complex' ? 12_000 : complexity === 'moderate' ? 6_000 : 3_000
  return {
    taskType,
    complexity,
    requiredCapabilities,
    requiredTools: toolsOf(requiredCapabilities),
    estimatedContextTokens: i.historyTokens + taskTokens + extra,
    estimatedCostUsd: null,
    privacy: i.preferLocal ? 'local_only' : 'cloud_allowed',
    expectedOutput: expectedOutputFor(taskType),
    unsupported,
    source: 'heuristic'
  }
}

function expectedOutputFor(c: OrchestratorCategory): string {
  switch (c) {
    case 'research':
    case 'architecture':
      return 'Dosya yollarıyla desteklenmiş yazılı rapor'
    case 'documentation':
      return 'Güncellenmiş/oluşturulmuş doküman dosyaları'
    case 'image_generation':
    case 'graphic_design':
    case 'ad_creative':
    case 'social_visual':
    case 'brand_design':
    case 'image_editing':
    case 'style_transfer':
      return 'Proje içinde üretilmiş görsel dosyaları'
    case 'motion_design':
      return 'Proje içinde koddan oluşturulmuş kareler veya MP4'
    case 'creative_analysis':
      return 'Görselin kompozisyon değerlendirmesi ve düzeltme önerileri'
    case 'text_to_speech':
      return 'Proje içinde WAV ses dosyası'
    case 'video_generation':
      return 'Proje içinde anlatımlı MP4 video'
    case 'data_analysis':
      return 'Analiz raporu ve gerekirse betik/çıktı dosyaları'
    case 'computer_use':
      return 'Uygulama/tarayıcıda yapılan işlemlerin raporu'
    default:
      return 'Kod değişiklikleri ve kısa değişiklik raporu'
  }
}

/** Basit iş: merkezi model doğrudan yapar (planlama çağrısı yapılmaz) */
export function isClearlySimple(a: TaskAnalysis): boolean {
  return a.complexity === 'simple' && a.unsupported.length === 0
}
