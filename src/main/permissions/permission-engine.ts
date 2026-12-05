// Merkezî izin kararı. Her araç çalıştırılmadan önce main process'te çağrılır; arayüzdeki
// hiçbir ayar veya model/araç çıktısı bu kontrolü atlayamaz.
//
// Karar sırası:
//   1. Sabit korunan işlemler           → her modda REDDET
//   2. Sistem kapsamı / yasaklı dizinler → REDDET
//   3. Açık kurallar (deny > ask > allow; oturum, proje ve genel kurallar birlikte)
//   4. Mod matrisi (SECURITY_MODEL.md §3)
import path from 'node:path'
import type { PermissionMode, PermissionRule, ToolRisk } from '@shared/types'
import { inDeniedDir, isWithin } from '../security/paths'
import { protectedProjectPath } from '../projectMemory/discovery'

export type Decision = { decision: 'allow'; via?: string } | { decision: 'ask'; reason: string } | { decision: 'deny'; reason: string }

export interface DecisionInput {
  tool: string
  risk: ToolRisk
  mode: PermissionMode
  rules: readonly PermissionRule[]
  projectRoot: string
  allowedDirs?: readonly string[]
  deniedDirs?: readonly string[]
  /** Proje içinde yasaklı yollar (glob, köke göre) */
  deniedPaths?: readonly string[]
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

export const MODE_LABEL: Record<PermissionMode, string> = { ask: 'Onay iste', auto: 'Otomatik', bypass: 'İzinleri atla' }

// Denetim run-1: PowerShell gruplama/alt ifade ( ) @( ) { }, yönlendirme < >, $ ve CR de ek kod çalıştırabilir → izin kuralı uygulanmaz
const CHAIN = /[;&|`\n\r<>(){}$]/

function commandSegments(cmd: string): string[] {
  return cmd
    .split(/[;&|\n]+/)
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean)
}

function prefixMatch(cmd: string, pattern: string): boolean {
  const c = cmd.trim().toLowerCase()
  const p = pattern.trim().toLowerCase()
  return c === p || c.startsWith(p + ' ')
}

function toRel(root: string, abs: string): string {
  return isWithin(root, abs) ? path.relative(root, abs).split(path.sep).join('/') : abs.split(path.sep).join('/')
}

/**
 * Kural eşleşmesi. Komut araçlarında `pattern` komut önekidir; izin (allow) kuralı zincirlenmiş
 * komutlara (`a; b`, `a | b`) uygulanmaz, ret (deny) kuralı ise herhangi bir parçada eşleşir.
 * Dosya araçlarında `pattern` köke göre glob'dur; allow için tüm yollar, deny için herhangi biri eşleşmelidir.
 */
export function ruleMatches(rule: PermissionRule, tool: string, risk: ToolRisk, root: string): boolean {
  if (rule.tool !== '*' && rule.tool !== tool) return false
  if (!rule.pattern) return true
  if (risk.command !== undefined) {
    if (rule.effect === 'allow') return !CHAIN.test(risk.command) && prefixMatch(risk.command, rule.pattern)
    return commandSegments(risk.command).some((seg) => prefixMatch(seg, rule.pattern!))
  }
  const rels = (risk.paths ?? []).map((p) => toRel(root, p))
  if (!rels.length) return false
  const m = (r: string): boolean => path.matchesGlob(r, rule.pattern!) || r === rule.pattern
  return rule.effect === 'allow' ? rels.every(m) : rels.some(m)
}

export class PermissionEngine {
  decide(i: DecisionInput): Decision {
    const { risk, tool, mode } = i
    // 1) Sabit korunan işlemler
    if (risk.protectedReason) {
      return { decision: 'deny', reason: `Korunan işlem engellendi: ${risk.protectedReason}. Bu işlem hiçbir izin modunda ajan tarafından yapılamaz; gerekiyorsa kendiniz yapın.` }
    }
    // 2) Sistem kapsamı ve yasaklı dizinler
    if (risk.scope === 'system') return { decision: 'deny', reason: 'Sistem kapsamında işlem engellendi.' }
    for (const p of risk.paths ?? []) {
      const why = deniedReason(p, i.projectRoot, i.deniedDirs ?? [], i.deniedPaths ?? [])
      if (why) return { decision: 'deny', reason: why }
    }
    // 2b) Proje hafızası yerel durumu (.codepartner/.state): geçmiş/öneri/hash kayıtları ajan araçlarıyla değiştirilemez
    const guarded = protectedKinds(risk, i.projectRoot)
    if (guarded.has('state')) {
      return { decision: 'deny', reason: 'CodePartner proje hafızası yerel durumu (.codepartner/.state) ajan araçlarıyla değiştirilemez.' }
    }
    // 3) Açık kurallar
    const matched = i.rules.filter((r) => ruleMatches(r, tool, risk, i.projectRoot))
    const deny = matched.find((r) => r.effect === 'deny')
    if (deny) return { decision: 'deny', reason: `İzin kuralı tarafından reddedildi (${deny.scope}: ${deny.tool}${deny.pattern ? ` "${deny.pattern}"` : ''})` }
    if (risk.kind !== 'none' && matched.some((r) => r.effect === 'ask')) return { decision: 'ask', reason: 'İzin kuralı onay istiyor' }
    const allow = matched.find((r) => r.effect === 'allow')
    if (allow) return { decision: 'allow', via: `kural (${allow.scope})` }

    // 3b) Kullanıcının talimat dosyaları ve yönetilen hafıza belgeleri: açık bir izin kuralı yoksa HER modda (İzinleri
    // atla dahil) onay istenir — ajan kullanıcının kurallarını ve hafıza risk politikasını izinsiz atlayamaz.
    if (guarded.has('instruction')) return { decision: 'ask', reason: 'kullanıcı talimat dosyası (AGENTS.md, CODEPARTNER.md, CLAUDE.md…) değiştirilecek' }
    if (guarded.has('memory')) return { decision: 'ask', reason: 'proje hafızası belgesi (.codepartner/) doğrudan değiştirilecek' }

    // 4) Bulut modele kişisel veri (ekran görüntüsü) gönderimi: kural yoksa her modda onay
    if (risk.cloudData) {
      return { decision: 'ask', reason: 'ekran görüntüsü bulut modele gönderilecek (kişisel bilgi içerebilir)' }
    }

    // 5) Mod matrisi
    if (risk.kind === 'none') return { decision: 'allow' }
    const where = risk.scope === 'project' ? 'proje içi' : 'proje dışı'
    const ask = (extra = ''): Decision => ({ decision: 'ask', reason: `${KIND_TEXT[risk.kind]} (${where})${extra}` })

    // Bilgisayar kontrolü ve dış araçlar (MCP): okuma Otomatik'te onaysız (yalnızca kendi araçlarımız readOnly bildirir;
    // MCP sunucusunun "salt okunur" iddiası dikkate alınmaz), eylemler/gezinme/dış araçlar yalnızca Bypass'ta onaysız
    if (risk.kind === 'desktop' || risk.kind === 'network' || risk.kind === 'external') {
      const label =
        risk.kind === 'external' ? 'dış araç (MCP)' : risk.kind === 'network' ? 'web sayfası açma' : risk.readOnly ? 'ekranı/uygulamayı okuma' : 'bilgisayar kontrolü'
      const reason = `${label}${risk.target ? ` — ${risk.target}` : ''}`
      if (mode === 'bypass') return { decision: 'allow' }
      if (mode === 'auto' && risk.readOnly) return { decision: 'allow' }
      return { decision: 'ask', reason }
    }

    if (risk.scope === 'outside') {
      // İzinli dış dizinlerde okuma otomatik; yazma/silme/komut her modda onaylı
      if (risk.kind === 'read') return { decision: 'allow' }
      return ask()
    }
    switch (risk.kind) {
      case 'read':
        return { decision: 'allow' }
      case 'write':
        return mode === 'ask' ? ask() : { decision: 'allow' }
      case 'delete':
        return mode === 'bypass' ? { decision: 'allow' } : ask(mode === 'auto' ? ' — Otomatik modda silme işlemleri onay ister' : '')
      case 'exec':
        if (mode === 'bypass') return { decision: 'allow' }
        if (mode === 'auto' && risk.safe) return { decision: 'allow' }
        return ask(mode === 'auto' ? ' — güvenli geliştirme komutları listesinde değil' : '')
      default:
        // ağ, masaüstü, dış araçlar (Aşama 6–7): Bypass dışında onaylı
        return mode === 'bypass' ? { decision: 'allow' } : ask()
    }
  }
}

/** Yazma/silme işleminin dokunduğu korunan proje yolu türleri (okuma ve komutlar hariç) */
function protectedKinds(risk: ToolRisk, root: string): Set<'state' | 'instruction' | 'memory'> {
  const out = new Set<'state' | 'instruction' | 'memory'>()
  if (risk.kind !== 'write' && risk.kind !== 'delete') return out
  for (const p of risk.paths ?? []) {
    if (!isWithin(root, p)) continue
    const k = protectedProjectPath(toRel(root, p))
    if (k) out.add(k)
  }
  return out
}

/**
 * Yol yasaklı mı (genel yasaklı dizinler + proje yasaklı yolları). Permission Engine ve yol bildirmeyen okuyucular
 * (dizin yürüyen araçlar, otomatik dosya seçimi, git diff süzgeci) aynı kuralı kullanır (denetim run-1).
 */
export function deniedReason(abs: string, projectRoot: string, deniedDirs: readonly string[], deniedPaths: readonly string[]): string | null {
  const d = inDeniedDir(abs, deniedDirs)
  if (d) return `Yasaklı dizin: ${d}`
  if (!isWithin(projectRoot, abs)) return null
  const rel = toRel(projectRoot, abs)
  const g = deniedPaths.find((pat) => {
    const dir = pat.replace(/\/?\*\*$/, '')
    // 'secrets/**' → 'secrets' klasörünün kendisi de (listeleme dahil) yasaklı
    return path.matchesGlob(rel, pat) || rel === pat || rel === dir || rel.startsWith(dir + '/')
  })
  return g ? `Proje ayarlarında yasaklı yol: ${g}` : null
}
