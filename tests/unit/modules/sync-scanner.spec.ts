import { describe, expect, test, vi } from 'vitest'
import { SyncScanner } from '@electron/modules/sync/sync-scanner'
import type { SyncItemRow } from '@electron/database/repositories/sync-item-repo'
import type { SyncRunRow } from '@electron/database/repositories/sync-run-repo'

const ACCOUNT_ID = 'account-a'

function media(remoteId: string, fileType: 'photo' | 'video' = 'photo', fileSize = 100) {
  return {
    id: remoteId,
    remoteId,
    filename: `${remoteId}.jpg`,
    fileType,
    fileSize,
    takenAt: '2026-08-01T00:00:00Z',
    mimeType: fileType === 'video' ? 'video/quicktime' : 'image/jpeg',
    width: 0,
    height: 0,
    downloaded: false,
  }
}

function item(remoteId: string, state: SyncItemRow['state'], relativePath = `${remoteId}.jpg`, fileSize = 100): SyncItemRow {
  return {
    accountId: ACCOUNT_ID,
    remoteId,
    filename: `${remoteId}.jpg`,
    fileType: 'photo',
    fileSize,
    takenAt: '2026-08-01T00:00:00Z',
    relativePath,
    state,
    candidateRunId: null,
    completedAt: state === 'completed' ? '2026-08-01T00:00:00Z' : null,
    lastErrorCode: state === 'failed' ? 'engine_network_unavailable' : null,
    retryCount: state === 'failed' ? 3 : 0,
  }
}

function createScanner(options: {
  pages: Array<{ items: ReturnType<typeof media>[]; nextCursor?: string }>
  existing?: SyncItemRow[]
  fileSizes?: Record<string, number | undefined>
  catalogCoordinator?: { startFullScan: (accountId: string, consumer?: (items: ReturnType<typeof media>[]) => void | Promise<void>) => Promise<{ status: string }> }
}) {
  const existing = new Map((options.existing ?? []).map(row => [row.remoteId, row]))
  const runRows = new Map<string, SyncRunRow>()
  const profileRepo = {
    get: vi.fn(() => ({
      accountId: ACCOUNT_ID,
      targetDir: '/target',
      targetVolumeIdentity: 'volume-a',
      syncFrequency: 'manual' as const,
      initialSyncCompleted: false,
      lastSuccessAt: null,
      createdAt: '',
      updatedAt: '',
    })),
  }
  const runRepo = {
    create: vi.fn((input: Omit<SyncRunRow, 'startedAt' | 'finishedAt' | 'pauseReason' | 'userPaused' | 'scannedFiles' | 'candidateFiles' | 'candidatePhotos' | 'candidateVideos' | 'estimatedBytes' | 'downloadedBytes' | 'completedFiles' | 'failedFiles' | 'errorCode' | 'errorSummary'>) => {
      runRows.set(input.id, { ...input, status: input.status ?? 'scanning', pauseReason: null, userPaused: false, scannedFiles: 0, candidateFiles: 0, candidatePhotos: 0, candidateVideos: 0, estimatedBytes: 0, downloadedBytes: 0, completedFiles: 0, failedFiles: 0, startedAt: '', finishedAt: null, errorCode: null, errorSummary: null })
    }),
    updateCounters: vi.fn(),
    updateStatus: vi.fn((_accountId: string, runId: string, status: SyncRunRow['status']) => {
      const row = runRows.get(runId)
      if (row) row.status = status
    }),
    get: vi.fn((_accountId: string, runId: string) => runRows.get(runId)),
  }
  const itemRepo = {
    get: vi.fn((_accountId: string, remoteId: string) => existing.get(remoteId)),
    listRelativePaths: vi.fn(() => [...existing.values()].map(row => row.relativePath)),
    upsertScanned: vi.fn((_accountId: string, input: Parameters<SyncItemRepositoryLike['upsertScanned']>[1]) => {
      existing.set(input.remoteId, item(input.remoteId, input.state ?? 'pending', input.relativePath, input.fileSize ?? 0))
    }),
  }
  const provider = { getCursorPage: vi.fn(async (_accountId: string, cursor: string | undefined) => options.pages[cursor ? Number(cursor) : 0]) }
  const systemService = {
    assertWritable: vi.fn(),
    getVolumeIdentity: vi.fn(async () => 'volume-a'),
    getDiskSpace: vi.fn(async () => ({ total: 100 * 1024 ** 3, used: 0, free: 100 * 1024 ** 3 })),
  }
  const scanner = new SyncScanner({
    profileRepo,
    runRepo,
    itemRepo,
    provider,
    systemService,
    appleIdForAccount: () => 'a@icloud.com',
    fileSize: vi.fn(async path => options.fileSizes?.[path.replace('/target/', '')]),
    catalogCoordinator: options.catalogCoordinator,
  })
  return { scanner, provider, itemRepo, runRepo }
}

interface SyncItemRepositoryLike {
  upsertScanned(accountId: string, item: { remoteId: string; filename: string; fileType: 'photo' | 'video'; fileSize?: number; takenAt?: string | null; relativePath: string; state?: 'pending' | 'completed' | 'failed' | null; candidateRunId?: string | null }): void
}

describe('SyncScanner', () => {
  test('prepares an initial sync over every cursor page without retaining the full library', async () => {
    const mocks = createScanner({ pages: [{ items: [media('a'), media('b', 'video')], nextCursor: '1' }, { items: [media('c')] }] })

    const result = await mocks.scanner.prepare(ACCOUNT_ID, 'initial')

    expect(mocks.provider.getCursorPage).toHaveBeenNthCalledWith(1, ACCOUNT_ID, undefined, 100)
    expect(mocks.provider.getCursorPage).toHaveBeenNthCalledWith(2, ACCOUNT_ID, '1', 100)
    expect(result).toMatchObject({ scannedFiles: 3, candidateFiles: 3, candidatePhotos: 2, candidateVideos: 1, status: 'awaiting_confirmation' })
    expect(mocks.itemRepo.upsertScanned).toHaveBeenCalledTimes(3)
    expect(mocks.runRepo.updateStatus).toHaveBeenCalledWith(ACCOUNT_ID, result.runId, 'awaiting_confirmation', expect.anything())
  })

  test('incremental candidate detection includes missing, failed and size-mismatched files but not valid completed files', async () => {
    const mocks = createScanner({
      pages: [{ items: [media('ok'), media('missing'), media('failed'), media('wrong-size')] }],
      existing: [
        item('ok', 'completed', 'ok.jpg', 100),
        item('missing', 'completed', 'missing.jpg', 100),
        item('failed', 'failed', 'failed.jpg', 100),
        item('wrong-size', 'completed', 'wrong-size.jpg', 100),
      ],
      fileSizes: { 'ok.jpg': 100, 'wrong-size.jpg': 99 },
    })

    const result = await mocks.scanner.prepare(ACCOUNT_ID, 'incremental')

    expect(result.candidateFiles).toBe(3)
    const calls = mocks.itemRepo.upsertScanned.mock.calls
    expect(calls.find(call => call[1].remoteId === 'ok')?.[1].state).toBe('completed')
    expect(calls.filter(call => call[1].state === 'pending')).toHaveLength(3)
  })

  test('uses the shared catalog scan and does not enumerate provider cursor pages', async () => {
    const providerPages = [{ items: [media('provider-only')] }]
    const coordinator = {
      startFullScan: vi.fn(async (_accountId: string, consumer?: (items: ReturnType<typeof media>[]) => void | Promise<void>) => {
        await consumer?.([media('shared-1'), media('shared-2', 'video')])
        return { status: 'complete' }
      }),
    }
    const mocks = createScanner({ pages: providerPages, catalogCoordinator: coordinator })

    const result = await mocks.scanner.prepare(ACCOUNT_ID, 'initial')

    expect(coordinator.startFullScan).toHaveBeenCalledTimes(1)
    expect(mocks.provider.getCursorPage).not.toHaveBeenCalled()
    expect(result.scannedFiles).toBe(2)
    expect(result.candidateVideos).toBe(1)
  })
})
