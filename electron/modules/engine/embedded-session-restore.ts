import type { AddAccountResult } from '@electron/modules/account/account-types'
import type { EmbeddedAuthorizationFailure, EmbeddedEngineClient } from './engine-types'
import type { AuthResult, UserInfo } from '@shared/ipc-types'

type RestoreClient = Pick<EmbeddedEngineClient, 'authorizationStatus' | 'logout'>

export interface EmbeddedSessionRestoreDeps {
  client: RestoreClient
  addAuthorizedAccount(userInfo: UserInfo): AddAccountResult
  recover(accountId: string): Promise<void>
  clearArchive(): Promise<void>
  warn(errorCode: string): void
}

/** Validate a restored opaque engine session before exposing an account to the renderer. */
export async function restoreEmbeddedSession(deps: EmbeddedSessionRestoreDeps): Promise<AuthResult> {
  try {
    const status = await deps.client.authorizationStatus()
    if (!status.authenticated || !status.appleId || !status.displayName) {
      if (!status.lastFailure || !isTransientAuthorizationFailure(status.lastFailure)) {
        await deps.client.logout().catch(() => undefined)
        await deps.clearArchive()
      }
      return notAuthenticated(status.lastFailure)
    }

    const result = deps.addAuthorizedAccount({
      accountId: status.appleId,
      appleId: status.appleId,
      displayName: status.displayName,
    })
    if (!result.account) return { status: 'not_authenticated', error: result.error }
    await deps.recover(result.account.id)
    return {
      status: 'authenticated',
      userInfo: {
        accountId: result.account.id,
        appleId: result.account.appleId,
        displayName: result.account.displayName,
      },
    }
  } catch (error) {
    deps.warn(error instanceof Error ? error.name : 'unknown')
    return {
      status: 'not_authenticated',
      error: { code: 'auth:session_restore_unavailable', message: 'Unable to validate the saved session' },
    }
  }
}

function notAuthenticated(failure?: EmbeddedAuthorizationFailure): AuthResult {
  if (!failure) return { status: 'not_authenticated' }
  return {
    status: 'not_authenticated',
    error: { code: `auth:${failure}`, message: 'Saved session is not currently usable' },
  }
}

function isTransientAuthorizationFailure(failure: EmbeddedAuthorizationFailure): boolean {
  return failure === 'network_unavailable' || failure === 'service_unavailable'
}
