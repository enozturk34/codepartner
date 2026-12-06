import { app, dialog, shell, type BrowserWindow } from 'electron'
import path from 'node:path'
import os from 'node:os'
import { existsSync, mkdirSync, realpathSync, statSync } from 'node:fs'
import { revertChange, revertSession } from '../changes/revert'
import { createCheckpoint, restoreCheckpoint } from '../changes/checkpoints'
import { readFile, writeFile, mkdir, access } from 'node:fs/promises'
import type { AccountUsageReport, AppInfo, ChatAttachment, ChatAttachmentDraft, PermissionMode, ToolCallView, ToolRisk } from '@shared/types'
import type { ChatAttachmentStore } from '../attachments/chat-attachments'
import { CLAUDE_CODE_PROVIDER } from '@shared/types'
import type { SpeechToText } from '../voice/speech-to-text'
import type { IpcRouter } from './router'
import { invokeSchemas as S, sendSchemas as T } from './schemas'
import type { Repos } from '../persistence/repositories'
import type { SettingsService } from '../settings'
import type { PtyManager } from '../terminal/pty-manager'
import { listShells } from '../terminal/shells'
import { detectWsl, wslPickerDefaultPath } from '../wsl'
import { DEFAULT_TITLE, type AgentRuntime } from '../agent/runtime'
import type { ModelCatalog } from '../providers/catalog'
import type { ToolRegistry } from '../tools/registry'
import { probeProvider } from '../providers/local-providers'
import { resolveWithinRoot, validateProjectRoot } from '../security/paths'
import type { CustomProviderRecord } from '../persistence/repositories'
import type { ProviderRegistry } from '../providers/registry'
import { secretNameFor } from '../providers/registry'
import type { SecretStore } from '../security/secrets'
import type { BrowserManager } from '../computer/browser'
import type { AttachmentStore } from '../computer/attachments'
import type { McpManager } from '../mcp/manager'
import { commandText, listCommands, listSkills } from '../agent/extensions'
import type { SkillView } from '@shared/types'
import { fetchOpenRouterAccount, testOpenRouterKey } from '../providers/openrouter'
import { claudeSubscriptionUsage, codepartnerSpend, lastClaudeRateLimit } from '../usage/accounts'
import type { CustomProvider, ModelRef, ProviderStatus } from '@shared/types'
import { agentDetail, buildSummary, listAgents } from '../usage/summary'
import { computePerformance } from '../usage/performance'
import { cacheAnalytics } from '../usage/cache-analytics'
import { unifiedCost } from '../usage/unified'
import { BENCHMARK_TASKS, BenchmarkRunner } from '../usage/benchmark'
import type { CreativeRegistry } from '../creative/registry'
import { CreativeError } from '../creative/adapter'
import { CLAUDE_INSTALL_URL, subscriptionDisabledReason, claudeLogout, currentClaudeWsl, openOfficialLogin, subscriptionCompliance, type ClaudeCliStatus, type SignatureInfo } from '../providers/claude-agent'
import { isFreeCloudModel, type DescriptionTranslator } from '../providers/description-translator'
import type { ProjectMemoryService } from '../agent/project-memory'
import { createLogger } from '../logger'
import { mt } from '../agent/orchestrator/i18n'
import { registerProjectMemoryPanel } from './project-memory-ipc'

const memLog = createLogger('project-memory')

/**
 * Proje hafızası kancası arka planda çalışır: IPC yanıtını geciktirmez, hatası proje açılışını engellemez.
 * Model çağrısı yapmaz; yalnızca yerel dosya sistemi.
 */
function memoryHook(name: string, fn: () => unknown): void {
  setImmediate(() => {
    try {
      fn()
    } catch (err) {
      memLog.warn(`${name} başarısız: ${err instanceof Error ? err.message : String(err)}`)
    }
  })
}

export interface MainContext {
  /** Aşama 10.8: yaratıcı yetenek kaydı (testlerde olmayabilir) */
  creative?: CreativeRegistry
  repos: Repos
  settings: SettingsService
  ptys: PtyManager
  agent: AgentRuntime
  catalog: ModelCatalog
  registry: ToolRegistry
  providers: ProviderRegistry
  secrets: SecretStore
  computer: { browser: BrowserManager; attachments: AttachmentStore; stopShortcut: () => string | null }
  /** Claude Agent (9.2): CLI durumu (önbellekli) */
  claudeCli: (refresh?: boolean) => Promise<ClaudeCliStatus>
  /** Claude Code ikili dosyasının Authenticode imzası (9.7, önbellekli) */
  claudeSignature: (path: string) => Promise<SignatureInfo>
  mcp: McpManager
  /** 1.0.2: sohbete eklenen dosyalar */
  chatAttachments?: ChatAttachmentStore
  /** 1.0.2: sesli mesaj (yerel Whisper) */
  speech?: SpeechToText
  /** OpenRouter katalog açıklamalarının yerel modelle Türkçe çevirisi (testlerde olmayabilir) */
  translator?: DescriptionTranslator
  /** Proje hafızası (T3): proje ekleme/açma kancaları (iskelet, tarama). Testlerde olmayabilir */
  projectMemory?: ProjectMemoryService
  getWindow: () => BrowserWindow | null
  appInfo: () => AppInfo
}

const MAX_EDITOR_BYTES = 5 * 1024 * 1024

const GENERAL_FOLDER_NAME = 'CodePartner Sohbetleri'
const GENERAL_PROJECT_NAME = 'Genel sohbetler'

export function registerIpc(router: IpcRouter, ctx: MainContext): void {
  const { repos, settings, ptys, agent, catalog, registry, providers, secrets } = ctx

  const withKeyFlag = (c: CustomProviderRecord): CustomProvider => ({ ...c, hasKey: providers.hasKey(c.id) })
  const rememberModel = (ref: ModelRef): void => {
    // Claude Code CLI son kullanılan model listesine girmez (o liste yalnızca sağlayıcı modelleri)
    if (ref.providerId === 'claude-agent') return
    const rest = settings.get().recentModels.filter((r) => !(r.providerId === ref.providerId && r.modelId === ref.modelId))
    settings.update({ recentModels: [ref, ...rest].slice(0, 12) })
  }

  // ---------- Uygulama ----------
  router.handle('app:info', S['app:info'], () => ctx.appInfo())
  router.handle('app:openUserData', S['app:openUserData'], async () => {
    await shell.openPath(app.getPath('userData'))
  })

  // ---------- Ayarlar ----------
  router.handle('settings:get', S['settings:get'], () => settings.get())
  router.handle('settings:update', S['settings:update'], (patch) => settings.update(patch))

  // ---------- Projeler ----------
  // Klasör varlığı asenkron ve zaman aşımlı denetlenir: \wsl.localhost\… gibi ağ/WSL yollarında senkron existsSync
  // ana süreci saniyelerce kilitleyip pencereyi "Yanıt Vermiyor" yapıyordu. Yanıt gelmezse son bilinen durum kullanılır.
  const missingCache = new Map<string, boolean>()
  const pathMissing = async (dir: string): Promise<boolean> => {
    const check = access(dir).then(() => false, () => true).then((m) => (missingCache.set(dir, m), m))
    const timeout = new Promise<boolean>((r) => setTimeout(() => r(missingCache.get(dir) ?? false), 1500).unref())
    return Promise.race([check, timeout])
  }
  router.handle('projects:list', S['projects:list'], async () => {
    const list = repos.projects.list()
    const missing = await Promise.all(list.map((p) => pathMissing(p.path)))
    return list.map((p, i) => (missing[i] ? { ...p, missing: true } : p))
  })
  router.handle('projects:pickAndAdd', S['projects:pickAndAdd'], async () => {
    const win = ctx.getWindow()
    // WSL seçiliyse pencere dağıtımın \\wsl$\<dağıtım>\home konumunda açılır (yol seçimi doğru ortamdan başlar)
    const opts = { title: mt('mm5.reg.pickProject'), properties: ['openDirectory' as const, 'createDirectory' as const], defaultPath: wslPickerDefaultPath() }
    const res = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts)
    const picked = res.filePaths[0]
    if (res.canceled || !picked) return null
    // Yol renderer'dan değil, işletim sistemi diyaloğundan gelir; yine de gerçek yol doğrulanır.
    const real = validateProjectRoot(picked)
    const p = repos.projects.upsert(path.basename(real), real)
    // Boş klasör (yeni proje) → minimal AGENTS.md / CODEPARTNER.md / .codepartner; dolu klasör → tarama. Mevcut dosyalara dokunulmaz.
    if (ctx.projectMemory) memoryHook('proje ekleme', () => ctx.projectMemory!.onProjectAdded(real))
    return p
  })
  // 1.0.9: klasör seçmeden sohbet. Uygulamanın kendi çalışma klasörü kullanılır; ajanın oluşturduğu dosyalar orada kalır
  // (kullanıcı Belgeler'den bulur) ve bütün araçlar yine bir proje kökü içinde, aynı izin kurallarıyla çalışır.
  router.handle('projects:general', S['projects:general'], () => {
    // CODEPARTNER_GENERAL_DIR: testler kullanıcının gerçek Belgeler klasörüne dokunmasın
    const dir = process.env.CODEPARTNER_GENERAL_DIR || path.join(app.getPath('documents'), GENERAL_FOLDER_NAME)
    mkdirSync(dir, { recursive: true })
    const real = validateProjectRoot(dir)
    return repos.projects.upsert(GENERAL_PROJECT_NAME, real)
  })
  router.handle('projects:open', S['projects:open'], ({ id }) => {
    const found = repos.projects.get(id)
    if (!existsSync(found.path)) throw new Error(mt('mm5.reg.projectMissing', { path: found.path }))
    const p = repos.projects.touch(id)
    // Proje MCP sunucuları (.mcp.json): onaylıysa arka planda bağlanır; açılışı yavaşlatmaz
    void ctx.mcp.syncProject(p.id, p.path).catch(() => {})
    // Talimat/mimari/doküman taraması (imza değişmediyse önbellekten; proje klasörüne yazmaz)
    if (ctx.projectMemory) memoryHook('proje açılış taraması', () => ctx.projectMemory!.onProjectOpened(p.path))
    return p
  })
  router.handle('projects:setPinned', S['projects:setPinned'], ({ id, pinned }) => repos.projects.setPinned(id, pinned))
  // Yalnızca CodePartner kaydı silinir (oturumlar, hafıza vb. ON DELETE CASCADE); diskteki klasöre dokunulmaz
  router.handle('projects:remove', S['projects:remove'], async ({ id }) => {
    repos.projects.get(id)
    if (repos.sessions.listByProject(id).some((s) => agent.isBusy(s.id))) throw new Error(mt('mm5.reg.projectBusy'))
    await ctx.mcp.forgetProject(id)
    repos.projects.remove(id)
  })
  router.handle('projects:reveal', S['projects:reveal'], async ({ id }) => {
    const p = repos.projects.get(id)
    const err = await shell.openPath(p.path)
    if (err) throw new Error(err)
  })

  // ---------- Oturumlar ----------
  router.handle('sessions:list', S['sessions:list'], ({ projectId }) => repos.sessions.listByProject(projectId))
  router.handle('sessions:listAll', S['sessions:listAll'], () => repos.sessions.listAll())
  router.handle('sessions:create', S['sessions:create'], ({ projectId, model }) => {
    repos.projects.get(projectId)
    const m = model ?? settings.get().defaultModel
    return repos.sessions.create(projectId, DEFAULT_TITLE, m?.providerId ?? null, m?.modelId ?? null)
  })
  router.handle('sessions:rename', S['sessions:rename'], ({ id, title }) => repos.sessions.rename(id, title))
  router.handle('sessions:setModel', S['sessions:setModel'], ({ id, model, cloudAck }) => {
    const current = repos.sessions.get(id)
    // Yerel modelden buluta (veya başka bir bulut sağlayıcısına) geçiş açık kullanıcı onayı gerektirir.
    if (providers.isCloud(model.providerId) && current.providerId !== model.providerId && !cloudAck) {
      throw Object.assign(new Error(mt('mm5.reg.cloudAckModel')), { code: 'CLOUD_ACK_REQUIRED' })
    }
    if (agent.isBusy(id)) throw new Error(mt('mm5.reg.modelBusy'))
    const s = repos.sessions.setModel(id, model.providerId, model.modelId)
    rememberModel(model)
    // Model seçicide Claude Code için verilen bulut onayı, Claude'a veri gönderme onayıdır (ayrıca sorulmaz)
    if (model.providerId === CLAUDE_CODE_PROVIDER && cloudAck && !settings.get().claudeAgent.dataAck) settings.update({ claudeAgent: { dataAck: true } })
    return s
  })
  router.handle('sessions:delete', S['sessions:delete'], ({ id }) => {
    if (agent.isBusy(id)) throw new Error(mt('mm5.reg.sessionDeleteBusy'))
    repos.sessions.remove(id)
  })
  router.handle('sessions:fork', S['sessions:fork'], ({ id, messageId }) => {
    // Ajan çalışırken yarım kalmış adım kopyalanmasın
    if (agent.isBusy(id)) throw new Error(mt('mm5.reg.sessionBranchBusy'))
    return repos.sessions.fork(id, messageId ?? null)
  })
  router.handle('sessions:setPinned', S['sessions:setPinned'], ({ id, pinned }) => repos.sessions.setPinned(id, pinned))
  router.handle('sessions:setArchived', S['sessions:setArchived'], ({ id, archived }) => repos.sessions.setArchived(id, archived))
  router.handle('messages:list', S['messages:list'], ({ sessionId }) => repos.messages.list(sessionId))

  // ---------- Sağlayıcılar ----------
  router.handle('providers:status', S['providers:status'], ({ refresh }) => catalog.status(!!refresh))
  router.handle('providers:test', S['providers:test'], async ({ providerId, baseUrl }): Promise<ProviderStatus> => {
    if (providerId === 'ollama' || providerId === 'lmstudio') {
      return probeProvider(providerId, (baseUrl ?? settings.get().providers[providerId].baseUrl).replace(/\/+$/, ''), true)
    }
    catalog.invalidate()
    const all = await catalog.status(true)
    const st = all.find((s) => s.providerId === providerId)
    if (!st) throw new Error(mt('mm5.reg.providerNotFound'))
    if (providerId === 'openrouter' && st.hasKey) {
      // Anahtarın kendisini de doğrula (GET /key)
      try {
        await testOpenRouterKey(settings.get().providers.openrouter.baseUrl, providers.resolve('openrouter').apiKey()!)
      } catch (err) {
        return { ...st, connected: false, error: err instanceof Error ? err.message : String(err) }
      }
    }
    return st
  })
  router.handle('providers:catalog', S['providers:catalog'], ({ refresh }) => catalog.openRouterCatalog(!!refresh))
  router.handle('providers:setKey', S['providers:setKey'], async ({ providerId, key }) => {
    if (!secrets.available) throw Object.assign(new Error(mt('mm5.reg.encUnavailable')), { code: 'ENCRYPTION_UNAVAILABLE' })
    let keyInfo: Awaited<ReturnType<typeof testOpenRouterKey>> | undefined
    let warning: string | undefined
    if (providerId === 'openrouter') {
      try {
        keyInfo = await testOpenRouterKey(settings.get().providers.openrouter.baseUrl, key)
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err)
        // Geçersiz anahtar kaydedilmez; ağ hatasında kaydedilir ve uyarılır.
        if (/401|geçersiz|invalid api key/i.test(msg)) throw new Error(msg)
        warning = mt('mm5.reg.keyUnverified', { msg })
      }
    } else {
      providers.resolve(providerId) // var olmayan sağlayıcı → hata
    }
    secrets.set(secretNameFor(providerId), key)
    catalog.invalidate()
    return { hasKey: true, keyInfo, warning }
  })
  router.handle('providers:clearKey', S['providers:clearKey'], ({ providerId }) => {
    secrets.delete(secretNameFor(providerId))
    catalog.invalidate()
    return { hasKey: false }
  })
  router.handle('customProviders:list', S['customProviders:list'], () => repos.customProviders.list().map(withKeyFlag))
  router.handle('customProviders:save', S['customProviders:save'], async ({ apiKey, ...p }) => {
    if (apiKey && !secrets.available) throw new Error(mt('mm5.reg.encUnavailable'))
    const saved = repos.customProviders.save(p)
    if (apiKey === null) secrets.delete(secretNameFor(saved.id))
    else if (apiKey) secrets.set(secretNameFor(saved.id), apiKey)
    catalog.invalidate()
    return withKeyFlag(saved)
  })
  router.handle('customProviders:remove', S['customProviders:remove'], ({ id }) => {
    repos.customProviders.remove(id)
    secrets.delete(secretNameFor(id))
    catalog.invalidate()
  })

  // ---------- Sohbet / Ajan ----------
  router.handle('chat:send', S['chat:send'], async ({ sessionId, content, attachments, immediate }) => {
    // "Şimdi gönder": çalışan görevi keser, bitmesini bekler ve mesajı yeni görev olarak hemen başlatır
    if (immediate && agent.isBusy(sessionId)) {
      agent.cancelSession(sessionId)
      await agent.whenIdle(sessionId)
    }
    const { requestId, interjected } = agent.send(sessionId, content, { attachments })
    return { requestId, interjected }
  })

  router.handle('chat:sendQueued', S['chat:sendQueued'], async ({ sessionId, messageId }) => {
    // Sıradaki mesaj: çalışan görev durdurulur, bitmesi beklenir, mesaj yeni görevin isteği olarak başlar (yeniden eklenmez)
    if (agent.isBusy(sessionId)) {
      agent.cancelSession(sessionId)
      await agent.whenIdle(sessionId)
    }
    return { requestId: agent.sendQueued(sessionId, messageId).requestId }
  })

  // ---------- Sohbet ekleri (1.0.2) ----------
  const draftOf = (a: ChatAttachment): ChatAttachmentDraft => (a.kind === 'image' ? { ...a, previewUrl: ctx.chatAttachments?.dataUrl(a.id) ?? undefined } : a)
  router.handle('attachments:pick', S['attachments:pick'], async () => {
    const store = ctx.chatAttachments
    if (!store) throw new Error(mt('mm5.reg.attachUnavailable'))
    const win = ctx.getWindow()
    const opts = {
      title: 'Dosya ekle',
      properties: ['openFile' as const, 'multiSelections' as const],
      filters: [
        { name: 'Desteklenen dosyalar', extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif', 'pdf', 'docx', 'mp3', 'wav', 'm4a', 'ogg', 'opus', 'flac', 'webm', 'txt', 'md', 'csv', 'json', 'xml', 'yaml', 'yml', 'html', 'css', 'js', 'ts', 'tsx', 'py', 'java', 'cs', 'go', 'rs', 'sql', 'log'] },
        { name: mt('mm5.reg.allFiles'), extensions: ['*'] }
      ]
    }
    const res = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts)
    const items: ChatAttachmentDraft[] = []
    const errors: string[] = []
    for (const p of res.canceled ? [] : res.filePaths.slice(0, 10)) {
      try {
        const st = statSync(p)
        if (st.size > 100 * 1024 * 1024) throw new Error(mt('mm5.reg.fileTooBig', { name: path.basename(p) }))
        items.push(draftOf(await store.add(path.basename(p), await readFile(p))))
      } catch (err) {
        errors.push(err instanceof Error ? err.message : String(err))
      }
    }
    if (!res.canceled && res.filePaths.length > 10) errors.push(mt('mm5.reg.maxFiles'))
    return { items, errors }
  })
  router.handle('attachments:add', S['attachments:add'], async ({ name, dataBase64 }) => {
    if (!ctx.chatAttachments) throw new Error(mt('mm5.reg.attachUnavailable'))
    return draftOf(await ctx.chatAttachments.add(name, Buffer.from(dataBase64, 'base64')))
  })
  router.handle('attachments:preview', S['attachments:preview'], ({ id }) => ctx.chatAttachments?.dataUrl(id) ?? null)

  // ---------- Sesli mesaj (1.0.2): yerel Whisper ----------
  router.handle('voice:sttStatus', S['voice:sttStatus'], async ({ refresh }) =>
    ctx.speech ? ctx.speech.status(!!refresh) : { available: false, python: null, model: 'small', reason: mt('mm5.reg.voiceUnavailable') }
  )
  router.handle('voice:transcribe', S['voice:transcribe'], async ({ audioBase64, mime, language }) => {
    if (!ctx.speech) throw new Error(mt('mm5.reg.voiceUnavailable'))
    return ctx.speech.transcribe(Buffer.from(audioBase64, 'base64'), mime, language ?? 'tr')
  })
  router.handle('chat:cancel', S['chat:cancel'], ({ requestId, sessionId }) => {
  let cancelled = requestId ? agent.cancel(requestId) : false
  if (sessionId && agent.cancelSession(sessionId)) cancelled = true
  return { cancelled }
})
  router.handle('agent:approve', S['agent:approve'], ({ toolCallId, decision }) => ({ ok: agent.approve(toolCallId, decision) }))
  router.handle('agent:answer', S['agent:answer'], ({ toolCallId, answer }) => ({ ok: agent.answer(toolCallId, answer) }))
  router.handle('agent:pause', S['agent:pause'], ({ requestId }) => ({ ok: agent.pause(requestId) }))
  router.handle('agent:resume', S['agent:resume'], ({ requestId }) => ({ ok: agent.resume(requestId) }))
  router.handle('agent:plan', S['agent:plan'], ({ sessionId }) => agent.getPlan(sessionId))
  router.handle('tools:list', S['tools:list'], ({ sessionId }) => {
    // Yeniden açılışta araç kartlarını geri kurmak için denetim kaydından görünüm üretilir.
    const changes = new Map(repos.fileChanges.listBySession(sessionId).filter((c) => c.toolCallId).map((c) => [c.toolCallId!, c.id]))
    const images = new Map(
      repos.messages
        .list(sessionId)
        .filter((m) => m.role === 'tool' && m.meta?.toolCallId && m.meta.attachments?.length)
        .map((m) => [m.meta!.toolCallId!, m.meta!.attachments!])
    )
    return repos.toolCalls.listBySession(sessionId).map((r): ToolCallView => {
      let args: unknown = r.args
      let summary = r.tool
      try {
        args = JSON.parse(r.args)
        const def = registry.get(r.tool)
        const parsed = def?.schema.safeParse(args)
        if (def && parsed?.success) summary = def.summarize(parsed.data)
      } catch {
        /* ham argüman gösterilir */
      }
      const risk: ToolRisk = { kind: 'none', scope: 'project' }
      return {
        id: r.id,
        sessionId: r.sessionId,
        name: r.tool,
        args,
        summary,
        // Uygulama kapanırken yarıda kalanlar iptal sayılır
        status: r.status === 'running' || r.status === 'pending_approval' ? (agent.isBusy(sessionId) ? r.status : 'cancelled') : r.status,
        risk,
        output: r.output ?? undefined,
        isError: r.isError,
        durationMs: r.durationMs ?? undefined,
        fileChangeId: changes.get(r.id),
        attachments: images.get(r.id),
        ...(r.parentId ? { parentToolCallId: r.parentId } : {}),
        ...(r.agentRole ? { agentRole: r.agentRole } : {}),
        ...(r.childSessionId ? { childSessionId: r.childSessionId } : {})
      }
    })
  })

  // ---------- Dosyalar (değişiklik günlüğü + editör) ----------
  router.handle('files:changes', S['files:changes'], ({ sessionId }) => repos.fileChanges.listBySession(sessionId))
  router.handle('files:change', S['files:change'], ({ id }) => repos.fileChanges.detail(id))
  router.handle('files:read', S['files:read'], async ({ projectId, path: p }) => {
    const project = repos.projects.get(projectId)
    const abs = resolveWithinRoot(project.path, p)
    if (!existsSync(abs)) throw new Error(mt('mm5.reg.fileNotFound', { path: p }))
    const buf = await readFile(abs)
    if (buf.length > MAX_EDITOR_BYTES) throw new Error(mt('mm5.reg.editorTooBig'))
    if (buf.subarray(0, 8000).includes(0)) throw new Error(mt('mm5.reg.editorBinary'))
    return { path: path.relative(project.path, abs).split(path.sep).join('/'), content: buf.toString('utf8') }
  })
  router.handle('files:write', S['files:write'], async ({ projectId, path: p, content }) => {
    // Kullanıcının editörde yaptığı kayıt: proje içi doğrulanır ve değişiklik günlüğüne yazılır.
    const project = repos.projects.get(projectId)
    const abs = resolveWithinRoot(project.path, p)
    const before = existsSync(abs) ? await readFile(abs, 'utf8') : null
    await mkdir(path.dirname(abs), { recursive: true })
    await writeFile(abs, content, 'utf8')
    const rel = path.relative(project.path, abs).split(path.sep).join('/')
    return repos.fileChanges.add({ sessionId: null, toolCallId: null, projectId, path: rel, op: before === null ? 'create' : 'modify', before, after: content })
  })

  // ---------- Geri alma ----------
  const revertCtx = (projectId: string) => ({
    projectRoot: realpathSync.native(repos.projects.get(projectId).path),
    allowedDirs: settings.get().permissions.allowedDirs
  })
  router.handle('files:revert', S['files:revert'], async ({ id, force }) => {
    const c = repos.fileChanges.get(id)
    if (c.sessionId && agent.isBusy(c.sessionId)) throw new Error(mt('mm5.reg.revertBusy'))
    return revertChange(repos.fileChanges, id, revertCtx(c.projectId), !!force)
  })
  router.handle('files:revertSession', S['files:revertSession'], async ({ sessionId }) => {
    if (agent.isBusy(sessionId)) throw new Error(mt('mm5.reg.revertBusy'))
    const s = repos.sessions.get(sessionId)
    return revertSession(repos.fileChanges, sessionId, revertCtx(s.projectId!))
  })

  // ---------- İzinler ----------
  const requireAck = (mode: PermissionMode | null | undefined, ack: boolean | undefined): void => {
    if (mode === 'bypass' && !ack) {
      throw Object.assign(new Error(mt('mm5.reg.skipAck')), { code: 'ACK_REQUIRED' })
    }
  }
  router.handle('sessions:setMode', S['sessions:setMode'], ({ id, mode, acknowledged }) => {
    requireAck(mode, acknowledged)
    return repos.sessions.setMode(id, mode)
  })
  router.handle('projects:updateSettings', S['projects:updateSettings'], ({ id, patch, acknowledged }) => {
    requireAck(patch.defaultMode, acknowledged)
    const p = repos.projects.get(id)
    return repos.projects.updateSettings(id, { ...p.settings, ...patch })
  })
  router.handle('permissions:setDefaultMode', S['permissions:setDefaultMode'], ({ mode, acknowledged }) => {
    requireAck(mode, acknowledged)
    return settings.update({ permissions: { defaultMode: mode } })
  })
  router.handle('permissions:rules', S['permissions:rules'], () => repos.rules.list())
  router.handle('permissions:addRule', S['permissions:addRule'], (r) => repos.rules.add(r))
  router.handle('permissions:removeRule', S['permissions:removeRule'], ({ id }) => repos.rules.remove(id))
  router.handle('permissions:pickDir', S['permissions:pickDir'], async ({ list }) => {
    const win = ctx.getWindow()
    const opts = { title: list === 'allowed' ? mt('mm5.reg.pickAllowed') : mt('mm5.reg.pickDenied'), properties: ['openDirectory' as const] }
    const res = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts)
    const picked = res.filePaths[0]
    if (res.canceled || !picked) return settings.get()
    // İzinli dizin olarak sürücü kökü veya sistem klasörü eklenemez
    const real = list === 'allowed' ? validateProjectRoot(picked) : realpathSync.native(picked)
    const perms = settings.get().permissions
    const key = list === 'allowed' ? 'allowedDirs' : 'deniedDirs'
    if (perms[key].some((d) => d.toLowerCase() === real.toLowerCase())) return settings.get()
    return settings.update({ permissions: { [key]: [...perms[key], real] } })
  })
  router.handle('permissions:removeDir', S['permissions:removeDir'], ({ list, path: dir }) => {
    const key = list === 'allowed' ? 'allowedDirs' : 'deniedDirs'
    return settings.update({ permissions: { [key]: settings.get().permissions[key].filter((d) => d !== dir) } })
  })
  router.handle('permissions:history', S['permissions:history'], ({ limit }) => repos.history(limit))
  router.handle('permissions:reset', S['permissions:reset'], () => {
    repos.rules.clear()
    for (const p of repos.projects.list()) repos.projects.updateSettings(p.id, { ...p.settings, defaultMode: null, deniedPaths: [] })
    return settings.update({ permissions: { defaultMode: 'ask', allowedDirs: [], deniedDirs: [] } })
  })

  // ---------- Bağlam sıkıştırma ve hafıza ----------
  router.handle('chat:compact', S['chat:compact'], async ({ sessionId }) => {
    const m = await agent.compactNow(sessionId)
    return { compacted: !!m, messageCount: m?.meta?.summary?.messageCount ?? 0 }
  })
  router.handle('memory:list', S['memory:list'], ({ projectId }) => repos.memory.list(projectId))
  router.handle('memory:add', S['memory:add'], ({ projectId, kind, content }) => {
    repos.projects.get(projectId)
    return repos.memory.add({ projectId, kind, content, source: 'user' })
  })
  router.handle('memory:update', S['memory:update'], ({ id, content }) => repos.memory.update(id, content))
  router.handle('memory:remove', S['memory:remove'], ({ id }) => repos.memory.remove(id))

  // ---------- Proje Hafızası paneli (T4) ----------
  registerProjectMemoryPanel(router, ctx)

  // ---------- MCP ----------
  router.handle('mcp:list', S['mcp:list'], () => ({ servers: repos.mcpServers.list().map((s) => ctx.mcp.config(s)), status: ctx.mcp.status() }))
  router.handle('mcp:save', S['mcp:save'], async ({ secrets: sec, ...s }) => {
    if (sec && Object.values(sec).some((v) => v !== null) && !secrets.available) throw new Error(mt('mm5.reg.encUnavailableSecrets'))
    const saved = repos.mcpServers.save({
      id: s.id,
      name: s.name,
      transport: s.transport,
      command: s.transport === 'stdio' ? (s.command ?? null) : null,
      args: s.transport === 'stdio' ? s.args : [],
      url: s.transport === 'http' ? (s.url ?? null) : null,
      enabled: s.enabled
    })
    ctx.mcp.updateSecrets(saved.id, sec)
    return ctx.mcp.connect(saved.id)
  })
  router.handle('mcp:remove', S['mcp:remove'], async ({ id }) => {
    await ctx.mcp.disconnect(id)
    ctx.mcp.updateSecrets(id, Object.fromEntries(ctx.mcp.secretKeys(id).map((k) => [k, null])))
    ctx.mcp.clearAuth(id)
    repos.mcpServers.remove(id)
  })
  router.handle('mcp:reconnect', S['mcp:reconnect'], ({ id }) => ctx.mcp.connect(id))
  router.handle('mcp:authorize', S['mcp:authorize'], ({ id }) => ctx.mcp.authorize(id))
  router.handle('providers:accountBlocks', S['providers:accountBlocks'], () => ({ openrouterFree: agent.router.accountBlockReason({ providerId: 'openrouter', modelId: '*' }, true) }))

  // ---------- Skills ve özel komutlar (proje + kullanıcı; .claude uyumlu) ----------
  const home = os.homedir()
  const rootOf = (projectId?: string): string | null => (projectId ? repos.projects.get(projectId).path : null)
  const skillViews = (projectId?: string): SkillView[] => {
    const off = settings.get().skills.disabled
    return listSkills(rootOf(projectId), home).map((s) => ({ key: s.key, name: s.name, description: s.description, scope: s.scope, compat: s.compat, dir: s.dir, enabled: !off.includes(s.key) }))
  }
  router.handle('skills:list', S['skills:list'], ({ projectId }) => skillViews(projectId))
  router.handle('skills:setEnabled', S['skills:setEnabled'], ({ key, enabled }) => {
    const cur = settings.get().skills.disabled.filter((k) => k !== key)
    settings.update({ skills: { disabled: enabled ? cur : [...cur, key] } })
  })
  router.handle('skills:openDir', S['skills:openDir'], async ({ projectId, key }) => {
    const sk = key ? skillViews(projectId).find((s) => s.key === key) : null
    const dir = sk ? sk.dir : path.join(home, '.codepartner', 'skills')
    await mkdir(dir, { recursive: true })
    const err = await shell.openPath(dir)
    if (err) throw new Error(err)
  })
  router.handle('skills:create', S['skills:create'], async ({ name, description }) => {
    const dir = path.join(home, '.codepartner', 'skills', name)
    if (existsSync(dir)) throw new Error(`Bu adla bir skill zaten var: ${dir}`)
    await mkdir(dir, { recursive: true })
    const body = ['---', `name: ${name}`, `description: ${description.replace(/\r?\n/g, ' ')}`, '---', '', `# ${name}`, '', 'Bu skill yüklendiğinde ajanın izleyeceği talimatları buraya yazın:', '', '1. …', ''].join('\n')
    await writeFile(path.join(dir, 'SKILL.md'), body, 'utf8')
    const v = skillViews().find((s) => s.dir === dir) ?? skillViews().find((s) => s.name === name)
    if (!v) throw new Error(mt('mm5.reg.skillUnreadable'))
    void shell.openPath(dir)
    return v
  })
  router.handle('commands:list', S['commands:list'], ({ projectId }) => listCommands(rootOf(projectId), home).map((c) => ({ name: c.name, description: c.description, argumentHint: c.argumentHint, scope: c.scope, compat: c.compat })))
  router.handle('commands:expand', S['commands:expand'], ({ projectId, name, args }) => {
    const c = listCommands(rootOf(projectId), home).find((x) => x.name.toLowerCase() === name.toLowerCase())
    return c ? { text: commandText(c, args) } : null
  })
  // Proje .mcp.json: her açılışta dosya yeniden okunur; onay yoksa yalnızca durum döner
  router.handle('mcp:project', S['mcp:project'], ({ projectId }) => ctx.mcp.syncProject(projectId, repos.projects.get(projectId).path))
  router.handle('mcp:approveProject', S['mcp:approveProject'], async ({ projectId, approve, hash }) => {
    await ctx.mcp.syncProject(projectId, repos.projects.get(projectId).path)
    return ctx.mcp.approveProject(projectId, approve, hash)
  })
  router.handle('mcp:reconnectProject', S['mcp:reconnectProject'], ({ projectId, name }) => ctx.mcp.reconnectProject(projectId, name))
  router.handle('mcp:removeProject', S['mcp:removeProject'], ({ projectId, name }) => ctx.mcp.removeProjectServer(projectId, name))
  router.handle('mcp:authorizeProject', S['mcp:authorizeProject'], ({ projectId, name }) => ctx.mcp.authorizeProject(projectId, name))

  // ---------- Bilgisayar kontrolü ----------
  router.handle('computer:setEnabled', S['computer:setEnabled'], async ({ enabled, acknowledged }) => {
    if (enabled && !acknowledged) {
      throw Object.assign(new Error(mt('mm5.reg.computerAck')), { code: 'ACK_REQUIRED' })
    }
    if (!enabled) {
      agent.emergencyStop()
      await ctx.computer.browser.close()
    }
    return settings.update({ computerUse: { enabled } })
  })
  router.handle('computer:status', S['computer:status'], () => ({
    enabled: settings.get().computerUse.enabled,
    platformSupported: process.platform === 'win32',
    browserOpen: ctx.computer.browser.isOpen,
    stopShortcut: ctx.computer.stopShortcut()
  }))
  router.handle('computer:stop', S['computer:stop'], () => ({ stopped: agent.emergencyStop() }))
  router.handle('computer:closeBrowser', S['computer:closeBrowser'], () => ctx.computer.browser.close())
  router.handle('attachments:get', S['attachments:get'], ({ id }) => ({ dataUrl: ctx.computer.attachments.dataUrl(id) }))

  // ---------- Checkpoint'ler ----------
  router.handle('checkpoints:list', S['checkpoints:list'], ({ projectId }) => repos.checkpoints.listByProject(projectId))
  router.handle('checkpoints:create', S['checkpoints:create'], ({ projectId, label }) => {
    const p = repos.projects.get(projectId)
    return createCheckpoint(repos.checkpoints, {
      projectId,
      projectRoot: realpathSync.native(p.path),
      sessionId: null,
      label: label ?? `Elle oluşturuldu — ${new Date().toLocaleString('tr-TR')}`
    })
  })
  router.handle('checkpoints:restore', S['checkpoints:restore'], async ({ id }) => {
    const cp = repos.checkpoints.get(id)
    if (repos.sessions.listByProject(cp.projectId).some((s) => agent.isBusy(s.id))) {
      throw new Error(mt('mm5.reg.projectAgentBusy'))
    }
    return restoreCheckpoint(repos.checkpoints, id, realpathSync.native(repos.projects.get(cp.projectId).path))
  })

  // ---------- Terminal ----------
  router.handle('terminal:shells', S['terminal:shells'], () => listShells())
  router.handle('wsl:status', S['wsl:status'], ({ refresh }) => detectWsl(refresh ?? false))
  router.handle('terminal:create', S['terminal:create'], ({ shell: sh, projectId, cols, rows }) => {
    // Çalışma dizini renderer'dan yol olarak alınmaz; proje kaydından çözülür.
    const cwd = projectId ? repos.projects.get(projectId).path : os.homedir()
    return ptys.create(sh, cwd, cols, rows, 'user')
  })
  router.handle('terminal:kill', S['terminal:kill'], ({ id }) => ptys.remove(id))
  router.handle('terminal:list', S['terminal:list'], () => ptys.list())
  router.on('terminal:write', T['terminal:write'], ({ id, data }) => ptys.write(id, data))
  router.on('terminal:resize', T['terminal:resize'], ({ id, cols, rows }) => ptys.resize(id, cols, rows))

  // ---------- Ajan Yönetim Merkezi, kullanım ve bütçe (Aşama 9.0) ----------
  const plans = (sid: string) => agent.getPlan(sid)
  router.handle('agents:list', S['agents:list'], ({ filters, limit }) => listAgents(repos, { ...filters, limit }, plans))
  router.handle('agents:get', S['agents:get'], ({ id }) => agentDetail(repos, registry, id, plans, (sid) => agent.isBusy(sid)))
  router.handle('agents:control', S['agents:control'], ({ id, action }) => {
    if (action === 'retry') return { ok: true, requestId: agent.retryAgent(id).requestId }
    const ok = action === 'pause' ? agent.pauseAgent(id) : action === 'resume' ? agent.resumeAgent(id) : agent.cancelAgent(id)
    return { ok }
  })
  router.handle('usage:summary', S['usage:summary'], ({ filters }) => buildSummary(repos, filters))
  router.handle('usage:records', S['usage:records'], ({ filters, limit }) => repos.usage.list(filters, limit ?? 200))
  router.handle('budgets:list', S['budgets:list'], () => agent.budgets.list())
  router.handle('budgets:save', S['budgets:save'], (b) => {
    if (b.scope === 'session') repos.sessions.get(b.scopeId!)
    if (b.scope === 'project') repos.projects.get(b.scopeId!)
    return agent.budgets.status(repos.budgets.save(b))
  })
  router.handle('budgets:remove', S['budgets:remove'], ({ id }) => repos.budgets.remove(id))
  router.handle('budgets:pending', S['budgets:pending'], () => agent.pendingBudgetApprovals())
  router.handle('budgets:decide', S['budgets:decide'], ({ id, decision }) => ({ ok: agent.decideBudget(id, decision) }))

  // ---------- Merkezi AI Orchestrator (Aşama 10.4) ----------
  router.handle('usage:session', S['usage:session'], ({ sessionId }) => agent.sessionUsage(sessionId))
  router.handle('orchestrator:list', S['orchestrator:list'], ({ sessionId }) => agent.orchestrations(sessionId))
  router.handle('orchestrator:get', S['orchestrator:get'], ({ id }) => agent.orchestration(id))
  router.handle('orchestrator:decide', S['orchestrator:decide'], ({ id, decision }) => ({ ok: agent.decidePlan(id, decision) }))
  router.handle('orchestrator:centralModels', S['orchestrator:centralModels'], () => agent.centralModels())
  router.handle('orchestrator:capabilities', S['orchestrator:capabilities'], () => agent.capabilities())
  // ---------- Akıllı model yönlendirici (Aşama 10.5) ----------
  router.handle('routing:registry', S['routing:registry'], ({ refresh }) => agent.routingRegistry(!!refresh))
  router.handle('routing:decisions', S['routing:decisions'], (f) => agent.routingDecisions(f))
  router.handle('routing:preview', S['routing:preview'], ({ sessionId, task }) => agent.routingPreview(sessionId, task))
  router.handle('routing:setTaskModel', S['routing:setTaskModel'], ({ id, taskId, model, confirmCloud }) => agent.setTaskModel(id, taskId, model, confirmCloud))
  router.handle('routing:resetLearned', S['routing:resetLearned'], ({ key }) => settings.setLearnedTier(key ?? null, null))
  router.handle('routing:setPin', S['routing:setPin'], ({ role, model }) => {
    const next = settings.setRoutingPin(role, model)
    agent.router.invalidate()
    return next
  })

  // ---------- Birleşik çalışma modları (Aşama 10.6) ----------
  const modeView = (sessionId?: string) => {
    const s = settings.get()
    const eff = sessionId ? agent.effectiveMode(sessionId) : { mode: s.modes.default, source: 'global' as const, global: s.modes.default, project: null, session: null }
    return { ...eff, running: sessionId ? agent.runningMode(sessionId) : null, settings: s.modes }
  }
  router.handle('modes:get', S['modes:get'], ({ sessionId }) => modeView(sessionId))
  // ---------- Aşama 10.8: yaratıcı yetenek kaydı ----------
  const creative = (): CreativeRegistry => {
    if (!ctx.creative) throw new CreativeError(mt('mm5.reg.creativeNoRegistry'), 'unavailable')
    return ctx.creative
  }
  router.handle('creative:status', S['creative:status'], ({ rescan }) => {
    if (rescan) creative().rescan()
    return creative().status()
  })
  router.handle('creative:check', S['creative:check'], ({ id, deep }) => creative().check(id, deep))
  router.handle('creative:install', S['creative:install'], ({ id }) => creative().install(id))
  router.handle('creative:setEnabled', S['creative:setEnabled'], ({ id, enabled }) => {
    const reg = creative()
    // Yalnızca entegre adaptörler açılıp kapatılabilir (entegre olmayan "etkinleştirilemez")
    if (reg.capability(id).integration !== 'adapter') throw new CreativeError(mt('mm5.reg.creativeNotIntegratedEnable'), 'unavailable')
    const c = settings.get().creative
    const cur = c.disabled.filter((x) => x !== id)
    settings.setCreative({ ...c, disabled: enabled ? cur : [...cur, id] })
    reg.rescan()
    return reg.status()
  })
  router.handle('creative:setManual', S['creative:setManual'], ({ task, id }) => {
    const reg = creative()
    if (id) {
      const c = reg.capability(id)
      if (c.integration !== 'adapter') throw new CreativeError(mt('mm5.reg.creativeNotIntegratedSelect'), 'unavailable')
      if (!c.tasks.includes(task)) throw new CreativeError(mt('mm5.reg.creativeTaskUnsupported', { name: c.name }), 'invalid_input')
    }
    const manual = { ...settings.get().creative.manual }
    if (id) manual[task] = id
    else delete manual[task]
    settings.setCreative({ ...settings.get().creative, manual })
    return reg.status()
  })
  router.handle('creative:route', S['creative:route'], ({ task, mode }) => creative().route(task, mode ?? settings.get().modes.default))
  router.handle('creative:cancel', S['creative:cancel'], ({ runId }) => creative().cancel(runId))

  router.handle('modes:set', S['modes:set'], ({ scope, id, mode, sessionId }) => {
    if (scope === 'global') settings.update({ modes: { default: mode! } })
    else if (scope === 'project') repos.modes.setProjectMode(id!, mode)
    else repos.modes.setSessionMode(id!, mode)
    // Intelligent = Merkezi Orchestrator + model yönlendirici birlikte (ayrıntılar Intelligent panelinden değiştirilebilir)
    if (mode === 'intelligent') settings.update({ orchestrator: { enabled: true }, routing: { enabled: true }, router: { mode: 'auto' } })
    agent.router.invalidate()
    return modeView(sessionId ?? (scope === 'session' ? id : undefined))
  })
  router.handle('modes:setFree', S['modes:setFree'], (p) => {
    const cur = settings.get().modes.free
    const next = { ...cur, ...p }
    // Bulut modellerine izin yalnızca açık veri paylaşımı onayıyla; izin kapatılırsa onay da sıfırlanır
    if (next.allowCloud && !next.cloudAck) throw Object.assign(new Error(mt('mm5.reg.freeCloudAck')), { code: 'CLOUD_ACK_REQUIRED' })
    if (!next.allowCloud) next.cloudAck = false
    agent.guard.invalidate()
    return settings.update({ modes: { free: next } }).modes
  })
  router.handle('modes:freeCatalog', S['modes:freeCatalog'], ({ verify }) => agent.freeCatalog(verify !== false))
  router.handle('modes:usage', S['modes:usage'], (f) => repos.modes.report(f))
  router.handle('modes:guardEvents', S['modes:guardEvents'], (f) => repos.modes.guardEvents(f))

  // ---------- Model Performansı (Aşama 9.1) ----------
  const bench = new BenchmarkRunner(repos, agent, providers, catalog)
  router.handle('performance:report', S['performance:report'], ({ filters }) => computePerformance(repos, filters, (p) => (providers.isCloud(p) ? 'cloud' : 'local')))
  router.handle('benchmark:tasks', S['benchmark:tasks'], () => BENCHMARK_TASKS)
  router.handle('benchmark:start', S['benchmark:start'], (p) => bench.start(p))
  router.handle('benchmark:status', S['benchmark:status'], () => bench.status())
  router.handle('benchmark:cancel', S['benchmark:cancel'], () => ({ cancelled: bench.cancel() }))

  // ---------- Prompt önbelleği (Aşama 9.3) ----------
  router.handle('cache:analytics', S['cache:analytics'], ({ filters }) => cacheAnalytics(repos, filters))
  router.handle('localCache:stats', S['localCache:stats'], () => ({
    context: { entries: repos.contextCache.entries(), ...repos.contextCache.stats },
    response: repos.responseCache.stats()
  }))
  router.handle('usage:unified', S['usage:unified'], ({ filters }) => {
    const r = unifiedCost(repos, filters, (p) => (providers.isCloud(p) ? 'cloud' : 'local'))
    const on = settings.get().claudeAgent.authMode === 'subscription'
    return { ...r, subscription: { ...r.subscription, enabled: on, reason: on ? '' : r.subscription.reason } }
  })
  // Hesap kullanımı: OpenRouter GET /key (60 sn önbellek), Claude aboneliği son gözlenen kota + CodePartner payı
  let orAccountCache: { at: number; key: string; value: AccountUsageReport['openrouter'] } | null = null
  router.handle('usage:accounts', S['usage:accounts'], async ({ refresh }): Promise<AccountUsageReport> => {
    const key = providers.resolve('openrouter').apiKey()
    let openrouter: AccountUsageReport['openrouter']
    if (!key) openrouter = { status: 'no_key' }
    else if (!refresh && orAccountCache && orAccountCache.key === key && Date.now() - orAccountCache.at < 60_000) openrouter = orAccountCache.value
    else {
      try {
        openrouter = { status: 'ok', account: await fetchOpenRouterAccount(settings.get().providers.openrouter.baseUrl, key) }
      } catch (err) {
        openrouter = { status: 'error', error: err instanceof Error ? err.message : String(err) }
      }
      orAccountCache = { at: Date.now(), key, value: openrouter }
    }
    // Günlük ücretsiz kota: bu oturumda 429 ile gözlenen engel veya hesabın bildirdiği kalan=0 (OpenRouter sıfırlaması 00:00 UTC)
    const nextUtcMidnight = (): number => {
      const d = new Date()
      return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1)
    }
    const observedReset = agent.router.freeQuotaResetAt('openrouter')
    const acct = openrouter.status === 'ok' ? openrouter.account.freeModelDaily : null
    const freeQuota = observedReset
      ? { exhausted: true, resetAt: observedReset }
      : acct && acct.limit > 0 && acct.remaining <= 0
        ? { exhausted: true, resetAt: nextUtcMidnight() }
        : { exhausted: false, resetAt: null }
    const cli = await ctx.claudeCli(!!refresh)
    return {
      spend: codepartnerSpend(repos),
      anthropicKeySaved: secrets.has(secretNameFor('anthropic')),
      openrouter,
      freeQuota,
      claude: {
        authMode: settings.get().claudeAgent.authMode,
        cliInstalled: cli.installed,
        loggedIn: !!cli.auth?.loggedIn,
        authMethod: cli.auth?.authMethod ?? null,
        rateLimit: lastClaudeRateLimit(repos),
        ...claudeSubscriptionUsage(repos)
      }
    }
  })
  router.handle('router:recommend', S['router:recommend'], ({ sessionId, task }) => agent.recommendModel(sessionId, task))
  router.handle('localCache:clear', S['localCache:clear'], ({ which }) => (which === 'context' ? repos.contextCache.clear() : repos.responseCache.clear()))

  // ---------- Claude Agent (Aşama 9.2) ----------
  const compliance = async (refresh: boolean) => {
    const cli = await ctx.claudeCli(refresh)
    const signature = cli.installed && cli.path ? await ctx.claudeSignature(cli.path) : null
    return { cli, ...subscriptionCompliance({ cli, signature, attest: settings.get().claudeAgent.subscriptionAttest }) }
  }
  router.handle('claudeAgent:status', S['claudeAgent:status'], async ({ refresh }) => {
    const c = await compliance(!!refresh)
    const cfg = settings.get().claudeAgent
    return {
      cli: c.cli,
      installUrl: CLAUDE_INSTALL_URL,
      hasKey: secrets.has(secretNameFor('anthropic')),
      authMode: cfg.authMode,
      subscription: { enabled: cfg.authMode === 'subscription' && c.allowed, allowed: c.allowed, reason: cfg.authMode === 'subscription' && c.allowed ? '' : subscriptionDisabledReason(), checks: c.checks },
      encryptionAvailable: secrets.available
    }
  })
  router.handle('claudeAgent:setAuthMode', S['claudeAgent:setAuthMode'], async ({ mode, attest }) => {
    if (mode === 'api_key') return settings.update({ claudeAgent: { authMode: 'api_key' } })
    // Abonelik: beyanlar kaydedilir, ardından tüm uygunluk kontrolleri geçmelidir; geçmezse mod değişmez
    const next = attest ? { ...attest, at: Date.now() } : settings.get().claudeAgent.subscriptionAttest
    settings.update({ claudeAgent: { subscriptionAttest: next } })
    const c = await compliance(true)
    if (!c.allowed) {
      throw Object.assign(new Error(mt('mm5.reg.subscriptionFailed', { checks: c.checks.filter((x) => !x.pass).map((x) => x.label).join('; ') })), { code: 'SUBSCRIPTION_NOT_PERMITTED' })
    }
    return settings.update({ claudeAgent: { authMode: 'subscription' } })
  })
  // Beyan kutuları işaretlendiği anda kaydedilir; abonelik modunda bir beyan kaldırılırsa API anahtarı moduna dönülür
  router.handle('claudeAgent:setAttest', S['claudeAgent:setAttest'], ({ commercialTerms, ownAccount }) => {
    const both = commercialTerms && ownAccount
    return settings.update({
      claudeAgent: { subscriptionAttest: { commercialTerms, ownAccount, at: Date.now() }, ...(both ? {} : { authMode: 'api_key' as const }) }
    })
  })
  // Claude'a veri gönderme onayı: açmak için açık onay; kapatınca Claude modelleri/alt ajanları çalışmaz (sessizce açılmaz)
  router.handle('claudeAgent:setDataAck', S['claudeAgent:setDataAck'], ({ enabled, ack }) => {
    if (enabled && !ack) throw Object.assign(new Error(mt('mm5.reg.claudeDataAck')), { code: 'CLOUD_ACK_REQUIRED' })
    return settings.update({ claudeAgent: { dataAck: enabled } })
  })
  router.handle('claudeAgent:setKey', S['claudeAgent:setKey'], ({ key }) => {
    if (!secrets.available) throw Object.assign(new Error(mt('mm5.reg.encUnavailable')), { code: 'ENCRYPTION_UNAVAILABLE' })
    secrets.set(secretNameFor('anthropic'), key)
    return { hasKey: true }
  })
  router.handle('claudeAgent:clearKey', S['claudeAgent:clearKey'], () => {
    secrets.delete(secretNameFor('anthropic'))
    return { hasKey: false }
  })
  router.handle('claudeAgent:setBackends', S['claudeAgent:setBackends'], ({ backends, ack }) => {
    const usesClaude = Object.values(backends).includes('claude-agent')
    // Yerel çalışan bir oturumda bile alt ajan görevleri Anthropic'e gider: açık veri paylaşımı onayı gerekir
    if (usesClaude && !ack && !settings.get().claudeAgent.dataAck) {
      throw Object.assign(new Error(mt('mm5.reg.claudeBackendAck')), { code: 'CLOUD_ACK_REQUIRED' })
    }
    return settings.update({ claudeAgent: { backends, dataAck: usesClaude ? true : settings.get().claudeAgent.dataAck } })
  })
  // Katalog açıklamaları: önbellekteki çeviriler hemen; eksikler yalnızca yerleşik yerel sağlayıcıyla (Ollama / LM Studio) çevrilir
  router.handle('catalog:cacheInfo', S['catalog:cacheInfo'], ({ modelId, refresh }) => catalog.openRouterCacheInfo(modelId, !!refresh))
  router.handle('catalog:translateDescriptions', S['catalog:translateDescriptions'], async ({ model, items }) => {
    if (!ctx.translator) return { translations: {}, error: mt('mm5.reg.translatorUnavailable') }
    if (model && model.providerId !== 'ollama' && model.providerId !== 'lmstudio' && !isFreeCloudModel(model)) {
      return { translations: ctx.translator.cached(items), error: mt('mm5.reg.translatorLocalOnly') }
    }
    return ctx.translator.translate(model ?? null, items)
  })
  router.handle('claudeAgent:openLogin', S['claudeAgent:openLogin'], async (req) => {
    const st = await ctx.claudeCli(true)
    if (!st.installed || !st.path) throw new Error(mt('mm5.reg.claudeNotInstalledLong'))
    openOfficialLogin(st.path, req?.mode ?? 'claudeai', undefined, currentClaudeWsl())
    return { opened: true }
  })
  router.handle('claudeAgent:logout', S['claudeAgent:logout'], async () => {
    const st = await ctx.claudeCli(true)
    if (!st.installed || !st.path) throw new Error(mt('mm5.reg.claudeNotInstalled'))
    const ok = await claudeLogout(st.path, undefined, currentClaudeWsl())
    await ctx.claudeCli(true)
    return { ok }
  })
}
