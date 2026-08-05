import { describe, expect, test, vi } from 'vitest'
import { CloudCatalogCoordinator } from '@electron/modules/photo/cloud-catalog-coordinator'
import type { PhotoMetadata } from '@shared/ipc-types'

function photo(index: number): PhotoMetadata {
  return {
    id: `p-${index}`, remoteId: `r-${index}`, filename: `p-${index}.jpg`, fileType: 'photo', mimeType: 'image/jpeg',
    fileSize: 1, width: 1, height: 1, takenAt: `2025-01-${String((index % 28) + 1).padStart(2, '0')}T00:00:00.000Z`, downloaded: false,
  }
}

function localRow(item: PhotoMetadata) {
  return {
    ...item, accountId: 'account-a', albumId: null, localPath: null, checksum: null, remoteDeleted: false,
    createdAt: item.takenAt, updatedAt: item.takenAt,
  }
}

function makeCoordinator(overrides: Record<string, unknown> = {}) {
  const items = Array.from({ length: 25 }, (_, index) => photo(index))
  const page = vi.fn().mockImplementation(async (_accountId: string, request: { cursor?: string; limit: number }) => {
    const start = Number(request.cursor ?? 0)
    const slice = items.slice(start, start + request.limit)
    return { items: slice, ...(start + request.limit < items.length ? { nextCursor: String(start + request.limit) } : {}) }
  })
  const local = vi.fn().mockReturnValue({ items: [], total: 0, page: 1, pageSize: 20, totalPages: 1 })
  const state = vi.fn().mockReturnValue(undefined)
  const startScan = vi.fn().mockReturnValue('scan-1')
  const updateProgress = vi.fn()
  const completeScan = vi.fn()
  const failScan = vi.fn()
  const coordinator = new CloudCatalogCoordinator({
    provider: {
      getCatalogCapabilities: vi.fn().mockResolvedValue({ nativeDateRange: false, rankedDateSeek: false, direction: 'unknown' }),
      getCatalogPage: page,
      getCatalogCount: vi.fn().mockResolvedValue(items.length),
      getCursorPage: undefined,
      getPhotoList: vi.fn(),
    },
    photoRepo: {
      list: local,
      listKeyset: local,
      upsert: vi.fn(),
      markSeenInFullScan: vi.fn(),
    },
    catalogRepo: { getState: state, startScan, updateProgress, completeScan, failScan },
    sleep: vi.fn().mockResolvedValue(undefined),
    ...overrides,
  })
  return { coordinator, page, local, state, startScan, updateProgress, completeScan, failScan }
}

describe('CloudCatalogCoordinator', () => {
  test('returns complete local data without a provider request', async () => {
    const mocks = makeCoordinator()
    mocks.state.mockReturnValue({ id: 'scan', accountId: 'account-a', scope: { type: 'library' }, kind: 'full', status: 'completed', cursor: null, boundary: null, scanned: 25, indexed: 25, errorCode: null, startedAt: '', completedAt: '' })
    mocks.local.mockReturnValue({ items: [localRow(photo(1))], total: 1, page: 1, pageSize: 20, totalPages: 1 })

    const result = await mocks.coordinator.list('account-a', { page: 1, pageSize: 20 })

    expect(result.completeness).toBe('complete')
    expect(result.source).toBe('local')
    expect(mocks.page).not.toHaveBeenCalled()
  })

  test('cold start indexes and returns the first 20 items as partial', async () => {
    const mocks = makeCoordinator()
    const result = await mocks.coordinator.list('account-a', { page: 1, pageSize: 20 })

    expect(result.completeness).toBe('partial')
    expect(result.source).toBe('cold-start')
    expect(mocks.page).toHaveBeenCalledWith('account-a', expect.objectContaining({ limit: 20 }))
    expect(mocks.updateProgress).toHaveBeenCalled()
  })

  test('shares one remote request when two cold starts overlap', async () => {
    const mocks = makeCoordinator()
    let release!: () => void
    const gate = new Promise<void>(resolve => { release = resolve })
    mocks.page.mockImplementationOnce(async () => { await gate; return { items: [photo(1)] } })
    const first = mocks.coordinator.list('account-a', { page: 1, pageSize: 20 })
    const second = mocks.coordinator.list('account-a', { page: 1, pageSize: 20 })
    release()
    await Promise.all([first, second])

    expect(mocks.page).toHaveBeenCalledTimes(1)
  })

  test('retries transient catalog failures three times', async () => {
    const mocks = makeCoordinator()
    mocks.page.mockRejectedValueOnce(new Error('temporary')).mockRejectedValueOnce(new Error('temporary')).mockRejectedValueOnce(new Error('temporary')).mockResolvedValueOnce({ items: [photo(1)] })

    await mocks.coordinator.list('account-a', { page: 1, pageSize: 20 })

    expect(mocks.page).toHaveBeenCalledTimes(4)
  })

  test('reconciles deletions only after a successful full scan', async () => {
    const reconcile = vi.fn()
    const mocks = makeCoordinator({ reconcileFullScan: reconcile })
    await mocks.coordinator.startFullScan('account-a')
    expect(reconcile).toHaveBeenCalledWith('account-a', 'scan-1')

    const failing = makeCoordinator({ reconcileFullScan: reconcile })
    failing.page.mockRejectedValue(new Error('offline'))
    await expect(failing.coordinator.startFullScan('account-a')).rejects.toThrow('offline')
    expect(reconcile).toHaveBeenCalledTimes(1)
    expect(failing.failScan).toHaveBeenCalled()
  })
})
