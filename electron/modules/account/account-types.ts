/**
 * 账号管理模块的类型契约。
 *
 * - 复用 auth 模块的 Logger / Keychain 接口，避免重复定义。
 * - 账号本地 ID 由 AccountManager 生成（UUID），不依赖 provider 返回的 accountId。
 * - AccountStatus 数值映射对齐数据库 schema 注释：0=offline, 1=online, 2=token_expired, 3=removed。
 */

import type { AccountInfo } from '@shared/ipc-types'
import type { AuthModule } from '@electron/modules/auth/auth-module'
import type { AccountRepository } from '@electron/database/repositories/account-repo'
import type { SettingsRepository, SettingsRow } from '@electron/database/repositories/settings-repo'
import type { DownloadHistoryRepository } from '@electron/database/repositories/download-history-repo'
import type { Keychain, Logger } from '@electron/modules/auth/auth-types'

export type { Keychain, Logger } from '@electron/modules/auth/auth-types'
export type { AccountInfo } from '@shared/ipc-types'
export type { SettingsRow } from '@electron/database/repositories/settings-repo'

/** 账号状态数值 ↔ 字符串映射。 */
export const ACCOUNT_STATUS = {
  OFFLINE: 0,
  ONLINE: 1,
  TOKEN_EXPIRED: 2,
  REMOVED: 3,
} as const

/** 运行中（不可中断）的下载任务状态。 */
export const RUNNING_TASK_STATUSES = ['pending', 'running', 'paused'] as const

export interface AccountManagerOptions {
  accountRepo: AccountRepository
  settingsRepo: SettingsRepository
  downloadHistoryRepo: DownloadHistoryRepository
  keychain: Keychain
  logger: Logger
  /** 与业务 Provider 共用的认证状态机，保证 2FA 与登录会话连续。 */
  auth: Pick<AuthModule, 'login' | 'verify2FA'>
}

export interface AddAccountResult {
  status: 'created' | 'exists' | 'needs_2fa' | 'locked' | 'failed'
  account?: AccountInfo
  settings?: SettingsRow
  /** needs_2fa 时返回，供调用方继续 2FA 流程。 */
  appleId?: string
  remainingAttempts?: number
  unlockAt?: number
  error?: { code: string; message: string }
}

export interface SwitchResult {
  status: 'switched' | 'need_reauth'
  account?: AccountInfo
  settings?: SettingsRow
  /** 当切换前账号有运行中下载任务时，描述后台继续的提示。 */
  backgroundTasks?: string
}

export interface RemoveResult {
  removed: true
  /** 当移除的是当前活跃账号时，自动切换到的目标账号 ID。 */
  switchedTo?: string
  /** 没有剩余账号时为 true。 */
  noAccounts?: boolean
}

/** 账号管理错误：携带稳定的 code 供上层（IPC / UI）判断。 */
export class AccountError extends Error {
  constructor(public readonly code: string, message: string) {
    super(message)
    this.name = 'AccountError'
  }
}
