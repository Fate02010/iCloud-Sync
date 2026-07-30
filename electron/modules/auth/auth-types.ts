/**
 * 认证模块的类型契约。
 *
 * - `Logger` / `Keychain` 为可注入接口，便于测试替换。
 * - 状态机相关类型对齐 shared/ipc-types 的 AuthStatus / AuthResult。
 * - 模块内部不持有密码字段类型——密码仅以函数参数形式流过，永不落盘。
 */

import type { AuthResult, AuthStatus } from '@shared/ipc-types'
import type { ICloudProvider } from '@electron/platform/icloud-provider'
import type { Keychain } from '@electron/utils/keychain'

export type { Keychain } from '@electron/utils/keychain'

/** 日志接口：实现方必须保证不记录 token / cookie / 密码 / 完整 Apple API header。 */
export interface Logger {
  info(message: string, ...args: unknown[]): void
  warn(message: string, ...args: unknown[]): void
  error(message: string, ...args: unknown[]): void
  debug(message: string, ...args: unknown[]): void
}

/** 会话检查结果。 */
export interface SessionCheckResult {
  valid: boolean
  /** 是否已执行续期。 */
  refreshed: boolean
  /** 续期失败或会话失效时的状态。 */
  status: AuthStatus
}

/** AuthModule 构造参数。 */
export interface AuthModuleOptions {
  provider: ICloudProvider
  keychain: Keychain
  logger: Logger
  /** 可注入的当前时间函数，默认 Date.now；测试可控制锁定判定。 */
  now?: () => number
}

export type { AuthResult, AuthStatus }
