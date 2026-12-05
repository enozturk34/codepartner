// 1.0.8 IPC: uygulama içi güncelleme
import type { IpcRouter } from './router'
import { invokeSchemas as S } from './schemas'
import type { UpdateService } from '../update/update-service'
import { fetchReleaseNotes } from '../update/release-notes'

export function registerUpdateIpc(router: IpcRouter, ctx: { update: UpdateService }): void {
  router.handle('update:status', S['update:status'], () => ctx.update.status())
  router.handle('update:check', S['update:check'], () => ctx.update.check())
  router.handle('update:download', S['update:download'], () => ctx.update.download())
  router.handle('update:install', S['update:install'], () => ctx.update.install())
  router.handle('update:releaseNotes', S['update:releaseNotes'], () => fetchReleaseNotes())
}
