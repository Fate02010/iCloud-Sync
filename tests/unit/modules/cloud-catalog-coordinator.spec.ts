import { describe, expect, test, vi } from 'vitest'
import Database from 'better-sqlite3'
import { CloudCatalogCoordinator } from '@electron/modules/photo/cloud-catalog-coordinator'
import { runMigrations } from '@electron/database/migrations/run-migrations'
import { AccountRepository } from '@electron/database/repositories/account-repo'
import { CatalogRepository } from '@electron/database/repositories/catalog-repo'
import { PhotoIndexRepository } from '@electron/database/repositories/photo-index-repo'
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
    remoteDeletedAt: null, localFileStatus: 'unknown' as const, localCheckedAt: null,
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
  const completeFullScan = vi.fn().mockReturnValue({ remoteDeleted: 0 })
  const failScan = vi.fn()
  const upsertMembership = vi.fn()
  const seen = new Set<string>()
  const upsertAndMarkSeen = vi.fn((_accountId: string, input: { remoteId: string }, scanId: string) => {
    const key = `${scanId}:${input.remoteId}`
    if (seen.has(key)) return { firstSeenInScan: false }
    seen.add(key)
    return { firstSeenInScan: true }
  })
  const capabilities = vi.fn().mockResolvedValue({ nativeDateRange: false, rankedDateSeek: false, direction: 'unknown' })
  const count = vi.fn().mockResolvedValue(items.length)
  const coordinator = new CloudCatalogCoordinator({
    provider: {
      getCatalogCapabilities: capabilities,
      getCatalogPage: page,
      getCatalogCount: count,
      getCursorPage: undefined,
      getPhotoList: vi.fn(),
    },
    photoRepo: {
      list: local,
      listKeyset: local,
      upsert: vi.fn(),
      upsertAndMarkSeen,
    },
    catalogRepo: {
      getState: state,
      startScan,
      updateProgress,
      completeScan,
      completeFullScan,
      failScan,
      upsertMembership,
    },
    sleep: vi.fn().mockResolvedValue(undefined),
    ...overrides,
  })
  return {
    coordinator,
    page,
    local,
    state,
    startScan,
    updateProgress,
    completeScan,
    completeFullScan,
    failScan,
    upsertMembership,
    upsertAndMarkSeen,
    capabilities,
    count,
  }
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

  test('does not return a cursor after the last complete local page', async () => {
    const mocks = makeCoordinator()
    mocks.state.mockReturnValue({ id: 'scan', accountId: 'account-a', scope: { type: 'library' }, kind: 'full', status: 'completed', cursor: null, boundary: null, scanned: 20, indexed: 20, errorCode: null, startedAt: '', completedAt: '' })
    mocks.local.mockReturnValue({
      items: Array.from({ length: 20 }, (_, index) => localRow(photo(index))),
      total: 20,
      page: 1,
      pageSize: 20,
      totalPages: 1,
      cursor: { takenAt: '2025-01-20T00:00:00.000Z', remoteId: 'r-19' },
    })

    const result = await mocks.coordinator.list('account-a', { page: 1, pageSize: 20 })

    expect(result.nextCursor).toBeUndefined()
  })

  test('keeps a cursor for a full partial page so targeted scanning can continue', async () => {
    const mocks = makeCoordinator()
    mocks.local.mockReturnValue({
      items: Array.from({ length: 20 }, (_, index) => localRow(photo(index))),
      total: 20,
      page: 1,
      pageSize: 20,
      totalPages: 1,
      cursor: { takenAt: '2025-01-20T00:00:00.000Z', remoteId: 'r-19' },
    })

    const result = await mocks.coordinator.list('account-a', { page: 1, pageSize: 20 })

    expect(result.completeness).toBe('partial')
    expect(result.nextCursor).toEqual(expect.any(String))
  })

  test('binds local continuation cursors to the account and active filters', async () => {
    const mocks = makeCoordinator()
    mocks.state.mockReturnValue({ id: 'scan', accountId: 'account-a', scope: { type: 'library' }, kind: 'full', status: 'completed', cursor: null, boundary: null, scanned: 2, indexed: 2, errorCode: null, startedAt: '', completedAt: '' })
    mocks.local.mockReturnValue({
      items: [localRow(photo(1))], total: 2, page: 1, pageSize: 20, totalPages: 1,
      cursor: { takenAt: '2025-01-02T00:00:00.000Z', remoteId: 'r-1' },
    })

    const first = await mocks.coordinator.list('account-a', { page: 1, pageSize: 20, year: 2025 })

    expect(first.nextCursor).toEqual(expect.any(String))
    await mocks.coordinator.list('account-a', { page: 2, pageSize: 20, year: 2025, cursor: first.nextCursor })
    expect(mocks.local).toHaveBeenLastCalledWith('account-a', expect.anything(), {
      takenAt: '2025-01-02T00:00:00.000Z', remoteId: 'r-1',
    })

    const filterReset = await mocks.coordinator.list('account-a', {
      page: 2,
      pageSize: 20,
      year: 2024,
      cursor: first.nextCursor,
    })
    expect(mocks.local).toHaveBeenLastCalledWith('account-a', expect.anything(), undefined)
    expect(filterReset).toMatchObject({
      page: 1,
      resetRequired: true,
      resetReason: 'filter-mismatch',
    })

    mocks.state.mockReturnValue({ id: 'new-scan', accountId: 'account-a', scope: { type: 'library' }, kind: 'full', status: 'completed', cursor: null, boundary: null, scanned: 2, indexed: 2, errorCode: null, startedAt: '', completedAt: '' })
    const revisionReset = await mocks.coordinator.list('account-a', {
      page: 2,
      pageSize: 20,
      year: 2025,
      cursor: first.nextCursor,
    })
    expect(mocks.local).toHaveBeenLastCalledWith('account-a', expect.anything(), undefined)
    expect(revisionReset).toMatchObject({
      page: 1,
      resetRequired: true,
      resetReason: 'catalog-revision-changed',
    })
  })

  test('resets malformed or missing continuation cursors and rejects account mismatch', async () => {
    const mocks = makeCoordinator()
    mocks.state.mockReturnValue({ id: 'scan', accountId: 'account-a', scope: { type: 'library' }, kind: 'full', status: 'completed', cursor: null, boundary: null, scanned: 2, indexed: 2, errorCode: null, startedAt: '', completedAt: '' })
    mocks.local.mockReturnValue({
      items: [localRow(photo(1))], total: 2, page: 1, pageSize: 20, totalPages: 1,
      cursor: { takenAt: '2025-01-02T00:00:00.000Z', remoteId: 'r-1' },
    })

    const first = await mocks.coordinator.list('account-a', { page: 1, pageSize: 20 })
    const malformed = await mocks.coordinator.list('account-a', {
      page: 2,
      pageSize: 20,
      cursor: 'not-a-cursor',
    })
    const missing = await mocks.coordinator.list('account-a', { page: 2, pageSize: 20 })

    expect(malformed).toMatchObject({ page: 1, resetRequired: true, resetReason: 'invalid-cursor' })
    expect(missing).toMatchObject({ page: 1, resetRequired: true, resetReason: 'invalid-cursor' })
    await expect(mocks.coordinator.list('account-b', {
      page: 2,
      pageSize: 20,
      cursor: first.nextCursor,
    })).rejects.toThrow('catalog_cursor_account_mismatch')
  })

  test('cold start indexes and returns the first 20 items as partial', async () => {
    const mocks = makeCoordinator()
    const result = await mocks.coordinator.list('account-a', { page: 1, pageSize: 20 })

    expect(result.completeness).toBe('partial')
    expect(result.source).toBe('cold-start')
    expect(mocks.page).toHaveBeenCalledWith('account-a', expect.objectContaining({ limit: 20 }))
    expect(mocks.updateProgress).toHaveBeenCalled()
  })

  test('returns a locating partial result when targeted loading exceeds the list wait budget', async () => {
    const mocks = makeCoordinator({ targetedListWaitMs: 0 })
    mocks.startScan.mockImplementation(() => {
      mocks.state.mockReturnValue({
        id: 'scan-1', accountId: 'account-a', scope: { type: 'library' }, kind: 'incremental', status: 'running',
        cursor: null, boundary: null, scanned: 0, indexed: 0, errorCode: null, startedAt: '', completedAt: null,
      })
      return 'scan-1'
    })
    let release!: () => void
    const gate = new Promise<void>(resolve => { release = resolve })
    mocks.page.mockImplementationOnce(async () => {
      await gate
      return { items: [photo(1)] }
    })

    const list = mocks.coordinator.list('account-a', { page: 1, pageSize: 20, year: 2025 })
    const raced = await Promise.race([list, delay('blocked', 5)])

    try {
      expect(raced).not.toBe('blocked')
      expect(raced).toMatchObject({
        items: [],
        completeness: 'partial',
        source: 'targeted',
        catalog: expect.objectContaining({ status: 'locating' }),
      })
    } finally {
      release()
      await list.catch(() => undefined)
    }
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

  test('does not start two full scans while targeted loading is draining', async () => {
    const mocks = makeCoordinator()
    let release!: () => void
    const gate = new Promise<void>(resolve => { release = resolve })
    mocks.page.mockImplementationOnce(async () => {
      await gate
      return { items: [photo(1)] }
    })

    const list = mocks.coordinator.list('account-a', { page: 1, pageSize: 20 })
    const first = mocks.coordinator.startFullScan('account-a')
    const second = mocks.coordinator.startFullScan('account-a')
    release()
    await Promise.all([list, first, second])

    // One targeted page and one full page; a second full scan would add a third.
    expect(mocks.page).toHaveBeenCalledTimes(2)
    expect(mocks.startScan).toHaveBeenCalledTimes(2)
  })

  test('attaches consumers to an active full scan without duplicating provider pages', async () => {
    const mocks = makeCoordinator()
    let releasePage!: () => void
    const pageGate = new Promise<void>(resolve => { releasePage = resolve })
    let releaseConsumer!: () => void
    const consumerGate = new Promise<void>(resolve => { releaseConsumer = resolve })
    mocks.page.mockImplementationOnce(async () => {
      await pageGate
      return { items: [photo(1)] }
    })
    mocks.local.mockReturnValue({ items: [localRow(photo(1))], total: 1, page: 1, pageSize: 100, totalPages: 1 })
    const firstConsumer = vi.fn(async () => { await consumerGate })
    const secondConsumer = vi.fn()
    const first = mocks.coordinator.startFullScan('account-a', firstConsumer)
    await vi.waitFor(() => expect(mocks.page).toHaveBeenCalledTimes(1))
    releasePage()
    await vi.waitFor(() => expect(firstConsumer).toHaveBeenCalledTimes(1))
    const second = mocks.coordinator.startFullScan('account-a', secondConsumer)
    releaseConsumer()

    await Promise.all([first, second])

    expect(mocks.page).toHaveBeenCalledTimes(1)
    expect(firstConsumer).toHaveBeenCalledWith([photo(1)], expect.objectContaining({ status: 'scanning' }))
    expect(secondConsumer).toHaveBeenCalledWith(
      [expect.objectContaining({ remoteId: 'r-1' })],
      expect.objectContaining({ status: 'complete' }),
    )
  })

  test('uses verified rank seeking before consuming the target window', async () => {
    const mocks = makeCoordinator()
    mocks.capabilities.mockResolvedValue({ nativeDateRange: false, rankedDateSeek: true, direction: 'descending' })

    const result = await mocks.coordinator.list('account-a', { page: 1, pageSize: 20, year: 2025 })

    expect(result.catalog.strategy).toBe('ranked-date-seek')
    expect(mocks.count).toHaveBeenCalledWith('account-a', { type: 'library' })
    expect(mocks.page).toHaveBeenCalledWith('account-a', expect.objectContaining({ limit: 1 }))
    expect(mocks.page).toHaveBeenCalledWith('account-a', expect.objectContaining({ limit: 20 }))
  })

  test('rank probes use raw catalog positions without date filters', async () => {
    const mocks = makeCoordinator()
    mocks.capabilities.mockResolvedValue({ nativeDateRange: false, rankedDateSeek: true, direction: 'descending' })

    await mocks.coordinator.list('account-a', { page: 1, pageSize: 20, year: 2025 })

    const rankProbe = mocks.page.mock.calls.find(([, request]) => (request as { limit: number }).limit === 1)?.[1] as { filters?: unknown } | undefined
    expect(rankProbe?.filters).toBeUndefined()
  })

  test('stops ranked scans after crossing the target date range', async () => {
    const mocks = makeCoordinator()
    const items = [
      ...Array.from({ length: 5 }, (_, index) => ({ ...photo(index), takenAt: `2026-01-${String(index + 1).padStart(2, '0')}T00:00:00.000Z` })),
      ...Array.from({ length: 5 }, (_, index) => ({ ...photo(index + 5), takenAt: `2025-01-${String(index + 1).padStart(2, '0')}T00:00:00.000Z` })),
      ...Array.from({ length: 40 }, (_, index) => ({ ...photo(index + 10), takenAt: `2024-01-${String((index % 28) + 1).padStart(2, '0')}T00:00:00.000Z` })),
    ]
    mocks.capabilities.mockResolvedValue({ nativeDateRange: false, rankedDateSeek: true, direction: 'descending' })
    mocks.page.mockImplementation(async (_accountId: string, request: { cursor?: string; limit: number }) => {
      const start = Number(request.cursor ?? 0)
      const slice = items.slice(start, start + request.limit)
      return { items: slice, ...(start + request.limit < items.length ? { nextCursor: String(start + request.limit) } : {}) }
    })

    await mocks.coordinator.list('account-a', { page: 1, pageSize: 20, year: 2025 })

    const lastProgress = mocks.updateProgress.mock.calls.at(-1)?.[2] as { scanned: number } | undefined
    expect(lastProgress?.scanned).toBe(20)
  })

  test('persists album membership while indexing an album scope', async () => {
    const mocks = makeCoordinator()

    await mocks.coordinator.list('account-a', { page: 1, pageSize: 20, albumId: 'album-a' })

    expect(mocks.upsertMembership).toHaveBeenCalledWith('account-a', 'r-0', 'album-a', 'scan-1')
  })

  test('restarts a running full scan from the safe boundary', async () => {
    const mocks = makeCoordinator()
    mocks.state.mockReturnValue({
      id: 'old-scan', accountId: 'account-a', scope: { type: 'library' }, kind: 'full', status: 'running',
      cursor: '100', boundary: null, scanned: 100, indexed: 100, errorCode: null,
      startedAt: '', completedAt: null,
    })

    await mocks.coordinator.startFullScan('account-a')

    expect(mocks.failScan).toHaveBeenCalledWith('account-a', 'old-scan', 'catalog_resume_restart')
    expect(mocks.page).toHaveBeenCalledWith('account-a', expect.objectContaining({ cursor: undefined, limit: 100 }))
  })

  test('returns partial results while a full scan is paused', async () => {
    const mocks = makeCoordinator()
    let release!: () => void
    const gate = new Promise<void>(resolve => { release = resolve })
    mocks.page.mockImplementationOnce(async () => {
      await gate
      return { items: [photo(1)] }
    })

    const full = mocks.coordinator.startFullScan('account-a')
    await vi.waitFor(() => expect(mocks.page).toHaveBeenCalledTimes(1))
    const list = mocks.coordinator.list('account-a', { page: 1, pageSize: 20 })
    mocks.coordinator.cancelFullScan('account-a')
    release()

    const [scan, result] = await Promise.all([full, list])
    expect(scan.status).toBe('paused')
    expect(result.completeness).toBe('partial')
    expect(mocks.completeFullScan).not.toHaveBeenCalled()
  })

  test('publishes full catalog progress before and after the scan', async () => {
    const progress = vi.fn()
    const mocks = makeCoordinator({ onProgress: progress })

    await mocks.coordinator.startFullScan('account-a')

    expect(progress).toHaveBeenCalledWith('account-a', expect.objectContaining({ status: 'scanning', indexedCount: 25 }))
    expect(progress).toHaveBeenLastCalledWith('account-a', expect.objectContaining({ status: 'complete', indexedCount: 25 }))
  })

  test('publishes and counts each remote identity once across duplicate full-scan pages', async () => {
    const mocks = makeCoordinator()
    mocks.page
      .mockResolvedValueOnce({
        items: [photo(1), { ...photo(1), albumId: 'album-late' }],
        nextCursor: 'cursor-2',
      })
      .mockResolvedValueOnce({ items: [photo(1), photo(2)] })
    const consumer = vi.fn()

    const result = await mocks.coordinator.startFullScan('account-a', consumer)

    expect(result).toMatchObject({ scannedCount: 2, indexedCount: 2, status: 'complete' })
    expect(consumer).toHaveBeenNthCalledWith(
      1,
      [expect.objectContaining({ remoteId: 'r-1' })],
      expect.objectContaining({ scannedCount: 1, indexedCount: 1 }),
    )
    expect(consumer).toHaveBeenNthCalledWith(
      2,
      [expect.objectContaining({ remoteId: 'r-2' })],
      expect.objectContaining({ scannedCount: 2, indexedCount: 2 }),
    )
    expect(mocks.completeFullScan).toHaveBeenCalledWith('account-a', 'scan-1', expect.any(String))
    expect(mocks.upsertMembership).toHaveBeenCalledWith(
      'account-a',
      'r-1',
      'album-late',
      'scan-1',
    )
  })

  test('indexes 100,000 identities with repeated page boundaries through persisted first-seen state', async () => {
    const identityCount = 100_000
    const db = new Database(':memory:')
    runMigrations(db)
    new AccountRepository(db).insert({ id: 'account-a', appleId: 'a@icloud.com', displayName: 'A', status: 1 })
    const page = vi.fn(async (_accountId: string, cursor: string | undefined) => {
      const start = Number(cursor ?? 0)
      const newItems = Array.from(
        { length: Math.min(start === 0 ? 100 : 99, identityCount - start) },
        (_, offset) => photo(start + offset),
      )
      const items = start === 0 ? newItems : [photo(start - 1), ...newItems]
      const next = start + newItems.length
      return { items, ...(next < identityCount ? { nextCursor: String(next) } : {}) }
    })
    const coordinator = new CloudCatalogCoordinator({
      provider: { getCursorPage: page, getPhotoList: vi.fn() },
      photoRepo: new PhotoIndexRepository(db),
      catalogRepo: new CatalogRepository(db),
    })

    try {
      const result = await coordinator.startFullScan('account-a')
      const persisted = db.prepare(`
        SELECT COUNT(*) AS identities,
               COUNT(DISTINCT remote_id) AS distinct_identities,
               COUNT(DISTINCT last_seen_full_scan_id) AS scan_ids
        FROM photo_index WHERE account_id = ?
      `).get('account-a') as { identities: number; distinct_identities: number; scan_ids: number }

      expect(result).toMatchObject({ status: 'complete', scannedCount: identityCount, indexedCount: identityCount })
      expect(persisted).toEqual({ identities: identityCount, distinct_identities: identityCount, scan_ids: 1 })
    } finally {
      db.close()
    }
  }, 30_000)

  test('fails a full scan when a continuation page contains no new identity', async () => {
    const mocks = makeCoordinator()
    mocks.page
      .mockResolvedValueOnce({ items: [photo(1)], nextCursor: 'cursor-1' })
      .mockResolvedValueOnce({ items: [photo(1)], nextCursor: 'cursor-2' })

    await expect(mocks.coordinator.startFullScan('account-a')).rejects.toThrow('catalog_no_progress')

    expect(mocks.failScan).toHaveBeenCalledWith('account-a', 'scan-1', 'catalog_no_progress')
    expect(mocks.completeFullScan).not.toHaveBeenCalled()
  })

  test('fails a full scan when the provider repeats a cursor', async () => {
    const mocks = makeCoordinator()
    mocks.page
      .mockResolvedValueOnce({ items: [photo(1)], nextCursor: 'cursor-1' })
      .mockResolvedValueOnce({ items: [photo(2)], nextCursor: 'cursor-1' })

    await expect(mocks.coordinator.startFullScan('account-a')).rejects.toThrow('catalog_cursor_loop')

    expect(mocks.failScan).toHaveBeenCalledWith('account-a', 'scan-1', 'catalog_cursor_loop')
    expect(mocks.completeFullScan).not.toHaveBeenCalled()
  })

  test('rejects a repeated cursor before ingesting or publishing its duplicate page', async () => {
    const mocks = makeCoordinator()
    mocks.page
      .mockResolvedValueOnce({ items: [photo(1)], nextCursor: 'cursor-1' })
      .mockResolvedValueOnce({ items: [photo(1)], nextCursor: 'cursor-1' })
    const consumer = vi.fn()

    await expect(mocks.coordinator.startFullScan('account-a', consumer)).rejects.toThrow('catalog_cursor_loop')

    expect(mocks.upsertAndMarkSeen).toHaveBeenCalledTimes(1)
    expect(consumer).toHaveBeenCalledTimes(1)
    expect(mocks.failScan).toHaveBeenCalledWith('account-a', 'scan-1', 'catalog_cursor_loop')
  })

  test('does not wait for an active full scan before returning local partial results', async () => {
    const mocks = makeCoordinator()
    let release!: () => void
    const gate = new Promise<void>(resolve => { release = resolve })
    mocks.page.mockImplementationOnce(async () => {
      await gate
      return { items: [photo(1)] }
    })

    const full = mocks.coordinator.startFullScan('account-a')
    await vi.waitFor(() => expect(mocks.page).toHaveBeenCalledTimes(1))
    const list = mocks.coordinator.list('account-a', { page: 1, pageSize: 20 })
    let settled = false
    list.then(() => { settled = true }, () => { settled = true })
    await Promise.resolve()

    expect(settled).toBe(true)
    const result = await list
    mocks.coordinator.cancelFullScan('account-a')
    release()
    await full
    expect(result.completeness).toBe('partial')
  })

  test('prioritizes an empty filtered request over the background full scan', async () => {
    const mocks = makeCoordinator()
    let releaseFullPage!: () => void
    const fullPageGate = new Promise<void>(resolve => { releaseFullPage = resolve })
    mocks.page.mockImplementationOnce(async () => {
      await fullPageGate
      return { items: [photo(1)] }
    })

    const full = mocks.coordinator.startFullScan('account-a')
    await vi.waitFor(() => expect(mocks.page).toHaveBeenCalledTimes(1))
    const target = mocks.coordinator.list('account-a', { page: 1, pageSize: 20, year: 2025 })
    releaseFullPage()

    const result = await target
    await full

    expect(result.source).toBe('targeted')
    expect(mocks.failScan).toHaveBeenCalledWith('account-a', 'scan-1', 'catalog_cancelled')
    expect(mocks.page.mock.calls.length).toBeGreaterThan(1)
  })

  test('reconciles deletions only after a successful full scan', async () => {
    const mocks = makeCoordinator()
    await mocks.coordinator.startFullScan('account-a')
    expect(mocks.completeFullScan).toHaveBeenCalledWith('account-a', 'scan-1', expect.any(String))

    const failing = makeCoordinator()
    failing.page.mockRejectedValue(new Error('offline'))
    await expect(failing.coordinator.startFullScan('account-a')).rejects.toThrow('offline')
    expect(failing.completeFullScan).not.toHaveBeenCalled()
    expect(failing.failScan).toHaveBeenCalled()
  })

  test('does not turn catalog work into failure when progress or logging observers throw', async () => {
    const observerError = new Error('observer failed')
    const mocks = makeCoordinator({
      onProgress: () => { throw observerError },
      logger: {
        debug: () => { throw observerError },
        info: () => { throw observerError },
        warn: () => { throw observerError },
      },
    })

    await expect(mocks.coordinator.startFullScan('account-a')).resolves.toMatchObject({
      status: 'complete',
      scannedCount: 25,
    })
    expect(mocks.completeFullScan).toHaveBeenCalledTimes(1)
    expect(mocks.failScan).not.toHaveBeenCalled()
  })

  test('emits account-safe performance records for catalog pages and writes', async () => {
    const records: Array<{ message: string; fields?: Record<string, unknown> }> = []
    const logger = {
      debug: (message: string, fields?: Record<string, unknown>) => records.push({ message, fields }),
      info: (message: string, fields?: Record<string, unknown>) => records.push({ message, fields }),
      warn: (message: string, fields?: Record<string, unknown>) => records.push({ message, fields }),
    }
    const mocks = makeCoordinator({ logger, now: (() => {
      let value = 100
      return () => value += 5
    })() })

    await mocks.coordinator.list('account-a', { page: 1, pageSize: 20 })

    const page = records.find(record => record.message === 'cloud catalog page completed')
    const write = records.find(record => record.message === 'cloud catalog database page indexed')
    expect(page?.fields).toMatchObject({
      operation: 'catalog-page',
      strategy: 'sequential',
      scopeType: 'library',
      outcome: 'success',
      itemCount: 20,
      hasNextPage: true,
    })
    expect(page?.fields?.durationMs).toEqual(expect.any(Number))
    expect(write?.fields).toMatchObject({
      operation: 'catalog-db-write',
      itemCount: 20,
      indexedCount: 20,
    })
    expect(write?.fields?.durationMs).toEqual(expect.any(Number))
    const serialized = JSON.stringify(records)
    expect(serialized).not.toContain('account-a')
    expect(serialized).toMatch(/accountHash/)
  })
})

function delay<T>(value: T, milliseconds: number): Promise<T> {
  return new Promise(resolve => setTimeout(() => resolve(value), milliseconds))
}
