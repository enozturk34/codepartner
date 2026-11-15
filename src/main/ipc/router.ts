import { ipcMain, type IpcMainEvent, type IpcMainInvokeEvent } from 'electron'
import { ZodError, type ZodType } from 'zod'
import type { InvokeChannel, InvokeMap, IpcResult, SendChannel, SendMap } from '@shared/ipc'
import { createLogger } from '../logger'

const log = createLogger('ipc')

export type SenderGuard = (e: IpcMainEvent | IpcMainInvokeEvent) => boolean

function toError(err: unknown): { error: string; code?: string } {
  if (err instanceof ZodError) {
    return { error: `Geçersiz istek: ${err.issues.map((i) => `${i.path.join('.') || '(girdi)'} ${i.message}`).join('; ')}`, code: 'INVALID_INPUT' }
  }
  if (err instanceof Error) {
    const code = (err as { code?: unknown }).code
    return { error: err.message, code: typeof code === 'string' ? code : undefined }
  }
  return { error: String(err) }
}

export class IpcRouter {
  private readonly registered: string[] = []

  constructor(private readonly guard: SenderGuard) {}

  handle<C extends InvokeChannel>(
    channel: C,
    schema: ZodType<InvokeMap[C]['in']>,
    fn: (input: InvokeMap[C]['in'], e: IpcMainInvokeEvent) => Promise<InvokeMap[C]['out']> | InvokeMap[C]['out']
  ): void {
    ipcMain.handle(channel, async (e, raw: unknown): Promise<IpcResult<InvokeMap[C]['out']>> => {
      if (!this.guard(e)) {
        log.warn(`güvenilmeyen gönderen reddedildi: ${channel} ${e.senderFrame?.url ?? '?'}`)
        return { ok: false, error: 'Yetkisiz IPC çağrısı', code: 'FORBIDDEN' }
      }
      try {
        const input = schema.parse(raw)
        const data = await fn(input, e)
        return { ok: true, data }
      } catch (err) {
        const mapped = toError(err)
        if (mapped.code !== 'INVALID_INPUT' && mapped.code !== 'NOT_FOUND') log.error(`${channel} hatası`, err)
        return { ok: false, ...mapped }
      }
    })
    this.registered.push(channel)
  }

  on<C extends SendChannel>(channel: C, schema: ZodType<SendMap[C]>, fn: (input: SendMap[C]) => void): void {
    ipcMain.on(channel, (e, raw: unknown) => {
      if (!this.guard(e)) return
      const parsed = schema.safeParse(raw)
      if (!parsed.success) {
        log.warn(`${channel}: geçersiz girdi`)
        return
      }
      try {
        fn(parsed.data)
      } catch (err) {
        log.error(`${channel} hatası`, err)
      }
    })
    this.registered.push(channel)
  }

  dispose(): void {
    for (const ch of this.registered) {
      ipcMain.removeHandler(ch)
      ipcMain.removeAllListeners(ch)
    }
    this.registered.length = 0
  }
}
