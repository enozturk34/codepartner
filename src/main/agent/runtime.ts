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
import { buildHistory } from './history'
import { buildAgentPrompt, CHAT_ONLY_PROMPT } from './prompt'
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
      cloud: false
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
    const { repos, settings, catalog, registry } = this.d
    const { sessionId, requestId } = run
    const signal = run.controller.signal
    const agent = settings.get().agent
    let partial = ''
    let lastMeta: MessageMeta = {}

    try {
      const session = repos.sessions.get(sessionId)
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
      // Bilgisayar kontrolü araçları yalnızca özellik açıkken modele sunulur
      const cu = settings.get().computerUse
      const computerOn = cu.enabled && !!this.d.computer
      const specs = registry.toOpenAI((t) => this.toolEnabled(t))
      const vision = model?.capabilities.vision === 'yes'
      run.cloud = provider.locality === 'cloud'

      let protocol: 'native' | 'text' | 'none' = !agent.toolsEnabled
        ? 'none'
        : agent.protocol === 'native'
          ? 'native'
          : agent.protocol === 'text'
            ? 'text'
            : model?.capabilities.tools === 'yes'
              ? 'native'
              : 'text'
      const systemFor = async (): Promise<string> =>
        protocol === 'none'
          ? CHAT_ONLY_PROMPT
          : buildAgentPrompt({
              projectName: project.name,
              files,
              textProtocol: protocol === 'text' ? buildTextProtocolPrompt(specs) : null,
              computerUse: computerOn ? { browser: cu.browser, desktop: cu.desktop, vision } : null
            })
      let system = await systemFor()
      const budget = Math.floor((model?.capabilities.contextLength ?? DEFAULT_CONTEXT) * 0.75)

      const toolCtx: Omit<ToolContext, 'toolCallId' | 'signal'> = {
        projectRoot: root,
        projectId: project.id,
        sessionId,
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
            ? {
                uia: this.d.computer.uia,
                browser: this.d.computer.browser,
                saveImage: (png) => this.d.computer!.attachments.save(png),
                vision
              }
            : undefined,
        setPlan: (steps) => {
          this.plans.set(sessionId, steps)
          this.d.emit({ type: 'plan', sessionId, requestId, steps })
        }
      }

      let final: Message | null = null
      for (let step = 1; ; step++) {
        if (signal.aborted) break
        run.step = step
        if (step > agent.maxSteps) {
          final = repos.messages.add(
            sessionId,
            'assistant',
            `Maksimum adım sınırına (${agent.maxSteps}) ulaşıldı ve görev durduruldu. Devam etmemi isterseniz "devam" yazın; sınırı Ayarlar → Agent ayarları'ndan değiştirebilirsiniz.`,
            { providerId, modelId, finishReason: 'max_steps' }
          )
          break
        }
        await this.waitIfPaused(run)
        if (signal.aborted) break
        this.state(run, 'running')

        const history = buildHistory(repos.messages.list(sessionId), protocol, system, budget, {
          vision,
          loadImage: (id) => this.d.computer?.attachments.read(id)?.toString('base64') ?? null
        })
        let text = ''
        partial = ''
        let calls: ToolCallRef[] = []
        const meta: MessageMeta = { providerId, modelId, protocol: protocol === 'none' ? undefined : protocol }
        lastMeta = meta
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
              partial = text
              this.d.emit({ type: 'text', sessionId, requestId, delta: ev.delta })
            } else if (ev.type === 'reasoning') {
              this.d.emit({ type: 'reasoning', sessionId, requestId, delta: ev.delta })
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
          final = repos.messages.add(sessionId, 'assistant', text, { ...meta, cancelled: true })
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

        const assistant = repos.messages.add(sessionId, 'assistant', content, meta)
        partial = ''
        if (!calls.length && !parseErrors.length) {
          final = assistant
          break
        }
        this.d.emit({ type: 'message', sessionId, requestId, message: assistant })

        if (parseErrors.length) {
          const m = repos.messages.add(sessionId, 'tool', `Araç çağrısı ayrıştırılamadı: ${parseErrors.join('; ')}. Biçimi düzeltip tekrar dene.`, {
            toolName: 'tool_call',
            isError: true
          })
          this.d.emit({ type: 'message', sessionId, requestId, message: m })
        }

        for (const call of calls) {
          if (signal.aborted) break
          const result = await this.runTool(run, call, assistant.id, toolCtx)
          const m = repos.messages.add(sessionId, 'tool', clipForModel(result.output), {
            toolCallId: call.id,
            toolName: call.name,
            ...(result.attachments?.length ? { attachments: result.attachments } : {}),
            isError: result.isError
          })
          this.d.emit({ type: 'message', sessionId, requestId, message: m })
        }
      }

      this.d.emit({ type: 'done', sessionId, requestId, message: final })
    } catch (err) {
      const error = err instanceof Error ? err.message : String(err)
      if (signal.aborted) {
        const message = repos.messages.add(sessionId, 'assistant', partial, { ...lastMeta, cancelled: true })
        this.d.emit({ type: 'done', sessionId, requestId, message })
        return
      }
      log.error('ajan hatası', error)
      let message: Message | null = null
      try {
        message = repos.messages.add(sessionId, 'assistant', partial, { ...lastMeta, error })
      } catch (dbErr) {
        log.error('hata mesajı kaydedilemedi', dbErr)
      }
      this.d.emit({ type: 'error', sessionId, requestId, error, message })
    }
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
    base: Omit<ToolContext, 'toolCallId' | 'signal'>
  ): Promise<{ output: string; isError: boolean; attachments?: string[] }> {
    const { repos, registry, permissions, settings } = this.d
    const { sessionId, requestId } = run
    const tool = registry.get(call.name)
    const view: ToolCallView = {
      id: call.id,
      sessionId,
      name: call.name,
      args: call.args,
      summary: call.name,
      status: 'running',
      risk: { kind: 'none', scope: 'project' }
    }
    repos.toolCalls.create({ id: call.id, sessionId, messageId, tool: call.name, args: call.args, status: 'running' })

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
      rules: repos.rules.applicable(base.projectId, sessionId),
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
          scopeId: answer === 'allow_session' ? sessionId : base.projectId,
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
    view.status = 'running'
    emit()

    const timeout = AbortSignal.timeout(settings.get().agent.toolTimeoutSec * 1000)
    const signal = AbortSignal.any([run.controller.signal, timeout])
    const started = Date.now()
    try {
      const ctx: ToolContext = {
        ...base,
        toolCallId: call.id,
        signal,
        recordChange: (c) => repos.fileChanges.add({ ...c, sessionId, toolCallId: call.id, projectId: base.projectId }),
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
