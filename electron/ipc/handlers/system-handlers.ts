/**
 * system-handlers：系统服务 IPC 通道（select-directory / get-disk-space / get-storage-info）。
 *
 * - select-directory 委派 SystemService，使用 Electron dialog。
 * - get-disk-space 委派 SystemService，查询本地磁盘空间。
 * - get-storage-info 委派 ICloudProvider.getStorageInfo，查询 iCloud 配额。
 */

import type { RegisterFn, HandlerDeps } from '../register-handlers'
import { requireNonEmptyString, requireCurrentAccount } from '../register-handlers'
import { IPC_CHANNELS } from '@shared/constants'

export function registerSystemHandlers(deps: HandlerDeps, register: RegisterFn): void {
  register(IPC_CHANNELS.SYSTEM_SELECT_DIRECTORY, async () => {
    return await deps.systemService.selectDirectory()
  })

  register(IPC_CHANNELS.SYSTEM_GET_DISK_SPACE, async (_event, path: unknown) => {
    const dir = requireNonEmptyString(path, 'path', 'system:invalid_request')
    return await deps.systemService.getDiskSpace(dir)
  })

  register(IPC_CHANNELS.SYSTEM_GET_STORAGE_INFO, async () => {
    const account = requireCurrentAccount(deps)
    return await deps.provider.getStorageInfo(account.id)
  })
}
