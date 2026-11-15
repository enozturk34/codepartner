import type { EventChannel, EventMap, InvokeChannel, InvokeMap, SendChannel, SendMap } from '@shared/ipc'

export class ApiError extends Error {
  constructor(
    message: string,
    readonly code?: string
  ) {
    super(message)
  }
}

/** Tipli IPC çağrısı; hata durumunda ApiError fırlatır. */
export async function call<C extends InvokeChannel>(
  channel: C,
  ...args: InvokeMap[C]['in'] extends void ? [] : [InvokeMap[C]['in']]
): Promise<InvokeMap[C]['out']> {
  const res = await window.codepartner.invoke(channel, ...args)
  if (!res.ok) throw new ApiError(res.error, res.code)
  return res.data
}

export function send<C extends SendChannel>(channel: C, payload: SendMap[C]): void {
  window.codepartner.send(channel, payload)
}

export function subscribe<C extends EventChannel>(channel: C, fn: (p: EventMap[C]) => void): () => void {
  return window.codepartner.on(channel, fn)
}

export function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}
