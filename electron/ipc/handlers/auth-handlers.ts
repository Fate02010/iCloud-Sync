/**
 * auth-handlers：认证相关 IPC 通道（login / verify-2fa / logout）。
 *
 * - login 委派 AccountManager.addAccount，完成认证 + 账号创建一步到位。
 * - verify2FA 委派 AuthModule.verify2FA；AuthModule 由 main.ts 创建并持有。
 * - logout 委派 AuthModule.logout，清除当前会话 token。
 */

import type { RegisterFn, HandlerDeps } from '../register-handlers'
import { requireNonEmptyString } from '../register-handlers'
import { IPC_CHANNELS } from '@shared/constants'
import type { AuthResult } from '@shared/ipc-types'
import type { AddAccountResult } from '@electron/modules/account/account-types'

export function registerAuthHandlers(deps: HandlerDeps, register: RegisterFn): void {
  register(IPC_CHANNELS.AUTH_LOGIN, async (_event, appleId: unknown, password: unknown) => {
    const id = requireNonEmptyString(appleId, 'appleId', 'auth:invalid_request')
    const pwd = requireNonEmptyString(password, 'password', 'auth:invalid_request')
    const result = await deps.accountManager.addAccount(id, pwd)
    return mapAddAccountResult(result)
  })

  register(IPC_CHANNELS.AUTH_VERIFY_2FA, async (_event, code: unknown) => {
    const verifiedCode = requireNonEmptyString(code, 'code', 'auth:invalid_request')
    return await deps.auth.verify2FA(verifiedCode)
  })

  register(IPC_CHANNELS.AUTH_LOGOUT, async (_event, accountId: unknown) => {
    requireNonEmptyString(accountId, 'accountId', 'auth:invalid_request')
    await deps.auth.logout()
  })
}

function mapAddAccountResult(result: AddAccountResult): AuthResult {
  switch (result.status) {
    case 'created':
    case 'exists':
      return {
        status: 'authenticated',
        userInfo: result.account
          ? {
              accountId: result.account.id,
              appleId: result.account.appleId,
              displayName: result.account.displayName,
              avatarUrl: result.account.avatarUrl,
            }
          : undefined,
      }
    case 'needs_2fa':
      return { status: 'waiting_2fa' }
    case 'failed':
      return {
        status: 'not_authenticated',
        error: result.error ?? { code: 'auth:invalid_credentials', message: 'authentication failed' },
      }
  }
}
