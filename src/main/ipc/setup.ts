// 1.0.6 IPC: Kurulum merkezi
import type { IpcRouter } from './router'
import { invokeSchemas as S } from './schemas'
import type { SetupService } from '../setup/setup-service'

export function registerSetupIpc(router: IpcRouter, ctx: { setup: SetupService }): void {
  router.handle('setup:status', S['setup:status'], ({ refresh }) => ctx.setup.status(!!refresh))
  router.handle('setup:install', S['setup:install'], ({ ids }) => ctx.setup.install(ids))
  router.handle('setup:cancel', S['setup:cancel'], () => ctx.setup.cancel())
}
