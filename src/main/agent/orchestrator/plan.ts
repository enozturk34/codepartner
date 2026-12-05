// Görev planlama motoru (Aşama 10.4): merkezi modelin JSON planını doğrular, bağımlılıkları denetler,
// desteklenmeyen yetenekleri işaretler, tercih edilen modeli güvenlik kurallarına göre kabul eder/reddeder
// ve görev başına tahmini maliyeti hesaplar. Model çıktısı güvenilmez veridir: yalnızca şemaya uyan alanlar alınır.
import { z } from 'zod'
import {
  ORCHESTRATOR_CATEGORIES,
  ORCHESTRATOR_CATEGORY_LABEL,
  type CapabilityId,
  type CapabilityStatus,
  type OrchestratorCategory,
  type PlanTask,
  type TaskAnalysis
} from '@shared/orchestrator-types'
import type { ModelInfo, ModelRef, SubagentRole } from '@shared/types'
import { CAPABILITY_IDS, roleForCapability, toolsOf } from './capabilities'
import { mt } from './i18n'

export const PLAN_ROLES: readonly SubagentRole[] = ['research', 'code', 'test', 'review', 'creative']

const looseCaps = z
  .array(z.string())
  .max(20)
  .default([])
  .transform((xs) => xs.filter((x): x is CapabilityId => (CAPABILITY_IDS as readonly string[]).includes(x)))

const rawTask = z.object({
  id: z.string().trim().min(1).max(20),
  title: z.string().trim().min(2).max(200),
  description: z.string().trim().min(5).max(4000),
  parent: z.string().trim().max(20).nullish(),
  agent: z.enum(['research', 'code', 'test', 'review', 'creative']),
  agentKey: z.string().trim().max(40).nullish(),
  capability: z.string().trim().max(40).nullish(),
  preferredModel: z.string().trim().max(300).nullish(),
  dependsOn: z.array(z.string().trim().max(20)).max(20).default([]),
  expectedOutput: z.string().trim().max(1000).default(''),
  completionCriteria: z.string().trim().max(1000).default(''),
  priority: z.enum(['high', 'medium', 'low']).default('medium'),
  // 1.0.13: Intelligent modda Claude kademesi için iş türü ve zorluk (planlayıcı işin tamamını gördüğü için sezgiden isabetli)
  kind: z.enum(['design', 'hard', 'debug', 'code', 'question']).nullish().catch(null),
  difficulty: z.enum(['simple', 'moderate', 'hard']).nullish().catch(null)
})

export const rawPlanSchema = z.object({
  analysis: z.object({
    taskType: z.enum(ORCHESTRATOR_CATEGORIES as [OrchestratorCategory, ...OrchestratorCategory[]]),
    complexity: z.enum(['simple', 'moderate', 'complex']),
    requiredCapabilities: looseCaps,
    expectedOutput: z.string().trim().max(1000).default(''),
    privacy: z.enum(['local_only', 'cloud_allowed']).default('cloud_allowed')
  }),
  mode: z.enum(['direct', 'delegate']),
  tasks: z.array(rawTask).max(40).default([]),
  summary: z.string().trim().max(2000).nullish()
})
export type RawPlan = z.infer<typeof rawPlanSchema>

/** Model yanıtından ilk JSON nesnesini çıkarır (```json bloğu veya düz metin) */
export function extractJson(text: string): unknown {
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(text)
  const body = fenced ? fenced[1]! : text
  const start = body.indexOf('{')
  const end = body.lastIndexOf('}')
  if (start < 0 || end <= start) throw new Error(mt('mm1.plan.noJson'))
  return JSON.parse(body.slice(start, end + 1))
}

export function parsePlan(text: string): { ok: true; plan: RawPlan } | { ok: false; error: string } {
  let raw: unknown
  try {
    raw = extractJson(text)
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) }
  }
  const r = rawPlanSchema.safeParse(raw)
  if (!r.success) return { ok: false, error: r.error.issues.slice(0, 6).map((i) => `${i.path.join('.') || mt('mm1.plan.root')}: ${i.message}`).join('; ') }
  return { ok: true, plan: r.data }
}

export interface ModelCandidate {
  ref: ModelRef
  info: ModelInfo | null
  locality: 'local' | 'cloud'
  available: boolean
}

export interface BuildPlanInput {
  raw: RawPlan
  capabilities: CapabilityStatus[]
  central: ModelCandidate
  candidates: ModelCandidate[]
  limits: { maxTasks: number; maxAgents: number }
  /** Rol bazlı tahmini token (giriş, çıkış) — maliyet tahmini için */
  tokensPerTask: { input: number; output: number }
  /** Yönlendirici gizlilik tercihi: yalnızca yerel */
  preferLocal: boolean
}

export type BuildPlanResult = { ok: true; tasks: PlanTask[]; notes: string[] } | { ok: false; error: string }

const parseRef = (s: string): ModelRef | null => {
  const i = s.indexOf('/')
  // "ollama/gemma4:12b" veya "openrouter/anthropic/claude-x" → ilk "/" sağlayıcı ayırıcısıdır
  if (i <= 0) return null
  return { providerId: s.slice(0, i), modelId: s.slice(i + 1) }
}

/** Tahmini maliyet: yerel/ücretsiz 0, fiyatı bilinmeyen bulut → null */
export function estimateCost(c: ModelCandidate, input: number, output: number): number | null {
  if (c.locality === 'local' || c.info?.free) return 0
  if (!c.info?.pricing || c.info.pricingVariable) return null
  return input * c.info.pricing.prompt + output * c.info.pricing.completion
}

/** Plan görevlerini doğrular ve yürütülebilir PlanTask listesine dönüştürür */
export function buildPlan(i: BuildPlanInput): BuildPlanResult {
  const notes: string[] = []
  const raw = i.raw.tasks
  if (!raw.length) return { ok: false, error: mt('mm1.plan.noTasks') }
  if (raw.length > i.limits.maxTasks) return { ok: false, error: mt('mm1.plan.tooManyTasks', { count: raw.length, max: i.limits.maxTasks }) }
  const ids = new Set<string>()
  for (const t of raw) {
    if (ids.has(t.id)) return { ok: false, error: mt('mm1.plan.dupId', { id: t.id }) }
    ids.add(t.id)
  }
  for (const t of raw) {
    for (const d of t.dependsOn) if (!ids.has(d)) return { ok: false, error: mt('mm1.plan.unknownDep', { id: t.id, dep: d }) }
    if (t.dependsOn.includes(t.id)) return { ok: false, error: mt('mm1.plan.selfDep', { id: t.id }) }
    if (t.parent && !ids.has(t.parent)) return { ok: false, error: mt('mm1.plan.unknownParent', { id: t.id, parent: t.parent }) }
  }
  const cycle = findCycle(raw.map((t) => ({ id: t.id, deps: t.dependsOn })))
  if (cycle) return { ok: false, error: mt('mm1.plan.cycle', { path: cycle.join(' → ') }) }
  const agentKeys = new Set(raw.map((t) => t.agentKey || `${t.agent}-${t.id}`))
  if (agentKeys.size > i.limits.maxAgents) return { ok: false, error: mt('mm1.plan.tooManyAgents', { count: agentKeys.size, max: i.limits.maxAgents }) }
  const caps = new Map(i.capabilities.map((c) => [c.id, c]))
  // Aynı ajan anahtarı yalnızca aynı rolde yeniden kullanılabilir (farklı rol → ayrı ajan)
  const keyRole = new Map<string, SubagentRole>()
  const tasks: PlanTask[] = raw.map((t) => {
    const capId = t.capability && (CAPABILITY_IDS as readonly string[]).includes(t.capability) ? (t.capability as CapabilityId) : null
    const cap = capId ? caps.get(capId) : undefined
    // Yeteneğin rolü varsa rol ona göre düzeltilir (ör. görsel üretimi → yaratıcı ajan)
    const capRole = roleForCapability(capId)
    let role: SubagentRole = t.agent
    if (capRole && capRole !== role && (capRole === 'creative' || role === 'creative')) {
      notes.push(mt('mm1.plan.noteRole', { id: t.id, from: role, to: capRole, cap: capId ?? '' }))
      role = capRole
    }
    // Tercih edilen model: yalnızca kullanılabilir, araç destekli ve otomatik bulut geçişi gerektirmeyen modeller
    let preferredModel: ModelRef | null = null
    let modelNote: string | null = null
    if (t.preferredModel) {
      const ref = parseRef(t.preferredModel)
      const cand = ref ? i.candidates.find((c) => c.ref.providerId === ref.providerId && c.ref.modelId === ref.modelId) : undefined
      if (!cand) modelNote = mt('mm1.plan.modelNotListed', { model: t.preferredModel })
      else if (!cand.available) modelNote = mt('mm1.plan.modelUnavailable', { model: t.preferredModel })
      else if (cand.info?.capabilities.tools === 'no') modelNote = mt('mm1.plan.modelNoTools', { model: t.preferredModel })
      else if (cand.locality === 'cloud' && (i.preferLocal || i.central.locality === 'local')) modelNote = mt('mm1.plan.modelCloudAuto', { model: t.preferredModel })
      else if (cand.locality === 'cloud' && cand.ref.providerId !== i.central.ref.providerId) modelNote = mt('mm1.plan.modelOtherCloud', { model: t.preferredModel })
      else preferredModel = cand.ref
    }
    let agentKey = t.agentKey || `${role}-${t.id}`
    const prevRole = keyRole.get(agentKey)
    if (prevRole && prevRole !== role) {
      notes.push(mt('mm1.plan.noteAgentKey', { id: t.id, key: agentKey }))
      agentKey = `${role}-${t.id}`
    }
    keyRole.set(agentKey, role)
    const modelCand = preferredModel ? i.candidates.find((c) => c.ref.providerId === preferredModel!.providerId && c.ref.modelId === preferredModel!.modelId)! : i.central
    const unsupported = !!capId && !cap?.available
    return {
      id: t.id,
      title: t.title,
      description: t.description,
      parentTaskId: t.parent ?? null,
      assignedAgent: agentKey,
      role,
      requiredCapability: capId,
      preferredModel,
      modelNote,
      dependencies: [...new Set(t.dependsOn)],
      expectedOutput: t.expectedOutput || mt('mm1.plan.defaultOutput'),
      completionCriteria: t.completionCriteria || mt('mm1.plan.defaultCriteria'),
      priority: t.priority,
      tierCategory: t.kind ?? null,
      difficulty: t.difficulty ?? null,
      estimatedCostUsd: estimateCost(modelCand, i.tokensPerTask.input, i.tokensPerTask.output),
      status: unsupported ? 'unsupported' : 'pending',
      agentId: null,
      result: null,
      error: unsupported ? mt('mm1.plan.capUnavailable', { label: cap?.label ?? capId ?? '', reason: cap?.reason ?? mt('mm1.plan.notSupported') }) : null,
      startedAt: null,
      finishedAt: null
    }
  })
  return { ok: true, tasks, notes }
}

export function isGroup(tasks: PlanTask[], id: string): boolean {
  return tasks.some((t) => t.parentTaskId === id)
}

export function findCycle(nodes: Array<{ id: string; deps: string[] }>): string[] | null {
  const map = new Map(nodes.map((n) => [n.id, n.deps]))
  const state = new Map<string, 1 | 2>()
  const stack: string[] = []
  const visit = (id: string): string[] | null => {
    if (state.get(id) === 2) return null
    if (state.get(id) === 1) return [...stack.slice(stack.indexOf(id)), id]
    state.set(id, 1)
    stack.push(id)
    for (const d of map.get(id) ?? []) {
      const c = visit(d)
      if (c) return c
    }
    stack.pop()
    state.set(id, 2)
    return null
  }
  for (const n of nodes) {
    const c = visit(n.id)
    if (c) return c
  }
  return null
}

/** Model analizini sezgisel analizle birleştirir: yetenek kullanılabilirliği her zaman kayıttan gelir */
export function mergeAnalysis(raw: RawPlan['analysis'], base: TaskAnalysis, capabilities: CapabilityStatus[]): TaskAnalysis {
  const caps = new Map(capabilities.map((c) => [c.id, c]))
  const required = raw.requiredCapabilities.length ? raw.requiredCapabilities : base.requiredCapabilities
  return {
    ...base,
    taskType: raw.taskType,
    complexity: raw.complexity,
    requiredCapabilities: required,
    requiredTools: toolsOf(required),
    expectedOutput: raw.expectedOutput || base.expectedOutput,
    // Gizlilik: kullanıcı tercihi modelin önerisinden önce gelir
    privacy: base.privacy === 'local_only' ? 'local_only' : raw.privacy,
    unsupported: required.filter((c) => !caps.get(c)?.available),
    source: 'model'
  }
}

/** Planlayıcı sistem istemi: yalnızca kullanılabilir yetenekler/modeller verilir */
export function plannerPrompt(p: {
  capabilities: CapabilityStatus[]
  models: ModelCandidate[]
  central: ModelRef
  limits: { maxTasks: number; maxAgents: number }
}): string {
  const avail = p.capabilities.filter((c) => c.available)
  const unavail = p.capabilities.filter((c) => !c.available)
  const models = p.models.filter((m) => m.available).slice(0, 30)
  return [
    'Sen CodePartner\'ın MERKEZİ ORCHESTRATOR modelisin. Kullanıcının talebini analiz eder, gerekiyorsa alt ajanlara dağıtılacak bir plan üretirsin.',
    'YALNIZCA tek bir JSON nesnesi yaz; açıklama, markdown veya ek metin yazma.',
    '',
    '# Karar',
    '- Talep tek bir ajanın birkaç adımda yapabileceği kadar küçükse "mode": "direct" ve "tasks": [] yaz. Gereksiz ajan oluşturma.',
    '- Birden çok uzmanlık, bağımsız parçalar veya üretim + doğrulama gerekiyorsa "mode": "delegate" ve görev listesi yaz.',
    `- En fazla ${p.limits.maxTasks} görev ve ${p.limits.maxAgents} farklı ajan (agentKey).`,
    // 1.0.7: her alt ajan bağlamı sıfırdan kurar (ör. Claude Code her turda bağlamı yeniden okur) → az görev = az token
    '- GÖREV SAYISINI EN AZDA TUT: her alt ajan bağlamı sıfırdan kurar ve token harcar. Tek sayfalık site, küçük uygulama veya tek modül gibi orta işlerde en fazla 2-3 görev yeter (ör. kod + gerekirse test/inceleme). Araştırma, inceleme, test ve düzeltmeyi ayrı ayrı görevlere bölme; kod görevi kendi işini kontrol edebilir. Ayrı "düzeltme" görevi yalnızca büyük işlerde.',
    '- Görevler birbirinin işini TEKRARLAMAMALI; her görev net, kendi başına anlaşılır olmalı. Bir görevin çıktısı başka göreve lazımsa dependsOn kullan.',
    '- dependsOn yalnızca GERÇEKTEN gerekli olduğunda: kod görevini görsel/içerik üretimine bağlama (kod yer tutucu görsellerle yazılabilir, görseller sonra eklenir); bağımsız görevler paralel çalışsın.',
    '- Aynı ajanın önceki bağlamını kullanması gereken ardışık görevlerde aynı agentKey değerini ver (ajan yeniden kullanılır).',
    '- Kod yazan görevler (agent: code) aynı dosyalara dokunmamalı; gerekiyorsa sırayla bağla.',
    '- Her görev için "kind" (design: site/arayüz/tema/görsel kalite; hard: mimari, büyük yeniden yapılandırma, güvenlik, performans; debug: hata bulma/düzeltme; code: kod yazma/değiştirme; question: inceleme, özet, araştırma) ve "difficulty" (simple|moderate|hard: iyi bir sonuç için gereken beceri; metnin uzunluğu değil) yaz. Görevi yapacak modelin gücü buna göre seçilir.',
    '',
    '# Ajan rolleri',
    '- research: kodu/dokümanı inceler, değiştirmez',
    '- code: dosya oluşturur/düzenler, derleme komutu çalıştırabilir',
    '- test: test/derleme komutlarını çalıştırır, kod değiştirmez',
    '- review: değişiklikleri inceler, değiştirmez',
    '- creative: medya araçlarını kullanır (yalnızca aşağıda KULLANILABİLİR olan medya yetenekleri)',
    '',
    '# Kullanılabilir yetenekler (capability)',
    ...avail.map((c) => `- ${c.id}: ${c.label}`),
    '',
    '# KULLANILAMAYAN yetenekler (bunları gerektiren görevi yine yazabilirsin ama çalıştırılmayacak; bunları kullanılabilir gibi gösterme)',
    ...unavail.map((c) => `- ${c.id}: ${c.reason ?? 'kullanılamaz'}`),
    '',
    '# Kategoriler (analysis.taskType)',
    ORCHESTRATOR_CATEGORIES.map((c) => `${c} (${ORCHESTRATOR_CATEGORY_LABEL[c]})`).join(', '),
    '',
    '# Modeller (preferredModel, "sağlayıcı/model" biçiminde; boş bırakırsan merkezi model kullanılır)',
    `Merkezi model: ${p.central.providerId}/${p.central.modelId}`,
    ...models.map((m) => `- ${m.ref.providerId}/${m.ref.modelId} (${m.locality === 'local' ? 'yerel' : 'bulut'}${m.info?.capabilities.contextLength ? `, bağlam ${m.info.capabilities.contextLength}` : ''})`),
    '',
    '# JSON şeması',
    '{"analysis":{"taskType":"<kategori>","complexity":"simple|moderate|complex","requiredCapabilities":["<capability>"],"expectedOutput":"...","privacy":"local_only|cloud_allowed"},',
    ' "mode":"direct|delegate",',
    ' "summary":"kullanıcıya bir-iki cümlelik plan özeti",',
    ' "tasks":[{"id":"T1","title":"...","description":"...","parent":null,"agent":"research|code|test|review|creative","agentKey":"code-1","capability":"<capability>","preferredModel":null,"dependsOn":[],"expectedOutput":"...","completionCriteria":"...","priority":"high|medium|low","kind":"design|hard|debug|code|question","difficulty":"simple|moderate|hard"}]}'
  ].join('\n')
}
