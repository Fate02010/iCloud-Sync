/**
 * delete-handlers：iCloud 删除 IPC 通道（execute）。
 *
 * - execute 接受非空 fileIds 数组，委派 deleteManager.execute。
 * - 删除进度与结果通过 delete:progress / delete:result 事件推送（由 deleteManager 内部触发）。
 */

import type { RegisterFn, HandlerDeps } from '../register-handlers'
import { requireCurrentAccount, HandlerError } from '../register-handlers'
import { IPC_CHANNELS } from '@shared/constants'

export function registerDeleteHandlers(deps: HandlerDeps, register: RegisterFn): void {
  register(IPC_CHANNELS.DELETE_EXECUTE, async (_event, fileIds: unknown) => {
    const account = requireCurrentAccount(deps)
    if (!Array.isArray(fileIds) || fileIds.length === 0) {
      throw new HandlerError('delete:invalid_request', 'fileIds must be a non-empty array')
    }
    return await deps.deleteManager.execute(account.id, fileIds)
  })
}
