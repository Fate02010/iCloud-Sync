import { describe, expect, test, vi } from 'vitest'
import type { PhotoIndexRow } from '@electron/database/repositories/photo-index-repo'
import { LocalMediaManager } from '@electron/modules/local-media/local-media-manager'
import type { LocalMediaManagerDeps } from '@electron/modules/local-media/local-media-types'

const ACCOUNT_ID = 'account-a'

function makeRow(overrides: Partial<PhotoIndexRow> = {}): PhotoIndexRow {
  return {
    id: 'available-a',
    accountId: ACCOUNT_ID,
    remoteId: 'remote-a',
    filename: 'a.jpg',
    fileType: 'photo',
    mimeType: 'image/jpeg',
    fileSize: 100,
    width: 100,
    height: 100,
    takenAt: '2025-01-01T00:00:00.000Z',
    albumId: null,
    localPath: '/managed/a.jpg',
    checksum: null,
    downloaded: true,
    localFileStatus: 'available',
    localCheckedAt: '2026-08-05T00:00:00.000Z',
    remoteDeleted: false,
    remoteDeletedAt: null,
    createdAt: '2025-01-01T00:00:00.000Z',
    updatedAt: '2026-08-05T00:00:00.000Z',
    ...overrides,
  }
}

function createManager(options: {
  rows?: PhotoIndexRow[]
  capability?: { canDeleteCloud: boolean; reason?: string }
} = {}) {
  const rows = options.rows ?? [makeRow(), makeRow({ id: 'missing-a', localPath: '/managed/missing.jpg', localFileStatus: 'missing' })]
  const byId = new Map(rows.map(row => [row.id, row]))
  const files = {
    inspect: vi.fn(async (path: string) => path.includes('missing') ? 'missing' : 'available'),
    trashItem: vi.fn(async () => {}),
    showItemInFolder: vi.fn(async () => {}),
  }
  const photos = {
    findById: vi.fn((_accountId: string, id: string) => byId.get(id)),
    listLocalMedia: vi.fn(() => ({ items: rows, total: rows.length, page: 1, pageSize: 500, totalPages: 1 })),
    listDownloadedForVerification: vi.fn(() => ({ items: rows, total: rows.length, page: 1, pageSize: 500, totalPages: 1 })),
    getLocalMediaSummary: vi.fn(() => ({ availableItems: 1, missingItems: 1, availableBytes: 100, lastCheckedAt: null })),
    setLocalFileStatus: vi.fn(),
    clearLocalRecord: vi.fn(),
  }
  const downloads = { start: vi.fn(async () => 'task-1') }
  const cloudDelete = { execute: vi.fn() }
  const deps: LocalMediaManagerDeps = {
    photos,
    files,
    downloads: downloads as unknown as LocalMediaManagerDeps['downloads'],
    cloudDelete: cloudDelete as unknown as LocalMediaManagerDeps['cloudDelete'],
    getCloudDeleteCapability: vi.fn(async () => options.capability ?? { canDeleteCloud: false, reason: 'disabled for automated validation' }),
    getDownloadTarget: vi.fn((_accountId: string) => ({ targetDir: '/target', directoryStructure: 'year-month' as const })),
    now: () => '2026-08-05T00:00:00.000Z',
    onProgress: vi.fn(),
  }
  return { manager: new LocalMediaManager(deps), files, photos, downloads, cloudDelete, deps }
}

describe('LocalMediaManager', () => {
  test('scan updates available and missing states', async () => {
    const { manager, photos, deps } = createManager()
    const result = await manager.scan(ACCOUNT_ID, ['available-a', 'missing-a'])

    expect(result.succeeded).toEqual(['available-a', 'missing-a'])
    expect(photos.setLocalFileStatus).toHaveBeenCalledWith(ACCOUNT_ID, 'available-a', 'available', expect.any(String))
    expect(photos.setLocalFileStatus).toHaveBeenCalledWith(ACCOUNT_ID, 'missing-a', 'missing', expect.any(String))
    expect(deps.onProgress).toHaveBeenLastCalledWith(expect.objectContaining({ completed: 2, total: 2 }))
  })

  test('full scan verifies retained remote-deleted backups without exposing them in the default list', async () => {
    const current = makeRow()
    const retained = makeRow({ id: 'retained', remoteId: 'remote-deleted', localPath: '/managed/retained.jpg', remoteDeleted: true })
    const { manager, photos } = createManager({ rows: [current, retained] })
    photos.listLocalMedia.mockReturnValue({ items: [current], total: 1, page: 1, pageSize: 500, totalPages: 1 })

    await manager.scan(ACCOUNT_ID)
    const visible = await manager.list(ACCOUNT_ID, { page: 1, pageSize: 20, status: 'all', type: 'all' })

    expect(photos.listDownloadedForVerification).toHaveBeenCalledWith(ACCOUNT_ID, expect.objectContaining({ page: 1 }))
    expect(photos.setLocalFileStatus).toHaveBeenCalledWith(ACCOUNT_ID, 'retained', 'available', expect.any(String))
    expect(visible.items.map(item => item.id)).toEqual(['available-a'])
  })

  test('local trash clears the database record only after recycle bin succeeds', async () => {
    const { manager, files, photos } = createManager()
    const result = await manager.trash(ACCOUNT_ID, ['available-a'])

    expect(result.succeeded).toEqual(['available-a'])
    expect(files.trashItem).toHaveBeenCalledWith('/managed/a.jpg')
    expect(photos.clearLocalRecord).toHaveBeenCalledWith(ACCOUNT_ID, 'available-a')
  })

  test('failed recycle bin operation keeps the local record', async () => {
    const { manager, files, photos } = createManager()
    files.trashItem.mockRejectedValueOnce(new Error('recycle bin unavailable'))

    const result = await manager.trash(ACCOUNT_ID, ['available-a'])

    expect(result.succeeded).toEqual([])
    expect(result.failed[0]).toMatchObject({ fileId: 'available-a', code: 'local-media:trash_failed' })
    expect(photos.clearLocalRecord).not.toHaveBeenCalled()
  })

  test('redownload rejects available files and submits only missing IDs', async () => {
    const { manager, downloads } = createManager()

    await expect(manager.redownload(ACCOUNT_ID, ['available-a'])).rejects.toMatchObject({ code: 'local-media:file_not_missing' })
    await expect(manager.redownload(ACCOUNT_ID, ['missing-a'])).resolves.toEqual({ taskId: 'task-1' })
    expect(downloads.start).toHaveBeenCalledWith(ACCOUNT_ID, ['missing-a'], '/target', 'year-month')
  })

  test('clear records never calls file gateway or cloud deletion', async () => {
    const { manager, files, photos, cloudDelete } = createManager()
    const result = await manager.clearRecords(ACCOUNT_ID, ['missing-a'])

    expect(result.succeeded).toEqual(['missing-a'])
    expect(photos.clearLocalRecord).toHaveBeenCalledWith(ACCOUNT_ID, 'missing-a')
    expect(files.trashItem).not.toHaveBeenCalled()
    expect(cloudDelete.execute).not.toHaveBeenCalled()
  })

  test('delete-both rejects invalid confirmation without calling cloud deletion', async () => {
    const { manager, cloudDelete } = createManager({ capability: { canDeleteCloud: true } })

    await expect(manager.deleteBoth(ACCOUNT_ID, ['available-a'], 'delete'))
      .rejects.toMatchObject({ code: 'local-media:confirmation_invalid' })
    expect(cloudDelete.execute).not.toHaveBeenCalled()
  })

  test('delete-both rejects when provider capability is disabled without calling cloud deletion', async () => {
    const { manager, cloudDelete } = createManager()

    await expect(manager.deleteBoth(ACCOUNT_ID, ['available-a'], 'DELETE'))
      .rejects.toMatchObject({ code: 'local-media:cloud_delete_unsupported' })
    expect(cloudDelete.execute).not.toHaveBeenCalled()
  })
})
