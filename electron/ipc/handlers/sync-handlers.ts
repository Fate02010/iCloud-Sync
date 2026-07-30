/**
 * sync-handlers：增量同步 IPC 通道（start / confirm）。
 *
 * - start 触发扫描阶段，sync:preview 事件由 syncManager 内部推送。
 * - confirm 确认开始下载阶段，返回 sync taskId。
 */

import type { RegisterFn, HandlerDeps } from '../register-handlers'
import { requireCurrentAccount } from '../register-handlers'
import { IPC_CHANNELS } from '@shared/constants'

export function registerSyncHandlers(deps: HandlerDeps, register: RegisterFn): void {
  register(IPC_CHANNELS.SYNC_START, async () => {
    const account = requireCurrentAccount(deps)
    await deps.syncManager.start(account.id)
  })

  register(IPC_CHANNELS.SYNC_CONFIRM, async () => {
    const account = requireCurrentAccount(deps)
    return await deps.syncManager.confirm(account.id)
  })
}
