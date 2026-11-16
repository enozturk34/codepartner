// Aşama 9.7 — Gerçek Claude Code testi: resmi, değiştirilmemiş CLI + CodePartner MCP izin köprüsü + gerçek AgentRuntime.
//   API anahtarı yolu:  npm run test:real -- claude --max-usd 0.10        (ANTHROPIC_API_KEY ortamda)
//   Abonelik yolu:      kullanıcı `claude auth login` ile kendi aboneliğine girmiş VE uygunluk beyanlarını vermişse
//                       CP_CLAUDE_AUTH=subscription; aksi halde BLOCKED (uygunluk kontrolü).
// Kontrol: kurulum/sürüm/imza, görev başlatma, streaming olayları, köprü araç çağrıları, dosya değişikliği (SHA-256 günlük),
// izin denetimi (yerleşik araç yok), işlem kaydı, görev iptali, kullanım metrikleri. Bütçe: --max-budget-usd (CLI'ın kendi
// sınırı) + oturum bütçesi; --max-turns küçük tutulur.
import { describe, it, afterAll, expect } from 'vitest'
import { mkdtempSync, mkdirSync, readFileSync, existsSync, rmSync, writeFileSync, realpathSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { openDatabase } from '../../../src/main/persistence/db'
import { createRepos } from '../../../src/main/persistence/repositories'
import { SettingsService } from '../../../src/main/settings'
import { SecretStore, type Cipher } from '../../../src/main/security/secrets'
import { ProviderRegistry } from '../../../src/main/providers/registry'
import { AgentRuntime, type StreamFn } from '../../../src/main/agent/runtime'
import { createDefaultRegistry } from '../../../src/main/tools/registry'
import { PermissionEngine } from '../../../src/main/permissions/permission-engine'
import { PtyManager } from '../../../src/main/terminal/pty-manager'
import { BackupStore } from '../../../src/main/changes/revert'
import { agentDetail } from '../../../src/main/usage/summary'
import { lastClaudeRateLimit } from '../../../src/main/usage/accounts'
import { claudeCliStatus, readSignature, subscriptionCompliance, type ClaudeCliStatus } from '../../../src/main/providers/claude-agent'
import { LiveReport, env, num } from './common'
import type { ModelCatalog } from '../../../src/main/providers/catalog'
import type { ProviderChatEvent } from '../../../src/main/providers/openai-compatible'

const KEY = env('ANTHROPIC_API_KEY')
const AUTH = (env('CP_CLAUDE_AUTH') ?? 'api_key') as 'api_key' | 'subscription'
const MAX_USD = num('CP_MAX_USD', 0.1)
const report = new LiveReport('claude-code', [KEY ?? ''])
report.meta.auth = AUTH
report.meta.maxUsd = MAX_USD
const cipher: Cipher = { isEncryptionAvailable: () => true, encryptString: (s) => Buffer.from(s).reverse(), decryptString: (b) => Buffer.from(b).reverse().toString() }

let cli: ClaudeCliStatus | null = null

describe('Gerçek Claude Code CLI', () => {
  it('kurulum, sürüm, giriş durumu ve Anthropic imzası (ücretsiz)', async () => {
    cli = await claudeCliStatus()
    const sig = cli.installed && cli.path ? await readSignature(cli.path) : null
    report.meta.cli = { version: cli.version, path: cli.path, auth: cli.auth, signature: sig?.status }
    report.add({ id: 'install', title: 'Resmi Claude Code CLI kurulumu ve sürümü', verdict: cli.installed && !!cli.version ? 'PASS' : 'FAIL', detail: cli.installed ? `${cli.version} — ${cli.path}` : 'Kurulu değil' })
    report.add({ id: 'signature', title: 'Değiştirilmemiş ikili dosya (Authenticode: Anthropic, PBC)', verdict: sig?.status === 'Valid' && /Anthropic, PBC/.test(sig.subject ?? '') ? 'PASS' : 'FAIL', detail: `${sig?.status ?? '?'} — ${sig?.subject?.slice(0, 60) ?? ''}` })
    report.add({ id: 'login', title: 'CLI giriş durumu (bilgi; token okunmaz)', verdict: cli.auth ? 'PASS' : 'FAIL', detail: cli.auth ? `loggedIn=${cli.auth.loggedIn}, authMethod=${cli.auth.authMethod}` : 'okunamadı' })
    const comp = subscriptionCompliance({ cli, signature: sig, attest: { commercialTerms: env('CP_ATTEST_COMMERCIAL') === '1', ownAccount: env('CP_ATTEST_OWN') === '1' } })
    report.meta.subscriptionCompliance = comp
    report.add({
      id: 'subscription',
      title: 'Abonelik yolu (kullanıcının kendi resmi girişiyle)',
      // Uygunluk geçse de görev abonelikle çalıştırılmadıysa yol test edilmiş sayılmaz
      verdict: !comp.allowed ? 'BLOCKED' : AUTH === 'subscription' ? 'PASS' : 'NOT TESTED',
      detail: !comp.allowed
        ? `Uygunluk kontrolü: ${comp.checks.filter((c) => !c.pass).map((c) => c.label).join('; ')}`
        : AUTH === 'subscription'
          ? `Uygunluk geçti (${comp.checks.length}/${comp.checks.length}); görev abonelik moduyla çalıştırıldı (sonraki maddeler)`
          : 'Uygunluk geçti; abonelik görevi CP_CLAUDE_AUTH=subscription ile çalıştırılabilir'
    })
    expect(cli.installed).toBe(true)
  })

  const runnable = (AUTH === 'api_key' && !!KEY) || AUTH === 'subscription'
  it.skipIf(!runnable)('gerçek görev: köprü üzerinden okuma + dosya oluşturma, olaylar, günlükler, kullanım; ardından iptal', async () => {
    if (!cli?.installed || !cli.path) throw new Error('CLI yok')
    const sig = await readSignature(cli.path)
    if (AUTH === 'subscription') {
      const c = subscriptionCompliance({ cli, signature: sig, attest: { commercialTerms: env('CP_ATTEST_COMMERCIAL') === '1', ownAccount: env('CP_ATTEST_OWN') === '1' } })
      if (!c.allowed) {
        report.add({ id: 'task', title: 'Abonelikle gerçek görev', verdict: 'BLOCKED', detail: 'Uygunluk kontrolü geçmedi' })
        return
      }
    }
    const base = realpathSync.native(mkdtempSync(path.join(os.tmpdir(), 'cp-live-claude-')))
    const root = path.join(base, 'proj')
    mkdirSync(root, { recursive: true })
    writeFileSync(path.join(root, 'README.md'), '# Demo\nBu proje CodePartner canlı Claude Code testi içindir.\n')
    const { db } = openDatabase(':memory:')
    const repos = createRepos(db)
    const settings = new SettingsService(repos.kv)
    settings.update({
      permissions: { defaultMode: 'auto' },
      // 10.6'dan beri Claude Agent arka ucu yalnızca Intelligent modda kullanılır (Manual: tek seçili model; Free: ücretli kaynak yok).
      // Varsayılan mod Manual olduğu için bu ayar olmadan görev Claude CLI'a hiç gitmez (1.0.0 denetiminde bulundu).
      modes: { default: 'intelligent' },
      claudeAgent: {
        backends: { research: 'native', code: 'claude-agent', test: 'native', review: 'native' },
        dataAck: true,
        model: env('CP_CLAUDE_MODEL') ?? '',
        maxTurns: 6,
        authMode: AUTH,
        subscriptionAttest: { commercialTerms: env('CP_ATTEST_COMMERCIAL') === '1', ownAccount: env('CP_ATTEST_OWN') === '1', at: Date.now() }
      }
    })
    const ptys = new PtyManager({ onData: () => {}, onExit: () => {} })
    let task = 'README.md dosyasını oku ve NOTES.md adlı yeni bir dosyaya projeyi anlatan tek bir cümle yaz. Başka işlem yapma.'
    let n = 0
    // Ana ajan modeli çağrılmaz: senaryolu akış yalnızca kod alt ajanını (Claude Agent) başlatır
    const stream: StreamFn = async function* () {
      n++
      const evs: ProviderChatEvent[] = n % 2 === 1 ? [{ type: 'tool_call', id: `sp${n}`, name: 'spawn_subagent', args: JSON.stringify({ role: 'code', task }) }, { type: 'done', finishReason: 'tool_calls' }] : [{ type: 'text', delta: 'tamam' }, { type: 'done', finishReason: 'stop' }]
      for (const e of evs) yield e
    }
    const agent = new AgentRuntime({
      repos,
      settings,
      catalog: { find: async () => ({ providerId: 'ollama', id: 'scripted', displayName: 'scripted', capabilities: { text: true, tools: 'yes', streaming: 'yes', vision: 'no', reasoning: 'no', contextLength: 32000 } }), status: async () => [] } as unknown as ModelCatalog,
      registry: createDefaultRegistry(),
      permissions: new PermissionEngine(),
      ptys,
      backups: new BackupStore(path.join(base, 'b')),
      providers: new ProviderRegistry(settings, new SecretStore(db, cipher), repos.customProviders),
      stream,
      emit: () => {},
      claude: { status: async () => cli!, apiKey: () => KEY, signature: async () => sig }
    })
    const p = repos.projects.upsert('proj', root)
    const s = repos.sessions.create(p.id, 's', 'ollama', 'scripted')
    // Bütçe: oturum maliyet sınırı → CLI'a --max-budget-usd olarak geçer
    repos.budgets.save({ scope: 'session', scopeId: s.id, limitUsd: MAX_USD, limitTokens: null, localLimitTokens: null, warnRatio: 0.9, enabled: true })
    try {
      await agent.send(s.id, 'canlı Claude Code testi').done
      const sub = repos.agents.list({ rootSessionId: s.id, role: 'code' })[0]
      if (!sub) throw new Error('alt ajan oluşmadı')
      const d = agentDetail(repos, createDefaultRegistry(), sub.id, () => [], () => false)
      const evTypes = d.events.map((e) => e.type)
      const unbridged = d.events.filter((e) => e.data && (e.data as Record<string, unknown>).unbridged)
      const builtinWarn = d.events.filter((e) => e.data && (e.data as Record<string, unknown>).tool === 'claude-init')
      report.add({ id: 'task', title: 'Görev başlatma ve tamamlanma', verdict: sub.status === 'completed' ? 'PASS' : 'FAIL', detail: `durum=${sub.status}${sub.error ? `, hata=${sub.error.slice(0, 200)}` : ''}, model=${sub.modelId}` })
      report.add({ id: 'events', title: 'Streaming/yapılandırılmış olaylar', verdict: evTypes.includes('PlanningStarted') && evTypes.includes('ToolCallCompleted') ? 'PASS' : 'FAIL', detail: [...new Set(evTypes)].join(', ') })
      report.add({ id: 'tools', title: 'Araç çağrıları köprüden (izin motoru yolu)', verdict: d.toolCalls.length > 0 ? 'PASS' : 'FAIL', detail: d.toolCalls.map((t) => `${t.name}:${t.status}`).join(', ') || 'araç çağrısı yok' })
      report.add({ id: 'permission', title: 'İzin denetimi: yerleşik araç yok, köprü dışı çağrı yok', verdict: unbridged.length === 0 && builtinWarn.length === 0 ? 'PASS' : 'FAIL', detail: `köprü dışı ${unbridged.length}, yerleşik araç uyarısı ${builtinWarn.length}` })
      const notes = path.join(root, 'NOTES.md')
      report.add({ id: 'file', title: 'Dosya değişikliği + değişiklik günlüğü (ajan, SHA-256)', verdict: existsSync(notes) && d.fileChanges.some((f) => f.path === 'NOTES.md' && !!f.afterHash) ? 'PASS' : 'FAIL', detail: existsSync(notes) ? `NOTES.md: ${readFileSync(notes, 'utf8').slice(0, 120)} | günlük: ${d.fileChanges.map((f) => `${f.op} ${f.path} ${f.afterHash?.slice(0, 8)}`).join(', ')}` : 'NOTES.md oluşmadı' })
      report.add({ id: 'audit', title: 'İşlem kaydı (tool_calls + agent_events)', verdict: d.toolCalls.length > 0 && d.events.length > 0 ? 'PASS' : 'FAIL', detail: `${d.toolCalls.length} araç kaydı, ${d.events.length} olay` })
      const u = d.usage[0]
      report.add({
        id: 'usage',
        title: 'Kullanım metrikleri (CLI result mesajından)',
        verdict: u && (u.inputTokens ?? 0) > 0 ? 'PASS' : 'FAIL',
        detail: u ? `giriş ${u.inputTokens}, çıkış ${u.outputTokens}, önbellek okuma ${u.cachedTokens}, yazma ${u.cacheWriteTokens}, maliyet ${u.costUsd} (${u.costSource}), backend ${u.backend}` : 'kayıt yok',
        data: u ? { ...u } : undefined
      })
      report.meta.spentUsd = repos.usage.totalsForSession(s.id).costUsd
      // İptal: uzun bir görev başlatılır, ilk araç çağrısından sonra iptal edilir
      task = 'Projedeki her dosyayı tek tek oku, her biri için ayrı ayrı ayrıntılı analiz yaz ve sonra README.md dosyasını yeniden düzenle.'
      const { done } = agent.send(s.id, 'iptal testi')
      let sub2: { id: string } | undefined
      for (let i = 0; i < 600 && !sub2; i++) {
        await new Promise((r) => setTimeout(r, 100))
        sub2 = repos.agents.list({ rootSessionId: s.id, role: 'code' }).find((a) => a.id !== sub.id && a.status !== 'queued')
      }
      await new Promise((r) => setTimeout(r, 4000))
      const cancelled = sub2 ? agent.cancelAgent(sub2.id) : false
      await done
      const st2 = sub2 ? repos.agents.get(sub2.id).status : 'yok'
      report.add({ id: 'cancel', title: 'Görev iptali (CLI süreç ağacı sonlandırılır)', verdict: cancelled && st2 === 'cancelled' ? 'PASS' : st2 === 'completed' ? 'NOT TESTED' : 'FAIL', detail: `iptal çağrısı=${cancelled}, durum=${st2}` })
      // Abonelik kotası: CLI'ın rate_limit_event mesajından runtime'ın kaydettiği son gözlem (token içermez)
      if (AUTH === 'subscription') {
        const rl = lastClaudeRateLimit(repos)
        const pct = (u: number | null | undefined) => (typeof u === 'number' ? `%${Math.round(u * 100)}` : '—')
        report.add({
          id: 'quota',
          title: 'Abonelik kotası gözlemi (CLI rate_limit_event → Hesap kullanımı paneli)',
          verdict: rl ? 'PASS' : 'NOT TESTED',
          detail: rl
            ? `durum=${rl.status}, sınırlayan=${rl.rateLimitType ?? '—'}, oran=${pct(rl.utilization)}, 5 saat=${pct(rl.fiveHour?.utilization)}, 7 gün=${pct(rl.sevenDay?.utilization)}`
            : 'CLI bu görevlerde rate_limit_event yaymadı; panel "gözlenmedi" durumunda kalır',
          data: rl ? { ...rl } : undefined
        })
      }
      report.meta.spentUsd = repos.usage.totalsForSession(s.id).costUsd
      expect(sub.status).toBe('completed')
    } finally {
      ptys.disposeAll()
      await agent.bridge.stop()
      rmSync(base, { recursive: true, force: true })
    }
  }, 600_000)
})

afterAll(() => {
  if (AUTH === 'api_key' && !KEY) report.add({ id: 'task', title: 'Gerçek Claude Code görevi (API anahtarı)', verdict: 'NOT TESTED', detail: 'ANTHROPIC_API_KEY ortamda yok (kullanıcının API erişimi bekleniyor)' })
  console.log(`Sonuç: ${report.write()}`)
})
