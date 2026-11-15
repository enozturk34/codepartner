import type { z } from 'zod'
import type { AgentSettings, FileChange, PlanStep, ToolRisk } from '@shared/types'
import type { PtyManager } from '../terminal/pty-manager'
import type { ProjectFiles } from './project-files'

export interface ToolContext {
  /** Proje kökünün gerçek yolu (realpath) */
  projectRoot: string
  projectId: string
  sessionId: string
  toolCallId: string
  signal: AbortSignal
  settings: AgentSettings
  /** Kullanıcının izin verdiği proje dışı dizinler */
  allowedDirs: readonly string[]
  files: ProjectFiles
  ptys: PtyManager
  recordChange(c: {
    path: string
    newPath?: string | null
    op: FileChange['op']
    before: string | null
    after: string | null
    beforeBlob?: string | null
  }): FileChange
  /** İkili dosyayı silmeden önce yedekler; yedeğin yolunu döndürür */
  backupFile(abs: string): Promise<string>
  setPlan(steps: PlanStep[]): void
}

export interface RiskContext {
  projectRoot: string
  allowedDirs: readonly string[]
}

export interface ToolResult {
  output: string
  isError?: boolean
  diff?: string
  fileChangeId?: string
}

export interface ToolDefinition<S extends z.ZodType = z.ZodType> {
  name: string
  description: string
  category: 'file' | 'terminal' | 'git' | 'agent'
  schema: S
  /** Permission Engine girdisi. Yol doğrulaması burada da yapılır; geçersiz yol hata fırlatır. */
  risk(args: z.infer<S>, ctx: RiskContext): ToolRisk
  /** Arayüzde "ne yapıyor" satırı */
  summarize(args: z.infer<S>): string
  execute(args: z.infer<S>, ctx: ToolContext): Promise<ToolResult>
}

/** Tip çıkarımı için yardımcı */
export function defineTool<S extends z.ZodType>(def: ToolDefinition<S>): ToolDefinition<S> {
  return def
}

export class ToolError extends Error {}
