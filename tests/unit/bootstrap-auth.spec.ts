import { beforeEach, describe, expect, test, vi } from 'vitest'
import { restoreApplicationSession } from '@/bootstrap-auth'
import { isAuthenticated } from '@/router'
import type { AuthStatus } from '@shared/ipc-types'

function authStore(status: AuthStatus) {
  return { status, restoreSession: vi.fn(async () => undefined) }
}

describe('restoreApplicationSession', () => {
  beforeEach(() => {
    isAuthenticated.value = false
  })

  test('activates routing and loads the account for a restored session', async () => {
    const auth = authStore('authenticated')
    const account = { load: vi.fn(async () => undefined) }

    await expect(restoreApplicationSession(auth, account)).resolves.toBe(true)

    expect(auth.restoreSession).toHaveBeenCalledOnce()
    expect(account.load).toHaveBeenCalledOnce()
    expect(isAuthenticated.value).toBe(true)
  })

  test('keeps protected routes unavailable when no saved session is valid', async () => {
    const auth = authStore('not_authenticated')
    const account = { load: vi.fn(async () => undefined) }

    await expect(restoreApplicationSession(auth, account)).resolves.toBe(false)

    expect(account.load).not.toHaveBeenCalled()
    expect(isAuthenticated.value).toBe(false)
  })
})
