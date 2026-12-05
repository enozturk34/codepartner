// Proje hafızası — ortak tipler. Bu modül Electron'a ve model çağrılarına bağımlı değildir;
// main süreç, testler ve araçlar tarafından doğrudan kullanılabilir.

export const MEMORY_KINDS = ['MEMORY', 'ARCHITECTURE', 'DECISIONS', 'TASKS', 'KNOWN_ISSUES', 'LESSONS_LEARNED', 'HANDOFF'] as const
export type MemoryKind = (typeof MEMORY_KINDS)[number]

export const MEMORY_MODES = ['auto', 'smart_auto', 'manual', 'read_only'] as const
/**
 * - auto: düşük ve orta riskli değişiklikler doğrudan yazılır; kritik olanlar onay kuyruğuna girer.
 * - smart_auto (varsayılan): yalnızca düşük riskli değişiklikler doğrudan yazılır.
 * - manual: her değişiklik onay kuyruğuna girer.
 * - read_only: hiçbir şey diske yazılmaz (öneri kuyruğu dahil).
 */
export type MemoryMode = (typeof MEMORY_MODES)[number]
export const DEFAULT_MEMORY_MODE: MemoryMode = 'smart_auto'

/** verified: doğrulanmış bilgi; assumption: varsayım; deprecated: geçersiz/eskimiş (silinmeden işaretlenir) */
export type EntryStatus = 'verified' | 'assumption' | 'deprecated'

export interface MemoryEntry {
  /** Deterministik kimlik (tür + ilk metinden türetilir, güncellemede değişmez) */
  id: string
  text: string
  status: EntryStatus
  /** Bilginin kaynağı: dosya yolu, görev kimliği, "kullanıcı" vb. */
  source: string
  /** YYYY-MM-DD */
  date: string
  /** Çelişki tespiti için isteğe bağlı konu anahtarı (ör. "paket-yöneticisi") */
  topic?: string
}

export interface NewEntry {
  text: string
  status?: EntryStatus
  source: string
  topic?: string
  date?: string
}

export type EntryPatch = Partial<Pick<MemoryEntry, 'text' | 'status' | 'source' | 'topic'>>

export type MemoryChange =
  | { type: 'add'; kind: MemoryKind; entry: NewEntry }
  | { type: 'update'; kind: MemoryKind; id: string; patch: EntryPatch }
  | { type: 'remove'; kind: MemoryKind; id: string }
  /** Yönetilen bloğun serbest metnini değiştirir (HANDOFF/TASKS özetleri için); kayıtlara dokunmaz */
  | { type: 'replaceBlock'; kind: MemoryKind; content: string; source: string }

export type RiskLevel = 'low' | 'medium' | 'critical'

export interface RiskAssessment {
  level: RiskLevel
  reasons: string[]
}

export interface ChangeMeta {
  /** İnsan okunur gerekçe (geçmişte ve öneri kuyruğunda görünür) */
  reason?: string
  /** Değişikliği yapan: "agent", "user", görev kimliği… */
  actor?: string
}

/** Dosyanın son bilinen durumundan sonra dışarıdan değişip değişmediği */
export type ExternalChange = 'none' | 'outside-block' | 'block' | 'deleted'

export interface FilePlan {
  kind: MemoryKind
  /** Proje köküne göre, "/" ayraçlı yol */
  path: string
  /** Dosya .codepartner dışında, kullanıcıya ait mevcut bir belgeye eşlenmiş mi */
  mapped: boolean
  before: string | null
  after: string
  beforeHash: string | null
  afterHash: string
  noop: boolean
  externalChange: ExternalChange
}

export type ChangeStatus = 'applied' | 'noop' | 'queued' | 'blocked' | 'conflict'

export interface ChangeResult {
  status: ChangeStatus
  risk: RiskAssessment
  /** status=applied ise geçmiş kaydının kimliği (geri alma için) */
  changeId?: string
  /** status=queued veya conflict ise öneri kimliği */
  proposalId?: string
  files: Array<Pick<FilePlan, 'kind' | 'path' | 'mapped' | 'noop' | 'externalChange'>>
  warnings: string[]
  errors: string[]
}

export interface HistoryFile {
  path: string
  before: string | null
  after: string | null
  beforeHash: string | null
  afterHash: string | null
}

export interface HistoryRecord {
  id: string
  at: string
  reason: string
  actor: string
  files: HistoryFile[]
  /** Bu kayıt başka bir kaydın geri alınmasıysa */
  undoOf?: string
  /** Bu kayıt geri alındıysa, geri alan kaydın kimliği */
  undoneBy?: string
}

export type HistorySummary = Omit<HistoryRecord, 'files'> & { paths: string[] }

export type ProposalStatus = 'pending' | 'applied' | 'rejected' | 'conflict'

export interface ProposalPreview {
  path: string
  before: string | null
  after: string
}

export interface Proposal {
  id: string
  createdAt: string
  status: ProposalStatus
  changes: MemoryChange[]
  meta: ChangeMeta
  risk: RiskAssessment
  /** Öneri oluşturulduğunda dosyaların hash'i (null: dosya yoktu) */
  baseHashes: Record<string, string | null>
  preview: ProposalPreview[]
  warnings: string[]
  resolvedAt?: string
  changeId?: string
  /** Temel dosya değiştiyse: dış düzenlemeler korunarak değişikliklerin uygulandığı birleştirme önerisi */
  mergeSuggestion?: ProposalPreview[]
  errors?: string[]
}

export interface ExternalChangeReport {
  path: string
  change: Exclude<ExternalChange, 'none'>
}
