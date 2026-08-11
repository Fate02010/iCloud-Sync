import { contextBridge, ipcRenderer } from 'electron'
import { IPC_CHANNELS, MAIN_TO_RENDERER_CHANNELS } from '@shared/constants'
import type { ElectronAPI, MainToRendererEvents } from '@shared/ipc-types'

const confirmSync = ((runId?: string) =>
  ipcRenderer.invoke(IPC_CHANNELS.SYNC_CONFIRM, ...(runId ? [runId] : []))) as ElectronAPI['sync']['confirm']

const api: ElectronAPI = {
  auth: {
    login: (appleId, password) => ipcRenderer.invoke(IPC_CHANNELS.AUTH_LOGIN, appleId, password),
    verify2FA: (code) => ipcRenderer.invoke(IPC_CHANNELS.AUTH_VERIFY_2FA, code),
    restoreSession: () => ipcRenderer.invoke(IPC_CHANNELS.AUTH_RESTORE_SESSION),
    logout: (accountId) => ipcRenderer.invoke(IPC_CHANNELS.AUTH_LOGOUT, accountId),
  },
  engine: process.env.ICLOUD_SYNC_FAKE_PROVIDER !== '1'
    ? {
        authorize: () => ipcRenderer.invoke(IPC_CHANNELS.ENGINE_AUTHORIZE),
        completeAuthorization: () => ipcRenderer.invoke(IPC_CHANNELS.ENGINE_COMPLETE_AUTHORIZATION),
      }
    : undefined,
  account: {
    list: () => ipcRenderer.invoke(IPC_CHANNELS.ACCOUNT_LIST),
    switch: (accountId) => ipcRenderer.invoke(IPC_CHANNELS.ACCOUNT_SWITCH, accountId),
    remove: (accountId) => ipcRenderer.invoke(IPC_CHANNELS.ACCOUNT_REMOVE, accountId),
  },
  photo: {
    list: (options) => ipcRenderer.invoke(IPC_CHANNELS.PHOTO_LIST, options),
    refresh: () => ipcRenderer.invoke(IPC_CHANNELS.PHOTO_REFRESH),
    summary: () => ipcRenderer.invoke(IPC_CHANNELS.PHOTO_SUMMARY),
    albums: () => ipcRenderer.invoke(IPC_CHANNELS.PHOTO_ALBUMS),
    thumbnail: (photoId) => ipcRenderer.invoke(IPC_CHANNELS.PHOTO_THUMBNAIL, photoId),
    detail: (photoId) => ipcRenderer.invoke(IPC_CHANNELS.PHOTO_DETAIL, photoId),
  },
  previewCache: {
    getLimitMB: () => ipcRenderer.invoke(IPC_CHANNELS.PREVIEW_CACHE_GET_LIMIT),
    setLimitMB: (value) => ipcRenderer.invoke(IPC_CHANNELS.PREVIEW_CACHE_SET_LIMIT, value),
    clear: () => ipcRenderer.invoke(IPC_CHANNELS.PREVIEW_CACHE_CLEAR),
  },
  download: {
    start: (fileIds, targetDir) => ipcRenderer.invoke(IPC_CHANNELS.DOWNLOAD_START, fileIds, targetDir),
    pause: (taskId) => ipcRenderer.invoke(IPC_CHANNELS.DOWNLOAD_PAUSE, taskId),
    resume: (taskId) => ipcRenderer.invoke(IPC_CHANNELS.DOWNLOAD_RESUME, taskId),
    cancel: (taskId) => ipcRenderer.invoke(IPC_CHANNELS.DOWNLOAD_CANCEL, taskId),
    retryFailed: (taskId) => ipcRenderer.invoke(IPC_CHANNELS.DOWNLOAD_RETRY_FAILED, taskId),
  },
  directBackup: {
    start: (executablePath, targetDir) => ipcRenderer.invoke(IPC_CHANNELS.DIRECT_BACKUP_START, executablePath, targetDir),
    stop: () => ipcRenderer.invoke(IPC_CHANNELS.DIRECT_BACKUP_STOP),
    status: () => ipcRenderer.invoke(IPC_CHANNELS.DIRECT_BACKUP_STATUS),
  },
  sync: {
    start: () => ipcRenderer.invoke(IPC_CHANNELS.SYNC_START),
    confirm: confirmSync,
    profile: () => ipcRenderer.invoke(IPC_CHANNELS.SYNC_PROFILE),
    summary: () => ipcRenderer.invoke(IPC_CHANNELS.SYNC_SUMMARY),
    configureTarget: (targetDir) => ipcRenderer.invoke(IPC_CHANNELS.SYNC_CONFIGURE_TARGET, targetDir),
    setFrequency: (frequency) => ipcRenderer.invoke(IPC_CHANNELS.SYNC_SET_FREQUENCY, frequency),
    getFrequency: () => ipcRenderer.invoke(IPC_CHANNELS.SYNC_GET_FREQUENCY),
    prepare: (mode) => ipcRenderer.invoke(IPC_CHANNELS.SYNC_PREPARE, mode),
    pause: (runId) => ipcRenderer.invoke(IPC_CHANNELS.SYNC_PAUSE, runId),
    resume: (runId) => ipcRenderer.invoke(IPC_CHANNELS.SYNC_RESUME, runId),
    cancel: (runId) => ipcRenderer.invoke(IPC_CHANNELS.SYNC_CANCEL, runId),
    retryFailed: (runId) => ipcRenderer.invoke(IPC_CHANNELS.SYNC_RETRY_FAILED, runId),
    status: (runId) => ipcRenderer.invoke(IPC_CHANNELS.SYNC_STATUS, runId),
  },
  delete: {
    execute: (fileIds) => ipcRenderer.invoke(IPC_CHANNELS.DELETE_EXECUTE, fileIds),
  },
  localMedia: {
    list: (options) => ipcRenderer.invoke(IPC_CHANNELS.LOCAL_MEDIA_LIST, options),
    summary: () => ipcRenderer.invoke(IPC_CHANNELS.LOCAL_MEDIA_SUMMARY),
    scan: (fileIds) => ipcRenderer.invoke(IPC_CHANNELS.LOCAL_MEDIA_SCAN, fileIds),
    redownload: (fileIds) => ipcRenderer.invoke(IPC_CHANNELS.LOCAL_MEDIA_REDOWNLOAD, fileIds),
    clearRecords: (fileIds) => ipcRenderer.invoke(IPC_CHANNELS.LOCAL_MEDIA_CLEAR_RECORDS, fileIds),
    trash: (fileIds) => ipcRenderer.invoke(IPC_CHANNELS.LOCAL_MEDIA_TRASH, fileIds),
    deleteBoth: (fileIds, confirmation) => ipcRenderer.invoke(IPC_CHANNELS.LOCAL_MEDIA_DELETE_BOTH, fileIds, confirmation),
    showInFolder: (fileId) => ipcRenderer.invoke(IPC_CHANNELS.LOCAL_MEDIA_SHOW_IN_FOLDER, fileId),
    capabilities: () => ipcRenderer.invoke(IPC_CHANNELS.LOCAL_MEDIA_CAPABILITIES),
  },
  system: {
    selectDirectory: () => ipcRenderer.invoke(IPC_CHANNELS.SYSTEM_SELECT_DIRECTORY),
    getDiskSpace: (path) => ipcRenderer.invoke(IPC_CHANNELS.SYSTEM_GET_DISK_SPACE, path),
    getStorageInfo: () => ipcRenderer.invoke(IPC_CHANNELS.SYSTEM_GET_STORAGE_INFO),
  },
  settings: {
    get: () => ipcRenderer.invoke(IPC_CHANNELS.SETTINGS_GET),
    update: (settings) => ipcRenderer.invoke(IPC_CHANNELS.SETTINGS_UPDATE, settings),
  },
  network: {
    getMode: () => ipcRenderer.invoke(IPC_CHANNELS.NETWORK_SETTINGS_GET),
    setMode: (mode) => ipcRenderer.invoke(IPC_CHANNELS.NETWORK_SETTINGS_UPDATE, mode),
  },
  history: {
    list: (options) => ipcRenderer.invoke(IPC_CHANNELS.HISTORY_LIST, options),
    detail: (taskId) => ipcRenderer.invoke(IPC_CHANNELS.HISTORY_DETAIL, taskId),
  },
}

contextBridge.exposeInMainWorld('electronAPI', api)

type EventCallback<K extends keyof MainToRendererEvents> = MainToRendererEvents[K]

const validEventChannels = new Set<string>(MAIN_TO_RENDERER_CHANNELS)

contextBridge.exposeInMainWorld('electronEvents', {
  on: <K extends keyof MainToRendererEvents>(
    channel: K,
    callback: EventCallback<K>,
  ): (() => void) => {
    const channelName = channel as string
    if (!validEventChannels.has(channelName)) {
      console.warn(`[electronEvents] Unknown event channel: ${channelName}`)
      return () => {}
    }
    const listener = (_event: unknown, ...args: unknown[]) => {
      (callback as (...args: unknown[]) => void)(...args)
    }
    ipcRenderer.on(channelName, listener)
    return () => {
      ipcRenderer.removeListener(channelName, listener)
    }
  },
})
