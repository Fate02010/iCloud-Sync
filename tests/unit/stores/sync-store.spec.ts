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

  test('progress event replaces the persisted run snapshot and terminal failure remains actionable', async () => {
    const mocks = installElectronMock()
    const store = useSyncStore()
    store.subscribe()

    mocks.emit('sync:progress', run('run-1', 'paused', 'target_unavailable'))
    expect(store.run?.pauseReason).toBe('target_unavailable')
    expect(store.uiState).toBe('paused')

    mocks.emit('sync:failed', { runId: 'run-1', accountId: 'account-1', code: 'network', message: 'offline', recoverable: true })
    expect(store.run?.status).toBe('partial_failed')
    expect(store.errorCode).toBe('network')
  })
})
