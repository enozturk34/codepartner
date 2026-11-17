import type { z } from 'zod'
import type { VideoRequest, VideoResult, VideoSettings, AgentSettings, FileChange, ImageRequest, ImageResult, ImageSettings, MemoryItem, PlanStep, ToolRisk, TtsEngine, TtsResult, TtsStyle, VoiceSettings } from '@shared/types'
import type { PtyManager } from '../terminal/pty-manager'
import type { ProjectFiles } from './project-files'
import type { UiaHost } from '../computer/uia-host'
import type { BrowserManager } from '../computer/browser'
import type { CreativeCapability, CreativeTask } from '@shared/creative-types'
import type { CreativeRegistry } from '../creative/registry'
import type { AdapterImageContext } from '../creative/adapter'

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
  /** Yasaklı dizin/yol denetimi (denetim run-1): yol bildirmeyen okuyucular her girdiyi bununla süzer */
  isDenied?(abs: string): boolean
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
  /** Terminal işlemi günlüğü (9.7): komut, çalışma dizini, çıkış kodu, sonuç */
  recordCommand?(c: { tool: string; command: string; cwd: string; exitCode: number | null; timedOut: boolean; cancelled: boolean; output: string | null; startedAt: number; finishedAt: number | null }): void
  setPlan(steps: PlanStep[]): void
  /** Skills (use_skill): yalnızca ana ajanda ve skills açıkken dolu */
  skills?: { read(name: string, file?: string): { content: string; files: string[]; dir: string } | null }
  /** Çalışan aracın canlı çıktısı (ör. terminal komutu); arayüze kısılmış aralıklarla aktarılır */
  progress?(chunk: string): void
  /** Kullanıcıya seçenekli soru (ask_user): yanıt gelene ya da görev iptal edilene kadar bekler. Yalnızca ana ajanda dolu. */
  askUser?(toolCallId: string, signal: AbortSignal): Promise<string>
  /** Bilgisayar kontrolü (Aşama 6) — yalnızca özellik açıkken dolu */
  computer?: ComputerContext
  /** Proje hafızası (Aşama 7) */
  memory?: { save(kind: 'fact' | 'instruction', content: string): MemoryItem }
  /** Türkçe ses (Aşama 10.1) — yalnızca ses özelliği açıkken dolu */
  voice?: VoiceContext
  /** Görsel üretimi (Aşama 10.2) — yalnızca özellik açıkken dolu */
  image?: ImageContext
  /** Anlatımlı video (Aşama 10.3) — yalnızca özellik açıkken dolu */
  video?: VideoContext
  /** Yaratıcı yetenek kaydı (Aşama 10.8) */
  creative?: CreativeToolContext
}

export interface CreativeToolContext {
  mode: 'manual' | 'intelligent' | 'free'
  registry: CreativeRegistry
  /** Adaptörlerin kullanabileceği yerel servisler (Free Mode sarmalıyla) */
  runCtx: { image?: AdapterImageContext; saveImage?(png: Buffer): string; vision?: 'yes' | 'no' | 'unknown' }
  /** Backend kuralı: Free Mode maliyet denetimi ve Manual seçim koruması; hata fırlatırsa çalıştırılmaz */
  assertAllowed(cap: CreativeCapability, task: CreativeTask | null): void
}

export interface VideoContext {
  settings: VideoSettings
  create(req: VideoRequest, outAbs: string, signal?: AbortSignal): Promise<VideoResult>
}

export interface ImageContext {
  settings: ImageSettings
  generate(req: ImageRequest, signal?: AbortSignal): Promise<{ png: Buffer; result: ImageResult }>
}

export interface VoiceContext {
  settings: VoiceSettings
  speak(req: { text: string; absPath: string; engine: TtsEngine; style?: TtsStyle; speed?: number; steps?: 4 | 8 | 16 }): Promise<TtsResult>
}

export interface ComputerContext {
  uia: UiaHost
  browser: BrowserManager
  /** PNG'yi ek olarak saklar, kimliğini döndürür */
  saveImage(png: Buffer): string
  /** Model görsel anlayabiliyor mu ve görsel gönderimi uygun mu */
  vision: boolean
}

export interface RiskContext {
  projectRoot: string
  allowedDirs: readonly string[]
  /** Oturumun modeli bulutta mı (ekran görüntüsü gizliliği için) */
  cloud?: boolean
  computer?: { uia: UiaHost; browser: BrowserManager; ownPids: ReadonlySet<number> }
}

export interface ToolResult {
  output: string
  isError?: boolean
  diff?: string
  fileChangeId?: string
  /** Ek görseller (attachment kimlikleri) */
  attachments?: string[]
}

export interface ToolDefinition<S extends z.ZodType = z.ZodType> {
  name: string
  description: string
  category: 'file' | 'terminal' | 'git' | 'agent' | 'browser' | 'desktop' | 'mcp' | 'media'
  /** Proje sunucusundan gelen MCP aracı: yalnızca bu projenin oturumlarında sunulur ve çalıştırılabilir */
  projectId?: string
  /** Zod yerine doğrudan JSON Schema (MCP araçları sunucunun şemasını kullanır) */
  jsonSchema?: Record<string, unknown>
  schema: S
  /** Permission Engine girdisi. Yol doğrulaması burada da yapılır; geçersiz yol hata fırlatır. */
  risk(args: z.infer<S>, ctx: RiskContext): ToolRisk
  /** Hedefi sorgulaması gereken araçlar için (ör. masaüstünde hedef uygulama, parola alanı) asenkron risk */
  riskAsync?(args: z.infer<S>, ctx: RiskContext): Promise<ToolRisk>
  /** Genel araç süre sınırından uzun sürebilecek araçlar için (sn); büyük olan geçerli olur */
  timeoutSec?: number
  /** Arayüzde "ne yapıyor" satırı */
  summarize(args: z.infer<S>): string
  execute(args: z.infer<S>, ctx: ToolContext): Promise<ToolResult>
}

/** Tip çıkarımı için yardımcı */
export function defineTool<S extends z.ZodType>(def: ToolDefinition<S>): ToolDefinition<S> {
  return def
}

export class ToolError extends Error {}
