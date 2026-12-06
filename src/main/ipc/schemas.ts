import { z, type ZodType } from 'zod'
import { OLLAMA_MODEL_RE } from '../local-ai/ollama-manager'
import type { InvokeChannel, InvokeMap, SendChannel, SendMap } from '@shared/ipc'
import { CREATIVE_TASKS, type CreativeTask } from '@shared/creative-types'
import { agentSettingsSchema, orchestratorSchema, routingSchema, claudeTiersSchema, routerSchema, claudeAgentSchema, computerUseSchema, modelRefSchema, sessionModelRefSchema, permissionModeSchema, providerIdSchema, shellIdSchema, wslDistroSchema, resourcesSchema, notificationsSchema, projectMemorySettingsSchema } from '../settings'

import type { MessageKey } from '@shared/i18n'
import { mt } from '../agent/orchestrator/i18n'

/** Doğrulama mesajı: dil hata anında çözülür (modül yüklenirken değil) */
const m = (key: MessageKey): { error: () => string } => ({ error: () => mt(key) })

const id = z.string().uuid()
const apiKeySchema = z
  .string()
  .trim()
  .min(8, m('mm5.sch.keyShort'))
  .max(500)
  .regex(/^[\x21-\x7e]+$/, m('mm5.sch.keyChars'))
const none = z.undefined()
const creativeId = z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/)
const creativeTask = z.enum(CREATIVE_TASKS as [CreativeTask, ...CreativeTask[]])
const ollamaModel = z.string().trim().min(1).max(300).regex(OLLAMA_MODEL_RE, m('mm5.sch.badModel'))
const usageFilters = z
  .object({
    projectId: id.optional(),
    sessionId: id.optional(),
    from: z.number().int().min(0).optional(),
    to: z.number().int().min(0).optional(),
    providerId: z.string().regex(/^(ollama|lmstudio|openrouter|anthropic|custom:[0-9a-f-]{36})$/).optional(),
    modelId: z.string().min(1).max(300).optional(),
    role: z.enum(['main', 'research', 'code', 'test', 'review', 'creative']).optional(),
    status: z.enum(['queued', 'planning', 'running', 'waiting_tool', 'waiting_approval', 'paused', 'completed', 'failed', 'cancelled']).optional()
  })
  .strict()

// Proje Hafızası paneli: yol/içerik sınırları ve değişiklik şeması (çekirdek ayrıca doğrular)
const pmPath = z.string().trim().min(1).max(500)
const pmContent = z.string().max(512 * 1024)
const pmHash = z.string().regex(/^[a-f0-9]{64}$/)
const pmProposalId = z.string().regex(/^p-[a-z0-9]+-[a-f0-9]+$/)
const pmHistoryId = z.string().regex(/^[cu]-[a-z0-9]+-[a-f0-9]+$/)
const pmKind = z.enum(['MEMORY', 'ARCHITECTURE', 'DECISIONS', 'TASKS', 'KNOWN_ISSUES', 'LESSONS_LEARNED', 'HANDOFF'])
const pmStatus = z.enum(['verified', 'assumption', 'deprecated'])
const pmEntryId = z.string().min(1).max(64)
const pmField = z.string().max(300)
const pmChange = z.discriminatedUnion('type', [
  z.object({ type: z.literal('add'), kind: pmKind, entry: z.object({ text: z.string().trim().min(1).max(2000), status: pmStatus.optional(), source: pmField, topic: pmField.optional(), date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() }).strict() }).strict(),
  z.object({ type: z.literal('update'), kind: pmKind, id: pmEntryId, patch: z.object({ text: z.string().trim().min(1).max(2000), status: pmStatus, source: pmField, topic: pmField }).partial().strict() }).strict(),
  z.object({ type: z.literal('remove'), kind: pmKind, id: pmEntryId }).strict(),
  z.object({ type: z.literal('replaceBlock'), kind: pmKind, content: z.string().max(20_000), source: pmField }).strict()
])
const pmChanges = z.array(pmChange).min(1).max(200)

const partialSettings = z
  .object({
    ui: z.object({ fontSize: z.number(), language: z.enum(['tr', 'en']) }).partial(),
    setup: z.object({ promptDismissedAt: z.number().int().nullable() }).partial().strict(),
    update: z.object({ autoCheck: z.boolean() }).partial().strict(),
    notifications: notificationsSchema.partial().strict(),
    skills: z.object({ enabled: z.boolean() }).partial().strict(),
    // Arka uç seçimi ve veri paylaşımı onayı yalnızca 'claudeAgent:setBackends' ile değişir
    claudeAgent: claudeAgentSchema.pick({ model: true, effort: true, idleTimeoutMin: true }).partial(),
    caching: z.object({ mode: z.enum(['automatic', 'aggressive', 'disabled']), responseCache: z.boolean() }).partial(),
    router: routerSchema.partial(),
    orchestrator: orchestratorSchema.partial().strict(),
    // Sabitlemeler 'routing:setPin' ile değişir (kaldırma desteklensin diye)
    // Öğrenilen alt sınırlar yalnızca 'routing:resetLearned' ile silinir
    routing: routingSchema
      .omit({ pins: true, claudeTiers: true })
      .extend({ claudeTiers: claudeTiersSchema.omit({ learned: true }).extend({ minTier: claudeTiersSchema.shape.minTier.partial() }).partial().strict() })
      .partial()
      .strict(),
    agent: agentSettingsSchema.partial(),
    // Ana anahtar (enabled) yalnızca 'computer:setEnabled' ile, açık onayla değiştirilir
    computerUse: computerUseSchema.omit({ enabled: true }).partial(),
    terminal: z.object({ defaultShell: shellIdSchema, fontSize: z.number(), environment: z.enum(['windows', 'wsl']), wslDistro: wslDistroSchema }).partial(),
    providers: z
      .object({
        ollama: z.object({ enabled: z.boolean(), baseUrl: z.string().max(500) }).partial(),
        lmstudio: z.object({ enabled: z.boolean(), baseUrl: z.string().max(500) }).partial(),
        openrouter: z.object({ enabled: z.boolean(), baseUrl: z.string().max(500) }).partial()
      })
      .partial(),
    defaultModel: sessionModelRefSchema.nullable(),
    video: z.object({ enabled: z.boolean(), format: z.enum(['16:9', '9:16', '1:1']), subtitles: z.boolean(), motion: z.boolean() }).partial().strict(),
    // Sabitlemeler 'resources:pin' ile değişir; sınırlar main tarafında da şemayla korunur
    resources: resourcesSchema.omit({ pinned: true }).partial().strict(),
    projectMemory: projectMemorySettingsSchema.partial().strict(),
    image: z
      .object({
        enabled: z.boolean(),
        width: z.number().int().min(256).max(2048).multipleOf(16),
        height: z.number().int().min(256).max(2048).multipleOf(16),
        steps: z.number().int().min(1).max(50),
        autoUnloadLlm: z.boolean()
      })
      .partial()
      .strict(),
    voice: z
      .object({
        enabled: z.boolean(),
        engine: z.enum(['ema', 'ahenk-cep']),
        style: z.enum(['neutral', 'angry', 'calm', 'cheerful', 'empathetic', 'sad', 'surprised']),
        speed: z.number().min(0.5).max(2),
        steps: z.union([z.literal(4), z.literal(8), z.literal(16)]),
        threads: z.number().int().min(1).max(32),
        autoRead: z.boolean()
      })
      .partial()
      .strict()
  })
  .partial()
  .strict()

/** Her invoke kanalı için girdi şeması — eksik kanal derleme hatası verir. */
export const invokeSchemas: { [C in InvokeChannel]: ZodType<InvokeMap[C]['in']> } = {
  'app:info': none,
  'app:openUserData': none,
  'app:takePendingFolder': none,
  'sessions:listAll': none,
  'app:testNotification': none,
  'shell:contextMenu': z.object({ enable: z.boolean().optional() }).strict(),
  'settings:get': none,
  'settings:update': partialSettings,
  'projects:list': none,
  'projects:pickAndAdd': none,
  'projects:general': none,
  'projects:open': z.object({ id }),
  'projects:setPinned': z.object({ id, pinned: z.boolean() }),
  'projects:remove': z.object({ id }),
  'projects:reveal': z.object({ id }),
  'sessions:list': z.object({ projectId: id }),
  'sessions:create': z.object({ projectId: id, model: sessionModelRefSchema.nullable().optional() }),
  'sessions:rename': z.object({ id, title: z.string().trim().min(1).max(200) }),
  // Claude Code CLI de oturum modeli olabilir (yalnızca bilinen takma adlar)
  'sessions:setModel': z.object({
    id,
    model: sessionModelRefSchema,
    cloudAck: z.boolean().optional()
  }),
  'sessions:delete': z.object({ id }),
  'sessions:fork': z.object({ id, messageId: id.nullable().optional() }),
  'sessions:setPinned': z.object({ id, pinned: z.boolean() }),
  'sessions:setArchived': z.object({ id, archived: z.boolean() }),
  'messages:list': z.object({ sessionId: id }),
  'providers:status': z.object({ refresh: z.boolean().optional() }),
  'providers:test': z.object({ providerId: providerIdSchema, baseUrl: z.string().url().max(500).optional() }),
  'providers:catalog': z.object({ providerId: z.literal('openrouter'), refresh: z.boolean().optional() }),
  'providers:setKey': z.object({
    providerId: providerIdSchema.refine((p) => p !== 'ollama' && p !== 'lmstudio', m('mm5.sch.localNoKey')),
    key: apiKeySchema
  }),
  'providers:clearKey': z.object({ providerId: providerIdSchema }),
  'customProviders:list': none,
  'customProviders:save': z
    .object({
      id: z.string().regex(/^custom:[0-9a-f-]{36}$/).optional(),
      name: z.string().trim().min(1).max(80),
      baseUrl: z
        .string()
        .trim()
        .url()
        .max(500)
        .refine((u) => /^https?:\/\//i.test(u), m('mm5.sch.httpOnly'))
        .transform((u) => u.replace(/\/+$/, '')),
      locality: z.enum(['local', 'cloud']),
      enabled: z.boolean(),
      models: z
        .array(
          z.object({
            id: z.string().trim().min(1).max(300),
            contextWindow: z.number().int().min(256).max(10_000_000).optional(),
            tools: z.boolean(),
            vision: z.boolean(),
            streaming: z.boolean()
          })
        )
        .min(1, 'En az bir model ID gerekli')
        .max(50),
      apiKey: apiKeySchema.nullable().optional()
    })
    .strict()
    // Uzak (localhost olmayan) adreslere anahtar düz http üzerinden gönderilmez
    .refine((p) => !p.apiKey || /^https:\/\//i.test(p.baseUrl) || /^http:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?(\/|$)/i.test(p.baseUrl), m('mm5.sch.keyHttps')),
  'customProviders:remove': z.object({ id: z.string().regex(/^custom:[0-9a-f-]{36}$/) }),
  'chat:sendQueued': z.object({ sessionId: id, messageId: id }),
  'chat:send': z.object({ sessionId: id, content: z.string().max(200_000), attachments: z.array(id).max(10).optional(), immediate: z.boolean().optional() }).refine((v) => v.content.trim().length > 0 || (v.attachments?.length ?? 0) > 0, m('mm5.sch.emptyMessage')),
  'attachments:pick': none,
  // 40 MB'lık PDF base64 ≈ 54M karakter
  'attachments:add': z.object({ name: z.string().trim().min(1).max(260), dataBase64: z.string().min(1).max(56_000_000).regex(/^[A-Za-z0-9+/]+={0,2}$/, m('mm5.sch.badFileData')) }).strict(),
  'attachments:preview': z.object({ id }),
  'voice:sttStatus': z.object({ refresh: z.boolean().optional() }).strict(),
  // 5 dakikalık opus kaydı ≈ 3 MB; sınır 20 MB
  'voice:transcribe': z
    .object({
      audioBase64: z.string().min(1).max(28_000_000).regex(/^[A-Za-z0-9+/]+={0,2}$/, m('mm5.sch.badAudioData')),
      mime: z.string().max(100).regex(/^audio\/[a-z0-9.+-]+(;.*)?$/i),
      language: z.enum(['tr', 'en', 'auto']).optional()
    })
    .strict(),
  'chat:cancel': z.object({ requestId: id.optional(), sessionId: id.optional() }),
  // Araç çağrı kimlikleri sağlayıcıdan gelir (UUID olmayabilir); karakter kümesi sınırlandırılır.
  'agent:approve': z.object({
    toolCallId: z.string().min(1).max(200).regex(/^[\w.:-]+$/),
    decision: z.enum(['allow', 'allow_session', 'allow_project', 'deny'])
  }),
  'agent:answer': z.object({ toolCallId: z.string().min(1).max(200).regex(/^[\w.:-]+$/), answer: z.string().trim().min(1).max(2000) }),
  'files:revert': z.object({ id, force: z.boolean().optional() }),
  'files:revertSession': z.object({ sessionId: id }),
  'sessions:setMode': z.object({ id, mode: permissionModeSchema.nullable(), acknowledged: z.boolean().optional() }),
  'projects:updateSettings': z.object({
    id,
    patch: z
      .object({
        defaultMode: permissionModeSchema.nullable(),
        autoCheckpoint: z.boolean(),
        deniedPaths: z.array(z.string().trim().min(1).max(500)).max(100)
      })
      .partial()
      .strict(),
    acknowledged: z.boolean().optional()
  }),
  'permissions:setDefaultMode': z.object({ mode: permissionModeSchema, acknowledged: z.boolean().optional() }),
  'permissions:rules': none,
  'permissions:addRule': z
    .object({
      scope: z.enum(['global', 'project', 'session']),
      scopeId: z.string().uuid().nullable(),
      tool: z.string().regex(/^(\*|[a-z][a-z0-9_]{1,63})$/, m('mm5.sch.badToolName')),
      pattern: z.string().trim().min(1).max(500).nullable(),
      effect: z.enum(['allow', 'deny', 'ask'])
    })
    .strict()
    .refine((r) => (r.scope === 'global') === (r.scopeId === null), m('mm5.sch.globalScope')),
  'permissions:removeRule': z.object({ id }),
  'permissions:pickDir': z.object({ list: z.enum(['allowed', 'denied']) }),
  'permissions:removeDir': z.object({ list: z.enum(['allowed', 'denied']), path: z.string().min(1).max(1000) }),
  'permissions:history': z.object({ limit: z.number().int().min(1).max(1000) }),
  'permissions:reset': none,
  'chat:compact': z.object({ sessionId: id }),
  'memory:list': z.object({ projectId: id }),
  'memory:add': z.object({ projectId: id, kind: z.enum(['fact', 'instruction']), content: z.string().trim().min(2).max(4000) }),
  'memory:update': z.object({ id, content: z.string().trim().min(2).max(4000) }),
  'memory:remove': z.object({ id }),
  'projectMemory:overview': z.object({ projectId: id }).strict(),
  'projectMemory:readFile': z.object({ projectId: id, path: pmPath }).strict(),
  'projectMemory:previewFile': z.object({ projectId: id, path: pmPath, content: pmContent }).strict(),
  'projectMemory:writeFile': z.object({ projectId: id, path: pmPath, content: pmContent, baseHash: pmHash.nullable(), confirmed: z.boolean().optional() }).strict(),
  'projectMemory:previewChanges': z.object({ projectId: id, changes: pmChanges }).strict(),
  'projectMemory:applyChanges': z.object({ projectId: id, changes: pmChanges, reason: z.string().trim().max(300).optional(), confirmed: z.boolean().optional() }).strict(),
  'projectMemory:approve': z.object({ projectId: id, id: pmProposalId, force: z.boolean().optional(), confirmed: z.boolean().optional() }).strict(),
  'projectMemory:reject': z.object({ projectId: id, id: pmProposalId }).strict(),
  'projectMemory:editProposal': z.object({ projectId: id, id: pmProposalId, changes: z.array(pmChange).max(200), confirmed: z.boolean().optional() }).strict(),
  'projectMemory:historyDetail': z.object({ projectId: id, id: pmHistoryId }).strict(),
  'projectMemory:undo': z.object({ projectId: id, id: pmHistoryId, force: z.boolean().optional(), confirmed: z.boolean().optional() }).strict(),
  'projectMemory:externalDiff': z.object({ projectId: id, path: pmPath }).strict(),
  'projectMemory:acceptExternal': z.object({ projectId: id, path: pmPath }).strict(),
  'mcp:list': none,
  'mcp:save': z
    .object({
      id: id.optional(),
      name: z.string().trim().min(1).max(40).regex(/^[\p{L}\p{N} ._-]+$/u, m('mm5.sch.nameChars')),
      transport: z.enum(['stdio', 'http']),
      command: z.string().trim().min(1).max(500).nullable().optional(),
      args: z.array(z.string().max(2000)).max(50),
      url: z.string().trim().url().max(1000).nullable().optional(),
      enabled: z.boolean(),
      secrets: z
        .record(z.string().regex(/^[A-Za-z_][A-Za-z0-9_-]{0,63}$/, m('mm5.sch.badVarName')), z.string().max(4000).nullable())
        .optional()
    })
    .strict()
    .refine((s) => (s.transport === 'stdio' ? !!s.command : !!s.url), m('mm5.sch.stdioNeedsCmd'))
    .refine(
      (s) => s.transport !== 'http' || !s.url || /^https:\/\//i.test(s.url) || /^http:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?(\/|$)/i.test(s.url),
      m('mm5.sch.remoteHttps')
    ),
  'mcp:remove': z.object({ id }),
  'mcp:reconnect': z.object({ id }),
  'mcp:authorize': z.object({ id }),
  'providers:accountBlocks': none,
  'skills:list': z.object({ projectId: id.optional() }),
  'skills:setEnabled': z.object({ key: z.string().regex(/^(project|user):[\p{L}\p{N}._-]{1,64}$/u), enabled: z.boolean() }),
  'skills:openDir': z.object({ projectId: id.optional(), key: z.string().max(80).optional() }),
  'skills:create': z.object({ name: z.string().regex(/^[a-z0-9][a-z0-9-]{1,47}$/, m('mm5.sch.skillName')), description: z.string().trim().min(10).max(500) }),
  'commands:list': z.object({ projectId: id.optional() }),
  'commands:expand': z.object({ projectId: id.optional(), name: z.string().min(1).max(64), args: z.string().max(8000) }),
  'mcp:project': z.object({ projectId: id }),
  'mcp:approveProject': z.object({ projectId: id, approve: z.boolean(), hash: z.string().regex(/^[0-9a-f]{8,64}$/) }),
  'mcp:reconnectProject': z.object({ projectId: id, name: z.string().regex(/^[\w.-]{1,64}$/) }),
  'mcp:removeProject': z.object({ projectId: id, name: z.string().regex(/^[\w.-]{1,64}$/) }),
  'mcp:authorizeProject': z.object({ projectId: id, name: z.string().regex(/^[\w.-]{1,64}$/) }),
  'computer:setEnabled': z.object({ enabled: z.boolean(), acknowledged: z.boolean().optional() }),
  'computer:status': none,
  'computer:stop': none,
  'computer:closeBrowser': none,
  'attachments:get': z.object({ id: z.string().regex(/^[0-9a-f-]{36}$/) }),
  'checkpoints:list': z.object({ projectId: id }),
  'checkpoints:create': z.object({ projectId: id, label: z.string().trim().min(1).max(200).optional() }),
  'checkpoints:restore': z.object({ id }),
  'agent:pause': z.object({ requestId: id }),
  'agent:resume': z.object({ requestId: id }),
  'agent:plan': z.object({ sessionId: id }),
  'tools:list': z.object({ sessionId: id }),
  'files:changes': z.object({ sessionId: id }),
  'files:change': z.object({ id }),
  'files:read': z.object({ projectId: id, path: z.string().min(1).max(1000) }),
  'files:write': z.object({ projectId: id, path: z.string().min(1).max(1000), content: z.string().max(5_000_000) }),
  'terminal:shells': none,
  'terminal:create': z.object({
    shell: shellIdSchema,
    projectId: id.nullable(),
    cols: z.number().int().min(2).max(1000),
    rows: z.number().int().min(1).max(500)
  }),
  'terminal:kill': z.object({ id }),
  'terminal:list': none,
  'wsl:status': z.object({ refresh: z.boolean().optional() }).strict(),
  'agents:list': z.object({ filters: usageFilters, limit: z.number().int().min(1).max(5000).optional() }),
  'agents:get': z.object({ id }),
  'agents:control': z.object({ id, action: z.enum(['pause', 'resume', 'cancel', 'retry']) }),
  'usage:summary': z.object({ filters: usageFilters }),
  'usage:session': z.object({ sessionId: z.string().min(1).max(100) }),
  'usage:records': z.object({ filters: usageFilters, limit: z.number().int().min(1).max(5000).optional() }),
  'budgets:list': none,
  'budgets:save': z
    .object({
      id: id.optional(),
      scope: z.enum(['session', 'project', 'agent', 'daily']),
      scopeId: id.nullable(),
      limitUsd: z.number().positive().max(100_000).nullable(),
      limitTokens: z.number().int().positive().max(10_000_000_000).nullable(),
      localLimitTokens: z.number().int().positive().max(10_000_000_000).nullable(),
      warnRatio: z.number().min(0.5).max(0.99),
      enabled: z.boolean()
    })
    .strict()
    .refine((b) => (b.scope === 'session' || b.scope === 'project') === (b.scopeId !== null), m('mm5.sch.budgetScope'))
    .refine((b) => b.limitUsd !== null || b.limitTokens !== null || b.localLimitTokens !== null, m('mm5.sch.budgetLimit')),
  'budgets:remove': z.object({ id }),
  'budgets:pending': none,
  'budgets:decide': z.object({ id, decision: z.enum(['continue', 'stop']) }),
  'orchestrator:list': z.object({ sessionId: id }),
  'orchestrator:get': z.object({ id }),
  'orchestrator:decide': z.object({ id, decision: z.enum(['approve', 'reject']) }),
  'orchestrator:centralModels': none,
  'orchestrator:capabilities': none,
  'routing:registry': z.object({ refresh: z.boolean().optional() }),
  'routing:decisions': z.object({ sessionId: id.optional(), orchestrationId: id.optional(), limit: z.number().int().min(1).max(500).optional() }),
  'routing:preview': z.object({ sessionId: id, task: z.string().min(1).max(20_000) }),
  'routing:setTaskModel': z.object({ id, taskId: z.string().min(1).max(20), model: modelRefSchema, confirmCloud: z.boolean() }),
  'routing:resetLearned': z.object({ key: z.string().max(120).optional() }),
  'routing:setPin': z.object({ role: z.enum(['senior_coder', 'routine_coder', 'researcher', 'creative_director', 'tester']), model: modelRefSchema.nullable() }),
  'modes:get': z.object({ sessionId: id.optional() }),
  'modes:set': z
    .object({ scope: z.enum(['global', 'project', 'session']), id: id.optional(), mode: z.enum(['manual', 'intelligent', 'free']).nullable(), sessionId: id.optional() })
    .refine((v) => v.scope === 'global' || !!v.id, m('mm5.sch.scopeNeedsId'))
    .refine((v) => v.scope !== 'global' || v.mode !== null, m('mm5.sch.globalModeEmpty')),
  'modes:setFree': z.object({ allowCloud: z.boolean().optional(), cloudAck: z.boolean().optional(), allowMcp: z.boolean().optional() }).strict(),
  'modes:freeCatalog': z.object({ verify: z.boolean().optional() }),
  'modes:usage': z.object({ since: z.number().int().min(0).optional(), projectId: id.optional() }),
  'modes:guardEvents': z.object({ sessionId: id.optional(), limit: z.number().int().min(1).max(500).optional() }),
  'performance:report': z.object({
    filters: z
      .object({
        projectId: id.optional(),
        from: z.number().int().min(0).optional(),
        category: z.enum(['architecture', 'codegen', 'bugfix', 'refactor', 'review', 'testing', 'research', 'docs', 'browser', 'computer']).optional()
      })
      .strict()
  }),
  'benchmark:tasks': none,
  'benchmark:start': z
    .object({
      projectId: id,
      models: z.array(modelRefSchema).min(1).max(10),
      taskIds: z.array(z.string().regex(/^[a-z-]{2,40}$/)).min(1).max(10),
      budgetUsd: z.number().positive().max(1000).nullable(),
      ack: z.boolean()
    })
    .strict(),
  'benchmark:status': none,
  'benchmark:cancel': none,
  'claudeAgent:status': z.object({ refresh: z.boolean().optional() }),
  'claudeAgent:setKey': z.object({ key: apiKeySchema.refine((k) => k.startsWith('sk-ant-'), m('mm5.sch.anthropicKey')) }),
  'claudeAgent:clearKey': none,
  'claudeAgent:setBackends': z.object({ backends: claudeAgentSchema.shape.backends, ack: z.boolean().optional() }).strict(),
  'claudeAgent:openLogin': z.object({ mode: z.enum(['claudeai', 'console']).optional() }).optional(),
  'claudeAgent:logout': none,
  'claudeAgent:setAuthMode': z.object({ mode: z.enum(['api_key', 'subscription']), attest: z.object({ commercialTerms: z.boolean(), ownAccount: z.boolean() }).strict().optional() }).strict(),
  'claudeAgent:setAttest': z.object({ commercialTerms: z.boolean(), ownAccount: z.boolean() }).strict(),
  'claudeAgent:setDataAck': z.object({ enabled: z.boolean(), ack: z.boolean().optional() }).strict(),
  'catalog:cacheInfo': z.object({ modelId: z.string().min(3).max(300).regex(/^[\w.~:-]+\/[\w.~:/-]+$/), refresh: z.boolean().optional() }).strict(),
  'catalog:translateDescriptions': z
    .object({
      model: z.object({ providerId: z.string().min(1).max(100), modelId: z.string().min(1).max(300) }).strict().nullable(),
      items: z.array(z.object({ id: z.string().min(1).max(300), text: z.string().max(6000) }).strict()).max(250)
    })
    .strict(),
  'cache:analytics': z.object({ filters: usageFilters }),
  'localCache:stats': none,
  'localCache:clear': z.object({ which: z.enum(['context', 'response']) }),
  'router:recommend': z.object({ sessionId: id, task: z.string().max(20_000) }),
  'usage:unified': z.object({ filters: usageFilters }),
  'usage:accounts': z.object({ refresh: z.boolean().optional() }),
  'localAi:status': none,
  'localAi:pull': z.object({ name: ollamaModel }),
  'localAi:cancelPull': z.object({ name: ollamaModel }),
  'resources:status': none,
  'resources:unload': z.object({ key: z.string().min(3).max(320).regex(/^(ollama|comfyui|tts):/) }),
  'resources:pin': z.object({ key: z.string().min(3).max(320).regex(/^(ollama|comfyui):/), pinned: z.boolean() }),
  'resources:cancel': z.object({ id: z.string().regex(/^w\d{1,12}$/) }),
  'resources:advise': z.object({ name: ollamaModel }),
  'creative:status': z.object({ rescan: z.boolean().optional() }).strict(),
  'creative:check': z.object({ id: creativeId, deep: z.boolean() }).strict(),
  'creative:install': z.object({ id: creativeId }).strict(),
  'creative:setEnabled': z.object({ id: creativeId, enabled: z.boolean() }).strict(),
  'creative:setManual': z.object({ task: creativeTask, id: creativeId.nullable() }).strict(),
  'creative:route': z.object({ task: creativeTask, mode: z.enum(['manual', 'intelligent', 'free']).optional() }).strict(),
  'creative:cancel': z.object({ runId: z.string().uuid() }).strict(),
  'localAi:load': z.object({ name: ollamaModel }),
  'localAi:unload': z.object({ name: ollamaModel }),
  'localAi:delete': z.object({ name: ollamaModel, confirmName: z.string().max(300) }).refine((v) => v.name === v.confirmName, m('mm5.sch.confirmName')),
  'setup:status': z.object({ refresh: z.boolean().optional() }),
  'setup:install': z.object({ ids: z.array(z.enum(['ollama', 'model', 'ffmpeg', 'stt', 'tts', 'image', 'claude'])).min(1).max(7) }),
  'setup:cancel': none,
  'update:status': none,
  'update:check': none,
  'update:download': none,
  'update:install': none,
  'update:releaseNotes': none,
  'voice:status': z.object({ health: z.boolean().optional() }),
  'voice:install': none,
  'voice:read': z.object({ text: z.string().trim().min(1).max(2000) }),
  'image:status': none,
  'video:status': none,
  'video:create': z.object({
    // Arayüzden yalnızca istemle üretilen görseller (rastgele dosya yolu kabul edilmez)
    scenes: z.array(z.object({
      narration: z.string().trim().max(1500).optional(),
      imagePrompt: z.string().trim().min(3).max(4000).optional(),
      style: z.enum(['neutral', 'angry', 'calm', 'cheerful', 'empathetic', 'sad', 'surprised']).optional()
    })).min(1).max(12),
    format: z.enum(['16:9', '9:16', '1:1']).optional(),
    subtitles: z.boolean().optional(),
    motion: z.boolean().optional()
  }),
  'video:cancel': none,
  'image:install': none,
  'image:generate': z.object({
    prompt: z.string().trim().min(1).max(4000),
    width: z.number().int().min(256).max(2048).multipleOf(16).optional(),
    height: z.number().int().min(256).max(2048).multipleOf(16).optional(),
    steps: z.number().int().min(1).max(50).optional(),
    seed: z.number().int().min(0).max(2 ** 48).optional()
  }),
  'voice:preview': z.object({
    text: z.string().trim().min(1).max(1000),
    engine: z.enum(['ema', 'ahenk-cep']).optional(),
    style: z.enum(['neutral', 'angry', 'calm', 'cheerful', 'empathetic', 'sad', 'surprised']).optional(),
    speed: z.number().min(0.5).max(2).optional()
  })
}

export const sendSchemas: { [C in SendChannel]: ZodType<SendMap[C]> } = {
  'terminal:write': z.object({ id, data: z.string().max(1_000_000) }),
  'terminal:resize': z.object({ id, cols: z.number().int().min(2).max(1000), rows: z.number().int().min(1).max(500) })
}
