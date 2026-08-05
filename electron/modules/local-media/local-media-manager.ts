import type {
  CloudDeleteCapability,
  LocalMediaBatchResult,
  LocalMediaFailure,
  LocalMediaListOptions,
  LocalMediaProgress,
  LocalMediaStatus,
  PaginatedResult,
} from '@shared/ipc-types'
import type { LocalMediaItem } from '@shared/ipc-types'
import type { PhotoIndexRow } from '@electron/database/repositories/photo-index-repo'
import {
  LocalMediaError,
  type LocalMediaManagerDeps,
  type LocalMediaManagerPort,
  toLocalMediaItem,
} from './local-media-types'

const LOCAL_MEDIA_SCAN_PAGE_SIZE = 500

export class LocalMediaManager implements LocalMediaManagerPort {
  constructor(private readonly deps: LocalMediaManagerDeps) {}

  async list(accountId: string, options: LocalMediaListOptions): Promise<PaginatedResult<LocalMediaItem>> {
    const page = this.deps.photos.listLocalMedia(accountId, options)
    return { ...page, items: page.items.map(toLocalMediaItem) }
  }

  async summary(accountId: string) {
    return this.deps.photos.getLocalMediaSummary(accountId)
  }

  async scan(accountId: string, fileIds?: string[]): Promise<LocalMediaBatchResult> {
    const ids = fileIds ?? this.collectAllIds(accountId)
    return this.processFiles(accountId, ids, 'scan', async (row) => {
      const status = await this.deps.files.inspect(row.localPath!)
      this.deps.photos.setLocalFileStatus(accountId, row.id, status, this.deps.now())
    })
  }

  async redownload(accountId: string, fileIds: string[]): Promise<{ taskId: string }> {
    const rows = this.requireRows(accountId, fileIds)
    const missingIds = rows.filter(row => row.localFileStatus === 'missing').map(row => row.id)
    if (missingIds.length !== fileIds.length) {
      throw new LocalMediaError('local-media:file_not_missing', 'only missing local media can be downloaded again')
    }
    const target = this.deps.getDownloadTarget(accountId)
    if (!target) {
      throw new LocalMediaError('local-media:target_unavailable', 'download target is not configured or unavailable')
    }
    const taskId = await this.deps.downloads.start(
      accountId,
      missingIds,
      target.targetDir,
      target.directoryStructure,
    )
    this.emitProgress('redownload', fileIds.length, fileIds.length)
    return { taskId }
  }

  async clearRecords(accountId: string, fileIds: string[]): Promise<LocalMediaBatchResult> {
    return this.processFiles(accountId, fileIds, 'clear-records', async (row) => {
      if (row.localFileStatus !== 'missing') {
        throw new LocalMediaError('local-media:file_not_missing', 'only missing local media records can be cleared')
      }
      this.deps.photos.clearLocalRecord(accountId, row.id)
    })
  }

  async trash(accountId: string, fileIds: string[]): Promise<LocalMediaBatchResult> {
    return this.processFiles(accountId, fileIds, 'trash', async (row) => {
      if (row.localFileStatus === 'missing') {
        throw new LocalMediaError('local-media:file_missing', 'missing local media cannot be moved to the recycle bin')
      }
      try {
        await this.deps.files.trashItem(row.localPath!)
      } catch {
        throw new LocalMediaError('local-media:trash_failed', 'unable to move local media to the recycle bin')
      }
      this.deps.photos.clearLocalRecord(accountId, row.id)
    })
  }

  async deleteBoth(accountId: string, fileIds: string[], confirmation: string): Promise<LocalMediaBatchResult> {
    if (confirmation !== 'DELETE') {
      throw new LocalMediaError('local-media:confirmation_invalid', 'confirmation must exactly equal DELETE')
    }
    const capability = await this.capabilities(accountId)
    if (!capability.canDeleteCloud) {
      throw new LocalMediaError('local-media:cloud_delete_unsupported', capability.reason ?? 'cloud deletion is unavailable')
    }

    const result = this.emptyResult(fileIds.length)
    for (const row of this.requireRows(accountId, fileIds)) {
      if (row.localFileStatus === 'missing') {
        this.addFailure(result, row.id, 'local-media:file_missing', 'missing local media cannot be deleted from both locations')
        continue
      }
      const remoteResult = await this.deps.cloudDelete.execute(accountId, [row.id])
      if (remoteResult.failed !== 0 || remoteResult.deleted !== 1) {
        this.addFailure(result, row.id, 'local-media:cloud_delete_failed', 'cloud deletion failed; local file was not changed')
        continue
      }
      result.remoteDeleted.push(row.id)
      try {
        await this.deps.files.trashItem(row.localPath!)
        this.deps.photos.clearLocalRecord(accountId, row.id)
        result.localTrashed.push(row.id)
        result.succeeded.push(row.id)
      } catch {
        this.addFailure(result, row.id, 'local-media:trash_failed', 'cloud copy deleted but local file remains')
      }
    }
    this.emitProgress('delete-both', fileIds.length, fileIds.length)
    this.deps.onComplete?.(result)
    return result
  }

  async showInFolder(accountId: string, fileId: string): Promise<void> {
    const row = this.requireRows(accountId, [fileId])[0]
    if (row.localFileStatus === 'missing') {
      throw new LocalMediaError('local-media:file_missing', 'local media file is missing')
    }
    await this.deps.files.showItemInFolder(row.localPath!)
  }

  capabilities(accountId: string): Promise<CloudDeleteCapability> {
    return this.deps.getCloudDeleteCapability(accountId)
  }

  private collectAllIds(accountId: string): string[] {
    const ids: string[] = []
    let page = 1
    while (true) {
      const result = this.deps.photos.listLocalMedia(accountId, {
        page,
        pageSize: LOCAL_MEDIA_SCAN_PAGE_SIZE,
        status: 'all',
        type: 'all',
      })
      ids.push(...result.items.map(row => row.id))
      if (result.items.length === 0 || page >= result.totalPages) return ids
      page++
    }
  }

  private requireRows(accountId: string, fileIds: string[]) {
    if (fileIds.length === 0) throw new LocalMediaError('local-media:empty_selection', 'at least one file must be selected')
    return fileIds.map(id => {
      const row = this.deps.photos.findById(accountId, id)
      if (!row || !row.downloaded || !row.localPath) {
        throw new LocalMediaError('local-media:file_not_managed', `media is not managed by this application: ${id}`)
      }
      return row
    })
  }

  private async processFiles(
    accountId: string,
    fileIds: string[],
    operation: LocalMediaProgress['operation'],
    action: (row: PhotoIndexRow) => Promise<void>,
  ): Promise<LocalMediaBatchResult> {
    const result = this.emptyResult(fileIds.length)
    for (let index = 0; index < fileIds.length; index++) {
      const fileId = fileIds[index]
      try {
        const row = this.requireRows(accountId, [fileId])[0]
        await action(row)
        result.succeeded.push(fileId)
      } catch (error) {
        const code = error instanceof LocalMediaError ? error.code : 'local-media:operation_failed'
        const message = error instanceof Error ? error.message : 'local media operation failed'
        this.addFailure(result, fileId, code, message)
      }
      this.emitProgress(operation, index + 1, fileIds.length, fileId)
    }
    this.deps.onComplete?.(result)
    return result
  }

  private emptyResult(total: number): LocalMediaBatchResult {
    return { total, succeeded: [], failed: [], remoteDeleted: [], localTrashed: [] }
  }

  private addFailure(result: LocalMediaBatchResult, fileId: string, code: string, message: string): void {
    const failure: LocalMediaFailure = { fileId, code, message }
    result.failed.push(failure)
  }

  private emitProgress(
    operation: LocalMediaProgress['operation'],
    completed: number,
    total: number,
    currentFileId?: string,
  ): void {
    this.deps.onProgress({ operation, completed, total, currentFileId })
  }
}
