import { defineStore } from 'pinia'
import { ref } from 'vue'
import type { AuthResult, AuthStatus, UserInfo } from '@shared/ipc-types'

/**
 * authStore：渲染进程侧的认证状态机镜像。
 *
 * - 所有 IPC 调用通过 window.electronAPI.auth.* 发起。
 * - 密码仅作为 login 参数透传，绝不写入 ref 或返回值。
 * - 状态字段对齐 docs/详细功能设计文档.md §1.2 与 shared/ipc-types.AuthStatus。
 */
export const useAuthStore = defineStore('auth', () => {
  const status = ref<AuthStatus>('not_authenticated')
  const userInfo = ref<UserInfo | null>(null)
  const remainingAttempts = ref<number | undefined>(undefined)
  const unlockAt = ref<number | undefined>(undefined)
  const error = ref<{ code: string; message: string } | undefined>(undefined)

  /** 将主进程返回的 AuthResult 同步到本地状态。 */
  function applyResult(result: AuthResult): void {
    status.value = result.status
    userInfo.value = result.userInfo ?? null
    remainingAttempts.value = result.remainingAttempts
    unlockAt.value = result.unlockAt
    error.value = result.error
  }

  async function login(appleId: string, password: string): Promise<void> {
    status.value = 'authenticating'
    error.value = undefined
    remainingAttempts.value = undefined
    unlockAt.value = undefined
    try {
      const result = await window.electronAPI.auth.login(appleId, password)
      applyResult(result)
    } catch (e) {
      status.value = 'not_authenticated'
      error.value = { code: 'auth:unknown', message: (e as Error).message }
    }
  }

  async function verify2FA(code: string): Promise<void> {
    error.value = undefined
    try {
      const result = await window.electronAPI.auth.verify2FA(code)
      applyResult(result)
    } catch (e) {
      // 验证异常时维持 waiting_2fa 让用户可重试
      status.value = 'waiting_2fa'
      error.value = { code: 'auth:unknown', message: (e as Error).message }
    }
  }

  /** Restore an opaque persisted session; credentials never enter the renderer. */
  async function restoreSession(): Promise<void> {
    status.value = 'authenticating'
    error.value = undefined
    try {
      applyResult(await window.electronAPI.auth.restoreSession())
    } catch {
      status.value = 'not_authenticated'
      error.value = { code: 'auth:session_restore_unavailable', message: 'Unable to validate the saved session' }
    }
  }

  async function beginBrowserAuthorization(): Promise<void> {
    if (!window.electronAPI.engine) throw new Error('embedded engine is unavailable')
    status.value = 'authenticating'
    error.value = undefined
    try {
      await window.electronAPI.engine.authorize()
    } catch (e) {
      status.value = 'not_authenticated'
      error.value = { code: 'auth:browser_launch_failed', message: (e as Error).message }
      throw e
    }
  }

  async function completeBrowserAuthorization(): Promise<void> {
    if (!window.electronAPI.engine) throw new Error('embedded engine is unavailable')
    applyResult(await window.electronAPI.engine.completeAuthorization())
  }

  /** 轮询本机授权页，仅在已完成时改变应用登录状态。 */
  async function checkBrowserAuthorization(): Promise<boolean> {
    if (!window.electronAPI.engine) throw new Error('embedded engine is unavailable')
    const result = await window.electronAPI.engine.completeAuthorization()
    if (result.status !== 'authenticated') {
      if (result.error?.code !== 'auth:pending_browser') applyResult(result)
      return false
    }
    applyResult(result)
    return true
  }

  async function logout(accountId: string): Promise<void> {
    await window.electronAPI.auth.logout(accountId)
    reset()
  }

  function reset(): void {
    status.value = 'not_authenticated'
    userInfo.value = null
    remainingAttempts.value = undefined
    unlockAt.value = undefined
    error.value = undefined
  }

  return { status, userInfo, remainingAttempts, unlockAt, error, login, verify2FA, restoreSession, beginBrowserAuthorization, completeBrowserAuthorization, checkBrowserAuthorization, logout, reset }
})
