/**
 * history-handlers：下载历史 IPC 通道（list / detail）。
 *
 * - list 接受分页参数，校验 page/pageSize 为正整数。
 * - detail 返回任务详情 + 失败项列表；photos/videos/duration 等聚合字段待后续补齐。
 */

import type { RegisterFn, HandlerDeps } from '../register-handlers'
import {
  requireCurrentAccount,
  requirePositiveInt,
  requireNonEmptyString,
  HandlerError,
} from '../register-handlers'
import { IPC_CHANNELS } from '@shared/constants'
import type { HistoryListOptions, HistoryTaskDetail } from '@shared/ipc-types'

export function registerHistoryHandlers(deps: HandlerDeps, register: RegisterFn): void {
  register(IPC_CHANNELS.HISTORY_LIST, async (_event, options: unknown) => {
    const account = requireCurrentAccount(deps)
    const opts = validateHistoryListOptions(options)
    return await deps.downloadHistoryRepo.listTasks(account.id, {
      page: opts.page,
      pageSize: opts.pageSize,
    })
  })

  register(IPC_CHANNELS.HISTORY_DETAIL, async (_event, taskId: unknown) => {
    const account = requireCurrentAccount(deps)
    const id = requireNonEmptyString(taskId, 'taskId', 'history:invalid_request')
    const task = deps.downloadHistoryRepo.getTask(account.id, id)
    if (!task) {
      throw new HandlerError('history:not_found', `task ${id} not found`)
    }
    const items = deps.downloadHistoryRepo.listItems(account.id, id)
    const detail: HistoryTaskDetail = {
      id: task.id,
      accountId: task.accountId,
      accountEmail: '',
      totalFiles: task.totalFiles,
      completedFiles: task.completedFiles,
      failedFiles: task.failedFiles,
      totalBytes: task.totalBytes,
      status: task.status as HistoryTaskDetail['status'],
      createdAt: task.createdAt,
      completedAt: undefined,
      targetDir: task.targetDir,
      photos: 0,
      videos: 0,
      duration: 0,
      avgSpeed: 0,
      failedItems: items.map(item => ({
        filename: item.photoIndexId,
        error: item.errorMessage ?? '',
        retryCount: item.retryCount,
      })),
    }
    return detail
  })
}

function validateHistoryListOptions(value: unknown): HistoryListOptions {
  if (!value || typeof value !== 'object') {
    throw new HandlerError('history:invalid_request', 'options must be an object')
  }
  const obj = value as HistoryListOptions
  requirePositiveInt(obj.page, 'page', 'history:invalid_request')
  requirePositiveInt(obj.pageSize, 'pageSize', 'history:invalid_request')
  return obj
}
