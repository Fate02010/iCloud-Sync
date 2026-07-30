/**
 * DeleteManager 模块的类型契约与依赖抽象。
 *
 * 设计要点（对齐 docs/详细功能设计文档.md §7）：
 * - DeleteProvider 提供「按批次删除并返回每个文件的成功/失败状态」与「查询 iCloud 配额」两个能力。
 *   生产侧需将 ICloudProvider 适配为此接口（如逐项调用 deletePhotos 以获取精确结果）。
 * - DeletePhotoSource 抽象删除流程对 photo_index 的最小依赖：按 ID 查询行、upsert 更新 remote_deleted。
 * - DeleteError 携带 code 字段，便于 IPC 层序列化为 { code, message } 透传到渲染进程。
 * - DELETE_BATCH_SIZE 固定为 50，与设计文档「每批 50 个」一致；可通过 deps.batchSize 覆盖以便测试。
 */

import type { PhotoIndexRow, PhotoIndexInput } from '@electron/database/repositories/photo-index-repo'
import type { DeleteResult, StorageInfo } from '@shared/ipc-types'

/** 每批调用 provider 的最大文件数；与设计文档一致。 */
export const DELETE_BATCH_SIZE = 50

/** 删除批次中单个文件的结果。 */
export interface DeleteItemResult {
  fileId: string
  success: boolean
  /** 失败时的错误描述；成功时可省略。 */
  error?: string
}

/** Provider 依赖的最小切片：批量删除（返回逐项结果）+ 查询配额。 */
export interface DeleteProvider {
  /** 删除一批照片，返回每个文件的成功/失败状态。 */
  deletePhotos(photoIds: string[]): Promise<DeleteItemResult[]>
  /** 查询账号的 iCloud 存储配额。 */
  getStorageInfo(accountId: string): Promise<StorageInfo>
}

/** photo_index 仓库依赖的最小切片。 */
export interface DeletePhotoSource {
  /** 按 account_id + id 查询照片索引行。 */
  findById(accountId: string, id: string): PhotoIndexRow | undefined
  /** 写入/更新照片索引（标记 remote_deleted 时使用）。 */
  upsert(accountId: string, photo: PhotoIndexInput): void
}

/** DeleteManager 构造依赖；以接口形式约束，便于测试注入 mock。 */
export interface DeleteManagerDeps {
  photoSource: DeletePhotoSource
  provider: DeleteProvider
  /** 推送事件到渲染进程；channel 必须在 MAIN_TO_RENDERER_CHANNELS 内。 */
  sendEvent: (channel: string, ...args: unknown[]) => void
  /** 批量大小，默认 DELETE_BATCH_SIZE。 */
  batchSize?: number
}

/** 携带 code 的错误类；IPC 层捕获后序列化为 { code, message } 透传到渲染进程。 */
export class DeleteError extends Error {
  constructor(public readonly code: string, message: string) {
    super(message)
    this.name = 'DeleteError'
  }
}

/** 重新导出共享类型，便于上层使用。 */
export type { DeleteResult, StorageInfo }
