import { beforeEach, describe, expect, test, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { useSyncStore } from '@/stores/sync-store'
import type { ElectronAPI, SyncPreparation, SyncRunSnapshot } from '@shared/ipc-types'

function preparation(runId = 'run-1'): SyncPreparation {
  return {
    runId,
    mode: 'initial',
    status: 'awaiting_confirmation',
    scannedFiles: 2,
    candidateFiles: 2,
    candidatePhotos: 2,
    candidateVideos: 0,
    estimatedBytes: 200,
    targetFreeBytes: 1_000,
    reserveBytes: 100,
    overwriteExtraBytes: 0,
  }
}

function run(id = 'run-1', status: SyncRunSnapshot['status'] = 'syncing', pauseReason?: SyncRunSnapshot['pauseReason']): SyncRunSnapshot {
  return {
    id,
    accountId: 'account-1',
    mode: 'initial',
    status,
    ...(pauseReason ? { pauseReason } : {}),
    scannedFiles: 2,
    candidateFiles: 2,
    completedFiles: status === 'completed' ? 2 : 1,
    failedFiles: status === 'partial_failed' ? 1 : 0,
    estimatedBytes: 200,
    downloadedBytes: status === 'completed' ? 200 : 100,
    speed: 10,
    eta: 10,
  }
}

function installElectronMock() {
  const listeners = new Map<string, (...args: never[]) => void>()
  const sync = {
    profile: vi.fn(async () => null),
    summary: vi.fn(async () => ({ icloudCurrentItems: 3, backedUpCurrentItems: 1, retainedRemoteDeletedItems: 1, pendingItems: 1, failedItems: 0, lastCheckedAt: null })),
    configureTarget: vi.fn(),
    setFrequency: vi.fn(),
    getFrequency: vi.fn(async () => 'manual' as const),
    prepare: vi.fn(async () => preparation()),
    confirm: vi.fn(async () => run('run-1', 'completed')),
    pause: vi.fn(async () => run('run-1', 'paused', 'user')),
    resume: vi.fn(async () => run()),
    cancel: vi.fn(async () => run('run-1', 'cancelled')),
    retryFailed: vi.fn(async () => run()),
    status: vi.fn(async () => null),
  }
  const electronAPI = { sync } as unknown as ElectronAPI
  Object.assign(window, {
    electronAPI,
    electronEvents: {
      on: vi.fn((channel: string, callback: (...args: never[]) => void) => {
        listeners.set(channel, callback)
        return () => listeners.delete(channel)
      }),
    },
  })
  return { sync, emit: (channel: string, payload: unknown) => listeners.get(channel)?.(payload as never) }
}

describe('sync store', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
  })

  test('prepare stores the confirmation preview without starting a download', async () => {
    const mocks = installElectronMock()
    const store = useSyncStore()

    await store.prepare()

    expect(store.preparation?.runId).toBe('run-1')
    expect(mocks.sync.confirm).not.toHaveBeenCalled()
    expect(store.uiState).toBe('awaiting-confirmation')
  })

  test('loads the profile and backup summary together', async () => {
    const mocks = installElectronMock()
    const store = useSyncStore()

    await store.loadProfile()

    expect(mocks.sync.summary).toHaveBeenCalledTimes(1)
    expect(store.backupSummary).toMatchObject({ icloudCurrentItems: 3, retainedRemoteDeletedItems: 1 })
  })

  test('ignores an older profile and summary request that resolves last', async () => {
    const mocks = installElectronMock()
    const store = useSyncStore()
    let resolveOldProfile!: (value: unknown) => void
    let resolveOldSummary!: (value: unknown) => void
    mocks.sync.profile
      .mockImplementationOnce(() => new Promise(resolve => { resolveOldProfile = resolve }) as never)
      .mockResolvedValueOnce({ accountId: 'account-1', targetDir: '/new', targetVolumeIdentity: 'new', syncFrequency: 'manual', initialSyncCompleted: true, lastSuccessAt: null, createdAt: '', updatedAt: '' } as never)
    mocks.sync.summary
      .mockImplementationOnce(() => new Promise(resolve => { resolveOldSummary = resolve }) as never)
      .mockResolvedValueOnce({ icloudCurrentItems: 9, backedUpCurrentItems: 8, retainedRemoteDeletedItems: 1, pendingItems: 0, failedItems: 0, lastCheckedAt: null })

    const oldRequest = store.loadProfile()
    await store.loadProfile()
    resolveOldProfile(null)
    resolveOldSummary({ icloudCurrentItems: 1, backedUpCurrentItems: 0, retainedRemoteDeletedItems: 0, pendingItems: 1, failedItems: 0, lastCheckedAt: null })
    await oldRequest

    expect(store.profile?.targetDir).toBe('/new')
    expect(store.backupSummary?.icloudCurrentItems).toBe(9)
  })

  test('refreshes summary after preparation without changing the actionable UI state', async () => {
    const mocks = installElectronMock()
    mocks.sync.summary.mockResolvedValue({ icloudCurrentItems: 4, backedUpCurrentItems: 2, retainedRemoteDeletedItems: 1, pendingItems: 2, failedItems: 0, lastCheckedAt: null })
    const store = useSyncStore()

    await store.prepare()
    await vi.waitFor(() => expect(mocks.sync.summary).toHaveBeenCalled())

    expect(store.backupSummary?.pendingItems).toBe(2)
    expect(store.uiState).toBe('awaiting-confirmation')
  })

  test('ignores an older standalone summary refresh that resolves last', async () => {
    const mocks = installElectronMock()
    const store = useSyncStore()
    let resolveOld!: (value: unknown) => void
    mocks.sync.summary
      .mockImplementationOnce(() => new Promise(resolve => { resolveOld = resolve }) as never)
      .mockResolvedValueOnce({ icloudCurrentItems: 9, backedUpCurrentItems: 9, retainedRemoteDeletedItems: 0, pendingItems: 0, failedItems: 0, lastCheckedAt: null })

    const oldRefresh = store.refreshSummary()
    await store.refreshSummary()
    resolveOld({ icloudCurrentItems: 1, backedUpCurrentItems: 0, retainedRemoteDeletedItems: 0, pendingItems: 1, failedItems: 0, lastCheckedAt: null })
    await oldRefresh

    expect(store.backupSummary?.icloudCurrentItems).toBe(9)
  })

  test('progress event replaces the persisted run snapshot and terminal failure remains actionable', async () => {
    const mocks = installElectronMock()
    const store = useSyncStore()
    store.resetAccountContext('account-1')
    store.subscribe()

    mocks.emit('sync:progress', run('run-1', 'paused', 'target_unavailable'))
    expect(store.run?.pauseReason).toBe('target_unavailable')
    expect(store.uiState).toBe('paused')

    mocks.emit('sync:failed', { runId: 'run-1', accountId: 'account-1', code: 'network', message: 'offline', recoverable: true })
    expect(store.run?.status).toBe('partial_failed')
    expect(store.errorCode).toBe('network')
  })

  test('ignores delayed events from the previous account after switching accounts', async () => {
    const mocks = installElectronMock()
    mocks.sync.profile.mockResolvedValue({
      accountId: 'account-2',
      targetDir: '/backup-b',
      targetVolumeIdentity: 'volume-b',
      syncFrequency: 'manual',
      initialSyncCompleted: true,
      lastSuccessAt: null,
      createdAt: '',
      updatedAt: '',
    } as never)
    const store = useSyncStore()
    store.resetAccountContext('account-2')
    store.subscribe()
    await store.loadProfile()
    const summaryRequests = mocks.sync.summary.mock.calls.length

    mocks.emit('sync:preview', { accountId: 'account-1', newPhotos: 4, newVideos: 0, totalSize: 400 })
    mocks.emit('sync:progress', { accountId: 'account-1', phase: 'downloading', progress: 0.5, detail: 'syncing' })
    mocks.emit('sync:complete', { accountId: 'account-1', runId: 'run-a', status: 'completed', newFiles: 4, totalSize: 400, duration: 1, errors: 0 })
    mocks.emit('sync:failed', { runId: 'run-a', accountId: 'account-1', code: 'network', message: 'offline', recoverable: true })
    mocks.emit('photo:catalog-progress', { accountId: 'account-1', catalog: { status: 'complete' } })

    expect(store.uiState).toBe('idle')
    expect(store.profile?.accountId).toBe('account-2')
    expect(store.preview).toBeNull()
    expect(store.progress).toBeNull()
    expect(store.result).toBeNull()
    expect(store.errorCode).toBeUndefined()
    expect(mocks.sync.summary).toHaveBeenCalledTimes(summaryRequests)
  })

  test('ignores a prepare response that resolves after switching accounts', async () => {
    const mocks = installElectronMock()
    let resolveOldPrepare!: (value: SyncPreparation) => void
    mocks.sync.prepare.mockImplementationOnce(() => new Promise(resolve => { resolveOldPrepare = resolve }) as never)
    const store = useSyncStore()
    store.resetAccountContext('account-1')

    const oldPrepare = store.prepare('initial')
    store.resetAccountContext('account-2')
    await store.loadProfile()
    const summaryRequests = mocks.sync.summary.mock.calls.length
    resolveOldPrepare(preparation('run-a'))
    await oldPrepare

    expect(store.uiState).toBe('needs-target')
    expect(store.preparation).toBeNull()
    expect(mocks.sync.summary).toHaveBeenCalledTimes(summaryRequests)
  })
})
