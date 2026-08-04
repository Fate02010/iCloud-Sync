import { isAuthenticated } from '@/router'
import type { AuthStatus } from '@shared/ipc-types'

interface RestorableAuthStore {
  status: AuthStatus
  restoreSession(): Promise<void>
}

interface LoadableAccountStore {
  load(): Promise<void>
}

/** Restore authentication before the router evaluates protected routes. */
export async function restoreApplicationSession(
  authStore: RestorableAuthStore,
  accountStore: LoadableAccountStore,
): Promise<boolean> {
  await authStore.restoreSession()
  const authenticated = authStore.status === 'authenticated'
  isAuthenticated.value = authenticated
  if (authenticated) await accountStore.load()
  return authenticated
}
