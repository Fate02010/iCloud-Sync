import { describe, expect, test, vi } from 'vitest'
import { restoreEmbeddedSession } from '@electron/modules/engine/embedded-session-restore'
import type { AddAccountResult } from '@electron/modules/account/account-types'

const account = {
  id: 'account-1', appleId: 'user@icloud.com', displayName: 'User', status: 'online' as const, isActive: true,
}

function authenticatedAccount(): AddAccountResult {
  return { status: 'exists', account }
}

function makeDeps(authenticated: boolean, lastFailure?: 'network_unavailable') {
  return {
    client: {
      authorizationStatus: vi.fn(async () => authenticated
        ? { authenticated: true as const, appleId: 'user@icloud.com', displayName: 'User' }
        : { authenticated: false as const, ...(lastFailure ? { lastFailure } : {}) }),
      logout: vi.fn(async () => undefined),
    },
    addAuthorizedAccount: vi.fn(() => authenticatedAccount()),
    recover: vi.fn(async () => undefined),
    clearArchive: vi.fn(async () => undefined),
    warn: vi.fn(),
  }
}

describe('restoreEmbeddedSession', () => {
  test('activates the persisted account after Apple validates its restored session', async () => {
    const deps = makeDeps(true)

    await expect(restoreEmbeddedSession(deps)).resolves.toEqual({
      status: 'authenticated',
      userInfo: { accountId: 'account-1', appleId: 'user@icloud.com', displayName: 'User' },
    })

    expect(deps.addAuthorizedAccount).toHaveBeenCalledWith({
      accountId: 'user@icloud.com', appleId: 'user@icloud.com', displayName: 'User',
    })
    expect(deps.recover).toHaveBeenCalledWith('account-1')
    expect(deps.clearArchive).not.toHaveBeenCalled()
  })

  test('clears a definitely invalid saved session', async () => {
    const deps = makeDeps(false)

    await expect(restoreEmbeddedSession(deps)).resolves.toEqual({ status: 'not_authenticated' })

    expect(deps.client.logout).toHaveBeenCalledOnce()
    expect(deps.clearArchive).toHaveBeenCalledOnce()
  })

  test('preserves the saved session while Apple is temporarily unreachable', async () => {
    const deps = makeDeps(false, 'network_unavailable')

    await expect(restoreEmbeddedSession(deps)).resolves.toMatchObject({
      status: 'not_authenticated',
      error: { code: 'auth:network_unavailable' },
    })

    expect(deps.client.logout).not.toHaveBeenCalled()
    expect(deps.clearArchive).not.toHaveBeenCalled()
  })
})
