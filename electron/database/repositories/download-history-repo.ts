import type Database from 'better-sqlite3'
import type { PaginatedResult } from '@shared/ipc-types'
import type { ListOptions } from './photo-index-repo'
import type { DownloadDirectoryStructure } from './settings-repo'

export type DownloadTaskStatus = 'pending' | 'running' | 'paused' | 'completed' | 'cancelled'
export type DownloadItemStatus = 'pending' | 'downloading' | 'completed' | 'failed'

export interface DownloadTaskRow {
  id: string
  accountId: string
  totalFiles: number
  completedFiles: number
  failedFiles: number
  totalBytes: number
  downloadedBytes: number
  targetDir: string
  directoryStructure: DownloadDirectoryStructure
  status: DownloadTaskStatus
  createdAt: string
  updatedAt: string
}

export interface DownloadTaskInput {
  id: string
  targetDir: string
  directoryStructure?: DownloadDirectoryStructure
  totalFiles?: number
  completedFiles?: number
  failedFiles?: number
  totalBytes?: number
  downloadedBytes?: number
  status?: DownloadTaskStatus
}

export interface DownloadItemRow {
  id: string
  taskId: string
  photoIndexId: string
  status: DownloadItemStatus
  retryCount: number
  errorMessage: string | null
  localPath: string | null
  createdAt: string
  updatedAt: string
}

export interface DownloadItemInput {
  id: string
  photoIndexId: string
  status?: DownloadItemStatus
  retryCount?: number
  errorMessage?: string | null
  localPath?: string | null
}

interface TaskDBRow {
  id: string
  account_id: string
  total_files: number
  completed_files: number
  failed_files: number
  total_bytes: number
  downloaded_bytes: number
  target_dir: string
  directory_structure: string
  status: string
  created_at: string
  updated_at: string
}

interface ItemDBRow {
  id: string
  task_id: string
  photo_index_id: string
  status: string
  retry_count: number
  error_message: string | null
  local_path: string | null
  created_at: string
  updated_at: string
}

function mapTask(row: TaskDBRow): DownloadTaskRow {
  return {
    id: row.id,
    accountId: row.account_id,
    totalFiles: row.total_files,
    completedFiles: row.completed_files,
    failedFiles: row.failed_files,
    totalBytes: row.total_bytes,
    downloadedBytes: row.downloaded_bytes,
    targetDir: row.target_dir,
    directoryStructure: row.directory_structure as DownloadDirectoryStructure,
    status: row.status as DownloadTaskStatus,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

function mapItem(row: ItemDBRow): DownloadItemRow {
  return {
    id: row.id,
    taskId: row.task_id,
    photoIndexId: row.photo_index_id,
    status: row.status as DownloadItemStatus,
    retryCount: row.retry_count,
    errorMessage: row.error_message,
    localPath: row.local_path,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

export class DownloadHistoryRepository {
  constructor(private readonly db: Database.Database) {}

  createTask(accountId: string, task: DownloadTaskInput): void {
    this.db
      .prepare(
        `INSERT INTO download_tasks (
          id, account_id, target_dir, total_files, completed_files, failed_files,
          total_bytes, downloaded_bytes, directory_structure, status
        ) VALUES (
          @id, @account_id, @target_dir, @total_files, @completed_files, @failed_files,
          @total_bytes, @downloaded_bytes, @directory_structure, @status
        )`,
      )
      .run({
        id: task.id,
        account_id: accountId,
        target_dir: task.targetDir,
        total_files: task.totalFiles ?? 0,
        completed_files: task.completedFiles ?? 0,
        failed_files: task.failedFiles ?? 0,
        total_bytes: task.totalBytes ?? 0,
        downloaded_bytes: task.downloadedBytes ?? 0,
        directory_structure: task.directoryStructure ?? 'year-month',
        status: task.status ?? 'pending',
      })
  }

  getTask(accountId: string, taskId: string): DownloadTaskRow | undefined {
    const row = this.db
      .prepare('SELECT * FROM download_tasks WHERE account_id = ? AND id = ?')
      .get(accountId, taskId) as TaskDBRow | undefined
    return row ? mapTask(row) : undefined
  }

  listTasks(accountId: string, options: ListOptions): PaginatedResult<DownloadTaskRow> {
    const offset = (options.page - 1) * options.pageSize
    const countRow = this.db
      .prepare('SELECT COUNT(*) AS total FROM download_tasks WHERE account_id = ?')
      .get(accountId) as { total: number }
    const rows = this.db
      .prepare(
        `SELECT * FROM download_tasks
         WHERE account_id = ?
         ORDER BY created_at DESC
         LIMIT ? OFFSET ?`,
      )
      .all(accountId, options.pageSize, offset) as TaskDBRow[]
    const totalPages = countRow.total === 0 ? 1 : Math.ceil(countRow.total / options.pageSize)
    return {
      items: rows.map(mapTask),
      total: countRow.total,
      page: options.page,
      pageSize: options.pageSize,
      totalPages,
    }
  }

  updateTaskStatus(accountId: string, taskId: string, status: DownloadTaskStatus): void {
    this.db
      .prepare(
        `UPDATE download_tasks
         SET status = ?, updated_at = datetime('now')
         WHERE id = ? AND account_id = ?`,
      )
      .run(status, taskId, accountId)
  }

  updateTaskProgress(
    accountId: string,
    taskId: string,
    progress: Pick<DownloadTaskRow, 'completedFiles' | 'failedFiles' | 'downloadedBytes'>,
  ): void {
    this.db
      .prepare(
        `UPDATE download_tasks
         SET completed_files = ?, failed_files = ?, downloaded_bytes = ?, updated_at = datetime('now')
         WHERE id = ? AND account_id = ?`,
      )
      .run(
        progress.completedFiles,
        progress.failedFiles,
        progress.downloadedBytes,
        taskId,
        accountId,
      )
  }

  listUnfinishedTasks(accountId: string): DownloadTaskRow[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM download_tasks
         WHERE account_id = ? AND status IN ('running', 'paused')
         ORDER BY created_at`,
      )
      .all(accountId) as TaskDBRow[]
    return rows.map(mapTask)
  }

  addItem(accountId: string, taskId: string, item: DownloadItemInput): void {
    const ownedTaskAndPhoto = this.db
      .prepare(
        `SELECT 1
         FROM download_tasks task
         JOIN photo_index photo ON photo.id = ? AND photo.account_id = task.account_id
         WHERE task.id = ? AND task.account_id = ?`,
      )
      .get(item.photoIndexId, taskId, accountId)
    if (!ownedTaskAndPhoto) {
      throw new Error(`Task ${taskId} or photo ${item.photoIndexId} does not belong to account ${accountId}`)
    }

    this.db
      .prepare(
        `INSERT INTO download_items (
          id, task_id, photo_index_id, status, retry_count, error_message, local_path
        ) VALUES (
          @id, @task_id, @photo_index_id, @status, @retry_count, @error_message, @local_path
        )
        ON CONFLICT(task_id, photo_index_id) DO NOTHING`,
      )
      .run({
        id: item.id,
        task_id: taskId,
        photo_index_id: item.photoIndexId,
        status: item.status ?? 'pending',
        retry_count: item.retryCount ?? 0,
        error_message: item.errorMessage ?? null,
        local_path: item.localPath ?? null,
      })
  }

  listItems(accountId: string, taskId: string): DownloadItemRow[] {
    const rows = this.db
      .prepare(
        `SELECT di.*
         FROM download_items di
         JOIN download_tasks dt ON di.task_id = dt.id
         WHERE dt.account_id = ? AND di.task_id = ?
         ORDER BY di.created_at`,
      )
      .all(accountId, taskId) as ItemDBRow[]
    return rows.map(mapItem)
  }

  updateItem(
    accountId: string,
    taskId: string,
    itemId: string,
    update: Pick<DownloadItemRow, 'status'> & {
      errorMessage?: string | null
      localPath?: string | null
    },
  ): void {
    this.db
      .prepare(
        `UPDATE download_items
         SET status = @status,
             error_message = COALESCE(@error_message, error_message),
             local_path = COALESCE(@local_path, local_path),
             updated_at = datetime('now')
         WHERE id = @item_id AND task_id = @task_id
           AND EXISTS (
             SELECT 1 FROM download_tasks
             WHERE id = @task_id AND account_id = @account_id
           )`,
      )
      .run({
        status: update.status,
        error_message: update.errorMessage ?? null,
        local_path: update.localPath ?? null,
        item_id: itemId,
        task_id: taskId,
        account_id: accountId,
      })
  }
}
