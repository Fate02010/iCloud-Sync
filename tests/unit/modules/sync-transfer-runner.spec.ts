import { describe, expect, test, vi } from 'vitest'
import { Readable } from 'node:stream'
import { SyncTransferRunner } from '@electron/modules/sync/sync-transfer-runner'
import type { SyncItemRow } from '@electron/database/repositories/sync-item-repo'
import type { SyncRetryClaim, SyncRunRow } from '@electron/database/repositories/sync-run-repo'

const ACCOUNT_ID = 'account-a'
const RUN_ID = 'run-a'

function run(overrides: Partial<SyncRunRow> = {}): SyncRunRow {
  return {
    id: RUN_ID,
    accountId: ACCOUNT_ID,
    mode: 'initial',
    status: 'syncing',
    pauseReason: null,
    userPaused: false,
    targetDir: '/target',
    targetVolumeIdentity: 'volume-a',
    scannedFiles: 1,
    candidateFiles: 1,
    candidatePhotos: 1,
    candidateVideos: 0,
    estimatedBytes: 4,
    downloadedBytes: 0,
    completedFiles: 0,
    failedFiles: 0,
    startedAt: '2026-08-04T00:00:00.000Z',
    finishedAt: null,
    errorCode: null,
    errorSummary: null,
    ...overrides,
  }
}

function item(remoteId = 'remote-pending'): SyncItemRow {
  return {
    accountId: ACCOUNT_ID,
    remoteId,
    filename: 'photo.jpg',
    fileType: 'photo',
    fileSize: 4,
    takenAt: '2026-08-04T00:00:00.000Z',
    relativePath: 'a@icloud.com/2026/08/photo.jpg',
    state: 'pending',
    candidateRunId: RUN_ID,
    completedAt: null,
    lastErrorCode: null,
    retryCount: 0,
  }
}

function createRunner(options: { download?: (photoId: string) => Promise<NodeJS.ReadableStream>; currentRun?: SyncRunRow; useCatalogCandidates?: boolean } = {}) {
  const currentRun = options.currentRun ?? run()
  const pending = item()
  const runRepo = {
    get: vi.fn(() => currentRun),
    claimFailedRetry: vi.fn((_accountId: string, _runId: string): SyncRetryClaim => ({ status: 'claimed', run: { ...currentRun, status: 'syncing', failedFiles: 0 } })),
    updateStatus: vi.fn(),
    updateCounters: vi.fn(),
    listRecoverable: vi.fn(() => []),
  }
  const itemRepo = {
    listPendingByRemoteIds: vi.fn(() => [pending]),
    ...(options.useCatalogCandidates ? { listForRun: vi.fn(() => [pending]) } : {}),
    markCompleted: vi.fn(),
    completeTransfer: vi.fn(),
    markFailed: vi.fn(),
    resetFailed: vi.fn(),
  }
  const download = options.download ?? (vi.fn(async () => Readable.from(Buffer.from('data'))) as unknown as (photoId: string) => Promise<NodeJS.ReadableStream>)
  const provider = {
    getCursorPage: vi.fn(async () => ({ items: [{ id: pending.remoteId, remoteId: pending.remoteId, filename: pending.filename, fileType: 'photo' as const, mimeType: 'image/jpeg', fileSize: pending.fileSize, width: 0, height: 0, takenAt: pending.takenAt ?? '', downloaded: false }], nextCursor: undefined })),
    downloadOriginal: download,
    getSessionStatus: vi.fn(async () => ({ valid: true, expiresSoon: false })),
  }
  const fileWriter = {
    write: vi.fn(async (_stream: NodeJS.ReadableStream, _targetPath: string, _options: unknown) => ({ path: _targetPath, skipped: false, bytesWritten: 4, hash: 'hash' })),
  }
  const profileRepo = { markInitialSyncCompleted: vi.fn() }
  const systemService = {
    assertWritable: vi.fn(),
    getVolumeIdentity: vi.fn(async () => 'volume-a'),
    getDiskSpace: vi.fn(async () => ({ total: 100 * 1024 ** 3, used: 0, free: 100 * 1024 ** 3 })),
  }
  const runner = new SyncTransferRunner({
    profileRepo,
    runRepo,
    itemRepo,
    provider,
    fileWriter,
    systemService,
    sleep: vi.fn(async () => undefined),
    resolveRun: () => currentRun,
  })
  return { runner, runRepo, itemRepo, provider, fileWriter, profileRepo, systemService }
}

describe('SyncTransferRunner', () => {
  test('repairs the stable sync-owned path in place and records it by remote identity', async () => {
    const mocks = createRunner({ currentRun: run({ mode: 'incremental' }) })

    const result = await mocks.runner.run(RUN_ID)

    expect(mocks.provider.getCursorPage).toHaveBeenCalledWith(ACCOUNT_ID, undefined, 100)
    expect(mocks.provider.downloadOriginal).toHaveBeenCalledWith('remote-pending')
    expect(mocks.fileWriter.write).toHaveBeenCalledWith(expect.anything(), '/target/a@icloud.com/2026/08/photo.jpg', expect.objectContaining({
      stagingDirectory: '/target/.icloud-sync-staging/run-a',
      overwrite: true,
    }))
    expect(mocks.itemRepo.completeTransfer).toHaveBeenCalledWith(
      ACCOUNT_ID,
      'remote-pending',
      '/target/a@icloud.com/2026/08/photo.jpg',
      expect.any(String),
    )
    expect(result).toMatchObject({ status: 'completed', completedFiles: 1, downloadedBytes: 4 })
  })

  test('retries a temporary item failure three times then marks only that item failed', async () => {
    const download = vi.fn(async () => { throw Object.assign(new Error('offline'), { code: 'engine_network_unavailable' }) })
    const mocks = createRunner({ download })

    const result = await mocks.runner.run(RUN_ID)

    expect(download).toHaveBeenCalledTimes(4)
    expect(mocks.itemRepo.markFailed).toHaveBeenCalledWith(ACCOUNT_ID, 'remote-pending', 'engine_network_unavailable', 3)
    expect(result?.status).toBe('partial_failed')
  })

  test('does not advance completion counters when atomic database completion fails', async () => {
    const mocks = createRunner()
    mocks.itemRepo.completeTransfer.mockImplementation(() => { throw new Error('database unavailable') })

    const result = await mocks.runner.run(RUN_ID)

    expect(result).toMatchObject({
      status: 'partial_failed',
      completedFiles: 0,
      failedFiles: 1,
      downloadedBytes: 0,
    })
    expect(mocks.itemRepo.markFailed).toHaveBeenCalledWith(ACCOUNT_ID, 'remote-pending', 'persistence_failed', 0)
  })

  test('transfers persisted candidates without re-enumerating provider pages', async () => {
    const mocks = createRunner({ useCatalogCandidates: true })

    const result = await mocks.runner.run(RUN_ID)

    expect(mocks.provider.getCursorPage).not.toHaveBeenCalled()
    expect(mocks.itemRepo.listForRun).toHaveBeenCalledWith(ACCOUNT_ID, RUN_ID)
    expect(result).toMatchObject({ status: 'completed', completedFiles: 1 })
  })

  test('does not auto-resume a user pause or an unavailable target', async () => {
    const userPaused = createRunner({ currentRun: run({ status: 'paused', userPaused: true, pauseReason: 'user' }) })
    await expect(userPaused.runner.recover(ACCOUNT_ID)).resolves.toEqual([])

    const targetMissing = createRunner({ currentRun: run({ status: 'paused', pauseReason: 'target_unavailable' }) })
    targetMissing.runRepo.listRecoverable.mockReturnValue([targetMissing.runRepo.get() as never])
    await expect(targetMissing.runner.recover(ACCOUNT_ID)).resolves.toEqual([])
    expect(targetMissing.provider.getSessionStatus).not.toHaveBeenCalled()
  })

  test('rejects retry before mutating a failed run when another run is active', async () => {
    const mocks = createRunner({ currentRun: run({ status: 'partial_failed', failedFiles: 1 }) })
    mocks.runRepo.claimFailedRetry.mockReturnValue({ status: 'active' })

    await expect(mocks.runner.retryFailed(ACCOUNT_ID, RUN_ID)).rejects.toMatchObject({ code: 'sync:run_active' })

    expect(mocks.itemRepo.resetFailed).not.toHaveBeenCalled()
    expect(mocks.runRepo.updateCounters).not.toHaveBeenCalled()
    expect(mocks.runRepo.updateStatus).not.toHaveBeenCalled()
  })
})
