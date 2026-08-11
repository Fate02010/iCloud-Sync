/**
 * register-handlers：主进程 IPC 处理器注册中心。
 *
 * 设计要点：
 * - 每个 channel 在 ipcMain 上只注册一次；重复注册由 ipcMain.handle 抛错。
 * - 所有 handler 通过 wrapHandler 包装，将 HandlerError 转为可序列化的 { code, message } 对象，
 *   避免 Electron IPC 序列化时丢失 Error 自定义属性（如 code）。
 * - 参数校验（非空字符串、正整数、并发范围）在 handler 内部完成，校验失败抛 HandlerError。
 * - 业务 handler 在执行前必须确认当前账号存在（requireCurrentAccount）。
 */

import { ipcMain, type IpcMain, type IpcMainInvokeEvent } from 'electron'
import { IPC_CHANNELS, MAIN_TO_RENDERER_CHANNELS } from '@shared/constants'
import type {
  AccountInfo,
  Album,
  BackupSummary,
  CloudLibrarySummary,
  AuthResult,
  DeleteResult,
  DiskSpaceInfo,
  PaginatedResult,
  PhotoDetail,
  PhotoMetadata,
  StorageInfo,
  AccountSettings,
  DirectBackupStatus,
  PreviewCacheLimitMB,
  NetworkMode,
  SyncFrequency,
  SyncMode,
  SyncProfile,
  SyncPreparation,
  SyncRunSnapshot,
} from '@shared/ipc-types'
import type { AuthModule } from '@electron/modules/auth/auth-module'
import type { AccountManager } from '@electron/modules/account/account-manager'
import type { SystemService } from '@electron/modules/system/system-service'
import type { ICloudProvider } from '@electron/platform/icloud-provider'
import type { SettingsRepository, SettingsInput, SettingsRow } from '@electron/database/repositories/settings-repo'
import type { GlobalSettingsRepository } from '@electron/database/repositories/global-settings-repo'
import type { DownloadHistoryRepository, DownloadTaskRow, DownloadItemRow } from '@electron/database/repositories/download-history-repo'
import type { AlbumRepository } from '@electron/database/repositories/album-repo'
import type { ListOptions } from '@electron/database/repositories/photo-index-repo'
import type { AddAccountResult, RemoveResult, SwitchResult } from '@electron/modules/account/account-types'
import type { PhotoListOptions } from '@shared/ipc-types'
import type { LocalMediaManagerPort } from '@electron/modules/local-media/local-media-types'

import { registerAuthHandlers } from './handlers/auth-handlers'
import { registerAccountHandlers } from './handlers/account-handlers'
import { registerPhotoHandlers } from './handlers/photo-handlers'
import { registerDownloadHandlers } from './handlers/download-handlers'
import { registerSyncHandlers } from './handlers/sync-handlers'
import { registerDeleteHandlers } from './handlers/delete-handlers'
import { registerSystemHandlers } from './handlers/system-handlers'
import { registerSettingsHandlers } from './handlers/settings-handlers'
import { registerHistoryHandlers } from './handlers/history-handlers'
import { registerDirectBackupHandlers } from './handlers/direct-backup-handlers'
import { registerPreviewCacheHandlers } from './handlers/preview-cache-handlers'
import { registerNetworkSettingsHandlers } from './handlers/network-settings-handlers'
import { registerLocalMediaHandlers } from './handlers/local-media-handlers'

/** 共享错误类型：handler 抛出此错误，由 wrapHandler 转为 { code, message } 透传到渲染进程。 */
export class HandlerError extends Error {
  constructor(public readonly code: string, message: string) {
    super(message)
    this.name = 'HandlerError'
  }
}

/** 业务模块 API 契约：handler 依赖的最小接口集合，便于测试注入 mock。 */
export type AuthApi = Pick<AuthModule, 'login' | 'verify2FA' | 'logout'>
export type AccountApi = Pick<AccountManager, 'getCurrentAccount' | 'clearCurrentAccount' | 'listAccounts' | 'addAccount' | 'verify2FA' | 'addAuthorizedAccount' | 'switchAccount' | 'removeAccount'>
export type SettingsApi = Pick<SettingsRepository, 'get' | 'upsert'>
export type HistoryApi = Pick<DownloadHistoryRepository, 'listTasks' | 'getTask' | 'listItems'>
export type AlbumApi = Pick<AlbumRepository, 'list'>
export type GlobalSettingsApi = Pick<GlobalSettingsRepository, 'get' | 'set'>

/** 未实现的业务模块（photo/download/sync/delete）的最小接口；T6 仅做参数校验与转发。 */
export interface PhotoApi {
  list(accountId: string, options: PhotoListOptions): Promise<PaginatedResult<PhotoMetadata>>
  refresh(accountId: string): Promise<void>
  summary(accountId: string): Promise<CloudLibrarySummary>
  albums(accountId: string): Promise<Album[]>
  thumbnail(accountId: string, photoId: string): Promise<string>
  detail(accountId: string, photoId: string): Promise<PhotoDetail>
}

export interface DownloadApi {
  start(
    accountId: string,
    fileIds: string[],
    targetDir: string,
    directoryStructure?: AccountSettings['directoryStructure'],
  ): Promise<string>
  recover(accountId: string): Promise<void>
  pause(accountId: string, taskId: string): Promise<void>
  resume(accountId: string, taskId: string): Promise<void>
  cancel(accountId: string, taskId: string): Promise<void>
  retryFailed(accountId: string, taskId: string): Promise<void>
}

export interface DirectBackupApi {
  start(
    accountId: string,
    appleId: string,
    executablePath: string,
    targetDir: string,
  ): Promise<DirectBackupStatus>
  stop(accountId: string): void
  status(accountId: string): Promise<DirectBackupStatus>
}

export interface SyncApi {
  /** Legacy selected-download compatibility. */
  start?(accountId: string): Promise<void>
  confirm?(accountId: string): Promise<string>
  profile?(accountId: string): Promise<SyncProfile | null> | SyncProfile | null
  summary?(accountId: string): Promise<BackupSummary> | BackupSummary
  configureTarget?(accountId: string, targetDir: string): Promise<SyncProfile>
  setFrequency?(accountId: string, frequency: SyncFrequency): Promise<SyncProfile>
  getFrequency?(accountId: string): Promise<SyncFrequency>
  prepare?(accountId: string, mode?: SyncMode): Promise<SyncPreparation>
  confirmRun?(accountId: string, runId: string): Promise<SyncRunSnapshot>
  pause?(accountId: string, runId: string): Promise<SyncRunSnapshot | void>
  resume?(accountId: string, runId: string): Promise<SyncRunSnapshot | void>
  cancel?(accountId: string, runId: string): Promise<SyncRunSnapshot | void>
  retryFailed?(accountId: string, runId: string): Promise<SyncRunSnapshot | void>
  status?(accountId: string, runId: string): Promise<SyncRunSnapshot | null | undefined> | SyncRunSnapshot | undefined
  recover?(accountId: string): Promise<string[]>
  runScheduled?(accountId: string): Promise<void>
}

export interface DeleteApi {
  execute(accountId: string, fileIds: string[]): Promise<DeleteResult>
}

export interface EngineApi {
  authorize(): Promise<void>
  completeAuthorization(): Promise<AuthResult>
  restoreSession?(): Promise<AuthResult>
  clearSession?(): Promise<void>
}

export interface PreviewCacheApi {
  getLimitMB(): Promise<PreviewCacheLimitMB>
  setLimitMB(value: PreviewCacheLimitMB): Promise<void>
  clear(): Promise<void>
}

export type LocalMediaApi = Pick<LocalMediaManagerPort, 'list' | 'summary' | 'scan' | 'redownload' | 'clearRecords' | 'trash' | 'deleteBoth' | 'showInFolder' | 'capabilities'>

export interface HandlerDeps {
  auth: AuthApi
  accountManager: AccountApi
  photoService: PhotoApi
  downloadEngine: DownloadApi
  directBackup: DirectBackupApi
  syncManager: SyncApi
  deleteManager: DeleteApi
  localMedia: LocalMediaApi
  systemService: SystemService
  settingsRepo: SettingsApi
  downloadHistoryRepo: HistoryApi
  albumRepo: AlbumApi
  provider: ICloudProvider
  previewCache: PreviewCacheApi
  globalSettings: GlobalSettingsApi
  applyNetworkMode(mode: NetworkMode): Promise<void>
  engine?: EngineApi
  /** 向渲染进程推送事件；channel 必须在 MAIN_TO_RENDERER_CHANNELS 内。 */
  sendEvent: (channel: string, ...args: unknown[]) => void
}

/** 原始 handler 签名：接收 IpcMainInvokeEvent 与任意参数。 */
export type RawHandler = (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown | Promise<unknown>

/** register 函数：将 handler 注册到指定 channel；由 registerHandlers 注入实现。 */
export type RegisterFn = (channel: string, handler: RawHandler) => void

/** 校验非空字符串；失败抛 HandlerError。 */
export function requireNonEmptyString(value: unknown, field: string, code: string): string {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new HandlerError(code, `${field} must be a non-empty string`)
  }
  return value
}

/** 校验正整数；失败抛 HandlerError。返回校验后的 number。 */
export function requirePositiveInt(value: unknown, field: string, code: string): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value <= 0) {
    throw new HandlerError(code, `${field} must be a positive integer`)
  }
  return value
}

/** 校验并发范围 [1,5]；失败抛 HandlerError。 */
export function requireConcurrency(value: unknown, code: string): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > 5) {
    throw new HandlerError(code, 'concurrency must be an integer between 1 and 5')
  }
  return value
}

/** 校验当前账号存在；失败抛 auth:not_authenticated。 */
export function requireCurrentAccount(deps: HandlerDeps): AccountInfo {
  const account = deps.accountManager.getCurrentAccount()
  if (!account) {
    throw new HandlerError('auth:not_authenticated', 'no active account; please sign in first')
  }
  return account
}

/** 校验事件 channel 属于 MAIN_TO_RENDERER_CHANNELS；防止误用 invoke channel 推送事件。 */
export function assertEventChannel(channel: string): void {
  if (!(MAIN_TO_RENDERER_CHANNELS as readonly string[]).includes(channel)) {
    throw new HandlerError('internal:invalid_event_channel', `unknown event channel: ${channel}`)
  }
}

/**
 * 注册全部 IPC handlers。在 app ready 后调用一次。
 * 重复调用会因 ipcMain.handle 抛出 duplicate 错误而失败。
 */
export function registerHandlers(deps: HandlerDeps, ipc: IpcMain = ipcMain): void {
  const register: RegisterFn = (channel, handler) => {
    ipc.handle(channel, wrapHandler(handler))
  }

  registerAuthHandlers(deps, register)
  register(IPC_CHANNELS.ENGINE_AUTHORIZE, async () => {
    if (!deps.engine) throw new HandlerError('engine:unavailable', 'embedded engine is unavailable')
    await deps.engine.authorize()
  })
  register(IPC_CHANNELS.ENGINE_COMPLETE_AUTHORIZATION, async () => {
    if (!deps.engine) throw new HandlerError('engine:unavailable', 'embedded engine is unavailable')
    return await deps.engine.completeAuthorization()
  })
  registerAccountHandlers(deps, register)
  registerPhotoHandlers(deps, register)
  registerPreviewCacheHandlers(deps, register)
  registerDownloadHandlers(deps, register)
  registerDirectBackupHandlers(deps, register)
  registerSyncHandlers(deps, register)
  registerDeleteHandlers(deps, register)
  registerLocalMediaHandlers(deps, register)
  registerSystemHandlers(deps, register)
  registerSettingsHandlers(deps, register)
  registerNetworkSettingsHandlers(deps, register)
  registerHistoryHandlers(deps, register)
}

/**
 * 包装 handler：捕获 HandlerError 并转为可序列化的 { code, message } 对象。
 * Electron IPC 序列化 Error 时只保留 message，自定义属性（code）会丢失，
 * 因此必须抛出普通对象以保证渲染进程拿到 code 字段。
 */
function wrapHandler(handler: RawHandler): (event: IpcMainInvokeEvent, ...args: unknown[]) => Promise<unknown> {
  return async (event, ...args) => {
    try {
      return await handler(event, ...args)
    } catch (e) {
      if (e instanceof HandlerError) {
        throw { code: e.code, message: e.message }
      }
      const message = e instanceof Error ? e.message : String(e)
      throw { code: 'internal:error', message }
    }
  }
}

// 重新导出共享类型，供 handler 文件与 main.ts 使用
export type {
  AccountInfo,
  Album,
  CloudLibrarySummary,
  AuthResult,
  DeleteResult,
  DiskSpaceInfo,
  PaginatedResult,
  PhotoDetail,
  PhotoMetadata,
  PhotoListOptions,
  StorageInfo,
  SettingsInput,
  SettingsRow,
  DownloadTaskRow,
  DownloadItemRow,
  ListOptions,
  AddAccountResult,
  RemoveResult,
  SwitchResult,
}
