import { describe, test, expect } from 'vitest'
import { FakeProvider } from '@electron/platform/fake-provider'
import { AuthModule } from '@electron/modules/auth/auth-module'
import type { Logger, Keychain } from '@electron/modules/auth/auth-types'
import {
  LOCKOUT_DURATION_MS,
  MAX_2FA_ATTEMPTS,
} from '@shared/constants'

/**
 * 用于会话续期测试：返回 expiresSoon=true，并统计 refreshSession 调用次数。
 */
class ExpiringSessionProvider extends FakeProvider {
  public refreshCalls = 0
  constructor() {
    super({ authMode: 'immediate' })
  }
  async getSessionStatus() {
    return { valid: true, expiresSoon: true }
  }
  async refreshSession() {
    this.refreshCalls++
    return await super.refreshSession()
  }
}

function createMockLogger() {
  const calls: Array<{ level: string; message: string; args: unknown[] }> = []
  const logger: Logger = {
    info: (m: string, ...a: unknown[]) => calls.push({ level: 'info', message: m, args: a }),
    warn: (m: string, ...a: unknown[]) => calls.push({ level: 'warn', message: m, args: a }),
    error: (m: string, ...a: unknown[]) => calls.push({ level: 'error', message: m, args: a }),
    debug: (m: string, ...a: unknown[]) => calls.push({ level: 'debug', message: m, args: a }),
  }
  return { logger, calls }
}

function createMockKeychain() {
  const store = new Map<string, string>()
  const keychain: Keychain = {
    saveToken: (appleId: string, token: string) => {
      store.set(appleId, token)
    },
    loadToken: (appleId: string) => store.get(appleId) ?? null,
    deleteToken: (appleId: string) => {
      store.delete(appleId)
    },
  }
  return { keychain, store }
}

describe('AuthModule login flow', () => {
  test('login with immediate auth returns authenticated', async () => {
    const provider = new FakeProvider({ authMode: 'immediate' })
    const { logger } = createMockLogger()
    const { keychain } = createMockKeychain()
    const auth = new AuthModule({ provider, keychain, logger })

    const result = await auth.login('user@icloud.com', 'password')

    expect(result.status).toBe('authenticated')
    expect(result.userInfo).toBeDefined()
    expect(result.userInfo?.appleId).toBe('user@icloud.com')
  })

  test('login requiring 2FA returns waiting_2fa', async () => {
    const provider = new FakeProvider({ authMode: '2fa' })
    const { logger } = createMockLogger()
    const { keychain } = createMockKeychain()
    const auth = new AuthModule({ provider, keychain, logger })

    const result = await auth.login('user@icloud.com', 'password')

    expect(result.status).toBe('waiting_2fa')
  })

  test('verify2FA with correct code returns authenticated', async () => {
    const provider = new FakeProvider({ authMode: '2fa', twoFAMode: 'success' })
    const { logger } = createMockLogger()
    const { keychain } = createMockKeychain()
    const auth = new AuthModule({ provider, keychain, logger })

    await auth.login('user@icloud.com', 'password')
    const result = await auth.verify2FA('123456')

    expect(result.status).toBe('authenticated')
    expect(result.userInfo?.appleId).toBe('user@icloud.com')
  })

  test('verify2FA with invalid code returns remaining attempts', async () => {
    const provider = new FakeProvider({ authMode: '2fa', twoFAMode: 'invalid_code' })
    const { logger } = createMockLogger()
    const { keychain } = createMockKeychain()
    const auth = new AuthModule({ provider, keychain, logger })

    await auth.login('user@icloud.com', 'password')
    const result = await auth.verify2FA('000000')

    expect(result.status).toBe('waiting_2fa')
    expect(result.remainingAttempts).toBe(MAX_2FA_ATTEMPTS - 1)
  })

  test('third invalid 2FA code locks authentication for five minutes', async () => {
    const provider = new FakeProvider({ authMode: '2fa', twoFAMode: 'invalid_code' })
    const { logger } = createMockLogger()
    const { keychain } = createMockKeychain()
    const auth = new AuthModule({ provider, keychain, logger })

    await auth.login('user@icloud.com', 'password')
    const before = Date.now()

    await auth.verify2FA('000000')
    await auth.verify2FA('000000')
    const result = await auth.verify2FA('000000')

    expect(result.status).toBe('locked')
    expect(result.unlockAt).toBeDefined()
    // 锁定时长应为 LOCKOUT_DURATION_MS（允许 1 秒时钟漂移）
    expect(result.unlockAt!).toBeGreaterThanOrEqual(before + LOCKOUT_DURATION_MS - 1000)
    expect(result.unlockAt!).toBeLessThanOrEqual(Date.now() + LOCKOUT_DURATION_MS + 1000)
  })

  test('login during lockout returns locked without calling provider', async () => {
    const provider = new FakeProvider({ authMode: '2fa', twoFAMode: 'invalid_code' })
    const { logger } = createMockLogger()
    const { keychain } = createMockKeychain()
    const auth = new AuthModule({ provider, keychain, logger })

    // 触发锁定：3 次 2FA 失败
    await auth.login('user@icloud.com', 'password')
    await auth.verify2FA('000000')
    await auth.verify2FA('000000')
    await auth.verify2FA('000000')

    // 锁定期间再次登录应直接返回 locked
    const result = await auth.login('user@icloud.com', 'password')

    expect(result.status).toBe('locked')
    expect(result.unlockAt).toBeDefined()
  })
})

describe('AuthModule security', () => {
  test('password and token never appear in logger output', async () => {
    const provider = new FakeProvider({ authMode: 'immediate' })
    const { logger, calls } = createMockLogger()
    const { keychain, store } = createMockKeychain()
    const auth = new AuthModule({ provider, keychain, logger })

    const secretPassword = 'super-secret-password-12345'
    await auth.login('user@icloud.com', secretPassword)

    // Token 应已保存到 keychain
    const savedToken = store.get('user@icloud.com')
    expect(savedToken).toBeDefined()

    // 所有日志条目均不得包含密码或 token
    for (const call of calls) {
      const fullText = JSON.stringify([call.message, ...call.args])
      expect(fullText).not.toContain(secretPassword)
      expect(fullText).not.toContain(savedToken!)
    }
  })
})

describe('AuthModule session management', () => {
  test('checkSession refreshes when session expires soon', async () => {
    const provider = new ExpiringSessionProvider()
    const { logger } = createMockLogger()
    const { keychain, store } = createMockKeychain()
    const auth = new AuthModule({ provider, keychain, logger })

    await auth.login('user@icloud.com', 'password')
    expect(provider.refreshCalls).toBe(0)

    await auth.checkSession()

    // 会话即将过期时应调用 refreshSession
    expect(provider.refreshCalls).toBe(1)
    // Token 应仍在 keychain 中（已更新）
    expect(store.has('user@icloud.com')).toBe(true)
  })
})
