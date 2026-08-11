/**
 * SyncManager 模块的类型契约与依赖抽象。
 *
 * 设计要点（对齐 docs/详细功能设计文档.md §6）：
 * - SyncPhotoSource 提供「已下载 remote ID 集合」与「索引 upsert」两个能力，
 *   使 SyncManager 不直接依赖 PhotoIndexRepository 的全部方法；生产侧由适配器实现。
 * - SyncDownloadEngine 抽象下载引擎在同步场景下需要的能力：
 *   createTask（投递新下载任务）与 hasActiveTask（用于定时同步的延后判定）。
 * - SyncScanResult 是 start 的返回值：preview（汇总计数与字节）+ samplePhotos（最多
 *   SYNC_PREVIEW_LIMIT 项）+ totalCount（新增总数）+ newPhotos（完整新增列表，供 confirm 使用）。
 * - nextSyncAt 返回 ISO 字符串；manual 频率或未调度时为 undefined。
 */

import type { ICloudProvider } from '@electron/platform/icloud-provider'
import type {
  PhotoIndexInput,
} from '@electron/database/repositories/photo-index-repo'
import type { SettingsRepository } from '@electron/database/repositories/settings-repo'
import type { DownloadDirectoryStructure } from '@electron/database/repositories/settings-repo'
import type { SyncPreview, PhotoMetadata } from '@shared/ipc-types'
import type { AccountRepository } from '@electron/database/repositories/account-repo'
import type { SyncItemRepository, SyncItemRow } from '@electron/database/repositories/sync-item-repo'
import type { SyncProfileRepository } from '@electron/database/repositories/sync-profile-repo'
import type { SyncRunRepository } from '@electron/database/repositories/sync-run-repo'
import type { SyncRunRow } from '@electron/database/repositories/sync-run-repo'
import type { SystemService } from '@electron/modules/system/system-service'
import type { FileWriter } from '@electron/modules/download/file-writer'

export type SyncMode = 'initial' | 'incremental' | 'overwrite'
export type SyncRunStatus =
  | 'scanning'
  | 'awaiting_confirmation'
  | 'syncing'
  | 'paused'
  | 'completed'
  | 'partial_failed'
  | 'cancelled'
export type SyncItemState = 'pending' | 'completed' | 'failed'

/** 预览样本数量上限；UI 只展示前 20 项，总数另计。 */
export const SYNC_PREVIEW_LIMIT = 20

/** 单次同步拉取远端列表的页大小；足够大以覆盖常规账号规模。 */
export const SYNC_FETCH_PAGE_SIZE = 10_000

/** 同步频率到毫秒的映射；manual 不参与定时调度。 */
export const SYNC_INTERVAL_MS: Readonly<Record<'daily' | 'weekly', number>> = {
  daily: 24 * 60 * 60 * 1000,
  weekly: 7 * 24 * 60 * 60 * 1000,
}

/** start 扫描结果；UI 据此展示预览，confirm 据此 upsert 并投递下载。 */
export interface SyncScanResult {
  preview: SyncPreview
  samplePhotos: PhotoMetadata[]
  totalCount: number
  newPhotos: PhotoMetadata[]
}

/** Shared catalog scan port used by browsing and full-library sync. */
export interface SyncCatalogCoordinator {
  startFullScan(
    accountId: string,
    consumer?: (items: PhotoMetadata[]) => void | Promise<void>,
  ): Promise<{ status: string }>
}

/** 照片索引来源（同步视角的最小切片）。 */
export interface SyncPhotoSource {
  /** 列出账号下所有已下载照片的 remoteId 集合。 */
  listDownloadedRemoteIds(accountId: string): Set<string>
  /** 写入/更新照片索引（确认同步时插入新发现的远端照片）。 */
  upsert(accountId: string, photo: PhotoIndexInput): void
}

/** 下载引擎切片：同步只需 createTask 与 hasActiveTask。 */
export interface SyncDownloadEngine {
  /** 创建下载任务并返回 taskId。 */
  createTask(
    accountId: string,
    fileIds: string[],
    targetDir: string,
    directoryStructure?: DownloadDirectoryStructure,
  ): Promise<string>
  /** 是否存在活跃（running/paused）下载任务，用于定时同步延后判定。 */
  hasActiveTask(accountId: string): boolean
}

/** SyncManager 构造依赖；以接口形式约束，便于测试注入 mock。 */
export interface SyncManagerDeps {
  photoSource: SyncPhotoSource
  settingsRepo: Pick<SettingsRepository, 'get' | 'upsert'>
  downloadEngine: SyncDownloadEngine
  provider: Pick<ICloudProvider, 'getPhotoList' | 'getCursorPage'>
    & Partial<Pick<ICloudProvider, 'downloadOriginal' | 'getSessionStatus'>>
  /** 推送事件到渲染进程；channel 必须在 MAIN_TO_RENDERER_CHANNELS 内。 */
  sendEvent: (channel: string, ...args: unknown[]) => void
  /** 可注入的当前时间函数，默认 new Date()；测试用于锁定下次同步时间。 */
  now?: () => Date
  /** New full-library sync persistence and target-volume ports. */
  profileRepo?: SyncProfileRepository
  runRepo?: SyncRunRepository
  itemRepo?: SyncItemRepository
  systemService?: Pick<SystemService, 'assertWritable' | 'getDiskSpace' | 'getVolumeIdentity'>
  accountRepo?: Pick<AccountRepository, 'findById'>
  appleIdForAccount?: (accountId: string) => string
  fileWriter?: Pick<FileWriter, 'write'>
  /** Reuses the account-scoped catalog scan instead of enumerating the provider again. */
  catalogCoordinator?: SyncCatalogCoordinator
}

export interface SyncCursorMediaItem {
  id: string
  remoteId: string
  filename: string
  fileType: 'photo' | 'video'
  fileSize: number
  takenAt: string
}

export interface SyncCursorMediaPage {
  items: SyncCursorMediaItem[]
  nextCursor?: string
}

export interface SyncPreparation {
  runId: string
  mode: SyncMode
  status: 'awaiting_confirmation'
  scannedFiles: number
  candidateFiles: number
  candidatePhotos: number
  candidateVideos: number
  estimatedBytes: number
  targetFreeBytes: number
  reserveBytes: number
  overwriteExtraBytes: number
}

export class SyncDomainError extends Error {
  constructor(readonly code: string, message: string) {
    super(message)
    this.name = 'SyncDomainError'
  }
}

export interface SyncScannerDeps {
  profileRepo: Pick<SyncProfileRepository, 'get'>
  runRepo: Pick<SyncRunRepository, 'createIfNoActive' | 'updateCounters' | 'updateStatus' | 'get'>
  itemRepo: Pick<SyncItemRepository, 'get' | 'upsertScanned' | 'listForRun'> & {
    listRelativePaths?: (accountId: string) => string[]
  }
  provider: Pick<ICloudProvider, 'getCursorPage'>
  systemService: Pick<SystemService, 'assertWritable' | 'getDiskSpace' | 'getVolumeIdentity'>
  appleIdForAccount: (accountId: string) => string
  exists?: (path: string) => Promise<boolean>
  fileSize?: (path: string) => Promise<number | undefined>
  sendEvent?: (channel: string, ...args: unknown[]) => void
  now?: () => Date
  /** Shared full scan port; when present this replaces the legacy provider cursor loop. */
  catalogCoordinator?: SyncCatalogCoordinator
}

export type SyncPauseReason =
  | 'user'
  | 'network'
  | 'session_expired'
  | 'target_unavailable'
  | 'insufficient_space'

export interface SyncRunSnapshot {
  id: string
  accountId: string
  mode: SyncMode
  status: SyncRunStatus
  pauseReason?: SyncPauseReason
  scannedFiles: number
  candidateFiles: number
  completedFiles: number
  failedFiles: number
  estimatedBytes: number
  downloadedBytes: number
  speed: number
  eta: number
  currentFilename?: string
}

export interface SyncTransferRunnerDeps {
  profileRepo: Pick<SyncProfileRepository, 'markInitialSyncCompleted'>
  runRepo: Pick<SyncRunRepository, 'get' | 'updateStatus' | 'updateCounters' | 'listRecoverable' | 'claimFailedRetry'>
  itemRepo: Pick<SyncItemRepository, 'listPendingByRemoteIds' | 'completeTransfer' | 'markFailed' | 'resetFailed'> & {
    listForRun?: (accountId: string, runId: string) => SyncItemRow[]
    listPendingByRun?: (accountId: string, runId: string, limit: number) => SyncItemRow[]
  }
  provider: Pick<ICloudProvider, 'getCursorPage' | 'downloadOriginal' | 'getSessionStatus'>
  fileWriter: Pick<FileWriter, 'write'>
  systemService: Pick<SystemService, 'assertWritable' | 'getDiskSpace' | 'getVolumeIdentity'>
  sendEvent?: (channel: string, ...args: unknown[]) => void
  now?: () => Date
  sleep?: (milliseconds: number) => Promise<void>
  resolveRun?: (runId: string) => SyncRunRow | undefined
}
