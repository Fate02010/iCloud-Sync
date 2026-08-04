/**
 * auth-handlers：认证相关 IPC 通道（login / verify-2fa / logout）。
 *
 * - login 委派 AccountManager.addAccount，完成认证 + 账号创建一步到位。
 * - verify2FA 委派 AccountManager，复用与登录相同的 AuthModule 并创建本地账号。
 * - logout 委派 AuthModule.logout，清除当前会话 token。
 */

import type { RegisterFn, HandlerDeps } from '../register-handlers'
import { requireNonEmptyString } from '../register-handlers'
import { IPC_CHANNELS } from '@shared/constants'
import type { AuthResult } from '@shared/ipc-types'
import type { AddAccountResult } from '@electron/modules/account/account-types'

export function registerAuthHandlers(deps: HandlerDeps, register: RegisterFn): void {
  register(IPC_CHANNELS.AUTH_RESTORE_SESSION, async () => {
    if (!deps.engine?.restoreSession) {
      return {
        status: 'not_authenticated',
        error: {
          code: 'auth:engine_unavailable',
          message: 'iCloud Sync 服务未能启动，请完全退出后重新打开应用。',
        },
      }
    }
    return await deps.engine.restoreSession()
  })

  register(IPC_CHANNELS.AUTH_LOGIN, async (_event, appleId: unknown, password: unknown) => {
    const id = requireNonEmptyString(appleId, 'appleId', 'auth:invalid_request')
    const pwd = requireNonEmptyString(password, 'password', 'auth:invalid_request')
    const result = await deps.accountManager.addAccount(id, pwd)
    await recoverAuthenticatedAccount(deps, result)
    return mapAddAccountResult(result)
  })

  register(IPC_CHANNELS.AUTH_VERIFY_2FA, async (_event, code: unknown) => {
    const verifiedCode = requireNonEmptyString(code, 'code', 'auth:invalid_request')
    const result = await deps.accountManager.verify2FA(verifiedCode)
    await recoverAuthenticatedAccount(deps, result)
    return mapAddAccountResult(result)
  })

  register(IPC_CHANNELS.AUTH_LOGOUT, async (_event, accountId: unknown) => {
    const id = requireNonEmptyString(accountId, 'accountId', 'auth:invalid_request')
    const current = deps.accountManager.getCurrentAccount()
    await deps.auth.logout()
    if (current?.id === id) await deps.engine?.clearSession?.()
    if (current?.id === id) deps.accountManager.clearCurrentAccount()
  })
}

async function recoverAuthenticatedAccount(
  deps: HandlerDeps,
  result: AddAccountResult,
): Promise<void> {
  if ((result.status === 'created' || result.status === 'exists') && result.account) {
    await deps.downloadEngine.recover(result.account.id)
    await deps.syncManager.recover?.(result.account.id)
  }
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
      return {
        status: 'waiting_2fa',
        remainingAttempts: result.remainingAttempts,
        error: result.error,
      }
    case 'locked':
      return { status: 'locked', unlockAt: result.unlockAt }
    case 'failed':
      return {
        status: 'not_authenticated',
        error: result.error ?? { code: 'auth:invalid_credentials', message: 'authentication failed' },
      }
  }
}
