// Mod ve risk politikası. "Kritik değişiklik" tanımı burada tek yerde tutulur (UI da bu listeyi gösterebilir).
import type { MemoryMode, RiskAssessment, RiskLevel } from './types'

/** Kritik sayılan ve her modda (auto dahil) kullanıcı onayı gerektiren değişiklikler */
export const CRITICAL_CHANGE_RULES: readonly string[] = [
  'Bir kaydın silinmesi',
  'Doğrulanmış bir kaydın metninin, kaynağının veya durumunun değiştirilmesi',
  'Yönetilen bloğun CodePartner dışında (elle/başka araçla) düzenlendiği bir dosyaya yazım',
  'Kullanıcının yönetilen bloğu sildiği, önceden CodePartner tarafından yazılmış bir dosyaya yeniden blok eklenmesi',
  'Talimat benzeri yetki/izin talebi içeren (sanitizasyon bulgusu olan) metnin hafızaya yazılması',
  'Tek seferde 20\'den fazla değişiklik (toplu değişiklik)'
]

/** Orta riskli: auto modunda doğrudan, smart_auto modunda onayla uygulanır */
export const MEDIUM_CHANGE_RULES: readonly string[] = [
  'Varsayım durumundaki bir kaydın güncellenmesi veya geçersiz işaretlenmesi',
  '.codepartner dışındaki mevcut bir kullanıcı belgesine (ör. docs/ARCHITECTURE.md) yazım',
  'HANDOFF/TASKS dışındaki belgelerde yönetilen serbest metnin değiştirilmesi',
  'Gizli veri maskelenerek yazılan içerik'
]

const ORDER: Record<RiskLevel, number> = { low: 0, medium: 1, critical: 2 }

export class RiskBuilder {
  private level: RiskLevel = 'low'
  private readonly reasons = new Set<string>()

  raise(level: RiskLevel, reason: string): void {
    if (ORDER[level] > ORDER[this.level]) this.level = level
    if (level !== 'low') this.reasons.add(reason)
  }

  result(): RiskAssessment {
    return { level: this.level, reasons: [...this.reasons] }
  }
}

export type Decision = 'apply' | 'queue' | 'block'

export function decide(mode: MemoryMode, level: RiskLevel): Decision {
  switch (mode) {
    case 'read_only':
      return 'block'
    case 'manual':
      return 'queue'
    case 'auto':
      return level === 'critical' ? 'queue' : 'apply'
    case 'smart_auto':
    default:
      return level === 'low' ? 'apply' : 'queue'
  }
}

export function maxRisk(a: RiskLevel, b: RiskLevel): RiskLevel {
  return ORDER[a] >= ORDER[b] ? a : b
}
