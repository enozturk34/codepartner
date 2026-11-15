import { app, dialog, shell, type BrowserWindow } from 'electron'
import path from 'node:path'
import os from 'node:os'
import { existsSync } from 'node:fs'
import { readFile, writeFile, mkdir } from 'node:fs/promises'
import type { AppInfo, ToolCallView, ToolRisk } from '@shared/types'
import type { IpcRouter } from './router'
import { invokeSchemas as S, sendSchemas as T } from './schemas'
import type { Repos } from '../persistence/repositories'
import type { SettingsService } from '../settings'
import type { PtyManager } from '../terminal/pty-manager'
import { listShells } from '../terminal/shells'
import { DEFAULT_TITLE, type AgentRuntime } from '../agent/runtime'
import type { ModelCatalog } from '../providers/catalog'
import type { ToolRegistry } from '../tools/registry'
import { probeProvider } from '../providers/local-providers'
import { resolveWithinRoot, validateProjectRoot } from '../security/paths'

export interface MainContext {
  repos: Repos
  settings: SettingsService
  ptys: PtyManager
  agent: AgentRuntime
  catalog: ModelCatalog
  registry: ToolRegistry
  getWindow: () => BrowserWindow | null
  appInfo: () => AppInfo
}

const MAX_EDITOR_BYTES = 5 * 1024 * 1024

export function registerIpc(router: IpcRouter, ctx: MainContext): void {
  const { repos, settings, ptys, agent, catalog, registry } = ctx

  // ---------- Uygulama ----------
  router.handle('app:info', S['app:info'], () => ctx.appInfo())
  router.handle('app:openUserData', S['app:openUserData'], async () => {
    await shell.openPath(app.getPath('userData'))
  })

  // ---------- Ayarlar ----------
  router.handle('settings:get', S['settings:get'], () => settings.get())
  router.handle('settings:update', S['settings:update'], (patch) => settings.update(patch))

  // ---------- Projeler ----------
  router.handle('projects:list', S['projects:list'], () => repos.projects.list())
  router.handle('projects:pickAndAdd', S['projects:pickAndAdd'], async () => {
    const win = ctx.getWindow()
    const opts = { title: 'Proje klasörü seç', properties: ['openDirectory' as const, 'createDirectory' as const] }
    const res = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts)
    const picked = res.filePaths[0]
    if (res.canceled || !picked) return null
    // Yol renderer'dan değil, işletim sistemi diyaloğundan gelir; yine de gerçek yol doğrulanır.
    const real = validateProjectRoot(picked)
    return repos.projects.upsert(path.basename(real), real)
  })
  router.handle('projects:open', S['projects:open'], ({ id }) => repos.projects.touch(id))
  router.handle('projects:setPinned', S['projects:setPinned'], ({ id, pinned }) => repos.projects.setPinned(id, pinned))
  router.handle('projects:remove', S['projects:remove'], ({ id }) => repos.projects.remove(id))
  router.handle('projects:reveal', S['projects:reveal'], async ({ id }) => {
    const p = repos.projects.get(id)
    const err = await shell.openPath(p.path)
    if (err) throw new Error(err)
  })

  // ---------- Oturumlar ----------
  router.handle('sessions:list', S['sessions:list'], ({ projectId }) => repos.sessions.listByProject(projectId))
  router.handle('sessions:create', S['sessions:create'], ({ projectId, model }) => {
    repos.projects.get(projectId)
    const m = model ?? settings.get().defaultModel
    return repos.sessions.create(projectId, DEFAULT_TITLE, m?.providerId ?? null, m?.modelId ?? null)
  })
  router.handle('sessions:rename', S['sessions:rename'], ({ id, title }) => repos.sessions.rename(id, title))
  router.handle('sessions:setModel', S['sessions:setModel'], ({ id, model }) =>
    repos.sessions.setModel(id, model.providerId, model.modelId)
  )
  router.handle('sessions:delete', S['sessions:delete'], ({ id }) => {
    if (agent.isBusy(id)) throw new Error('Ajan çalışırken oturum silinemez; önce durdurun.')
    repos.sessions.remove(id)
  })
  router.handle('messages:list', S['messages:list'], ({ sessionId }) => repos.messages.list(sessionId))

  // ---------- Sağlayıcılar ----------
  router.handle('providers:status', S['providers:status'], ({ refresh }) => catalog.status(!!refresh))
  router.handle('providers:test', S['providers:test'], ({ providerId, baseUrl }) =>
    probeProvider(providerId, baseUrl.replace(/\/+$/, ''), true)
  )

  // ---------- Sohbet / Ajan ----------
  router.handle('chat:send', S['chat:send'], ({ sessionId, content }) => {
    const { requestId, interjected } = agent.send(sessionId, content)
    return { requestId, interjected }
  })
  router.handle('chat:cancel', S['chat:cancel'], ({ requestId }) => ({ cancelled: agent.cancel(requestId) }))
  router.handle('agent:approve', S['agent:approve'], ({ toolCallId, decision }) => ({ ok: agent.approve(toolCallId, decision) }))
  router.handle('agent:pause', S['agent:pause'], ({ requestId }) => ({ ok: agent.pause(requestId) }))
  router.handle('agent:resume', S['agent:resume'], ({ requestId }) => ({ ok: agent.resume(requestId) }))
  router.handle('agent:plan', S['agent:plan'], ({ sessionId }) => agent.getPlan(sessionId))
  router.handle('tools:list', S['tools:list'], ({ sessionId }) => {
    // Yeniden açılışta araç kartlarını geri kurmak için denetim kaydından görünüm üretilir.
    const changes = new Map(repos.fileChanges.listBySession(sessionId).filter((c) => c.toolCallId).map((c) => [c.toolCallId!, c.id]))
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
        fileChangeId: changes.get(r.id)
      }
    })
  })

  // ---------- Dosyalar (değişiklik günlüğü + editör) ----------
  router.handle('files:changes', S['files:changes'], ({ sessionId }) => repos.fileChanges.listBySession(sessionId))
  router.handle('files:change', S['files:change'], ({ id }) => repos.fileChanges.detail(id))
  router.handle('files:read', S['files:read'], async ({ projectId, path: p }) => {
    const project = repos.projects.get(projectId)
    const abs = resolveWithinRoot(project.path, p)
    if (!existsSync(abs)) throw new Error(`Dosya bulunamadı: ${p}`)
    const buf = await readFile(abs)
    if (buf.length > MAX_EDITOR_BYTES) throw new Error('Dosya editörde açılamayacak kadar büyük')
    if (buf.subarray(0, 8000).includes(0)) throw new Error('İkili dosya editörde açılamaz')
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

  // ---------- Terminal ----------
  router.handle('terminal:shells', S['terminal:shells'], () => listShells())
  router.handle('terminal:create', S['terminal:create'], ({ shell: sh, projectId, cols, rows }) => {
    // Çalışma dizini renderer'dan yol olarak alınmaz; proje kaydından çözülür.
    const cwd = projectId ? repos.projects.get(projectId).path : os.homedir()
    return ptys.create(sh, cwd, cols, rows, 'user')
  })
  router.handle('terminal:kill', S['terminal:kill'], ({ id }) => ptys.remove(id))
  router.handle('terminal:list', S['terminal:list'], () => ptys.list())
  router.on('terminal:write', T['terminal:write'], ({ id, data }) => ptys.write(id, data))
  router.on('terminal:resize', T['terminal:resize'], ({ id, cols, rows }) => ptys.resize(id, cols, rows))
}
