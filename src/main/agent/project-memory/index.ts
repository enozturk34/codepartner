// Proje hafızası entegrasyonu (T3): context builder, proje ve görev yaşam döngüsü kancaları.
export { ProjectMemoryService, type ProjectMemoryServiceOptions, type TaskBaseline, type CompletionReport, type ProjectAddedResult } from './service'
export { ContextBuilder, contextBudgetTokens, DEFAULT_CONTEXT_WINDOW, splitSections, instructionCandidates, type BuildContextInput, type BuiltContext, type BuilderStats } from './context-builder'
export { scanProject, scanSummary, scanFingerprint, scaffoldProject, isEmptyProject, AGENTS_TEMPLATE, CODEPARTNER_TEMPLATE, type ProjectScan, type ScaffoldResult } from './scan'
export {
  gitSnapshot,
  taskDiff,
  extractTestRuns,
  isTestCommand,
  planCompletion,
  handoffChange,
  dependencyDiff,
  defaultGit,
  EMPTY_DIFF,
  type GitRunner,
  type GitSnapshot,
  type TaskDiff,
  type DiffFile,
  type TestRun,
  type CommandRecord,
  type CompletionInput,
  type CompletionPlan,
  type HandoffInput
} from './completion'
export { keywords, pathRefs, relevance, taskQuery } from './text'
