// Proje Hafızası paneli (T4) — renderer ile main arasındaki görünüm tipleri.
// Çekirdek tipler (src/main/projectMemory/types.ts) ile yapısal olarak uyumludur; köprü
// (src/main/ipc/project-memory-panel.ts) eşlemeyi derleme anında denetler. Renderer çekirdeği içe aktarmaz.
import type { ProjectMemoryMode } from './types'

export type PMKind = 'MEMORY' | 'ARCHITECTURE' | 'DECISIONS' | 'TASKS' | 'KNOWN_ISSUES' | 'LESSONS_LEARNED' | 'HANDOFF'
export const PM_KINDS: readonly PMKind[] = ['MEMORY', 'ARCHITECTURE', 'DECISIONS', 'TASKS', 'KNOWN_ISSUES', 'LESSONS_LEARNED', 'HANDOFF']

export type PMEntryStatus = 'verified' | 'assumption' | 'deprecated'
export type PMRiskLevel = 'low' | 'medium' | 'critical'
export type PMDecision = 'apply' | 'queue' | 'block'
export type PMExternalChange = 'none' | 'outside-block' | 'block' | 'deleted'

export interface PMEntry {
  id: string
  text: string
  status: PMEntryStatus
  source: string
  date: string
  topic?: string
}

export type PMChange =
  | { type: 'add'; kind: PMKind; entry: { text: string; status?: PMEntryStatus; source: string; topic?: string; date?: string } }
  | { type: 'update'; kind: PMKind; id: string; patch: { text?: string; status?: PMEntryStatus; source?: string; topic?: string } }
  | { type: 'remove'; kind: PMKind; id: string }
  | { type: 'replaceBlock'; kind: PMKind; content: string; source: string }

export interface PMRisk {
  level: PMRiskLevel
  reasons: string[]
}

export interface PMFileDiff {
  path: string
  before: string | null
  after: string | null
}

/** Talimat kaynağı rolü: app (CODEPARTNER.md), shared (AGENTS.md), compat (CLAUDE.md, .cursorrules…), context (README, docs) */
export type PMInstructionRole = 'app' | 'shared' | 'compat' | 'context'

export interface PMInstruction {
  path: string
  role: PMInstructionRole
  priority: number
  size: number
  mtimeMs: number
  truncated: boolean
  aliasOf: string | null
  /** Etkisizleştirilen şüpheli satırlar (gizli yorum hariç) */
  injections: Array<{ type: string; line: number; excerpt: string }>
  secretsRedacted: number
}

export interface PMDocument {
  kind: PMKind
  path: string
  exists: boolean
  /** .codepartner dışındaki mevcut kullanıcı belgesine eşlenmiş */
  mapped: boolean
  managed: boolean
  malformed: boolean
  freeText: string
  entries: PMEntry[]
  externalChange: PMExternalChange
}

export interface PMProposal {
  id: string
  createdAt: string
  status: 'pending' | 'applied' | 'rejected' | 'conflict'
  changes: PMChange[]
  reason: string
  actor: string
  risk: PMRisk
  preview: PMFileDiff[]
  mergeSuggestion: PMFileDiff[] | null
  warnings: string[]
  errors: string[]
}

/** memory: çekirdek değişiklik geçmişi (ajan/onaylı öneriler/panel kayıt düzenlemeleri); editor: paneldeki ham dosya düzenlemesi */
export type PMHistoryOrigin = 'memory' | 'editor'

export interface PMHistoryItem {
  id: string
  origin: PMHistoryOrigin
  at: string
  reason: string
  actor: string
  paths: string[]
  undoOf: string | null
  undoneBy: string | null
}

export interface PMHistoryDetail extends PMHistoryItem {
  files: PMFileDiff[]
}

export interface PMConflict {
  type: string
  topic: string
  message: string
  sides: Array<{ value: string; source: string; text: string; id?: string }>
  winner: { value: string; source: string } | null
}

export interface PMStale {
  reason: string
  source: string
  text: string
  detail: string
  id?: string
  kind?: PMKind
}

export interface PMExternal {
  path: string
  change: Exclude<PMExternalChange, 'none'>
}

export interface PMOverview {
  /** Ayarlarda proje hafızası kapalıysa false (diğer alanlar boş) */
  enabled: boolean
  mode: ProjectMemoryMode
  root: string
  instructions: PMInstruction[]
  instructionWarnings: string[]
  duplicates: number
  documents: PMDocument[]
  proposals: PMProposal[]
  history: PMHistoryItem[]
  conflicts: PMConflict[]
  stale: PMStale[]
  external: PMExternal[]
  /** Çekirdeğin kritik/orta risk tanımları (UI'da açıklama olarak) */
  rules: { critical: string[]; medium: string[] }
}

export interface PMFileContent {
  path: string
  content: string
  hash: string | null
  exists: boolean
  /** instruction: talimat/bağlam dosyası; memory: hafıza belgesi */
  role: 'instruction' | 'memory'
  memoryKind: PMKind | null
}

export interface PMFilePreview {
  path: string
  risk: PMRisk
  before: string | null
  after: string
  noop: boolean
}

export interface PMChangesPreview {
  risk: PMRisk
  decision: PMDecision
  files: PMFileDiff[]
  warnings: string[]
  errors: string[]
}

export interface PMActionResult {
  status: 'applied' | 'noop' | 'queued' | 'blocked' | 'conflict'
  risk: PMRisk
  changeId: string | null
  proposalId: string | null
  warnings: string[]
  errors: string[]
}

/** Kritik değişiklik onaysız gönderildiğinde main bu kodla reddeder; UI onay diyaloğu gösterir */
export const PM_CONFIRM_REQUIRED = 'PM_CONFIRM_REQUIRED'
/** Salt okunur mod veya kapalı hafıza */
export const PM_READ_ONLY = 'PM_READ_ONLY'
/** Dosya, düzenleme başladıktan sonra değişti */
export const PM_STALE_BASE = 'PM_STALE_BASE'
/** Geri alma/onay çakışması (force ile tekrar denenebilir) */
export const PM_CONFLICT = 'PM_CONFLICT'
