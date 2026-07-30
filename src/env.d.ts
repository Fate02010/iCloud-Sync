/// <reference types="vite/client" />

declare module '*.vue' {
  import type { DefineComponent } from 'vue'
  const component: DefineComponent<{}, {}, any>
  export default component
}

interface Window {
  electronAPI: import('@shared/ipc-types').ElectronAPI
  electronEvents: {
    on(channel: string, callback: (...args: unknown[]) => void): void
    off(channel: string, callback: (...args: unknown[]) => void): void
  }
}
