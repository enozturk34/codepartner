// Proje Hafızası paneli IPC kanalları. Mantık ProjectMemoryPanel'dedir (Electron'dan bağımsız, testli).
import path from 'node:path'
import { app } from 'electron'
import type { IpcRouter } from './router'
import { invokeSchemas as S } from './schemas'
import type { MainContext } from './register'
import { ProjectMemoryPanel } from './project-memory-panel'

export function registerProjectMemoryPanel(router: IpcRouter, ctx: MainContext): ProjectMemoryPanel {
  const panel = new ProjectMemoryPanel({
    memoryFor: (root) => ctx.projectMemory?.memoryFor(root) ?? null,
    mode: () => ctx.settings.get().projectMemory.mode,
    // Ham düzenleme günlüğü uygulama veri klasöründe tutulur (proje klasörüne/depoya girmez)
    editLogDir: path.join(app.getPath('userData'), 'project-memory', 'edits')
  })
  const root = (projectId: string): string => ctx.repos.projects.get(projectId).path

  router.handle('projectMemory:overview', S['projectMemory:overview'], ({ projectId }) => panel.overview(root(projectId)))
  router.handle('projectMemory:readFile', S['projectMemory:readFile'], ({ projectId, path: p }) => panel.readFile(root(projectId), p))
  router.handle('projectMemory:previewFile', S['projectMemory:previewFile'], ({ projectId, path: p, content }) => panel.previewFile(root(projectId), p, content))
  router.handle('projectMemory:writeFile', S['projectMemory:writeFile'], ({ projectId, path: p, content, baseHash, confirmed }) =>
    panel.writeFile(root(projectId), p, content, { baseHash, ...(confirmed ? { confirmed: true } : {}) })
  )
  router.handle('projectMemory:previewChanges', S['projectMemory:previewChanges'], ({ projectId, changes }) => panel.previewChanges(root(projectId), changes))
  router.handle('projectMemory:applyChanges', S['projectMemory:applyChanges'], ({ projectId, changes, reason, confirmed }) =>
    panel.applyChanges(root(projectId), changes, { ...(reason ? { reason } : {}), ...(confirmed ? { confirmed: true } : {}) })
  )
  router.handle('projectMemory:approve', S['projectMemory:approve'], ({ projectId, id, force, confirmed }) =>
    panel.approve(root(projectId), id, { ...(force ? { force: true } : {}), ...(confirmed ? { confirmed: true } : {}) })
  )
  router.handle('projectMemory:reject', S['projectMemory:reject'], ({ projectId, id }) => ({ ok: panel.reject(root(projectId), id) }))
  router.handle('projectMemory:editProposal', S['projectMemory:editProposal'], ({ projectId, id, changes, confirmed }) =>
    panel.editProposal(root(projectId), id, changes, { ...(confirmed ? { confirmed: true } : {}) })
  )
  router.handle('projectMemory:historyDetail', S['projectMemory:historyDetail'], ({ projectId, id }) => panel.historyDetail(root(projectId), id))
  router.handle('projectMemory:undo', S['projectMemory:undo'], ({ projectId, id, force, confirmed }) =>
    panel.undo(root(projectId), id, { ...(force ? { force: true } : {}), ...(confirmed ? { confirmed: true } : {}) })
  )
  router.handle('projectMemory:externalDiff', S['projectMemory:externalDiff'], ({ projectId, path: p }) => panel.externalDiff(root(projectId), p))
  router.handle('projectMemory:acceptExternal', S['projectMemory:acceptExternal'], ({ projectId, path: p }) => ({ ok: panel.acceptExternal(root(projectId), p) }))
  return panel
}
