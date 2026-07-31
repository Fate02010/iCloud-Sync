/** macOS 独立整库备份 IPC；不接收密码、2FA 或任何会话数据。 */

import type { HandlerDeps, RegisterFn } from '../register-handlers'
import { HandlerError, requireCurrentAccount, requireNonEmptyString } from '../register-handlers'
import { IPC_CHANNELS } from '@shared/constants'
import { DownloadTargetPolicyError } from '@electron/modules/system/download-target-policy'
import { DirectBackupAgentError } from '@electron/modules/download/direct-backup-agent'
import { DirectBackupManagerError } from '@electron/modules/download/direct-backup-manager'

export function registerDirectBackupHandlers(deps: HandlerDeps, register: RegisterFn): void {
  register(IPC_CHANNELS.DIRECT_BACKUP_START, async (_event, executablePath: unknown, targetDir: unknown) => {
    const account = requireCurrentAccount(deps)
    const executable = requireNonEmptyString(executablePath, 'executablePath', 'direct-backup:invalid_request')
    const target = requireNonEmptyString(targetDir, 'targetDir', 'direct-backup:invalid_request')
    try {
      await deps.directBackup.start(account.id, account.appleId, executable, target)
      return await deps.directBackup.status(account.id)
    } catch (error) {
      throw mapDirectBackupError(error)
    }
  })

  register(IPC_CHANNELS.DIRECT_BACKUP_STOP, async () => {
    const account = requireCurrentAccount(deps)
    deps.directBackup.stop(account.id)
  })

  register(IPC_CHANNELS.DIRECT_BACKUP_STATUS, async () => {
    const account = requireCurrentAccount(deps)
    try {
      return await deps.directBackup.status(account.id)
    } catch (error) {
      const message = error instanceof Error ? error.message : 'direct backup status unavailable'
      throw new HandlerError('direct-backup:unavailable', message)
    }
  })
}

function mapDirectBackupError(error: unknown): HandlerError {
  if (error instanceof DownloadTargetPolicyError) {
    return new HandlerError(error.code, error.message)
  }
  if (error instanceof DirectBackupAgentError || error instanceof DirectBackupManagerError) {
    return new HandlerError('direct-backup:unavailable', error.message)
  }
  return new HandlerError('direct-backup:unavailable', 'direct backup could not start')
}
