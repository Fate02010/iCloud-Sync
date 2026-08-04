import { describe, test, expect, beforeEach, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { useAuthStore } from '@/stores/auth-store'
import type { AuthResult, ElectronAPI, UserInfo } from '@shared/ipc-types'

/**
 * 构造一个仅填充测试所需方法的 ElectronAPI mock。
 * 其余方法以 vi.fn 占位，避免任何真实 IPC 调用。
 */
function mockElectronAPI(): ElectronAPI {
  return {
    auth: {
      login: vi.fn(),
      verify2FA: vi.fn(),
      restoreSession: vi.fn(),
      logout: vi.fn(),
    },
    account: { list: vi.fn(), switch: vi.fn(), remove: vi.fn() },
    photo: { list: vi.fn(), albums: vi.fn(), thumbnail: vi.fn(), detail: vi.fn() },
    download: {
      start: vi.fn(),
      pause: vi.fn(),
      resume: vi.fn(),
      cancel: vi.fn(),
      retryFailed: vi.fn(),
    },
    sync: { start: vi.fn(), confirm: vi.fn() },
    delete: { execute: vi.fn() },
    system: {
      selectDirectory: vi.fn(),
      getDiskSpace: vi.fn(),
      getStorageInfo: vi.fn(),
    },
    settings: { get: vi.fn(), update: vi.fn() },
    history: { list: vi.fn(), detail: vi.fn() },
  } as unknown as ElectronAPI
}

const SAMPLE_USER: UserInfo = {
  accountId: 'acc-1',
  appleId: 'a@icloud.com',
  displayName: 'A',
}

describe('authStore', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    window.electronAPI = mockElectronAPI()
  })

  test('login success sets status to authenticated and stores userInfo', async () => {
    const result: AuthResult = { status: 'authenticated', userInfo: SAMPLE_USER }
    ;(window.electronAPI.auth.login as ReturnType<typeof vi.fn>).mockResolvedValue(result)
    const store = useAuthStore()

    await store.login('a@icloud.com', 'pw')

    expect(store.status).toBe('authenticated')
    expect(store.userInfo).toEqual(SAMPLE_USER)
    expect(store.error).toBeUndefined()
  })

  test('restores a valid persisted session without accepting credentials again', async () => {
    ;(window.electronAPI.auth.restoreSession as ReturnType<typeof vi.fn>).mockResolvedValue({
      status: 'authenticated',
      userInfo: SAMPLE_USER,
    } satisfies AuthResult)
    const store = useAuthStore()

    await store.restoreSession()

    expect(store.status).toBe('authenticated')
    expect(store.userInfo).toEqual(SAMPLE_USER)
    expect(window.electronAPI.auth.login).not.toHaveBeenCalled()
  })

  test('needs_2fa result sets status to waiting_2fa', async () => {
    const result: AuthResult = { status: 'waiting_2fa' }
    ;(window.electronAPI.auth.login as ReturnType<typeof vi.fn>).mockResolvedValue(result)
    const store = useAuthStore()

    await store.login('a@icloud.com', 'pw')

    expect(store.status).toBe('waiting_2fa')
  })

  test('verify2FA success sets status to authenticated', async () => {
    const result: AuthResult = { status: 'authenticated', userInfo: SAMPLE_USER }
    ;(window.electronAPI.auth.verify2FA as ReturnType<typeof vi.fn>).mockResolvedValue(result)
    const store = useAuthStore()

    await store.verify2FA('123456')

    expect(store.status).toBe('authenticated')
    expect(store.userInfo).toEqual(SAMPLE_USER)
  })

  test('login failure stores the error message from main process', async () => {
    const result: AuthResult = {
      status: 'not_authenticated',
      error: { code: 'auth:invalid_credentials', message: 'wrong password' },
    }
    ;(window.electronAPI.auth.login as ReturnType<typeof vi.fn>).mockResolvedValue(result)
    const store = useAuthStore()

    await store.login('a@icloud.com', 'pw')

    expect(store.status).toBe('not_authenticated')
    expect(store.error?.code).toBe('auth:invalid_credentials')
    expect(store.error?.message).toBe('wrong password')
  })

  test('locked result exposes the unlockAt timestamp', async () => {
    const unlockAt = Date.now() + 5 * 60 * 1000
    const result: AuthResult = { status: 'locked', unlockAt }
    ;(window.electronAPI.auth.verify2FA as ReturnType<typeof vi.fn>).mockResolvedValue(result)
    const store = useAuthStore()

    await store.verify2FA('000000')

    expect(store.status).toBe('locked')
    expect(store.unlockAt).toBe(unlockAt)
  })

  test('verify2FA failure keeps waiting_2fa and exposes remainingAttempts', async () => {
    const result: AuthResult = {
      status: 'waiting_2fa',
      remainingAttempts: 2,
      error: { code: 'auth:invalid_2fa', message: 'invalid code' },
    }
    ;(window.electronAPI.auth.verify2FA as ReturnType<typeof vi.fn>).mockResolvedValue(result)
    const store = useAuthStore()

    await store.verify2FA('000000')

    expect(store.status).toBe('waiting_2fa')
    expect(store.remainingAttempts).toBe(2)
    expect(store.error?.message).toBe('invalid code')
  })

  test('preserves a browser-launch failure for the login form to display', async () => {
    const launchFailure = new Error('Could not open the local authorization page')
    window.electronAPI.engine = {
      authorize: vi.fn().mockRejectedValue(launchFailure),
      completeAuthorization: vi.fn(),
    }
    const store = useAuthStore()

    await expect(store.beginBrowserAuthorization()).rejects.toThrow(launchFailure)

    expect(store.status).toBe('not_authenticated')
    expect(store.error).toEqual({ code: 'auth:browser_launch_failed', message: launchFailure.message })
  })

  test('preserves a browser authorization failure for the login form to display', async () => {
    window.electronAPI.engine = {
      authorize: vi.fn(),
      completeAuthorization: vi.fn().mockResolvedValue({
        status: 'not_authenticated',
        error: { code: 'auth:region_mismatch', message: '所选 iCloud 服务区域与此账户不一致。请切换账号地区后重试。' },
      } satisfies AuthResult),
    }

    await expect(useAuthStore().checkBrowserAuthorization()).resolves.toBe(false)
    expect(useAuthStore().status).toBe('not_authenticated')
    expect(useAuthStore().error?.code).toBe('auth:region_mismatch')
  })

  test('logout resets state to not_authenticated', async () => {
    ;(window.electronAPI.auth.login as ReturnType<typeof vi.fn>).mockResolvedValue({
      status: 'authenticated',
      userInfo: SAMPLE_USER,
    } satisfies AuthResult)
    ;(window.electronAPI.auth.logout as ReturnType<typeof vi.fn>).mockResolvedValue(undefined)
    const store = useAuthStore()
    await store.login('a@icloud.com', 'pw')
    expect(store.status).toBe('authenticated')

    await store.logout(SAMPLE_USER.accountId)

    expect(store.status).toBe('not_authenticated')
    expect(store.userInfo).toBeNull()
    expect(store.error).toBeUndefined()
    expect(store.unlockAt).toBeUndefined()
    expect(store.remainingAttempts).toBeUndefined()
  })
})
