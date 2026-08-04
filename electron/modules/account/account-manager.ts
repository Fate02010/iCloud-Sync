/**
 * AccountManager：多账号生命周期、上下文切换与移除。
 *
 * 安全约束：
 * - 移除账号时先拒绝运行中下载任务，再删除 keychain token。
 * - 移除账号保留 photo_index 与 download_history（仅置 status=removed），便于用户查阅历史。
 * - 切换账号不中断其他账号的后台任务，仅切换活跃上下文。
 * - 日志只记录账号 ID 与状态，不记录 token / 密码。
 */

import { randomUUID } from 'node:crypto'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { AccountInfo, AccountStatus, UserInfo } from '@shared/ipc-types'
import type { AccountRow } from '@electron/database/repositories/account-repo'
import type { DownloadTaskRow } from '@electron/database/repositories/download-history-repo'
import { AuthModule } from '@electron/modules/auth/auth-module'
import type {
  AccountManagerOptions,
  AddAccountResult,
  RemoveResult,
  SwitchResult,
} from './account-types'
import {
  ACCOUNT_STATUS,
  AccountError,
  RUNNING_TASK_STATUSES,
} from './account-types'

const DEFAULT_DOWNLOAD_DIR = join(homedir(), 'iCloud-Sync')
const LIST_PAGE_SIZE_LARGE = 1000

function mapStatus(code: number): AccountStatus {
  switch (code) {
    case ACCOUNT_STATUS.ONLINE: return 'online'
    case ACCOUNT_STATUS.TOKEN_EXPIRED: return 'token_expired'
    case ACCOUNT_STATUS.REMOVED: return 'removed'
    case ACCOUNT_STATUS.OFFLINE:
    default: return 'offline'
  }
}

function toAccountInfo(row: AccountRow, currentAccountId: string | null): AccountInfo {
  return {
    id: row.id,
    appleId: row.appleId,
    displayName: row.displayName ?? '',
    avatarUrl: row.avatarUrl ?? undefined,
    status: mapStatus(row.status),
    isActive: row.id === currentAccountId,
  }
}

export class AccountManager {
  private readonly options: AccountManagerOptions
  /** 当前活跃账号 ID；null 表示无活跃账号。 */
  private currentAccountId: string | null = null

  constructor(options: AccountManagerOptions) {
    this.options = options
  }

  listAccounts(): AccountInfo[] {
    return this.options.accountRepo
      .list()
      .filter(row => row.status !== ACCOUNT_STATUS.REMOVED)
      .map(row => toAccountInfo(row, this.currentAccountId))
  }

  getCurrentAccount(): AccountInfo | null {
    if (!this.currentAccountId) return null
    const row = this.options.accountRepo.findById(this.currentAccountId)
    if (!row || row.status === ACCOUNT_STATUS.REMOVED) return null
    return toAccountInfo(row, this.currentAccountId)
  }

  /** Clear only the active context; account history remains available locally. */
  clearCurrentAccount(): void {
    this.currentAccountId = null
  }

  async addAccount(appleId: string, password: string): Promise<AddAccountResult> {
    // 重复账户：切换到现有，不创建新记录
    const existing = this.options.accountRepo.findByAppleId(appleId)
    if (existing && existing.status !== ACCOUNT_STATUS.REMOVED) {
      this.currentAccountId = existing.id
      const settings = this.options.settingsRepo.get(existing.id)
      this.options.logger.info('account already exists, switched', { appleId, accountId: existing.id })
      return {
        status: 'exists',
        account: toAccountInfo(existing, this.currentAccountId),
        settings: settings ?? undefined,
      }
    }

    const authResult = await this.options.auth.login(appleId, password)
    return this.completeAuthentication(authResult, appleId)
  }

  /** 完成与 addAccount 相同的 2FA 后账号创建流程。 */
  async verify2FA(code: string): Promise<AddAccountResult> {
    const authResult = await this.options.auth.verify2FA(code)
    return this.completeAuthentication(authResult)
  }

  /** Browser authorization has already handled credentials; persist only identity metadata. */
  addAuthorizedAccount(userInfo: UserInfo): AddAccountResult {
    return this.completeAuthentication({ status: 'authenticated', userInfo })
  }

  private completeAuthentication(authResult: Awaited<ReturnType<AuthModule['login']>>, pendingAppleId?: string): AddAccountResult {

    if (authResult.status === 'waiting_2fa') {
      this.options.logger.info('addAccount pending 2FA', { appleId: pendingAppleId })
      return {
        status: 'needs_2fa',
        appleId: pendingAppleId,
        remainingAttempts: authResult.remainingAttempts,
        error: authResult.error,
      }
    }

    if (authResult.status === 'locked') {
      return { status: 'locked', unlockAt: authResult.unlockAt }
    }

    if (authResult.status !== 'authenticated' || !authResult.userInfo) {
      this.options.logger.warn('addAccount authentication failed', {
        appleId: pendingAppleId,
        code: authResult.error?.code,
      })
      return {
        status: 'failed',
        error: authResult.error ?? { code: 'AUTH_FAILED', message: 'authentication did not succeed' },
      }
    }

    // 认证成功：创建本地账号记录 + 默认设置
    const userInfo = authResult.userInfo
    const existing = this.options.accountRepo.findByAppleId(userInfo.appleId)
    if (existing && existing.status !== ACCOUNT_STATUS.REMOVED) {
      this.currentAccountId = existing.id
      return {
        status: 'exists',
        account: toAccountInfo(existing, this.currentAccountId),
        settings: this.options.settingsRepo.get(existing.id) ?? undefined,
      }
    }

    const accountId = randomUUID()
    this.options.accountRepo.insert({
      id: accountId,
      appleId: userInfo.appleId,
      displayName: userInfo.displayName,
      avatarUrl: userInfo.avatarUrl ?? null,
      status: ACCOUNT_STATUS.ONLINE,
    })
    this.options.settingsRepo.upsert(accountId, {
      downloadDir: DEFAULT_DOWNLOAD_DIR,
    })

    this.currentAccountId = accountId
    const settings = this.options.settingsRepo.get(accountId)
    this.options.logger.info('account created', { appleId: userInfo.appleId, accountId })

    const account = this.options.accountRepo.findById(accountId)!
    return {
      status: 'created',
      account: toAccountInfo(account, this.currentAccountId),
      settings: settings ?? undefined,
    }
  }

  async switchAccount(accountId: string): Promise<SwitchResult> {
    const target = this.options.accountRepo.findById(accountId)
    if (!target || target.status === ACCOUNT_STATUS.REMOVED) {
      throw new AccountError('account:not_found', `account ${accountId} not found`)
    }

    // 检查当前活跃账号是否有运行中下载任务；如有，提示后台继续
    let backgroundTasks: string | undefined
    if (this.currentAccountId && this.currentAccountId !== accountId) {
      const running = this.findRunningTasks(this.currentAccountId)
      if (running.length > 0) {
        backgroundTasks = `account ${this.currentAccountId} has ${running.length} background task(s) continuing`
      }
    }

    // 切换上下文
    this.currentAccountId = accountId
    const settings = this.options.settingsRepo.get(accountId)

    // 若账号 token 已过期，提示需要重新认证
    if (target.status === ACCOUNT_STATUS.TOKEN_EXPIRED) {
      return {
        status: 'need_reauth',
        account: toAccountInfo(target, this.currentAccountId),
        settings: settings ?? undefined,
      }
    }

    return {
      status: 'switched',
      account: toAccountInfo(target, this.currentAccountId),
      settings: settings ?? undefined,
      backgroundTasks,
    }
  }

  async removeAccount(accountId: string): Promise<RemoveResult> {
    const account = this.options.accountRepo.findById(accountId)
    if (!account || account.status === ACCOUNT_STATUS.REMOVED) {
      throw new AccountError('account:not_found', `account ${accountId} not found`)
    }

    // 拒绝移除有运行中下载任务的账号
    const running = this.findRunningTasks(accountId)
    if (running.length > 0) {
      throw new AccountError(
        'account:has_running_tasks',
        `account ${accountId} has ${running.length} running download task(s)`,
      )
    }

    // 删除 keychain token
    this.options.keychain.deleteToken(account.appleId)

    // 置 status=removed，保留 photo_index 与 download_history 行
    this.options.accountRepo.updateStatus(accountId, ACCOUNT_STATUS.REMOVED)
    this.options.logger.info('account removed', { appleId: account.appleId, accountId })

    // 若移除的是当前活跃账号，自动切换到第一个剩余账号
    if (this.currentAccountId === accountId) {
      const next = this.options.accountRepo
        .list()
        .find(row => row.status !== ACCOUNT_STATUS.REMOVED)
      if (next) {
        this.currentAccountId = next.id
        return { removed: true, switchedTo: next.id }
      }
      this.currentAccountId = null
      return { removed: true, noAccounts: true }
    }

    return { removed: true }
  }

  /** 查询指定账号下运行中（pending/running/paused）的下载任务。 */
  private findRunningTasks(accountId: string): DownloadTaskRow[] {
    const result = this.options.downloadHistoryRepo.listTasks(accountId, {
      page: 1,
      pageSize: LIST_PAGE_SIZE_LARGE,
    })
    return result.items.filter(task =>
      (RUNNING_TASK_STATUSES as readonly string[]).includes(task.status),
    )
  }
}
