// Sandbox'lı preload: yalnızca beyaz listedeki kanalları renderer'a açar.
// Node API'leri renderer'a sızdırılmaz; ipcRenderer nesnesi doğrudan verilmez.
import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'
import { EVENT_CHANNELS, INVOKE_CHANNELS, SEND_CHANNELS, type CodePartnerBridge } from '@shared/ipc'

const invokeSet = new Set<string>(INVOKE_CHANNELS)
const sendSet = new Set<string>(SEND_CHANNELS)
const eventSet = new Set<string>(EVENT_CHANNELS)

const bridge: CodePartnerBridge = {
  invoke(channel, ...args) {
    if (!invokeSet.has(channel)) return Promise.reject(new Error(`İzin verilmeyen kanal: ${channel}`))
    return ipcRenderer.invoke(channel, args[0])
  },
  send(channel, payload) {
    if (!sendSet.has(channel)) throw new Error(`İzin verilmeyen kanal: ${channel}`)
    ipcRenderer.send(channel, payload)
  },
  on(channel, listener) {
    if (!eventSet.has(channel)) throw new Error(`İzin verilmeyen kanal: ${channel}`)
    const wrapped = (_e: IpcRendererEvent, payload: unknown): void => {
      ;(listener as (p: unknown) => void)(payload)
    }
    ipcRenderer.on(channel, wrapped)
    return () => {
      ipcRenderer.removeListener(channel, wrapped)
    }
  }
}

contextBridge.exposeInMainWorld('codepartner', bridge)
