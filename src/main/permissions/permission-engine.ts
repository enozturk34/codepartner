// Merkezî izin kararı. Her araç çalıştırılmadan önce main process'te çağrılır.
// Aşama 3 politikası ("Sor" modu): proje içi okuma otomatik; yazma, silme, komut çalıştırma onaya tabi;
// korunan işlemler reddedilir. Aşama 4 bu sınıfa Auto/Bypass modlarını ve kalıcı kuralları ekleyecek.
import type { ToolRisk } from '@shared/types'

export type Decision = { decision: 'allow' } | { decision: 'ask'; reason: string } | { decision: 'deny'; reason: string }

export interface DecisionInput {
  tool: string
  risk: ToolRisk
  /** Kullanıcının bu oturumda "hep izin ver" dediği araçlar */
  sessionAllowed: ReadonlySet<string>
}

const KIND_TEXT: Record<ToolRisk['kind'], string> = {
  none: 'işlem',
  read: 'okuma',
  write: 'dosya yazma',
  delete: 'silme',
  exec: 'komut çalıştırma',
  network: 'ağ erişimi',
  desktop: 'masaüstü kontrolü',
  external: 'dış araç'
}

export class PermissionEngine {
  decide({ tool, risk, sessionAllowed }: DecisionInput): Decision {
    if (risk.protectedReason) {
      return { decision: 'deny', reason: `Korunan işlem engellendi: ${risk.protectedReason}. Bu işlemi gerekiyorsa kendiniz yapın.` }
    }
    if (risk.scope === 'system') return { decision: 'deny', reason: 'Sistem kapsamında işlem engellendi.' }
    if (risk.kind === 'none') return { decision: 'allow' }
    if (risk.kind === 'read' && risk.scope === 'project') return { decision: 'allow' }
    if (risk.scope === 'project' && sessionAllowed.has(tool)) return { decision: 'allow' }
    return { decision: 'ask', reason: `${KIND_TEXT[risk.kind]} (${risk.scope === 'project' ? 'proje içi' : 'proje dışı'})` }
  }
}
