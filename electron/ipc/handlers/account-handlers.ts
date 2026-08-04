/**
 * account-handlers：账号管理 IPC 通道（list / switch / remove）。
 *
 * - list 返回非 removed 状态的账号列表。
 * - switch 切换活跃账号后推送 account:switched 事件。
 * - remove 移除账号；不推送事件（renderer 通过 list 刷新）。
 */

import type { RegisterFn, HandlerDeps } from '../register-handlers'
import { requireNonEmptyString } from '../register-handlers'
import { IPC_CHANNELS } from '@shared/constants'

export function registerAccountHandlers(deps: HandlerDeps, register: RegisterFn): void {
  register(IPC_CHANNELS.ACCOUNT_LIST, () => {
    return deps.accountManager.listAccounts()
  })

  register(IPC_CHANNELS.ACCOUNT_SWITCH, async (_event, accountId: unknown) => {
    const id = requireNonEmptyString(accountId, 'accountId', 'account:invalid_request')
    const result = await deps.accountManager.switchAccount(id)
    if (result.status === 'switched' && result.account) {
      await deps.downloadEngine.recover(result.account.id)
    }
    if (result.account) {
      deps.sendEvent(IPC_CHANNELS.ACCOUNT_SWITCHED, result.account)
    }
    return result
  })

  register(IPC_CHANNELS.ACCOUNT_REMOVE, async (_event, accountId: unknown) => {
    const id = requireNonEmptyString(accountId, 'accountId', 'account:invalid_request')
    const current = deps.accountManager.getCurrentAccount()
    await deps.accountManager.removeAccount(id)
    if (current?.id === id) await deps.engine?.clearSession?.()
  })
}
