/**
 * 下载模块的类型契约与依赖抽象。
 *
 * 设计要点（对齐 docs/详细功能设计文档.md §5）：
 * - DownloadStore 抽象任务/项的持久化：当前 download-history-repo 仅有 createTask/getTask/
 *   updateTaskStatus/addItem/listItems，缺少 updateItem 与 updateTaskProgress；
 *   引擎依赖此抽象接口，生产侧由适配器实现，测试侧由 mock 注入。
 * - PhotoMetadataSource / AccountSource 为最小依赖切片，便于测试 mock。
 * - QueueItem 是 worker 处理单元，包含路径构造与重试所需的最少字段。
 * - DownloadEngine 的回调（onProgress/onComplete/onError）由 IPC 层注入；
 *   进度节流由 ProgressTracker 内部完成（PROGRESS_THROTTLE_MS=500）。
 */

import type {
  DownloadProgress,
  DownloadResult,
  DownloadError,
} from '@shared/ipc-types'
import type { ICloudProvider } from '@electron/platform/icloud-provider'
import type {
  DownloadTaskRow,
  DownloadItemRow,
  DownloadTaskInput,
  DownloadItemInput,
  DownloadTaskStatus,
  DownloadItemStatus,
} from '@electron/database/repositories/download-history-repo'
import type { PhotoIndexRow } from '@electron/database/repositories/photo-index-repo'
import type { AccountRow } from '@electron/database/repositories/account-repo'
import type { Logger } from '@electron/utils/logger'

export type {
  DownloadTaskRow,
  DownloadItemRow,
  DownloadTaskInput,
  DownloadItemInput,
  DownloadTaskStatus,
  DownloadItemStatus,
}

export type { DownloadProgress, DownloadResult, DownloadError } from '@shared/ipc-types'

/** 队列处理单元：worker 从队列取出后据此调用 provider 与 fileWriter。 */
export interface QueueItem {
  taskId: string
  itemId: string
  photoId: string
  filename: string
  fileSize: number
  /** ISO 时间字符串；用于构造 {year}/{month} 目录。 */
  takenAt: string
  retryCount: number
}

/** 任务进度更新字段：写入 store 时仅更新数值，不覆盖 status。 */
export interface TaskProgressUpdate {
  completedFiles: number
  failedFiles: number
  downloadedBytes: number
}

/** 下载项状态更新字段。 */
export interface ItemStatusUpdate {
  status: DownloadItemStatus
  errorMessage?: string | null
  localPath?: string | null
}

/**
 * 下载持久化抽象。
 * 涵盖现有 DownloadHistoryRepository 的方法 + 引擎所需但 repo 暂缺的 updateItem / updateTaskProgress / listUnfinishedTasks。
 * 所有方法以 accountId 为边界，禁止跨账号读写。
 */
export interface DownloadStore {
  createTask(accountId: string, task: DownloadTaskInput): void
  getTask(accountId: string, taskId: string): DownloadTaskRow | undefined
  updateTaskStatus(
    accountId: string,
    taskId: string,
    status: DownloadTaskStatus,
  ): void
  updateTaskProgress(
    accountId: string,
    taskId: string,
    progress: TaskProgressUpdate,
  ): void
  addItem(accountId: string, taskId: string, item: DownloadItemInput): void
  listItems(accountId: string, taskId: string): DownloadItemRow[]
  updateItem(
    accountId: string,
    taskId: string,
    itemId: string,
    update: ItemStatusUpdate,
  ): void
  /** 查询 status='running' 或 'paused' 的任务，用于启动恢复。 */
  listUnfinishedTasks(accountId: string): DownloadTaskRow[]
}

/** 照片元数据来源：engine 用 findById 解析 filename/fileSize/takenAt，用 markDownloaded 写回 localPath。 */
export interface PhotoMetadataSource {
  findById(accountId: string, photoId: string): PhotoIndexRow | undefined
  markDownloaded(accountId: string, photoId: string, localPath: string): void
}

/** 账号信息来源：engine 用 findById 解析 appleId 以构造 {target}/{appleId}/ 目录。 */
export interface AccountSource {
  findById(accountId: string): AccountRow | undefined
}

/** 系统服务切片：engine 仅依赖 assertWritable 与 getDiskSpace。 */
export interface SystemServicePort {
  assertWritable(path: string): void
  getDiskSpace(path: string): Promise<{ total: number; free: number; used: number }>
}

/** 进度回调签名。 */
export type ProgressCallback = (progress: DownloadProgress) => void
export type CompleteCallback = (result: DownloadResult) => void
export type ErrorCallback = (error: DownloadError) => void

/** Provider 切片：engine 仅依赖 downloadOriginal。 */
export type ProviderPort = Pick<ICloudProvider, 'downloadOriginal'>

/** DownloadEngine 构造依赖；以接口形式约束，便于测试注入 mock。 */
export interface DownloadEngineOptions {
  store: DownloadStore
  photoSource: PhotoMetadataSource
  accountSource: AccountSource
  provider: ProviderPort
  systemService: SystemServicePort
  logger: Logger
  /** 并发 worker 数，默认 DEFAULT_CONCURRENCY，裁剪到 [MIN, MAX]。 */
  concurrency?: number
  /** 进度回调；节流由 ProgressTracker 内部完成。 */
  onProgress?: ProgressCallback
  /** 任务完成回调。 */
  onComplete?: CompleteCallback
  /** 项失败且重试耗尽时的错误回调。 */
  onError?: ErrorCallback
  /** 可注入的当前时间函数，默认 Date.now；测试用于锁定节流与退避。 */
  now?: () => number
  /** 可注入的 sleep 函数，默认基于 setTimeout；测试用立即 resolve 以加速。 */
  sleep?: (ms: number) => Promise<void>
  /** 可注入的 ID 生成器，默认 crypto.randomUUID；测试用于固定 ID。 */
  generateId?: () => string
}
