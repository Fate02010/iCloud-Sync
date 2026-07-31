/**
 * AuthModule：Apple ID 登录、2FA 验证、会话续期与锁定状态机。
 *
 * 安全约束：
 * - 密码仅作为 login 参数传入，绝不写入字段、日志或 keychain。
 * - Token / session blob 仅通过 Keychain 接口持久化。
 * - 日志只记录 appleId 与状态摘要，不记录 token / cookie / 密码 / 完整 header。
 *
 * 状态机（对齐 docs/详细功能设计文档.md §1.2）：
 *   not_authenticated → authenticating → waiting_2fa → authenticated
 *                                  ↘                 ↘ locked (3 次失败 / 5 分钟)
 */

import type { AuthResult, UserInfo } from '@shared/ipc-types'
import {
  LOCKOUT_DURATION_MS,
  MAX_2FA_ATTEMPTS,
} from '@shared/constants'
import type { ICloudProvider } from '@electron/platform/icloud-provider'
import type {
  AuthModuleOptions,
  Keychain,
  Logger,
  SessionCheckResult,
} from './auth-types'

export class AuthModule {
  private readonly provider: ICloudProvider
  private readonly keychain: Keychain
  private readonly logger: Logger
  private readonly now: () => number

  /** 当前认证流程绑定的 Apple ID；进入 waiting_2fa 后保留以供 verify2FA 使用。 */
  private currentAppleId: string | null = null
  /** 2FA 失败次数；达到 MAX_2FA_ATTEMPTS 时进入 locked。 */
  private failedAttempts = 0
  /** 锁定解除时间戳（毫秒）；null 表示未锁定。 */
  private lockUntil: number | null = null

  constructor(options: AuthModuleOptions) {
    this.provider = options.provider
    this.keychain = options.keychain
    this.logger = options.logger
    this.now = options.now ?? (() => Date.now())
  }

  async login(appleId: string, password: string): Promise<AuthResult> {
    // 锁定期内直接拒绝，不调用 provider
    if (this.isLocked()) {
      this.logger.warn('login rejected: account locked', { appleId, unlockAt: this.lockUntil })
      return { status: 'locked', unlockAt: this.lockUntil! }
    }

    // 重置上一轮失败计数（新一轮登录）
    this.failedAttempts = 0
    this.currentAppleId = appleId

    this.logger.info('login started', { appleId })
    const result = await this.provider.authenticate(appleId, password)

    if (result.status === 'authenticated' && result.userInfo) {
      await this.persistSession(result.userInfo)
      this.logger.info('login succeeded', { appleId })
      return result
    }

    if (result.status === 'waiting_2fa') {
      this.logger.info('login requires 2FA', { appleId })
      return result
    }

    // not_authenticated 或其他失败
    this.logger.warn('login failed', { appleId, code: result.error?.code })
    return result
  }

  async verify2FA(code: string): Promise<AuthResult> {
    if (this.isLocked()) {
      this.logger.warn('verify2FA rejected: account locked', { unlockAt: this.lockUntil })
      return { status: 'locked', unlockAt: this.lockUntil! }
    }

    if (!this.currentAppleId) {
      return {
        status: 'not_authenticated',
        error: { code: 'NO_PENDING_AUTH', message: 'no pending authentication flow' },
      }
    }

    const result = await this.provider.verify2FA(code)

    if (result.status === 'authenticated' && result.userInfo) {
      this.failedAttempts = 0
      await this.persistSession(result.userInfo)
      this.logger.info('2FA verification succeeded', { appleId: this.currentAppleId })
      return result
    }

    // 失败：计数并判定锁定
    this.failedAttempts++
    if (this.failedAttempts >= MAX_2FA_ATTEMPTS) {
      this.lockUntil = this.now() + LOCKOUT_DURATION_MS
      this.logger.warn('account locked after repeated 2FA failures', {
        appleId: this.currentAppleId,
        attempts: this.failedAttempts,
      })
      return { status: 'locked', unlockAt: this.lockUntil }
    }

    const remaining = MAX_2FA_ATTEMPTS - this.failedAttempts
    this.logger.warn('2FA verification failed', {
      appleId: this.currentAppleId,
      remaining,
    })
    return {
      status: 'waiting_2fa',
      remainingAttempts: remaining,
      error: result.error ?? { code: 'INVALID_2FA', message: 'verification code rejected' },
    }
  }

  async logout(): Promise<void> {
    if (this.currentAppleId) {
      this.keychain.deleteToken(this.currentAppleId)
      this.logger.info('logout completed', { appleId: this.currentAppleId })
    }
    this.resetState()
  }

  /**
   * 检查当前会话有效性；若 provider 报告 expiresSoon 则触发续期并更新 keychain。
   * 不足 SESSION_EXPIRE_SOON_THRESHOLD_MS（30 分钟）时由 provider 标记 expiresSoon=true。
   */
  async checkSession(): Promise<SessionCheckResult> {
    const status = await this.provider.getSessionStatus()

    if (!status.valid) {
      this.logger.warn('session no longer valid')
      return { valid: false, refreshed: false, status: 'token_expired' }
    }

    if (status.expiresSoon) {
      this.logger.info('session expiring soon, refreshing')
      const refreshResult = await this.provider.refreshSession()
      if (refreshResult.status === 'authenticated' && this.currentAppleId) {
        await this.persistSession({ accountId: this.currentAppleId, appleId: this.currentAppleId, displayName: '' })
        return { valid: true, refreshed: true, status: 'authenticated' }
      }
      this.logger.warn('session refresh failed', { code: refreshResult.error?.code })
      return { valid: false, refreshed: false, status: 'token_expired' }
    }

    return { valid: true, refreshed: false, status: 'authenticated' }
  }

  /** 当前是否处于锁定期。 */
  isLocked(): boolean {
    return this.lockUntil !== null && this.lockUntil > this.now()
  }

  /**
   * 生成不透明 session blob 并存入 keychain。
   * blob 内容对调用方不可见，仅作为 provider 侧会话恢复的占位凭证。
   */
  private async persistSession(userInfo: UserInfo): Promise<void> {
    // WebProvider 已保存真实加密会话时不可覆盖；其他 Provider 保留不透明占位会话。
    if (!this.keychain.loadToken(userInfo.appleId)) {
      this.keychain.saveToken(userInfo.appleId, this.buildSessionToken(userInfo))
    }
  }

  private buildSessionToken(userInfo: UserInfo): string {
    // 不透明 token：组合 accountId 与时间戳；真实 token 由 provider 在内部维护。
    return `session:${userInfo.accountId}:${this.now()}`
  }

  private resetState(): void {
    this.currentAppleId = null
    this.failedAttempts = 0
    this.lockUntil = null
  }
}
