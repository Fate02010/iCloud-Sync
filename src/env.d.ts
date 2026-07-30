/// <reference types="vite/client" />

declare module '*.vue' {
  import type { DefineComponent } from 'vue'
  const component: DefineComponent<Record<string, never>, Record<string, never>, unknown>
  export default component
}

interface Window {
  electronAPI: import('@shared/ipc-types').ElectronAPI
  electronEvents: {
    on<K extends keyof import('@shared/ipc-types').MainToRendererEvents>(
      channel: K,
      callback: import('@shared/ipc-types').MainToRendererEvents[K],
    ): () => void
  }
}
