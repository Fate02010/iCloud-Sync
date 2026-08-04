import { defineStore } from 'pinia'
import { ref } from 'vue'
import type { AccountInfo, SwitchResult } from '@shared/ipc-types'

/**
 * accountStore：多账号列表与活跃账号上下文。
 *
 * - 切换账号后 currentAccount ref 变更；其他业务 store 通过 watch 响应重载。
 * - 移除账号后本地列表立即同步；若移除的是当前账号则按服务端结果回填。
 * - 不持有任何凭证或 token，所有持久化由主进程负责。
 */
export const useAccountStore = defineStore('account', () => {
  const accounts = ref<AccountInfo[]>([])
  const currentAccount = ref<AccountInfo | null>(null)
  /** 切换是否需要重新认证；UI 据此弹出登录窗口。 */
  const needsReauth = ref(false)

  async function load(): Promise<void> {
    const list = await window.electronAPI.account.list()
    accounts.value = list
    const active = list.find((a) => a.isActive) ?? null
    currentAccount.value = active
    needsReauth.value = active?.status === 'token_expired'
  }

  async function switchAccount(accountId: string): Promise<SwitchResult> {
    const result = await window.electronAPI.account.switch(accountId)
    if (result.account) {
      currentAccount.value = result.account
      accounts.value = accounts.value.map((a) => ({
        ...a,
        isActive: a.id === accountId,
      }))
    }
    needsReauth.value = result.status === 'need_reauth'
    return result
  }

  async function removeAccount(accountId: string): Promise<void> {
    await window.electronAPI.account.remove(accountId)
    accounts.value = accounts.value.filter((a) => a.id !== accountId)
    if (currentAccount.value?.id === accountId) {
      currentAccount.value = accounts.value.find((a) => a.isActive) ?? accounts.value[0] ?? null
    }
  }

  function reset(): void {
    accounts.value = []
    currentAccount.value = null
    needsReauth.value = false
  }

  return { accounts, currentAccount, needsReauth, load, switchAccount, removeAccount, reset }
})
