/**
 * download-handlers：下载任务 IPC 通道（start / pause / resume / cancel / retry-failed）。
 *
 * 错误映射（对齐 docs/详细功能设计文档.md §14）：
 * - 空文件列表 / 空 targetDir → download:invalid_request
 * - assertWritable 抛 EACCES/EPERM → download:permission_denied
 * - assertWritable 抛其他错误 或 getDiskSpace 失败 → download:dir_unavailable
 */

import type { RegisterFn, HandlerDeps } from '../register-handlers'
import {
  requireNonEmptyString,
  requireCurrentAccount,
  HandlerError,
} from '../register-handlers'
import { IPC_CHANNELS } from '@shared/constants'

export function registerDownloadHandlers(deps: HandlerDeps, register: RegisterFn): void {
  register(IPC_CHANNELS.DOWNLOAD_START, async (_event, fileIds: unknown, targetDir: unknown) => {
    const account = requireCurrentAccount(deps)
    if (!Array.isArray(fileIds) || fileIds.length === 0) {
      throw new HandlerError('download:invalid_request', 'fileIds must be a non-empty array')
    }
    const dir = requireNonEmptyString(targetDir, 'targetDir', 'download:invalid_request')

    // 校验目标目录可写：EACCES/EPERM → permission_denied；其他 → dir_unavailable
    try {
      deps.systemService.assertWritable(dir)
    } catch (e) {
      throw mapPathError(e, dir)
    }

    // 校验磁盘空间可查询：失败 → dir_unavailable
    try {
      await deps.systemService.getDiskSpace(dir)
    } catch {
      throw new HandlerError(
        'download:dir_unavailable',
        `cannot query disk space for ${dir}`,
      )
    }

    const directoryStructure = deps.settingsRepo.get(account.id)?.directoryStructure ?? 'year-month'
    return await deps.downloadEngine.start(account.id, fileIds, dir, directoryStructure)
  })

  register(IPC_CHANNELS.DOWNLOAD_PAUSE, async (_event, taskId: unknown) => {
    const account = requireCurrentAccount(deps)
    const id = requireNonEmptyString(taskId, 'taskId', 'download:invalid_request')
    await deps.downloadEngine.pause(account.id, id)
  })

  register(IPC_CHANNELS.DOWNLOAD_RESUME, async (_event, taskId: unknown) => {
    const account = requireCurrentAccount(deps)
    const id = requireNonEmptyString(taskId, 'taskId', 'download:invalid_request')
    await deps.downloadEngine.resume(account.id, id)
  })

  register(IPC_CHANNELS.DOWNLOAD_CANCEL, async (_event, taskId: unknown) => {
    const account = requireCurrentAccount(deps)
    const id = requireNonEmptyString(taskId, 'taskId', 'download:invalid_request')
    await deps.downloadEngine.cancel(account.id, id)
  })

  register(IPC_CHANNELS.DOWNLOAD_RETRY_FAILED, async (_event, taskId: unknown) => {
    const account = requireCurrentAccount(deps)
    const id = requireNonEmptyString(taskId, 'taskId', 'download:invalid_request')
    await deps.downloadEngine.retryFailed(account.id, id)
  })
}

/** 将 fs.accessSync 的错误映射到下载错误码。 */
function mapPathError(e: unknown, path: string): HandlerError {
  const code = (e as NodeJS.ErrnoException).code
  if (code === 'EACCES' || code === 'EPERM') {
    return new HandlerError('download:permission_denied', `cannot write to ${path}`)
  }
  return new HandlerError('download:dir_unavailable', `directory ${path} not accessible`)
}
