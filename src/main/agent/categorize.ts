// Görev kategorisi sınıflandırması (Aşama 9.1 model performansı için). Basit, açıklanabilir anahtar sözcük
// kuralları kullanılır; LLM çağrısı yapılmaz. Kategori belirlenemezse null döner (tahmin uydurulmaz).
import type { AgentRoleId, TaskCategory } from '@shared/types'

const RULES: Array<[TaskCategory, RegExp]> = [
  ['computer', /\b(masaüstü|desktop|pencere|uygulamasında|ui automation|computer use|bilgisayar kontrol)/i],
  ['browser', /\b(tarayıcı|browser|web sayfa|sayfayı aç|siteye|playwright|url)/i],
  ['testing', /\b(test(ler)?(i|ini)?\b|tests?\b|vitest|jest|pytest|unit test|e2e|birim test)/i],
  ['review', /\b(incele(me)?|review|gözden geçir|kod inceleme|denetle)/i],
  ['bugfix', /\b(hata(yı|sı|ları)?|bug|düzelt|fix|çöküyor|crash|exception|çalışmıyor|sorun)/i],
  ['refactor', /\b(refactor|yeniden düzenle|sadeleştir|temizle|yeniden yapılandır|rename)/i],
  ['architecture', /\b(mimari|architecture|tasarla|design|şema|yapı kur|modül yapısı)/i],
  ['docs', /\b(doküman|dokümantasyon|documentation|readme|açıklama yaz|docs?\b|yorum ekle)/i],
  ['research', /\b(araştır|research|nedir|nasıl çalışıyor|açıkla|özetle|bul\b|analiz et|explain)/i],
  ['codegen', /\b(ekle|oluştur|yaz|implement|geliştir|create|add|build|yeni özellik|fonksiyon)/i]
]

export function categorize(task: string, role: AgentRoleId): TaskCategory | null {
  if (role === 'research') return 'research'
  if (role === 'review') return 'review'
  if (role === 'test') return 'testing'
  for (const [cat, re] of RULES) if (re.test(task)) return cat
  return role === 'code' ? 'codegen' : null
}

export const CATEGORY_LABEL: Record<TaskCategory, string> = {
  architecture: 'Software Architecture',
  codegen: 'Code Generation',
  bugfix: 'Bug Fixing',
  refactor: 'Refactoring',
  review: 'Code Review',
  testing: 'Testing',
  research: 'Research',
  docs: 'Documentation',
  browser: 'Browser Automation',
  computer: 'Computer Use'
}
