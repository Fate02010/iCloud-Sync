/**
 * DeleteManager：iCloud 远端删除业务模块。
 *
 * 设计要点（对齐 docs/详细功能设计文档.md §7.2）：
 * - 删除前校验所有目标照片已本地下载（downloaded=1）；未下载项拒绝删除，
 *   抛出 DeleteError(code='delete:not_backed_up')，避免误删未备份的照片。
 * - 按 DELETE_BATCH_SIZE（50）分批调用 provider.deletePhotos；
 *   provider 返回逐项结果，成功项 upsert 设置 remote_deleted=1，失败项保留并汇总。
 * - 完成后调用 provider.getStorageInfo 刷新配额，并发送 delete:result 事件，
 *   渲染进程据此刷新列表与存储概览。
 * - execute 是 deletePhotos 的别名，供 IPC handler (DeleteApi) 调用。
 * - 可选 AbortSignal：若调用前已 aborted，立即返回不触发任何 IPC 或 provider 调用。
 */

import { IPC_CHANNELS } from '@shared/constants'
import type { DeleteResult, DeleteProgress } from '@shared/ipc-types'
import type { PhotoIndexInput } from '@electron/database/repositories/photo-index-repo'
import {
  DeleteError,
  DELETE_BATCH_SIZE,
  type DeleteManagerDeps,
  type DeleteItemResult,
} from './delete-types'

export class DeleteManager {
  private readonly deps: DeleteManagerDeps
  private readonly batchSize: number

  constructor(deps: DeleteManagerDeps) {
    this.deps = deps
    this.batchSize = deps.batchSize ?? DELETE_BATCH_SIZE
  }

  /**
   * 从 iCloud 远端删除指定照片。
   *
   * - 校验所有照片已下载；未下载抛 DeleteError('delete:not_backed_up')。
   * - 按 batchSize 分批调用 provider.deletePhotos。
   * - 成功项 upsert remote_deleted=1；失败项汇总到 errors。
   * - 完成后调用 getStorageInfo 并发送 delete:result 事件。
   * - 若 signal 已 aborted，立即返回空结果，不调用 provider 或 sendEvent。
   */
  async deletePhotos(
    accountId: string,
    fileIds: string[],
    signal?: AbortSignal,
  ): Promise<DeleteResult> {
    if (signal?.aborted) {
      return { total: 0, deleted: 0, failed: 0, errors: [] }
    }
    if (fileIds.length === 0) {
      return { total: 0, deleted: 0, failed: 0, errors: [] }
    }

    this.assertAllBackedUp(accountId, fileIds)

    const total = fileIds.length
    const errors: DeleteResult['errors'] = []
    let deleted = 0
    let completed = 0

    for (let i = 0; i < total; i += this.batchSize) {
      const batch = fileIds.slice(i, i + this.batchSize)
      const results = await this.deps.provider.deletePhotos(batch)

      for (const item of results) {
        if (item.success) {
          this.markRemoteDeleted(accountId, item)
          deleted++
        } else {
          errors.push({
            fileId: item.fileId,
            error: item.error ?? 'unknown error',
          })
        }
        completed++
      }

      const progress: DeleteProgress = {
        total,
        completed,
        currentFile: batch[batch.length - 1] ?? '',
      }
      this.deps.sendEvent(IPC_CHANNELS.DELETE_PROGRESS, progress)
    }

    // 完成后刷新 iCloud 配额（即使有部分失败也刷新，反映已释放的空间）
    await this.deps.provider.getStorageInfo(accountId)

    const result: DeleteResult = {
      total,
      deleted,
      failed: errors.length,
      errors,
    }
    this.deps.sendEvent(IPC_CHANNELS.DELETE_RESULT, result)

    return result
  }

  /** IPC handler 兼容别名；与 DeleteApi.execute 签名一致。 */
  async execute(accountId: string, fileIds: string[]): Promise<DeleteResult> {
    return this.deletePhotos(accountId, fileIds)
  }

  /** 校验所有目标照片已下载；未下载抛 DeleteError。 */
  private assertAllBackedUp(accountId: string, fileIds: string[]): void {
    for (const id of fileIds) {
      const row = this.deps.photoSource.findById(accountId, id)
      if (!row) {
        throw new DeleteError('delete:not_found', `photo not found: ${id}`)
      }
      if (!row.downloaded) {
        throw new DeleteError(
          'delete:not_backed_up',
          `photo ${id} is not locally downloaded; refusing to delete from iCloud`,
        )
      }
    }
  }

  /** upsert 照片索引行，设置 remote_deleted=1；保留其他字段不变。 */
  private markRemoteDeleted(
    accountId: string,
    item: DeleteItemResult,
  ): void {
    const row = this.deps.photoSource.findById(accountId, item.fileId)
    if (!row) return

    const input: PhotoIndexInput = {
      id: row.id,
      remoteId: row.remoteId,
      filename: row.filename,
      fileType: row.fileType,
      mimeType: row.mimeType,
      fileSize: row.fileSize,
      width: row.width,
      height: row.height,
      takenAt: row.takenAt,
      albumId: row.albumId,
      localPath: row.localPath,
      checksum: row.checksum,
      downloaded: row.downloaded,
      remoteDeleted: true,
    }
    this.deps.photoSource.upsert(accountId, input)
  }
}
