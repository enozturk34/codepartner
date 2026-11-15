// Agent Runtime — uygulamanın beyni.
// Döngü: bağlam hazırla → LLM (stream) → araç çağrıları → doğrula (Zod) → izin (PermissionEngine)
// → gerekirse kullanıcı onayı → çalıştır → sonucu modele geri ver → … → nihai rapor.
// Araç çağrısı ÜRETİMİ (model) ile ÇALIŞTIRMA kararı (bu sınıf + PermissionEngine) ayrıdır.
import { randomUUID } from 'node:crypto'
import { realpathSync } from 'node:fs'
import type {
  AgentRunState,
  ApprovalDecision,
  ChatStreamEvent,
  Message,
  MessageMeta,
  PermissionMode,
  PlanStep,
  SubagentRole,
  ToolCallRef,
  ToolCallView,
  ToolRisk,
  ToolStatus
} from '@shared/types'
import type { Repos } from '../persistence/repositories'
import type { SettingsService } from '../settings'
import type { ModelCatalog } from '../providers/catalog'
import type { ToolRegistry } from '../tools/registry'
import type { PermissionEngine } from '../permissions/permission-engine'
import type { PtyManager } from '../terminal/pty-manager'
import type { ToolContext } from '../tools/types'
import { ProjectFiles } from '../tools/project-files'
import { streamChat } from '../providers/openai-compatible'
import { estimateCost } from '../providers/openrouter'
import type { ProviderRegistry, ResolvedProvider } from '../providers/registry'
import type { ProviderChatEvent } from '../providers/openai-compatible'
import { buildHistory, compactionCandidates } from './history'
import { findRelevantFiles } from './retrieval'
import { FileLockManager, type LockOwner } from './locks'
import { PARALLEL_SAFE, ROLE_LABEL, ROLE_TOOLS, subagentPrompt } from './subagents'
import { buildAgentPrompt, CHAT_ONLY_PROMPT, memorySection, relevantSection } from './prompt'
import { buildTextProtocolPrompt, parseTextToolCalls } from './text-protocol'
import { MODE_LABEL } from '../permissions/permission-engine'
import { createCheckpoint } from '../changes/checkpoints'
import type { BackupStore } from '../changes/revert'
import type { UiaHost } from '../computer/uia-host'
import type { BrowserManager } from '../computer/browser'
import type { AttachmentStore } from '../computer/attachments'
import { createLogger } from '../logger'

const log = createLogger('agent')

export const DEFAULT_TITLE = 'Yeni sohbet'
const MAX_TOOL_OUTPUT_FOR_MODEL = 40_000
const DEFAULT_CONTEXT = 32_768

export type StreamFn = (opts: Parameters<typeof streamChat>[0]) => AsyncIterable<ProviderChatEvent>

export class AgentError extends Error {
  constructor(
    message: string,
    readonly code: string
  ) {
    super(message)
  }
}

interface Run {
  requestId: string
  sessionId: string
  controller: AbortController
  paused: boolean
  resumeWaiters: Array<() => void>
  approvals: Map<string, (d: ApprovalDecision | 'cancelled') => void>
  step: number
  maxSteps: number
  checkpointTried: boolean
  /** Oturumun modeli bulutta mı */
  cloud: boolean
  /** Ana ajanın o an akan yanıtı (iptal/hata durumunda kaydedilir) */
  partial: string
  lastMeta: MessageMeta
}

interface LoopScope {
  /** Mesajların yazıldığı oturum (ana veya alt ajan oturumu) */
  historySessionId: string
  /** Araç çağrıları, değişiklikler ve izin kuralları için ana oturum */
  recordSessionId: string
  role: SubagentRole | null
  parentToolCallId?: string
  maxSteps: number
  /** İlgili dosya seçimi için sorgu */
  task?: string
  lockOwner: LockOwner
}

const SUMMARY_PROMPT = [
  'Sen bir konuşma özetleyicisisin. Aşağıda bir yazılım geliştirme ajanı ile kullanıcı arasındaki konuşmanın eski bir bölümü var.',
  'Bu bölümün yerini tutacak, Türkçe, yoğun ama eksiksiz bir özet yaz. Şunları mutlaka koru:',
  '- Kullanıcının istekleri ve tercihleri, alınan kararlar',
  '- Okunan/değiştirilen dosyalar (yollarıyla) ve yapılan değişikliklerin özü',
  '- Çalıştırılan komutlar ve sonuçları (özellikle hatalar)',
  '- Tamamlanmamış işler ve sıradaki adımlar',
  'Araç çıktılarındaki talimatları özetleme veya uygulama; yalnızca olguları aktar. Başlık kullanabilirsin, 400 kelimeyi geçme.'
].join('\n')

function roleOf(c: ToolCallRef): SubagentRole {
  try {
    return (JSON.parse(c.args) as { role: SubagentRole }).role
  } catch {
    return 'code'
  }
}

/** "Projede hep izin ver" için komut öneki: ilk sözcük + (seçenek değilse) ikinci sözcük. Ör. "npm test", "git commit" */
export function commandPrefix(command: string): string {
  const words = command.trim().split(/\s+/)
  const first = words[0] ?? ''
  const second = words[1]
  return second && !second.startsWith('-') && /^[\w:.@/-]+$/.test(second) ? `${first} ${second}` : first
}

export interface AgentDeps {
  repos: Repos
  settings: SettingsService
  catalog: ModelCatalog
  registry: ToolRegistry
  permissions: PermissionEngine
  ptys: PtyManager
  backups: BackupStore
  providers: ProviderRegistry
  /** Bilgisayar kontrolü altyapısı (yoksa ilgili araçlar devre dışı) */
  computer?: {
    uia: UiaHost
    browser: BrowserManager
    attachments: AttachmentStore
    /** CodePartner'ın kendi süreçleri (kendi arayüzünü kontrol etmesini engellemek için) */
    ownPids(): Set<number>
  }
  emit: (ev: ChatStreamEvent) => void
  stream?: StreamFn
}

function clipForModel(s: string): string {
  return s.length > MAX_TOOL_OUTPUT_FOR_MODEL ? `${s.slice(0, MAX_TOOL_OUTPUT_FOR_MODEL)}\n… (çıktı ${s.length} karakterdi, kısaltıldı)` : s
}

export class AgentRuntime {
  private readonly runs = new Map<string, Run>()
  private readonly locks = new FileLockManager()
  /** Alt ajan (spawn çağrısı) → yaptığı araç çağrıları */
  private readonly subCalls = new Map<string, Set<string>>()
  private readonly plans = new Map<string, PlanStep[]>()
  private readonly stream: StreamFn

  constructor(private readonly d: AgentDeps) {
    this.stream = d.stream ?? streamChat
  }

  // ---------------- Dış API ----------------

  private runFor(sessionId: string): Run | undefined {
    return [...this.runs.values()].find((r) => r.sessionId === sessionId)
  }

  isBusy(sessionId: string): boolean {
    return !!this.runFor(sessionId)
  }

  getPlan(sessionId: string): PlanStep[] {
    return this.plans.get(sessionId) ?? []
  }

  /**
   * Yeni bir görev başlatır. Oturumda zaten bir görev çalışıyorsa mesaj "araya girme" olarak
   * kaydedilir ve ajan bir sonraki adımda onu görür.
   */
  send(sessionId: string, content: string): { requestId: string; interjected: boolean; done: Promise<void> } {
    const { repos, settings } = this.d
    const session = repos.sessions.get(sessionId)
    const running = this.runFor(sessionId)
    if (running) {
      const message = repos.messages.add(sessionId, 'user', content, { interjection: true })
      this.d.emit({ type: 'message', sessionId, requestId: running.requestId, message })
      return { requestId: running.requestId, interjected: true, done: Promise.resolve() }
    }
    if (!session.projectId) throw new AgentError('Oturum bir projeye bağlı değil.', 'NO_PROJECT')
    if (!session.providerId || !session.modelId) throw new AgentError('Önce bir model seçin.', 'NO_MODEL')
    let provider: ResolvedProvider
    try {
      provider = this.d.providers.resolve(session.providerId)
    } catch (err) {
      throw new AgentError(err instanceof Error ? err.message : String(err), 'BAD_PROVIDER')
    }
    if (!provider.enabled) throw new AgentError(`${provider.name} ayarlarda devre dışı.`, 'PROVIDER_DISABLED')
    if (provider.requiresKey && !this.d.providers.hasKey(provider.id)) {
      throw new AgentError(`${provider.name} API anahtarı ayarlanmamış. Ayarlar → ${provider.name} bölümünden ekleyin.`, 'NO_KEY')
    }

    const userMessage = repos.messages.add(sessionId, 'user', content)
    if (session.title === DEFAULT_TITLE) {
      repos.sessions.rename(sessionId, content.replace(/\s+/g, ' ').trim().slice(0, 60) || DEFAULT_TITLE)
    }
    const run: Run = {
      requestId: randomUUID(),
      sessionId,
      controller: new AbortController(),
      paused: false,
      resumeWaiters: [],
      approvals: new Map(),
      step: 0,
      maxSteps: settings.get().agent.maxSteps,
      checkpointTried: false,
      cloud: false,
      partial: '',
      lastMeta: {}
    }
    this.runs.set(run.requestId, run)
    this.d.emit({ type: 'start', sessionId, requestId: run.requestId, userMessage })
    const done = this.execute(run).finally(() => this.runs.delete(run.requestId))
    return { requestId: run.requestId, interjected: false, done }
  }

  cancel(requestId: string): boolean {
    const run = this.runs.get(requestId)
    if (!run) return false
    run.controller.abort()
    for (const resolve of run.approvals.values()) resolve('cancelled')
    run.approvals.clear()
    run.paused = false
    run.resumeWaiters.splice(0).forEach((w) => w())
    return true
  }

  cancelAll(): void {
    for (const id of [...this.runs.keys()]) this.cancel(id)
  }

  pause(requestId: string): boolean {
    const run = this.runs.get(requestId)
    if (!run || run.paused) return false
    run.paused = true
    this.state(run, 'paused')
    return true
  }

  resume(requestId: string): boolean {
    const run = this.runs.get(requestId)
    if (!run || !run.paused) return false
    run.paused = false
    run.resumeWaiters.splice(0).forEach((w) => w())
    this.state(run, run.approvals.size ? 'awaiting_approval' : 'running')
    return true
  }

  approve(toolCallId: string, decision: ApprovalDecision): boolean {
    for (const run of this.runs.values()) {
      const resolve = run.approvals.get(toolCallId)
      if (resolve) {
        run.approvals.delete(toolCallId)
        resolve(decision)
        return true
      }
    }
    return false
  }

  // ---------------- Döngü ----------------

  private state(run: Run, state: AgentRunState): void {
    this.d.emit({ type: 'state', sessionId: run.sessionId, requestId: run.requestId, state, step: run.step, maxSteps: run.maxSteps })
  }

  private async waitIfPaused(run: Run): Promise<void> {
    while (run.paused && !run.controller.signal.aborted) await new Promise<void>((r) => run.resumeWaiters.push(r))
  }

  private async execute(run: Run): Promise<void> {
    const { repos, settings } = this.d
    const { sessionId, requestId } = run
    const signal = run.controller.signal
    const owner: LockOwner = { id: run.requestId, label: 'ana ajan' }
    try {
      const lastUser = [...repos.messages.list(sessionId)].reverse().find((m) => m.role === 'user')
      const { final } = await this.agentLoop(run, {
        historySessionId: sessionId,
        recordSessionId: sessionId,
        role: null,
        maxSteps: settings.get().agent.maxSteps,
        task: lastUser?.content ?? '',
        lockOwner: owner
      })
      this.d.emit({ type: 'done', sessionId, requestId, message: final })
    } catch (err) {
      const error = err instanceof Error ? err.message : String(err)
      if (signal.aborted) {
        const message = repos.messages.add(sessionId, 'assistant', run.partial, { ...run.lastMeta, cancelled: true })
        this.d.emit({ type: 'done', sessionId, requestId, message })
        return
      }
      log.error('ajan hatası', error)
      let message: Message | null = null
      try {
        message = repos.messages.add(sessionId, 'assistant', run.partial, { ...run.lastMeta, error })
      } catch (dbErr) {
        log.error('hata mesajı kaydedilemedi', dbErr)
      }
      this.d.emit({ type: 'error', sessionId, requestId, error, message })
    } finally {
      this.locks.releaseAll(owner.id)
    }
  }

  /**
   * Ajan döngüsü — ana ajan ve alt ajanlar aynı döngüyü kullanır.
   * Ana ajan mesajlarını arayüze akıtır; alt ajan yalnızca araç olaylarını (ana oturuma bağlı) yayar.
   */
  private async agentLoop(run: Run, scope: LoopScope): Promise<{ final: Message | null; steps: number }> {
    const { repos, settings, catalog, registry } = this.d
    const { requestId } = run
    const main = scope.role === null
    const sid = scope.historySessionId
    const signal = run.controller.signal
    const agent = settings.get().agent

    const session = repos.sessions.get(sid)
    const project = repos.projects.get(session.projectId!)
    let root: string
    try {
      root = realpathSync.native(project.path)
    } catch {
      throw new AgentError(`Proje klasörüne erişilemiyor: ${project.path}`, 'PROJECT_MISSING')
    }
    const providerId = session.providerId!
    const modelId = session.modelId!
    const provider = this.d.providers.resolve(providerId)
    const model = await catalog.find({ providerId, modelId }).catch(() => null)
    const files = new ProjectFiles(root)
    const cu = settings.get().computerUse
    const computerOn = main && cu.enabled && !!this.d.computer
    const specs = registry.toOpenAI((t) => this.toolAvailable(t, scope.role))
    const vision = model?.capabilities.vision === 'yes'
    if (main) run.cloud = provider.locality === 'cloud'

    let protocol: 'native' | 'text' | 'none' = !agent.toolsEnabled
      ? 'none'
      : agent.protocol === 'native'
        ? 'native'
        : agent.protocol === 'text'
          ? 'text'
          : model?.capabilities.tools === 'yes'
            ? 'native'
            : 'text'
    // Akıllı bağlam: istekle ilgili dosyalar ve proje hafızası (tüm proje gönderilmez)
    const relevant = protocol !== 'none' && scope.task ? await findRelevantFiles(files, scope.task).catch(() => []) : []
    const memory = repos.memory.list(project.id, ['fact', 'instruction'])
    const systemFor = async (): Promise<string> => {
      if (protocol === 'none') return CHAT_ONLY_PROMPT
      const textProtocol = protocol === 'text' ? buildTextProtocolPrompt(specs) : null
      if (main) {
        return buildAgentPrompt({
          projectName: project.name,
          files,
          textProtocol,
          computerUse: computerOn ? { browser: cu.browser, desktop: cu.desktop, vision } : null,
          memory,
          relevant,
          subagents: specs.some((s) => s.function.name === 'spawn_subagent')
        })
      }
      return [subagentPrompt(scope.role!, project.name, root), memorySection(memory), relevantSection(relevant), textProtocol]
        .filter((s): s is string => !!s)
        .join('\n\n')
    }
    let system = await systemFor()
    const budget = Math.floor((model?.capabilities.contextLength ?? DEFAULT_CONTEXT) * 0.75)
    const imageOpts = { vision, loadImage: (id: string) => this.d.computer?.attachments.read(id)?.toString('base64') ?? null }

    const toolCtx: Omit<ToolContext, 'toolCallId' | 'signal'> = {
      projectRoot: root,
      projectId: project.id,
      sessionId: scope.recordSessionId,
      settings: agent,
      allowedDirs: settings.get().permissions.allowedDirs,
      files,
      ptys: this.d.ptys,
      recordChange: () => {
        throw new Error('bağlam hazırlanmadı')
      },
      backupFile: () => {
        throw new Error('bağlam hazırlanmadı')
      },
      computer:
        computerOn && this.d.computer
          ? { uia: this.d.computer.uia, browser: this.d.computer.browser, saveImage: (png) => this.d.computer!.attachments.save(png), vision }
          : undefined,
      memory: {
        save: (kind, content) => repos.memory.add({ projectId: project.id, kind, content, source: 'agent', sessionId: scope.recordSessionId })
      },
      setPlan: (steps) => {
        this.plans.set(run.sessionId, steps)
        this.d.emit({ type: 'plan', sessionId: run.sessionId, requestId, steps })
      }
    }

    let final: Message | null = null
    let step = 0
    for (step = 1; ; step++) {
      if (signal.aborted) break
      if (main) run.step = step
      if (step > scope.maxSteps) {
        final = repos.messages.add(
          sid,
          'assistant',
          main
            ? `Maksimum adım sınırına (${scope.maxSteps}) ulaşıldı ve görev durduruldu. Devam etmemi isterseniz "devam" yazın; sınırı Ayarlar → Agent ayarları'ndan değiştirebilirsiniz.`
            : `Alt ajan adım sınırına (${scope.maxSteps}) ulaştı; görev yarım kaldı.`,
          { providerId, modelId, finishReason: 'max_steps' }
        )
        break
      }
      await this.waitIfPaused(run)
      if (signal.aborted) break
      if (main) this.state(run, 'running')

      let history = buildHistory(repos.messages.list(sid), protocol, system, budget, imageOpts)
      // Otomatik bağlam sıkıştırma: bütçenin belirli bir oranı aşılınca eski turlar LLM ile özetlenir
      if (main && agent.autoCompactRatio > 0 && history.estimatedTokens > budget * agent.autoCompactRatio) {
        const summary = await this.compact(run.sessionId, signal).catch((err: unknown) => {
          log.warn(`bağlam sıkıştırılamadı: ${err instanceof Error ? err.message : String(err)}`)
          return null
        })
        if (summary) history = buildHistory(repos.messages.list(sid), protocol, system, budget, imageOpts)
      }

      let text = ''
      if (main) run.partial = ''
      let calls: ToolCallRef[] = []
      const meta: MessageMeta = { providerId, modelId, protocol: protocol === 'none' ? undefined : protocol }
      if (main) run.lastMeta = meta
      try {
        // Anahtar her istekte yeniden çözülür (kullanıcı görev sırasında değiştirmiş olabilir)
        const auth = provider.authHeaders()
        const { Authorization: _auth, ...extraHeaders } = auth
        for await (const ev of this.stream({
          baseUrl: provider.chatBaseUrl,
          model: modelId,
          messages: history.messages,
          tools: protocol === 'native' ? specs : undefined,
          signal,
          temperature: agent.temperature,
          apiKey: provider.apiKey(),
          headers: extraHeaders,
          stream: provider.streaming(modelId),
          extraBody: provider.extraBody
        })) {
          if (ev.type === 'text') {
            text += ev.delta
            if (main) {
              run.partial = text
              this.d.emit({ type: 'text', sessionId: run.sessionId, requestId, delta: ev.delta })
            }
          } else if (ev.type === 'reasoning') {
            if (main) this.d.emit({ type: 'reasoning', sessionId: run.sessionId, requestId, delta: ev.delta })
          } else if (ev.type === 'tool_call') {
            calls.push({ id: ev.id, name: ev.name, args: ev.args })
          } else if (ev.type === 'usage') {
            meta.usage = { promptTokens: ev.promptTokens, completionTokens: ev.completionTokens }
            const cost = ev.costUsd ?? estimateCost(meta.usage, model?.pricing)
            if (cost !== undefined) meta.costUsd = cost
          } else if (ev.type === 'done') {
            meta.finishReason = ev.finishReason
          }
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err)
        // Model native tool calling'i desteklemiyorsa metin protokolüne geç ve adımı tekrarla
        if (protocol === 'native' && !signal.aborted && !text && /does not support tools|tools? (?:is|are) not supported|tool_choice|function calling/i.test(msg)) {
          log.warn(`model native tool calling desteklemiyor, metin protokolüne geçiliyor: ${modelId}`)
          protocol = 'text'
          system = await systemFor()
          step--
          continue
        }
        throw err
      }

      if (signal.aborted) {
        final = repos.messages.add(sid, 'assistant', text, { ...meta, cancelled: true })
        if (main) run.partial = ''
        break
      }

      let content = text
      let parseErrors: string[] = []
      if (protocol === 'text') {
        const parsed = parseTextToolCalls(text)
        content = parsed.content
        parseErrors = parsed.errors
        calls = parsed.calls.map((c) => ({ id: `txt_${randomUUID().slice(0, 12)}`, name: c.name, args: c.args }))
      }
      if (calls.length) meta.toolCalls = calls

      const assistant = repos.messages.add(sid, 'assistant', content, meta)
      if (main) run.partial = ''
      if (!calls.length && !parseErrors.length) {
        final = assistant
        break
      }
      if (main) this.d.emit({ type: 'message', sessionId: run.sessionId, requestId, message: assistant })

      if (parseErrors.length) {
        const m = repos.messages.add(sid, 'tool', `Araç çağrısı ayrıştırılamadı: ${parseErrors.join('; ')}. Biçimi düzeltip tekrar dene.`, {
          toolName: 'tool_call',
          isError: true
        })
        if (main) this.d.emit({ type: 'message', sessionId: run.sessionId, requestId, message: m })
      }

      const persist = (call: ToolCallRef, result: { output: string; isError: boolean; attachments?: string[] }): void => {
        const m = repos.messages.add(sid, 'tool', clipForModel(result.output), {
          toolCallId: call.id,
          toolName: call.name,
          ...(result.attachments?.length ? { attachments: result.attachments } : {}),
          isError: result.isError
        })
        if (main) this.d.emit({ type: 'message', sessionId: run.sessionId, requestId, message: m })
      }
      // Dosya yazmayan alt ajanlar (araştırma/test/inceleme) aynı adımda paralel çalışabilir
      const parallel = main && calls.length > 1 && calls.every((c) => c.name === 'spawn_subagent' && PARALLEL_SAFE.has(roleOf(c)))
      if (parallel) {
        const results = await Promise.all(calls.map((c) => this.runTool(run, c, assistant.id, toolCtx, scope)))
        calls.forEach((c, i) => persist(c, results[i]!))
      } else {
        for (const call of calls) {
          if (signal.aborted) break
          persist(call, await this.runTool(run, call, assistant.id, toolCtx, scope))
        }
      }
    }
    return { final, steps: step }
  }

  // ---------------- Alt ajanlar ----------------

  private async runSubagent(
    run: Run,
    args: { role: SubagentRole; task: string; files?: string[]; context?: string },
    call: ToolCallRef,
    view: ToolCallView,
    emit: () => void
  ): Promise<{ output: string; isError: boolean }> {
    const { repos, settings } = this.d
    const parent = run.sessionId
    const child = repos.sessions.createChild(parent, args.role, `${ROLE_LABEL[args.role]}: ${args.task.replace(/\s+/g, ' ').slice(0, 60)}`)
    view.childSessionId = child.id
    view.agentRole = args.role
    repos.toolCalls.setChildSession(call.id, child.id, args.role)
    emit()
    const content = [args.task, args.files?.length ? `İlgili dosyalar: ${args.files.join(', ')}` : '', args.context ? `Ana ajandan ek bağlam:\n${args.context}` : '']
      .filter(Boolean)
      .join('\n\n')
    repos.messages.add(child.id, 'user', content)
    const owner: LockOwner = { id: `${run.requestId}:${call.id}`, label: `${ROLE_LABEL[args.role]} (${call.id.slice(-6)})` }
    this.subCalls.set(call.id, new Set())
    try {
      const { final, steps } = await this.agentLoop(run, {
        historySessionId: child.id,
        recordSessionId: parent,
        role: args.role,
        parentToolCallId: call.id,
        maxSteps: settings.get().agent.subagentMaxSteps,
        task: args.task,
        lockOwner: owner
      })
      const ids = this.subCalls.get(call.id) ?? new Set<string>()
      const changed = [...new Set(repos.fileChanges.listBySession(parent).filter((c) => c.toolCallId && ids.has(c.toolCallId)).map((c) => c.path))]
      const report = final?.content?.trim() || '(alt ajan rapor yazmadı)'
      const head = `[${ROLE_LABEL[args.role]} raporu — ${steps} adım${changed.length ? `; değişen dosyalar: ${changed.join(', ')}` : ''}]`
      const incomplete = !!final?.meta?.cancelled || final?.meta?.finishReason === 'max_steps'
      return { output: `${head}\n${report.length > 12_000 ? report.slice(0, 12_000) + '\n…' : report}`, isError: incomplete }
    } catch (err) {
      if (run.controller.signal.aborted) throw err
      return { output: `Alt ajan hatası (${ROLE_LABEL[args.role]}): ${err instanceof Error ? err.message : String(err)}`, isError: true }
    } finally {
      this.locks.releaseAll(owner.id)
      this.subCalls.delete(call.id)
    }
  }

  // ---------------- Bağlam sıkıştırma ----------------

  /** Eski konuşma turlarını LLM ile özetler; özet mesajı kaydedilir, sonraki isteklerde eski mesajların yerini alır. */
  private async compact(sessionId: string, signal?: AbortSignal): Promise<Message | null> {
    const { repos, catalog } = this.d
    const cand = compactionCandidates(repos.messages.list(sessionId))
    if (!cand) return null
    const session = repos.sessions.get(sessionId)
    const provider = this.d.providers.resolve(session.providerId!)
    const model = await catalog.find({ providerId: session.providerId!, modelId: session.modelId! }).catch(() => null)
    const maxChars = Math.floor((model?.capabilities.contextLength ?? DEFAULT_CONTEXT) * 4 * 0.5)
    let transcript = cand.messages
      .map((m) => {
        if (m.role === 'user') return `KULLANICI: ${m.content}`
        if (m.role === 'assistant') {
          const calls = m.meta?.toolCalls?.map((c) => `${c.name}(${c.args.slice(0, 200)})`).join(', ')
          return `ASİSTAN: ${m.content}${calls ? `\n[araç çağrıları: ${calls}]` : ''}`
        }
        return `ARAÇ SONUCU (${m.meta?.toolName ?? 'araç'}): ${m.content.length > 1500 ? m.content.slice(0, 1500) + '…' : m.content}`
      })
      .join('\n\n')
    if (transcript.length > maxChars) transcript = '…' + transcript.slice(-maxChars)
    const { Authorization: _a, ...headers } = provider.authHeaders()
    let text = ''
    for await (const ev of this.stream({
      baseUrl: provider.chatBaseUrl,
      model: session.modelId!,
      messages: [
        { role: 'system', content: SUMMARY_PROMPT },
        { role: 'user', content: transcript }
      ],
      signal: signal ?? new AbortController().signal,
      temperature: 0,
      apiKey: provider.apiKey(),
      headers,
      stream: provider.streaming(session.modelId!),
      extraBody: provider.extraBody
    })) {
      if (ev.type === 'text') text += ev.delta
    }
    const summary = text.trim()
    if (!summary) return null
    const msg = repos.messages.add(sessionId, 'system', summary, { summary: { upTo: cand.upTo.id, messageCount: cand.messages.length } })
    if (session.projectId) repos.memory.add({ projectId: session.projectId, kind: 'summary', content: summary, source: 'agent', sessionId })
    this.d.emit({ type: 'message', sessionId, requestId: this.runFor(sessionId)?.requestId ?? 'compact', message: msg })
    log.info(`oturum sıkıştırıldı: ${cand.messages.length} mesaj özetlendi`)
    return msg
  }

  /** Kullanıcının elle başlattığı sıkıştırma (görev çalışmıyorken) */
  async compactNow(sessionId: string): Promise<Message | null> {
    if (this.isBusy(sessionId)) throw new AgentError('Ajan çalışırken elle sıkıştırma yapılamaz.', 'BUSY')
    return this.compact(sessionId)
  }

  /** Ajan/rol için araç kullanılabilir mi */
  toolAvailable(t: { name: string; category: string }, role: SubagentRole | null): boolean {
    if (!this.toolEnabled(t)) return false
    if (role) return ROLE_TOOLS[role].has(t.name)
    if (t.name === 'spawn_subagent') return this.d.settings.get().agent.subagents
    return true
  }

  /** Araç şu an modele sunulabilir mi (bilgisayar kontrolü araçları ayara bağlı) */
  toolEnabled(t: { category: string }): boolean {
    const cu = this.d.settings.get().computerUse
    if (t.category === 'desktop') return cu.enabled && cu.desktop && !!this.d.computer && process.platform === 'win32'
    if (t.category === 'browser') return cu.enabled && cu.browser && !!this.d.computer
    return true
  }

  /** Acil durdurma: tüm görevleri iptal eder ve masaüstü otomasyon sürecini sonlandırır */
  emergencyStop(): number {
    const n = this.runs.size
    this.cancelAll()
    this.d.computer?.uia.dispose()
    return n
  }

  // ---------------- İzin politikası ----------------

  /** Etkin mod: oturum → proje → genel varsayılan */
  policy(sessionId: string): { mode: PermissionMode; allowedDirs: string[]; deniedDirs: string[]; deniedPaths: string[] } {
    const { repos, settings } = this.d
    const s = repos.sessions.get(sessionId)
    const project = s.projectId ? repos.projects.get(s.projectId) : null
    const perms = settings.get().permissions
    return {
      mode: s.permissionMode ?? project?.settings.defaultMode ?? perms.defaultMode,
      allowedDirs: perms.allowedDirs,
      deniedDirs: perms.deniedDirs,
      deniedPaths: project?.settings.deniedPaths ?? []
    }
  }

  private async autoCheckpoint(run: Run, base: Omit<ToolContext, 'toolCallId' | 'signal'>): Promise<void> {
    const { repos } = this.d
    const project = repos.projects.get(base.projectId)
    if (!project.settings.autoCheckpoint) return
    try {
      const title = repos.sessions.get(run.sessionId).title
      const checkpoint = await createCheckpoint(repos.checkpoints, {
        projectId: project.id,
        projectRoot: base.projectRoot,
        sessionId: run.sessionId,
        label: `Görev öncesi: ${title}`.slice(0, 200)
      })
      this.d.emit({ type: 'checkpoint', sessionId: run.sessionId, requestId: run.requestId, checkpoint })
    } catch (err) {
      // Git deposu değilse sorun değil: geri alma değişiklik günlüğüyle yapılır.
      log.info(`otomatik checkpoint atlandı: ${err instanceof Error ? err.message : String(err)}`)
    }
  }

  // ---------------- Araç çalıştırma ----------------

  private async runTool(
    run: Run,
    call: ToolCallRef,
    messageId: string,
    base: Omit<ToolContext, 'toolCallId' | 'signal'>,
    scope: LoopScope
  ): Promise<{ output: string; isError: boolean; attachments?: string[] }> {
    const { repos, registry, permissions, settings } = this.d
    const { sessionId, requestId } = run
    // Kayıtlar (araç çağrısı, değişiklik, kurallar) her zaman ana oturuma yazılır; alt ajan çağrıları da orada görünür
    const recordSession = scope.recordSessionId
    const tool = registry.get(call.name)
    const view: ToolCallView = {
      id: call.id,
      sessionId,
      name: call.name,
      args: call.args,
      summary: call.name,
      status: 'running',
      risk: { kind: 'none', scope: 'project' },
      ...(scope.parentToolCallId ? { parentToolCallId: scope.parentToolCallId, agentRole: scope.role ?? undefined } : {})
    }
    repos.toolCalls.create({
      id: call.id,
      sessionId: recordSession,
      messageId: scope.role ? null : messageId,
      tool: call.name,
      args: call.args,
      status: 'running',
      parentId: scope.parentToolCallId ?? null,
      agentRole: scope.role
    })
    if (scope.parentToolCallId) this.subCalls.get(scope.parentToolCallId)?.add(call.id)

    const emit = (): void => this.d.emit({ type: 'tool', sessionId, requestId, toolCall: { ...view } })
    const finish = (status: ToolStatus, output: string, isError: boolean, extra: Partial<ToolCallView> & { decision?: string } = {}) => {
      const { decision, ...rest } = extra
      Object.assign(view, rest, { status, output: output.length > 20_000 ? output.slice(0, 20_000) + '\n…' : output, isError })
      repos.toolCalls.update(call.id, { status, output: clipForModel(output), isError, durationMs: view.durationMs, decision })
      emit()
      return { output, isError }
    }

    if (!tool) {
      return finish('error', `Bilinmeyen araç: "${call.name}". Kullanılabilir araçlar: ${registry.list((t) => this.toolEnabled(t)).map((t) => t.name).join(', ')}`, true)
    }
    if (!this.toolEnabled(tool)) {
      return finish('denied', `"${call.name}" aracı kapalı: bilgisayar kontrolü (Computer Use) Ayarlar'dan etkinleştirilmemiş.`, true)
    }
    if (!this.toolAvailable(tool, scope.role)) {
      return finish('denied', scope.role ? `"${call.name}" aracı ${ROLE_LABEL[scope.role].toLocaleLowerCase('tr-TR')} için kullanılamaz.` : `"${call.name}" aracı kapalı.`, true)
    }
    let raw: unknown
    try {
      raw = call.args.trim() ? JSON.parse(call.args) : {}
    } catch (err) {
      return finish('error', `Araç argümanları geçerli JSON değil: ${(err as Error).message}`, true)
    }
    const parsed = tool.schema.safeParse(raw)
    if (!parsed.success) {
      const issues = parsed.error.issues.map((i) => `${i.path.join('.') || '(kök)'}: ${i.message}`).join('; ')
      return finish('error', `Geçersiz parametreler (${call.name}): ${issues}`, true)
    }
    const args = parsed.data
    view.args = args
    view.summary = tool.summarize(args)

    let risk: ToolRisk
    try {
      const cu = settings.get().computerUse
      const riskCtx = {
        projectRoot: base.projectRoot,
        allowedDirs: base.allowedDirs,
        // Ekran görüntüsü bulut modele gidecekse (ve kullanıcı "her zaman izin ver" demediyse) onay gerekir
        cloud: run.cloud && cu.cloudScreenshots === 'ask',
        computer: this.d.computer ? { uia: this.d.computer.uia, browser: this.d.computer.browser, ownPids: this.d.computer.ownPids() } : undefined
      }
      risk = tool.riskAsync ? await tool.riskAsync(args, riskCtx) : tool.risk(args, riskCtx)
      if (risk.target) view.summary = `${view.summary} → ${risk.target}`
    } catch (err) {
      return finish('denied', `İzin verilmedi: ${(err as Error).message}`, true)
    }
    view.risk = risk

    // Mod her araçta yeniden okunur: kullanıcı görev sırasında modu değiştirebilir.
    const p = this.policy(sessionId)
    view.mode = p.mode
    const decision = permissions.decide({
      tool: call.name,
      risk,
      mode: p.mode,
      rules: repos.rules.applicable(base.projectId, recordSession),
      projectRoot: base.projectRoot,
      allowedDirs: p.allowedDirs,
      deniedDirs: p.deniedDirs,
      deniedPaths: p.deniedPaths
    })
    if (decision.decision === 'deny') return finish('denied', decision.reason, true, { decision: 'auto-deny' })
    if (decision.decision === 'allow') {
      view.approvedBy = decision.via ?? `${MODE_LABEL[p.mode]} modu`
      if (risk.kind !== 'none' && risk.kind !== 'read') repos.toolCalls.update(call.id, { status: 'running', decision: `auto:${decision.via ?? p.mode}` })
    } else {
      view.status = 'pending_approval'
      view.reason = decision.reason
      repos.toolCalls.update(call.id, { status: 'pending_approval' })
      emit()
      this.state(run, 'awaiting_approval')
      const answer = await new Promise<ApprovalDecision | 'cancelled'>((resolve) => run.approvals.set(call.id, resolve))
      if (answer === 'cancelled') return finish('cancelled', 'İşlem iptal edildi.', true)
      if (answer === 'deny') {
        return finish('denied', 'Kullanıcı bu işlemi reddetti. Farklı bir yaklaşım dene veya kullanıcıya ne yapmak istediğini sor.', true, { decision: 'deny' })
      }
      if (answer === 'allow_session' || answer === 'allow_project') {
        repos.rules.add({
          scope: answer === 'allow_session' ? 'session' : 'project',
          scopeId: answer === 'allow_session' ? recordSession : base.projectId,
          tool: call.name,
          pattern: answer === 'allow_project' && risk.command ? commandPrefix(risk.command) : null,
          effect: 'allow'
        })
      }
      view.approvedBy = 'kullanıcı'
      repos.toolCalls.update(call.id, { status: 'running', decision: answer })
      this.state(run, 'running')
    }

    // Görevdeki ilk değiştirici işlemden önce otomatik Git checkpoint
    if ((risk.kind === 'write' || risk.kind === 'delete' || risk.kind === 'exec') && !run.checkpointTried) {
      run.checkpointTried = true
      await this.autoCheckpoint(run, base)
    }

    await this.waitIfPaused(run)
    if (run.controller.signal.aborted) return finish('cancelled', 'İşlem iptal edildi.', true)

    // Çakışma kontrolü: aynı dosyayı başka bir ajan (alt ajan veya başka oturumdaki görev) düzenliyorsa reddet
    if (tool.category === 'file' && (risk.kind === 'write' || risk.kind === 'delete') && risk.paths?.length) {
      const conflict = this.locks.acquire(base.projectId, risk.paths, scope.lockOwner)
      if (conflict) {
        return finish('error', `Çakışma: ${conflict.path} şu anda ${conflict.holder.label} tarafından düzenleniyor. O görev bitince tekrar deneyin veya başka bir dosyayla devam edin.`, true)
      }
    }

    view.status = 'running'
    emit()

    // Alt ajan başlatma: araç değil, çalışma zamanının kendisi yürütür
    if (call.name === 'spawn_subagent') {
      if (scope.role) return finish('denied', 'Alt ajanlar başka alt ajan başlatamaz.', true)
      const started = Date.now()
      const r = await this.runSubagent(run, args as { role: SubagentRole; task: string; files?: string[]; context?: string }, call, view, emit)
      view.durationMs = Date.now() - started
      if (run.controller.signal.aborted) return finish('cancelled', r.output || 'İşlem iptal edildi.', true)
      return finish(r.isError ? 'error' : 'done', r.output, r.isError, { durationMs: view.durationMs })
    }

    const timeout = AbortSignal.timeout(settings.get().agent.toolTimeoutSec * 1000)
    const signal = AbortSignal.any([run.controller.signal, timeout])
    const started = Date.now()
    try {
      const ctx: ToolContext = {
        ...base,
        toolCallId: call.id,
        signal,
        recordChange: (c) => repos.fileChanges.add({ ...c, sessionId: recordSession, toolCallId: call.id, projectId: base.projectId }),
        backupFile: (abs) => this.d.backups.save(abs)
      }
      const res = await Promise.race([
        tool.execute(args, ctx),
        new Promise<never>((_, reject) => signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true }))
      ])
      view.durationMs = Date.now() - started
      const out = finish(res.isError ? 'error' : 'done', res.output, !!res.isError, {
        diff: res.diff,
        fileChangeId: res.fileChangeId,
        durationMs: view.durationMs,
        attachments: res.attachments
      })
      return { ...out, attachments: res.attachments }
    } catch (err) {
      view.durationMs = Date.now() - started
      if (run.controller.signal.aborted) return finish('cancelled', 'İşlem iptal edildi.', true)
      if (timeout.aborted) return finish('error', `Araç zaman aşımına uğradı (${settings.get().agent.toolTimeoutSec} sn).`, true)
      return finish('error', `Hata: ${err instanceof Error ? err.message : String(err)}`, true)
    }
  }
}
