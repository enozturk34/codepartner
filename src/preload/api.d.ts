import type { CodePartnerBridge } from '../shared/ipc'

declare global {
  interface Window {
    codepartner: CodePartnerBridge
  }
}

export {}
