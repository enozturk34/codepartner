// Model kataloğu için "hangi iş için uygun" sınıflandırması.
// OpenRouter API'si görev kategorisi vermez; bu yüzden ad/açıklama/yetenek/bağlam sinyallerinden sezgisel olarak türetilir.
// Sonuç bir ÖNERİDİR (kesin ölçüm değil); kullanıcıya filtre ve ipucu olarak gösterilir.
import type { ModelInfo } from './types'

export type UseCase = 'coding' | 'math' | 'architecture' | 'agent' | 'vision' | 'longContext' | 'fast' | 'creative'

export interface UseCaseInfo {
  id: UseCase
  label: string
  /** Kullanıcıya "ne zaman bu modeli seçmeli" ipucu */
  hint: string
}

export const USE_CASES: UseCaseInfo[] = [
  { id: 'coding', label: 'Yazılım', hint: 'Kod yazma, hata ayıklama, refactor. Kod odaklı veya kodlamada güçlü bilinen modeller.' },
  { id: 'math', label: 'Matematik / Mantık', hint: 'Adım adım akıl yürütme gerektiren matematik, mantık ve analiz işleri. Düşünme (reasoning) destekli modeller.' },
  { id: 'architecture', label: 'Mimari / Planlama', hint: 'Büyük projelerde tasarım, planlama ve karmaşık kararlar. Güçlü akıl yürütme + geniş bağlam + araç desteği.' },
  { id: 'agent', label: 'Ajan / Araç', hint: 'Dosya okuma, komut çalıştırma gibi araçları güvenilir kullanan, çok adımlı görevler.' },
  { id: 'vision', label: 'Görsel', hint: 'Ekran görüntüsü, diyagram ve resim anlama.' },
  { id: 'longContext', label: 'Uzun belge', hint: 'Çok büyük kod tabanı veya doküman okumak için 500 bin+ token bağlam.' },
  { id: 'fast', label: 'Hızlı / Ekonomik', hint: 'Küçük ve hızlı; basit işler, özetleme, ucuz yardımcı görevler için.' },
  { id: 'creative', label: 'Yaratıcı yazı', hint: 'Hikâye, rol yapma ve serbest sohbet ağırlıklı modeller.' }
]

export const USE_CASE_LABEL: Record<UseCase, string> = Object.fromEntries(USE_CASES.map((u) => [u.id, u.label])) as Record<UseCase, string>

/** Kodlamada güçlü bilinen model aileleri (kimlik/ad üzerinden) */
const CODING_FAMILIES =
  /code|coder|codex|codestral|devstral|starcoder|swe-|claude-(?:3[.-]?[57]-)?(?:sonnet|opus)|claude-(?:sonnet|opus)|gpt-5|gpt-4\.1|\bo[134](?![\w.])|gemini-(?:2\.5|3)-pro|kimi-k2|glm-4\.[5-9]|glm-5|minimax-m2|deepseek-(?:v3|chat|r1)|qwen3-(?:max|235b|next)|grok-(?:code|4)|mistral-medium|hermes-4/
const CODING_DESC = /\b(coding|programming|software engineering|code generation|swe-bench|developer|repository|debugging)\b/
const MATH_NAME = /math|reason|thinking|think\b|\br1\b|-r1|qwq|\bo[134](?![\w.])|stem|logic|prover|magistral|deepseek-reasoner|gpt-oss|phi-4-reasoning/
const MATH_DESC = /\b(math|mathemat|reasoning|logic|stem|scientific|olympiad|chain[- ]of[- ]thought)/
const FLAGSHIP = /opus|sonnet|gpt-5(?!-(?:mini|nano|chat))|gpt-4\.1(?!-(?:mini|nano))|o3(?!-mini)|o1(?!-mini)|gemini-(?:2\.5|3)-pro|grok-4(?!-fast)|deepseek-(?:r1|v3)|kimi-k2|glm-4\.[5-9]|glm-5|qwen3-(?:max|235b|next)|minimax-m2|405b|large|ultra|command-a|mistral-medium/
const ARCH_DESC = /\b(architecture|planning|complex|long[- ]horizon|agentic|multi-step|enterprise)\b/
const SMALL_NAME = /flash(?!-thinking)|mini|nano|lite|haiku|small|tiny|instant|turbo|fast|\b(?:[1-9]|1[0-4])b\b|-(?:[1-9]|1[0-4])b(?:-|:|$)|\d+b-a[0-9.]+b/
const CREATIVE = /roleplay|role-play|creative|story|storytell|fiction|euryale|mythomax|rp\b|writing|noromaid|magnum|lumimaid|sao10k/

/**
 * Modelin uygun olduğu kullanım alanları, en belirgin olandan başlayarak. Hiçbiri eşleşmezse boş liste (genel amaçlı).
 */
export function classifyModel(m: ModelInfo): UseCase[] {
  const key = `${m.id} ${m.displayName}`.toLowerCase()
  const desc = (m.description ?? '').toLowerCase()
  const caps = m.capabilities
  const ctx = caps.contextLength ?? 0
  const reasoning = caps.reasoning === 'yes'
  const tools = caps.tools === 'yes'
  const small = SMALL_NAME.test(key)
  const flagship = FLAGSHIP.test(key) && !small

  const out: UseCase[] = []
  const coding = CODING_FAMILIES.test(key) || CODING_DESC.test(desc)
  if (coding && !(small && !/code|coder|codex|codestral|devstral/.test(key))) out.push('coding')
  if (MATH_NAME.test(key) || MATH_DESC.test(desc) || (reasoning && !small)) out.push('math')
  if ((reasoning || flagship) && tools && ctx >= 128_000 && (flagship || ARCH_DESC.test(desc)) && !small) out.push('architecture')
  if (tools && (flagship || coding || reasoning || /\bagent/.test(desc)) && !small) out.push('agent')
  if (caps.vision === 'yes') out.push('vision')
  if (ctx >= 500_000) out.push('longContext')
  if (small || (m.pricing && !m.free && m.pricing.prompt + m.pricing.completion > 0 && m.pricing.prompt < 0.2e-6 && m.pricing.completion < 0.6e-6)) out.push('fast')
  if (CREATIVE.test(key) || /\b(roleplay|role-play|storytelling|creative writing)\b/.test(desc)) out.push('creative')
  return out
}
