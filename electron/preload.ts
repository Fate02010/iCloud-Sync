import { contextBridge, ipcRenderer } from 'electron'
import type { ElectronAPI } from '@shared/ipc-types'

const api: ElectronAPI = {
  auth: {
    login: (appleId, password) => ipcRenderer.invoke('auth:login', appleId, password),
    verify2FA: (code) => ipcRenderer.invoke('auth:verify-2fa', code),
    logout: (accountId) => ipcRenderer.invoke('auth:logout', accountId),
  },
  account: {
    list: () => ipcRenderer.invoke('account:list'),
    switch: (accountId) => ipcRenderer.invoke('account:switch', accountId),
    remove: (accountId) => ipcRenderer.invoke('account:remove', accountId),
  },
  photo: {
    list: (options) => ipcRenderer.invoke('photo:list', options),
    albums: () => ipcRenderer.invoke('photo:albums'),
    thumbnail: (photoId) => ipcRenderer.invoke('photo:thumbnail', photoId),
    detail: (photoId) => ipcRenderer.invoke('photo:detail', photoId),
  },
  download: {
    start: (fileIds, targetDir) => ipcRenderer.invoke('download:start', fileIds, targetDir),
    pause: (taskId) => ipcRenderer.invoke('download:pause', taskId),
    resume: (taskId) => ipcRenderer.invoke('download:resume', taskId),
    cancel: (taskId) => ipcRenderer.invoke('download:cancel', taskId),
    retryFailed: (taskId) => ipcRenderer.invoke('download:retry-failed', taskId),
  },
  sync: {
    start: () => ipcRenderer.invoke('sync:start'),
    confirm: () => ipcRenderer.invoke('sync:confirm'),
  },
  delete: {
    execute: (fileIds) => ipcRenderer.invoke('delete:execute', fileIds),
  },
  system: {
    selectDirectory: () => ipcRenderer.invoke('system:select-directory'),
    getDiskSpace: (path) => ipcRenderer.invoke('system:get-disk-space', path),
    getStorageInfo: () => ipcRenderer.invoke('system:get-storage-info'),
  },
  settings: {
    get: () => ipcRenderer.invoke('settings:get'),
    update: (settings) => ipcRenderer.invoke('settings:update', settings),
  },
  history: {
    list: (options) => ipcRenderer.invoke('history:list', options),
    detail: (taskId) => ipcRenderer.invoke('history:detail', taskId),
  },
}

contextBridge.exposeInMainWorld('electronAPI', api)

contextBridge.exposeInMainWorld('electronEvents', {
  on: (channel: string, callback: (...args: unknown[]) => void) => {
    const validChannels = [
      'auth:status-changed',
      'account:switched',
      'download:progress',
      'download:complete',
      'download:error',
      'sync:preview',
      'sync:progress',
      'sync:complete',
      'delete:progress',
      'delete:result',
    ]
    if (validChannels.includes(channel)) {
      ipcRenderer.on(channel, (_event, ...args) => callback(...args))
    }
  },
  off: (channel: string, callback: (...args: unknown[]) => void) => {
    ipcRenderer.removeListener(channel, callback)
  },
})
