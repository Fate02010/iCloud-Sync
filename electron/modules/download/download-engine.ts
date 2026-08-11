/**
 * DownloadEngine：下载引擎，协调队列、文件写入、重试与恢复。
 *
 * 设计要点（对齐 docs/详细功能设计文档.md §5）：
 * - start 校验目录可写与磁盘空间后才创建任务和项。
 * - 默认 DEFAULT_CONCURRENCY 个 worker，裁剪到 [MIN, MAX]；worker 从队列 take() 后处理。
 * - 失败按指数退避重试 MAX_RETRY_ATTEMPTS 次；耗尽后标记 failed 并回调 onError。
 * - 暂停仅停止新任务投递（queue.pause），不中断运行中的流。
 * - recover 查询 running/paused 任务，依据已有文件大小判定完成或重新入队。
 * - 进度经 ProgressTracker 节流后回调 onProgress；每次文件完成后持久化到 store。
 * - 不记录 token / cookie / 密码 / 完整 Apple API header；路径仅用于调试级日志。
 */

import { randomUUID } from 'node:crypto'
import { existsSync, statSync } from 'node:fs'
import { basename, join } from 'node:path'
import {
  DEFAULT_CONCURRENCY,
  MAX_RETRY_ATTEMPTS,
  RETRY_BACKOFF_BASE_MS,
} from '@shared/constants'
import type {
  DownloadProgress,
  DownloadResult,
  DownloadError,
} from '@shared/ipc-types'
import type {
  DownloadEngineOptions,
  QueueItem,
  DownloadTaskRow,
} from './download-types'
import type { PhotoIndexRow } from '@electron/database/repositories/photo-index-repo'
import type { DownloadDirectoryStructure } from '@electron/database/repositories/settings-repo'
import { DownloadQueue, clampConcurrency } from './download-queue'
import { FileWriter } from './file-writer'
import { ProgressTracker } from './progress-tracker'

interface TaskState {
  taskId: string
  accountId: string
  targetDir: string
  directoryStructure: DownloadDirectoryStructure
  appleId: string
  totalFiles: number
  completedFiles: number
  failedFiles: number
  totalBytes: number
  downloadedBytes: number
  startTime: number
  currentFile: string
  done: boolean
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

/** 构造设置指定的目录路径；使用 UTC 时间且禁止远端文件名逃逸目录。 */
function buildTargetPath(
  targetDir: string,
  appleId: string,
  filename: string,
  takenAt: string,
  directoryStructure: DownloadDirectoryStructure,
): string {
  const date = takenAt ? new Date(takenAt) : new Date()
  const year = date.getUTCFullYear().toString()
  const month = (date.getUTCMonth() + 1).toString().padStart(2, '0')
  const day = date.getUTCDate().toString().padStart(2, '0')
  const segments = [targetDir, appleId]
  if (directoryStructure !== 'flat') segments.push(year)
  if (directoryStructure === 'year-month' || directoryStructure === 'year-month-day') {
    segments.push(month)
  }
  if (directoryStructure === 'year-month-day') segments.push(day)
  return join(...segments, basename(filename))
}

export class DownloadEngine {
  readonly queue: DownloadQueue
  readonly concurrency: number

  private readonly options: DownloadEngineOptions
  private readonly fileWriter: FileWriter
  private readonly progressTracker: ProgressTracker
  private readonly now: () => number
  private readonly sleep: (ms: number) => Promise<void>
  private readonly generateId: () => string

  private readonly taskStates = new Map<string, TaskState>()
  private readonly cancelledTasks = new Set<string>()

  constructor(options: DownloadEngineOptions) {
    this.options = options
    this.concurrency = clampConcurrency(options.concurrency ?? DEFAULT_CONCURRENCY)
    this.queue = new DownloadQueue(this.concurrency)
    this.fileWriter = new FileWriter({ logger: options.logger })
    this.progressTracker = new ProgressTracker(
      options.onProgress ?? (() => {}),
      undefined,
      options.now,
    )
    this.now = options.now ?? Date.now
    this.sleep = options.sleep ?? defaultSleep
    this.generateId = options.generateId ?? randomUUID
  }

  async start(
    accountId: string,
    fileIds: string[],
    targetDir: string,
    directoryStructure: DownloadDirectoryStructure = 'year-month',
  ): Promise<string> {
    this.options.systemService.assertWritable(targetDir)
    const disk = await this.options.systemService.getDiskSpace(targetDir)

    const account = this.options.accountSource.findById(accountId)
    if (!account) throw new Error(`account not found: ${accountId}`)

    const photos = this.resolvePhotos(accountId, fileIds)
    if (photos.length === 0) throw new Error('no resolvable photos for given fileIds')

    const totalBytes = photos.reduce((sum, p) => sum + p.fileSize, 0)
    if (totalBytes > disk.free) {
      throw new Error(`disk full: need ${totalBytes} bytes, available ${disk.free}`)
    }

    const taskId = this.generateId()
    this.options.store.createTask(accountId, {
      id: taskId,
      targetDir,
      directoryStructure,
      totalFiles: photos.length,
      totalBytes,
      status: 'running',
    })

    this.taskStates.set(taskId, {
      taskId,
      accountId,
      targetDir,
      directoryStructure,
      appleId: account.appleId,
      totalFiles: photos.length,
      completedFiles: 0,
      failedFiles: 0,
      totalBytes,
      downloadedBytes: 0,
      startTime: this.now(),
      currentFile: '',
      done: false,
    })

    this.enqueuePhotos(accountId, taskId, photos)
    this.startWorkers()
    return taskId
  }

  /** 同步模块复用下载引擎创建任务，避免另一套下载调度。 */
  async createTask(
    accountId: string,
    fileIds: string[],
    targetDir: string,
    directoryStructure: DownloadDirectoryStructure = 'year-month',
  ): Promise<string> {
    return this.start(accountId, fileIds, targetDir, directoryStructure)
  }

  /** 运行中或暂停任务会延后定时同步。 */
  hasActiveTask(accountId: string): boolean {
    return this.options.store.listUnfinishedTasks(accountId).length > 0
  }

  async pause(accountId: string, taskId: string): Promise<void> {
    this.queue.pause(taskId)
    this.options.store.updateTaskStatus(accountId, taskId, 'paused')
  }

  async resume(accountId: string, taskId: string): Promise<void> {
    this.queue.resume(taskId)
    this.options.store.updateTaskStatus(accountId, taskId, 'running')
    this.startWorkers()
  }

  async cancel(accountId: string, taskId: string): Promise<void> {
    this.cancelledTasks.add(taskId)
    this.queue.cancel(taskId)
    this.options.store.updateTaskStatus(accountId, taskId, 'cancelled')
  }

  async retryFailed(accountId: string, taskId: string): Promise<void> {
    const items = this.options.store.listItems(accountId, taskId)
    const failed = items.filter((i) => i.status === 'failed')
    if (failed.length === 0) return

    const state = this.taskStates.get(taskId)
    if (state) state.failedFiles -= failed.length

    for (const item of failed) {
      const photo = this.options.photoSource.findById(accountId, item.photoIndexId)
      if (!photo) continue
      this.options.store.updateItem(accountId, taskId, item.id, { status: 'pending' })
      this.queue.add({
        taskId,
        itemId: item.id,
        photoId: item.photoIndexId,
        filename: photo.filename,
        fileSize: photo.fileSize,
        takenAt: photo.takenAt ?? '',
        retryCount: 0,
      })
    }
    this.startWorkers()
  }

  async recover(accountId: string): Promise<void> {
    const tasks = this.options.store.listUnfinishedTasks(accountId)
    for (const task of tasks) {
      try {
        await this.recoverTask(accountId, task)
      } catch {
        this.options.logger.warn('download task recovery failed', { taskId: task.id })
      }
    }
  }

  private resolvePhotos(accountId: string, fileIds: string[]): PhotoIndexRow[] {
    const photos = new Map<string, PhotoIndexRow>()
    for (const fileId of fileIds) {
      const photo = this.options.photoSource.findById(accountId, fileId)
      if (photo && !photos.has(photo.remoteId)) photos.set(photo.remoteId, photo)
    }
    return [...photos.values()]
  }

  private enqueuePhotos(
    accountId: string,
    taskId: string,
    photos: Array<{ id: string; filename: string; fileSize: number; takenAt: string | null }>,
  ): void {
    for (const photo of photos) {
      const itemId = this.generateId()
      this.options.store.addItem(accountId, taskId, {
        id: itemId,
        photoIndexId: photo.id,
      })
      this.queue.add({
        taskId,
        itemId,
        photoId: photo.id,
        filename: photo.filename,
        fileSize: photo.fileSize,
        takenAt: photo.takenAt ?? '',
        retryCount: 0,
      })
    }
  }

  private startWorkers(): void {
    for (let i = 0; i < this.concurrency; i++) {
      void this.runWorker()
    }
  }

  private async runWorker(): Promise<void> {
    while (true) {
      const item = this.queue.take()
      if (!item) break
      await this.processItem(item)
    }
  }

  private async processItem(item: QueueItem): Promise<void> {
    const state = this.taskStates.get(item.taskId)
    if (!state) {
      this.queue.complete(item.photoId)
      return
    }
    if (this.cancelledTasks.has(item.taskId)) {
      this.queue.complete(item.photoId)
      return
    }

    state.currentFile = item.filename
    const targetPath = buildTargetPath(
      state.targetDir,
      state.appleId,
      item.filename,
      item.takenAt,
      state.directoryStructure,
    )

    try {
      const stream = await this.options.provider.downloadOriginal(item.photoId)
      const result = await this.fileWriter.write(stream, targetPath)

      if (this.cancelledTasks.has(item.taskId)) {
        this.queue.complete(item.photoId)
        return
      }

      this.options.store.updateItem(state.accountId, item.taskId, item.itemId, {
        status: 'completed',
        localPath: result.path,
      })
      this.options.photoSource.markDownloaded(state.accountId, item.photoId, result.path)

      state.completedFiles++
      state.downloadedBytes += item.fileSize
      this.queue.complete(item.photoId)
      this.persistAndEmit(state)
      this.checkCompletion(state)
    } catch (err) {
      await this.handleItemError(item, state, err)
    }
  }

  private async handleItemError(
    item: QueueItem,
    state: TaskState,
    err: unknown,
  ): Promise<void> {
    const message = err instanceof Error ? err.message : String(err)
    this.options.logger.warn('download item failed', {
      taskId: item.taskId,
      photoId: item.photoId,
      retryCount: item.retryCount,
    })

    if (item.retryCount < MAX_RETRY_ATTEMPTS) {
      const backoff = RETRY_BACKOFF_BASE_MS * Math.pow(2, item.retryCount)
      await this.sleep(backoff)
      this.queue.add({ ...item, retryCount: item.retryCount + 1 })
      this.queue.complete(item.photoId)
      this.startWorkers()
      return
    }

    this.options.store.updateItem(state.accountId, item.taskId, item.itemId, {
      status: 'failed',
      errorMessage: message,
    })

    const error: DownloadError = {
      taskId: item.taskId,
      fileId: item.photoId,
      filename: item.filename,
      error: message,
      retryCount: item.retryCount,
    }
    this.options.onError?.(error)

    state.failedFiles++
    this.queue.complete(item.photoId)
    this.persistAndEmit(state)
    this.checkCompletion(state)
  }

  private persistAndEmit(state: TaskState): void {
    this.options.store.updateTaskProgress(state.accountId, state.taskId, {
      completedFiles: state.completedFiles,
      failedFiles: state.failedFiles,
      downloadedBytes: state.downloadedBytes,
    })
    this.progressTracker.emit(this.buildProgress(state))
  }

  private checkCompletion(state: TaskState): void {
    if (state.done) return
    if (state.completedFiles + state.failedFiles < state.totalFiles) return
    state.done = true

    this.progressTracker.flush(this.buildProgress(state))
    this.options.store.updateTaskStatus(state.accountId, state.taskId, 'completed')

    const result: DownloadResult = {
      taskId: state.taskId,
      totalFiles: state.totalFiles,
      completedFiles: state.completedFiles,
      failedFiles: state.failedFiles,
      totalBytes: state.totalBytes,
      duration: (this.now() - state.startTime) / 1000,
    }
    this.options.onComplete?.(result)
    this.progressTracker.reset(state.taskId)
  }

  private buildProgress(state: TaskState): DownloadProgress {
    const elapsed = (this.now() - state.startTime) / 1000
    const speed = elapsed > 0 ? state.downloadedBytes / elapsed : 0
    const remaining = state.totalBytes - state.downloadedBytes
    const eta = speed > 0 ? remaining / speed : 0
    return {
      taskId: state.taskId,
      totalFiles: state.totalFiles,
      completedFiles: state.completedFiles,
      failedFiles: state.failedFiles,
      totalBytes: state.totalBytes,
      downloadedBytes: state.downloadedBytes,
      speed,
      eta,
      currentFile: state.currentFile,
    }
  }

  private async recoverTask(accountId: string, task: DownloadTaskRow): Promise<void> {
    const items = this.options.store.listItems(accountId, task.id)
    const pending = items.filter((i) => i.status !== 'completed')

    const account = this.options.accountSource.findById(accountId)
    const appleId = account?.appleId ?? 'unknown'

    const state: TaskState = {
      taskId: task.id,
      accountId,
      targetDir: task.targetDir,
      directoryStructure: task.directoryStructure,
      appleId,
      totalFiles: pending.length,
      completedFiles: 0,
      failedFiles: 0,
      totalBytes: 0,
      downloadedBytes: 0,
      startTime: this.now(),
      currentFile: '',
      done: false,
    }

    for (const item of pending) {
      const photo = this.options.photoSource.findById(accountId, item.photoIndexId)
      if (!photo) continue

      state.totalBytes += photo.fileSize
      const targetPath = buildTargetPath(
        task.targetDir,
        appleId,
        photo.filename,
        photo.takenAt ?? '',
        task.directoryStructure,
      )

      if (existsSync(targetPath) && statSync(targetPath).size === photo.fileSize) {
        this.options.store.updateItem(accountId, task.id, item.id, {
          status: 'completed',
          localPath: targetPath,
        })
        state.completedFiles++
        continue
      }

      this.queue.add({
        taskId: task.id,
        itemId: item.id,
        photoId: item.photoIndexId,
        filename: photo.filename,
        fileSize: photo.fileSize,
        takenAt: photo.takenAt ?? '',
        retryCount: item.retryCount,
      })
    }

    this.taskStates.set(task.id, state)

    if (task.status === 'paused') {
      this.queue.pause(task.id)
      this.options.store.updateTaskStatus(accountId, task.id, 'paused')
      return
    }

    this.checkCompletion(state)
    if (!state.done) this.startWorkers()
  }
}
