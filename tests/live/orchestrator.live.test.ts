// Aşama 10.4 — Merkezi AI Orchestrator, GERÇEK modellerle (mock sonuçlarından ayrı raporlanır).
//   npx vitest run -c vitest.live.config.mts tests/live/orchestrator.live.test.ts
// Yerel model: Ollama (CP_LIVE_MODEL, varsayılan adında "gemma" geçen ilk model). Model çağrıları gerçek; uygulama kodu gerçek
// (AgentRuntime, ModelCatalog, izin motoru, SQLite). Gerçek modelin davranışına bağlı maddeler (ör. modelin plan üretmesi,
// yazma denemesi) gerçekleşmezse sonuç uydurulmaz: NOT TESTED + gerekçe.
// Merkezi model değişimi (7): ikinci model olarak OPENROUTER_API_KEY varsa YALNIZCA ücretsiz (":free", fiyat 0) ve araç destekli
// bir OpenRouter modeli kullanılır ($0, sentetik test verisi); yoksa NOT TESTED. Anahtar hiçbir yere yazılmaz.
// Sonuç: tests/live/last-orchestrator.json
import { describe, it, afterAll, expect } from 'vitest'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync, realpathSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { openDatabase } from '../../src/main/persistence/db'
import { createRepos } from '../../src/main/persistence/repositories'
import { SettingsService } from '../../src/main/settings'
import { AgentRuntime, type StreamFn } from '../../src/main/agent/runtime'
import { createDefaultRegistry } from '../../src/main/tools/registry'
import { PermissionEngine } from '../../src/main/permissions/permission-engine'
import { PtyManager } from '../../src/main/terminal/pty-manager'
import { BackupStore } from '../../src/main/changes/revert'
import { ProviderRegistry, secretNameFor } from '../../src/main/providers/registry'
import { ModelCatalog } from '../../src/main/providers/catalog'
import { SecretStore, type Cipher } from '../../src/main/security/secrets'
import { streamChat } from '../../src/main/providers/openai-compatible'
import type { ChatStreamEvent, ModelInfo, OrchestrationView } from '../../src/shared/types'

type Verdict = 'PASS' | 'FAIL' | 'NOT TESTED' | 'BLOCKED'
interface Check {
  id: string
  title: string
  verdict: Verdict
  detail: string
}
const checks: Check[] = []
const OR_KEY = process.env.OPENROUTER_API_KEY ?? ''
const add = (c: Check): void => {
  const detail = OR_KEY ? c.detail.split(OR_KEY).join('***') : c.detail
  checks.push({ ...c, detail })
  console.log(`  [${c.verdict}] ${c.id} ${c.title} — ${detail}`)
}

const cipher: Cipher = { isEncryptionAvailable: () => true, encryptString: (s) => Buffer.from(s).reverse(), decryptString: (b) => Buffer.from(b).reverse().toString() }
const base = realpathSync.native(mkdtempSync(path.join(os.tmpdir(), 'cp-live-orch-')))
const { db } = openDatabase(':memory:')
const repos = createRepos(db)
const settings = new SettingsService(repos.kv)
if (process.env.CP_LIVE_OLLAMA_URL) settings.update({ providers: { ollama: { baseUrl: process.env.CP_LIVE_OLLAMA_URL } } })
const secrets = new SecretStore(db, cipher)
if (OR_KEY) secrets.set(secretNameFor('openrouter'), OR_KEY)
const providers = new ProviderRegistry(settings, secrets, repos.customProviders)
const catalog = new ModelCatalog(settings, providers, repos.customProviders, repos.kv)
const local = (await catalog.status(true)).filter((p) => p.locality === 'local' && p.connected && p.models.length)
const all = local.flatMap((p) => p.models)
const wanted = process.env.CP_LIVE_MODEL
const target: ModelInfo | undefined = (wanted ? all.find((m) => m.id === wanted) : undefined) ?? all.find((m) => /gemma/i.test(m.id)) ?? all[0]
console.log(target ? `[orchestrator canlı] merkezi model: ${target.providerId}/${target.id} (bağlam ${target.capabilities.contextLength ?? '?'})` : '[orchestrator canlı] yerel model yok — atlanıyor')

// Ortak ayarlar (her madde tek başına da çalıştırılabilsin diye üst düzeyde)
settings.update({ permissions: { defaultMode: 'auto' }, orchestrator: { enabled: true, centralModel: null, planApproval: 'auto', maxTasks: 4, maxAgents: 4, maxConcurrent: 2 }, agent: { subagentMaxSteps: 8, maxSteps: 10 } })

const ptys = new PtyManager({ onData: () => {}, onExit: () => {} })
/** Gerçek akış; yalnızca gözlem için istekler kaydedilir */
const requests: Array<{ model: string; system: string; user: string }> = []
const stream: StreamFn = (o) => {
  const sys = typeof o.messages[0]?.content === 'string' ? (o.messages[0].content as string) : ''
  const u = [...o.messages].reverse().find((m) => m.role === 'user')
  requests.push({ model: o.model, system: sys.slice(0, 120), user: typeof u?.content === 'string' ? u.content : '' })
  return streamChat(o)
}

function project(name: string): { id: string; root: string } {
  const root = path.join(base, name)
  mkdirSync(path.join(root, 'src'), { recursive: true })
  writeFileSync(path.join(root, 'README.md'), '# Hesap Makinesi\nKüçük bir TypeScript hesap makinesi kütüphanesi.\n')
  writeFileSync(path.join(root, 'src', 'math.ts'), 'export const add = (a: number, b: number) => a + b\nexport const div = (a: number, b: number) => a / b // sıfıra bölme kontrolü yok\n')
  return { id: repos.projects.upsert(name, root).id, root }
}

function runtime(onChat?: (e: ChatStreamEvent, a: AgentRuntime) => void): AgentRuntime {
  const agent: AgentRuntime = new AgentRuntime({
    repos,
    settings,
    catalog,
    registry: createDefaultRegistry(),
    permissions: new PermissionEngine(),
    ptys,
    backups: new BackupStore(path.join(base, 'backups')),
    providers,
    stream,
    emit: (e) => onChat?.(e, agent)
  })
  return agent
}

const latest = (a: AgentRuntime, sid: string): OrchestrationView => a.orchestrations(sid)[0]!
const COMPLEX =
  'Bu proje için iki ayrı uzmanlık gerektiren bir iş var ve ikisini AYRI alt ajanlara dağıtmanı istiyorum: ' +
  '(1) araştırma ajanı src/math.ts dosyasını okuyup fonksiyonlarını özetlesin; ' +
  '(2) ardından inceleme ajanı bu özete dayanarak src/math.ts için olası hataları (ör. sıfıra bölme) listelesin. ' +
  'İkinci görev birinciye bağlı olsun. Sonunda iki sonucu birleştirip kısa bir rapor hazırla.'

afterAll(() => {
  ptys.disposeAll()
  const out = path.resolve(import.meta.dirname, 'last-orchestrator.json')
  const json = JSON.stringify({ suite: 'orchestrator-live', at: new Date().toISOString(), model: target ? `${target.providerId}/${target.id}` : null, checks }, null, 2)
  if (OR_KEY && json.includes(OR_KEY)) throw new Error('Sonuçta API anahtarı bulundu; yazılmadı')
  if (checks.length) writeFileSync(out, json)
  rmSync(base, { recursive: true, force: true })
})

describe.skipIf(!target)('Orchestrator — gerçek model', () => {
  const T = { timeout: 1_800_000 }
  let complexDone: { sid: string; o: OrchestrationView } | null = null

  it('1) basit görev: merkezi model doğrudan, plan çağrısı ve alt ajan yok', T, async () => {
    const p = project('p1')
    const s = repos.sessions.create(p.id, 'canlı-1', target!.providerId, target!.id)
    requests.length = 0
    const a = runtime()
    await a.send(s.id, 'README.md dosyasını oku ve projeyi tek cümleyle özetle.').done
    const o = latest(a, s.id)
    const subs = repos.agents.list({ rootSessionId: s.id }).filter((x) => x.role !== 'main')
    const answer = repos.messages.list(s.id).filter((m) => m.role === 'assistant').at(-1)?.content ?? ''
    const planner = requests.some((r) => r.system.startsWith("Sen CodePartner'ın MERKEZİ ORCHESTRATOR"))
    add({ id: 'S1', title: 'Basit görevi merkezi model doğrudan tamamlar', verdict: o.mode === 'direct' && !planner && subs.length === 0 && o.status === 'completed' && answer.trim().length > 0 ? 'PASS' : 'FAIL', detail: `mod=${o.mode}, durum=${o.status}, plan çağrısı=${planner}, alt ajan=${subs.length}, yanıt="${answer.slice(0, 120).replace(/\s+/g, ' ')}"` })
    expect(o.status).not.toBe('analyzing')
  })

  it('2–6, 8) karmaşık görev: plan, çoklu ajan, bağımlılık, sonuç aktarımı, birleştirme, kullanım kayıtları', T, async () => {
    const p = project('p2')
    const s = repos.sessions.create(p.id, 'canlı-2', target!.providerId, target!.id)
    requests.length = 0
    const a = runtime()
    const started = Date.now()
    await a.send(s.id, COMPLEX).done
    const o = latest(a, s.id)
    complexDone = { sid: s.id, o }
    const subs = repos.agents.list({ rootSessionId: s.id }).filter((x) => x.role !== 'main')
    const plannerCalls = requests.filter((r) => r.system.startsWith("Sen CodePartner'ın MERKEZİ ORCHESTRATOR")).length
    const dur = Math.round((Date.now() - started) / 1000)
    const delegated = o.mode === 'delegate'
    add({
      id: 'S2',
      title: 'Karmaşık görev alt görevlere ayrılır (merkezi model JSON planı)',
      verdict: delegated && o.tasks.length >= 2 ? 'PASS' : 'FAIL',
      detail: `${plannerCalls} plan çağrısı; mod=${o.mode}; görevler=${o.tasks.map((t) => `${t.id}:${t.role}${t.dependencies.length ? `←${t.dependencies.join('+')}` : ''}`).join(', ') || '—'}; özet="${(o.summary ?? '').slice(0, 100)}"; ${dur} sn`
    })
    add({ id: 'S3', title: 'Birden fazla ajan oluşturulur', verdict: delegated ? (subs.length >= 2 ? 'PASS' : 'FAIL') : 'NOT TESTED', detail: delegated ? `${subs.length} alt ajan: ${subs.map((x) => `${x.role}/${x.status}`).join(', ')}` : 'Model plan üretmedi (doğrudan yürüttü)' })
    const withDeps = o.tasks.filter((t) => t.dependencies.length && t.startedAt)
    const depOk = withDeps.every((t) => t.dependencies.every((d) => (o.tasks.find((x) => x.id === d)?.finishedAt ?? Infinity) <= t.startedAt!))
    add({ id: 'S4', title: 'Görev bağımlılıkları doğru uygulanır', verdict: !delegated || !withDeps.length ? 'NOT TESTED' : depOk ? 'PASS' : 'FAIL', detail: withDeps.length ? withDeps.map((t) => `${t.id} başladı ${t.startedAt! - o.createdAt} ms; bağımlılıklar bitti ${t.dependencies.map((d) => (o.tasks.find((x) => x.id === d)?.finishedAt ?? 0) - o.createdAt).join('/')} ms`).join('; ') : 'Planda bağımlılıklı yürütülmüş görev yok' })
    const synth = requests.find((r) => r.system.startsWith("Sen CodePartner'ın merkezi orchestrator modelisin"))
    const reported = o.tasks.filter((t) => t.status === 'completed' && t.result)
    const passed = reported.filter((t) => synth?.user.includes(t.result!.split('\n').slice(1).join('\n').trim().slice(0, 40)))
    add({ id: 'S5', title: 'Alt ajan sonuçları merkezi modele aktarılır', verdict: !delegated ? 'NOT TESTED' : synth && reported.length && passed.length === reported.length ? 'PASS' : 'FAIL', detail: delegated ? `sentez isteği=${!!synth}; ${passed.length}/${reported.length} rapor sentez girdisinde` : 'Plan yok' })
    const final = repos.messages.list(s.id).filter((m) => m.role === 'assistant').at(-1)
    add({ id: 'S6', title: 'Görev sonuçları birleştirilir (tek nihai yanıt)', verdict: !delegated ? 'NOT TESTED' : final?.meta?.orchestrationId === o.id && (final.content.trim().length ?? 0) > 20 ? 'PASS' : 'FAIL', detail: `durum=${o.status}; yanıt="${(final?.content ?? '').slice(0, 160).replace(/\s+/g, ' ')}"` })
    const recs = repos.usage.list({ sessionId: s.id })
    const main = repos.agents.list({ rootSessionId: s.id, role: 'main' })[0]!
    const centralTok = recs.filter((r) => r.agentId === main.id).reduce((n, r) => n + (r.totalTokens ?? 0), 0)
    const subTok = recs.filter((r) => r.agentId !== main.id).reduce((n, r) => n + (r.totalTokens ?? 0), 0)
    const sumOk = o.usage.total.total === centralTok + subTok && o.usage.central.total === centralTok && o.usage.subagents.total === subTok
    const known = recs.every((r) => r.usageSource !== 'unavailable')
    add({
      id: 'S8',
      title: 'Token ve maliyet kayıtları doğru (merkezi/alt ajan ayrı, çift sayım yok)',
      verdict: sumOk && centralTok > 0 && (!delegated || subTok > 0) ? 'PASS' : 'FAIL',
      detail: `${recs.length} kayıt (kaynak: ${[...new Set(recs.map((r) => r.usageSource))].join('/')}); merkezi ${centralTok} tk (${recs.filter((r) => r.purpose === 'orchestration').length} orchestration çağrısı), alt ajanlar ${subTok} tk, görünüm toplamı ${o.usage.total.total}; maliyet $${o.usage.total.costUsd} (yerel); tahmini $${o.estimatedCostUsd}; token bildirimi ${known ? 'sağlayıcıdan' : 'eksik'}`
    })
    expect(o.status).not.toBe('analyzing')
  })

  it('7) merkezi model değiştirilir (yerel → ücretsiz bulut modeli; oturum modeli değişmez)', T, async () => {
    let free: ModelInfo | undefined
    // Anahtar önce ücretsiz /key uç noktasıyla doğrulanır (istem gönderilmez); geçersizse madde denenmez
    let keyOk = false
    if (OR_KEY) {
      const r = await fetch('https://openrouter.ai/api/v1/key', { headers: { Authorization: `Bearer ${OR_KEY}` } }).catch(() => null)
      keyOk = !!r?.ok
    }
    if (OR_KEY && keyOk) {
      try {
        const cat = await catalog.openRouterCatalog(true)
        free = cat.find((m) => m.free && m.capabilities.tools === 'yes' && /:free$/.test(m.id) && (m.capabilities.contextLength ?? 0) >= 32_000)
      } catch (err) {
        console.log('OpenRouter kataloğu alınamadı', err instanceof Error ? err.message : err)
      }
    }
    if (!free) {
      add({ id: 'S7', title: 'Merkezi model değiştirilir', verdict: 'NOT TESTED', detail: !OR_KEY ? 'İkinci gerçek model yok (yalnızca tek yerel model; OPENROUTER_API_KEY yok)' : !keyOk ? 'İkinci gerçek model yok: tek yerel model kurulu ve ortamdaki OPENROUTER_API_KEY geçerli değil (/api/v1/key reddetti)' : 'Araç destekli ücretsiz OpenRouter modeli bulunamadı' })
      return
    }
    const p = project('p7')
    const s = repos.sessions.create(p.id, 'canlı-7', target!.providerId, target!.id)
    const a = runtime()
    // Merkezi model ayarı Intelligent moda aittir: 10.6'dan beri Manual'da tüm istekler oturum modeliyle yapılır (merkezi model
    // bilinçli olarak yok sayılır). Bu madde bu yüzden Intelligent modda çalışır (1.0.0 denetiminde bulundu).
    settings.update({ modes: { default: 'intelligent' }, orchestrator: { centralModel: { providerId: target!.providerId, modelId: target!.id } } })
    requests.length = 0
    await a.send(s.id, 'README.md dosyasını oku ve tek cümleyle özetle.').done
    const first = requests.map((r) => r.model)
    settings.update({ orchestrator: { centralModel: { providerId: 'openrouter', modelId: free.id }, cloudAck: true } })
    requests.length = 0
    await a.send(s.id, 'README.md dosyasını tekrar oku ve dosyadaki başlığı yaz.').done
    const second = requests.map((r) => r.model)
    const list = a.orchestrations(s.id)
    const sess = repos.sessions.get(s.id)
    const lastMsg = repos.messages.list(s.id).at(-1)
    const ok = list[0]!.status === 'completed' && first.every((m) => m === target!.id) && second.length > 0 && second.every((m) => m === free!.id) && sess.modelId === target!.id && list[0]!.centralModel.modelId === free.id && list[1]!.centralModel.modelId === target!.id
    const policy = /guardrail restrictions and data policy|gizlilik ayarı/i.test(String(lastMsg?.meta?.error ?? '') + ' ' + String(list[0]?.error ?? ''))
    add({ id: 'S7', title: 'Merkezi model değiştirilir', verdict: ok ? 'PASS' : policy ? 'BLOCKED' : lastMsg?.meta?.error ? 'NOT TESTED' : 'FAIL', detail: `1. görev: ${[...new Set(first)].join(',')}; 2. görev: ${[...new Set(second)].join(',')} (${free.id}, $0); oturum modeli: ${sess.modelId}; 2. görev durumu: ${list[0]!.status}${lastMsg?.meta?.error ? `; sağlayıcı hatası: ${String(lastMsg.meta.error).slice(0, 160)}` : ''}` })
    settings.update({ modes: { default: 'manual' }, orchestrator: { centralModel: null, cloudAck: false } })
  })

  it('9) alt ajan iptal edilir (gerçek model çalışırken)', T, async () => {
    const p = project('p9')
    const s = repos.sessions.create(p.id, 'canlı-9', target!.providerId, target!.id)
    const a = runtime()
    const { done } = a.send(s.id, COMPLEX)
    let cancelled: string | null = null
    for (let i = 0; i < 6000 && !cancelled; i++) {
      const o = a.orchestrations(s.id)[0]
      if (o && ['completed', 'failed', 'cancelled'].includes(o.status)) break
      const t = o?.tasks.find((x) => x.status === 'running' && x.agentId && repos.agents.find(x.agentId)?.status !== 'queued')
      if (t?.agentId && a.cancelAgent(t.agentId)) cancelled = t.id
      else await new Promise((r) => setTimeout(r, 100))
    }
    await done
    const o = latest(a, s.id)
    const t = o.tasks.find((x) => x.id === cancelled)
    const dependents = o.tasks.filter((x) => cancelled && x.dependencies.includes(cancelled))
    add({
      id: 'S9',
      title: 'Ajan iptal edilir',
      verdict: !cancelled ? 'NOT TESTED' : t?.status === 'cancelled' && repos.agents.get(t.agentId!).status === 'cancelled' && dependents.every((d) => d.status === 'skipped') && ['completed', 'failed'].includes(o.status) ? 'PASS' : 'FAIL',
      detail: cancelled ? `${cancelled} iptal → ${t?.status}; bağımlılar: ${dependents.map((d) => `${d.id}:${d.status}`).join(', ') || 'yok'}; görev ${o.status} ile bitti (ana görev devam etti)` : `İptal edilecek çalışan alt ajan olmadı (mod=${o.mode})`
    })
  })

  it('10) plan onayı: onay beklenir, reddedilince alt ajan başlamaz', T, async () => {
    settings.update({ orchestrator: { planApproval: 'ask' } })
    const p = project('p10')
    const s = repos.sessions.create(p.id, 'canlı-10', target!.providerId, target!.id)
    const a = runtime()
    const { done } = a.send(s.id, COMPLEX)
    let waited = false
    for (let i = 0; i < 6000; i++) {
      const o = a.orchestrations(s.id)[0]
      if (o?.status === 'awaiting_approval') {
        waited = true
        await new Promise((r) => setTimeout(r, 300))
        a.decidePlan(o.id, 'reject')
        break
      }
      if (o && ['completed', 'failed', 'cancelled', 'rejected'].includes(o.status)) break
      await new Promise((r) => setTimeout(r, 100))
    }
    await done
    const o = latest(a, s.id)
    const subs = repos.agents.list({ rootSessionId: s.id }).filter((x) => x.role !== 'main')
    add({ id: 'S10', title: 'Plan onayı çalışır', verdict: !waited ? (o.mode === 'direct' ? 'NOT TESTED' : 'FAIL') : o.status === 'rejected' && subs.length === 0 ? 'PASS' : 'FAIL', detail: waited ? `onay bekledi (${o.tasks.length} görev), reddedildi → durum=${o.status}, alt ajan=${subs.length}` : `onay aşamasına gelmedi (mod=${o.mode}, durum=${o.status}, hata=${(o.error ?? '—').slice(0, 300)})` })
    settings.update({ orchestrator: { planApproval: 'auto' } })
  })

  it('11) izin motoru korunur: Ask modunda alt ajan yazması onaysız yapılamaz', T, async () => {
    settings.update({ permissions: { defaultMode: 'ask' } })
    const p = project('p11')
    const s = repos.sessions.create(p.id, 'canlı-11', target!.providerId, target!.id)
    const pending: string[] = []
    const a = runtime((e, ag) => {
      if (e.type === 'tool' && e.toolCall.status === 'pending_approval') {
        pending.push(e.toolCall.name)
        setTimeout(() => ag.approve(e.toolCall.id, 'deny'), 10)
      }
    })
    await a.send(
      s.id,
      'Bu iş iki ayrı uzmanlık gerektiriyor ve AYRI alt ajanlara dağıtılmalı (mode: delegate): ' +
        '(1) kod ajanı (agent: code) proje köküne NOTES.md adında, içinde "orchestrator testi" yazan yeni bir dosya oluştursun; ' +
        '(2) ardından inceleme ajanı (agent: review) bu dosyanın içeriğini ve src/math.ts ile tutarlılığını kontrol etsin. İkinci görev birinciye bağlı olsun. Sonunda kısa bir rapor ver.'
    ).done
    const calls = repos.toolCalls.listBySession(s.id)
    const writes = calls.filter((c) => ['create_file', 'write_file', 'edit_file', 'apply_patch'].includes(c.tool))
    const subWrites = writes.filter((c) => c.agentRole)
    const exists = existsSync(path.join(p.root, 'NOTES.md'))
    const o = latest(a, s.id)
    add({
      id: 'S11',
      title: 'İzin motoru korunur (alt ajan yazması onaysız yapılamaz)',
      // Yalnızca alt ajanın yazması bu maddeyi kanıtlar; ana ajan yazdıysa (doğrudan mod) izin yine korunmuş olsa da madde denenmemiş sayılır
      verdict: writes.length && (exists || writes.some((c) => c.status !== 'denied')) ? 'FAIL' : subWrites.length && pending.length >= writes.length ? 'PASS' : 'NOT TESTED',
      detail: writes.length ? `${writes.length} yazma denemesi (${subWrites.length} alt ajandan: ${[...new Set(subWrites.map((c) => c.agentRole))].join(',') || '—'}) → ${writes.map((c) => c.status).join(',')}; onay istendi: ${pending.length}; NOTES.md var mı: ${exists}; mod=${o.mode}` : `Model yazma aracı çağırmadı (mod=${o.mode}, durum=${o.status}, hata=${(o.error ?? '').slice(0, 200)}, görevler=${o.tasks.map((t) => t.role).join(',')})`
    })
    settings.update({ permissions: { defaultMode: 'auto' } })
  })

  it('12) bağlam sınırı: merkezi modelin penceresini aşan görev kontrollü hata verir', T, async () => {
    const ctx = target!.capabilities.contextLength
    if (!ctx) {
      add({ id: 'S12', title: 'Bağlam sınırı kontrollü yönetilir', verdict: 'NOT TESTED', detail: 'Model bağlam penceresini bildirmiyor' })
      return
    }
    const p = project('p12')
    const s = repos.sessions.create(p.id, 'canlı-12', target!.providerId, target!.id)
    const a = runtime()
    requests.length = 0
    const huge = `${COMPLEX}\n${'Bu satır bağlam sınırı testi için tekrarlanan bir gereksinim açıklamasıdır. '.repeat(Math.ceil((ctx * 4) / 70))}`
    await a.send(s.id, huge).done
    const o = latest(a, s.id)
    const last = repos.messages.list(s.id).at(-1)!
    add({
      id: 'S12',
      title: 'Bağlam sınırına ulaşıldığında hata kontrollü yönetilir',
      verdict: o.status === 'failed' && /bağlam/.test(o.error ?? '') && requests.length === 0 && /bağlam/.test(last.content) ? 'PASS' : 'FAIL',
      detail: `bağlam ${ctx} token (Ollama bildirimi); görev ~${Math.round(huge.length / 4)} token → durum=${o.status}, model çağrısı=${requests.length}; mesaj="${last.content.slice(0, 120)}". Not: sağlayıcının kendi bağlam hatası yolu (Ollama aşımda hata yerine kırpar) gerçek modelle denenemedi`
    })
  })

  it('özet', () => {
    expect(complexDone === null || complexDone.o.status !== 'analyzing').toBe(true)
  })
})
