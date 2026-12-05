// Proje hafızası ve talimat motoru — public API.
// UI (T4) ve ajan/context builder entegrasyonu (T3) yalnızca bu dosyadan içe aktarmalıdır.
//
// Hızlı kullanım:
//   const mem = createProjectMemory(projectRoot, { mode: settings.memoryMode })
//   const ctx = mem.buildContext({ maxChars: 20_000 })            // isteme eklenecek metin
//   const r = mem.propose([{ type: 'add', kind: 'DECISIONS', entry: { text, source, status: 'verified' } }], { actor: 'agent' })
//   r.status: 'applied' | 'noop' | 'queued' | 'blocked' | 'conflict'
//   mem.listProposals('pending'); mem.approve(id); mem.reject(id)
//   mem.history(); mem.undo(changeId)
//   mem.checkExternalChanges(); mem.analyze()

export {
  ProjectMemory,
  createProjectMemory,
  MemoryError,
  MEMORY_DIR,
  DOCUMENT_MAPPINGS,
  type ProjectMemoryOptions,
  type DocumentLocation,
  type DocumentView,
  type AnalysisResult,
  type ContextResult
} from './store'

export {
  MEMORY_KINDS,
  MEMORY_MODES,
  DEFAULT_MEMORY_MODE,
  type MemoryKind,
  type MemoryMode,
  type EntryStatus,
  type MemoryEntry,
  type NewEntry,
  type EntryPatch,
  type MemoryChange,
  type ChangeMeta,
  type ChangeResult,
  type ChangeStatus,
  type RiskLevel,
  type RiskAssessment,
  type FilePlan,
  type ExternalChange,
  type ExternalChangeReport,
  type HistoryRecord,
  type HistorySummary,
  type HistoryFile,
  type Proposal,
  type ProposalStatus,
  type ProposalPreview
} from './types'

export { CRITICAL_CHANGE_RULES, MEDIUM_CHANGE_RULES, decide, type Decision } from './policy'

export {
  discoverInstructions,
  mergeInstructions,
  loadInstructions,
  protectedProjectPath,
  type InstructionSource,
  type InstructionRole,
  type InstructionBundle,
  type DuplicateInfo,
  type DiscoverOptions,
  type MergeOptions
} from './discovery'

export { redactSecrets, containsSecret, type SecretFinding, type RedactResult } from './secrets'
export { sanitizeInstructionText, wrapUntrusted, UNTRUSTED_PREAMBLE, type InjectionFinding, type InjectionType, type SanitizeResult } from './sanitize'
export { detectConflicts, detectStale, extractTopics, extractPathRefs, type Conflict, type ConflictSide, type Statement, type StaleFinding, type StaleReason } from './conflicts'
export { parseDocument, renderDocument, entryId, KIND_TITLES, type ParsedDocument, type BlockModel } from './document'
