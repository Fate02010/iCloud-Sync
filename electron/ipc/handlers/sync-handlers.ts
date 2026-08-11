/**
 * Full-library sync IPC handlers.
 *
 * The renderer never supplies an account id. Every operation is scoped to the
 * account currently owned by AccountManager, which keeps run controls from
 * crossing account boundaries.
 */

import { IPC_CHANNELS } from '@shared/constants'
import type { SyncFrequency, SyncMode } from '@shared/ipc-types'
import type { HandlerDeps, RegisterFn } from '../register-handlers'
import { HandlerError, requireCurrentAccount, requireNonEmptyString } from '../register-handlers'

const MODES: readonly SyncMode[] = ['initial', 'incremental', 'overwrite']
const FREQUENCIES: readonly SyncFrequency[] = ['manual', 'daily', 'weekly']

export function registerSyncHandlers(deps: HandlerDeps, register: RegisterFn): void {
  register(IPC_CHANNELS.SYNC_START, async () => {
    const account = requireCurrentAccount(deps)
    if (!deps.syncManager.start) throw unavailable('legacy sync start')
    await deps.syncManager.start(account.id)
  })

  register(IPC_CHANNELS.SYNC_CONFIRM, async (_event, runId?: unknown) => {
    const account = requireCurrentAccount(deps)
    if (runId === undefined) {
      if (!deps.syncManager.confirm) throw unavailable('legacy sync confirm')
      return await deps.syncManager.confirm(account.id)
    }
    const validatedRunId = requireNonEmptyString(runId, 'runId', 'sync:invalid_run_id')
    if (!deps.syncManager.confirmRun) throw unavailable('full sync confirm')
    await assertOwnedRun(deps, account.id, validatedRunId)
    return await deps.syncManager.confirmRun(account.id, validatedRunId)
  })

  register(IPC_CHANNELS.SYNC_PROFILE, async () => {
    const account = requireCurrentAccount(deps)
    if (!deps.syncManager.profile) throw unavailable('sync profile')
    return await deps.syncManager.profile(account.id)
  })

  register(IPC_CHANNELS.SYNC_SUMMARY, async () => {
    const account = requireCurrentAccount(deps)
    if (!deps.syncManager.summary) throw unavailable('backup summary')
    return await deps.syncManager.summary(account.id)
  })

  register(IPC_CHANNELS.SYNC_CONFIGURE_TARGET, async (_event, targetDir: unknown) => {
    const account = requireCurrentAccount(deps)
    if (!deps.syncManager.configureTarget) throw unavailable('sync target configuration')
    const validatedTarget = requireNonEmptyString(targetDir, 'targetDir', 'sync:invalid_target')
    return await deps.syncManager.configureTarget(account.id, validatedTarget)
  })

  register(IPC_CHANNELS.SYNC_SET_FREQUENCY, async (_event, frequency: unknown) => {
    const account = requireCurrentAccount(deps)
    if (!deps.syncManager.setFrequency) throw unavailable('sync frequency')
    const validatedFrequency = requireFrequency(frequency)
    return await deps.syncManager.setFrequency(account.id, validatedFrequency)
  })

  register(IPC_CHANNELS.SYNC_GET_FREQUENCY, async () => {
    const account = requireCurrentAccount(deps)
    if (!deps.syncManager.getFrequency) throw unavailable('sync frequency')
    return await deps.syncManager.getFrequency(account.id)
  })

  register(IPC_CHANNELS.SYNC_PREPARE, async (_event, mode?: unknown) => {
    const account = requireCurrentAccount(deps)
    if (!deps.syncManager.prepare) throw unavailable('full sync preparation')
    const validatedMode = mode === undefined ? undefined : requireMode(mode)
    return await deps.syncManager.prepare(account.id, validatedMode)
  })

  register(IPC_CHANNELS.SYNC_PAUSE, controlHandler(deps, 'pause'))
  register(IPC_CHANNELS.SYNC_RESUME, controlHandler(deps, 'resume'))
  register(IPC_CHANNELS.SYNC_CANCEL, controlHandler(deps, 'cancel'))
  register(IPC_CHANNELS.SYNC_RETRY_FAILED, controlHandler(deps, 'retryFailed'))

  register(IPC_CHANNELS.SYNC_STATUS, async (_event, runId: unknown) => {
    const account = requireCurrentAccount(deps)
    if (!deps.syncManager.status) throw unavailable('sync status')
    const validatedRunId = requireNonEmptyString(runId, 'runId', 'sync:invalid_run_id')
    const snapshot = await deps.syncManager.status(account.id, validatedRunId)
    if (!snapshot || snapshot.accountId !== account.id) return null
    return snapshot
  })
}

function controlHandler(
  deps: HandlerDeps,
  operation: 'pause' | 'resume' | 'cancel' | 'retryFailed',
) {
  return async (_event: unknown, runId: unknown) => {
    const account = requireCurrentAccount(deps)
    const manager = deps.syncManager[operation]
    if (!manager) throw unavailable(`sync ${operation}`)
    const validatedRunId = requireNonEmptyString(runId, 'runId', 'sync:invalid_run_id')
    await assertOwnedRun(deps, account.id, validatedRunId)
    const snapshot = await manager(account.id, validatedRunId)
    return snapshot ?? await deps.syncManager.status?.(account.id, validatedRunId) ?? null
  }
}

async function assertOwnedRun(deps: HandlerDeps, accountId: string, runId: string): Promise<void> {
  if (!deps.syncManager.status) return
  const snapshot = await deps.syncManager.status(accountId, runId)
  if (!snapshot || snapshot.accountId !== accountId) {
    throw new HandlerError('sync:not_found', 'sync run was not found')
  }
}

function requireMode(value: unknown): SyncMode {
  if (typeof value !== 'string' || !(MODES as readonly string[]).includes(value)) {
    throw new HandlerError('sync:invalid_mode', 'mode must be initial, incremental, or overwrite')
  }
  return value as SyncMode
}

function requireFrequency(value: unknown): SyncFrequency {
  if (typeof value !== 'string' || !(FREQUENCIES as readonly string[]).includes(value)) {
    throw new HandlerError('sync:invalid_frequency', 'frequency must be manual, daily, or weekly')
  }
  return value as SyncFrequency
}

function unavailable(operation: string): HandlerError {
  return new HandlerError('sync:unavailable', `${operation} is unavailable`)
}
