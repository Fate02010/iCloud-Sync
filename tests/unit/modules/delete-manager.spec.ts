import { describe, test, expect, vi } from 'vitest'
import { DeleteManager } from '@electron/modules/delete/delete-manager'
import { DeleteError } from '@electron/modules/delete/delete-types'
import type { DeleteManagerDeps } from '@electron/modules/delete/delete-types'
import type { PhotoIndexRow, PhotoIndexInput } from '@electron/database/repositories/photo-index-repo'
import type { StorageInfo } from '@shared/ipc-types'

const ACCOUNT_ID = 'acc-1'

function makePhotoRow(overrides: Partial<PhotoIndexRow> = {}): PhotoIndexRow {
  return {
    id: 'p1',
    accountId: ACCOUNT_ID,
    remoteId: 'r1',
    filename: 'photo.jpg',
    fileType: 'photo',
    mimeType: 'image/jpeg',
    fileSize: 1024,
    width: 100,
    height: 100,
    takenAt: '2024-01-01T00:00:00.000Z',
    albumId: null,
    localPath: '/tmp/photo.jpg',
    checksum: null,
    downloaded: true,
    localFileStatus: 'available',
    localCheckedAt: '2024-01-01T00:00:00.000Z',
    remoteDeleted: false,
    remoteDeletedAt: null,
    createdAt: '2024-01-01T00:00:00.000Z',
    updatedAt: '2024-01-01T00:00:00.000Z',
    ...overrides,
  }
}

function makeStorageInfo(): StorageInfo {
  return { total: 100, used: 50, photos: 30, videos: 10, other: 10, free: 50 }
}

interface Mocks {
  manager: DeleteManager
  photoSource: {
    findById: ReturnType<typeof vi.fn>
    upsert: ReturnType<typeof vi.fn>
  }
  provider: {
    deletePhotos: ReturnType<typeof vi.fn>
    getStorageInfo: ReturnType<typeof vi.fn>
  }
  sendEvent: ReturnType<typeof vi.fn>
}

function createMocks(options: {
  photos?: PhotoIndexRow[]
  /** id -> success；默认全部成功 */
  deleteResults?: Map<string, boolean>
  storageInfo?: StorageInfo
} = {}): Mocks {
  const photosById = new Map((options.photos ?? []).map((p) => [p.id, p]))
  const photoSource = {
    findById: vi.fn((_accountId: string, id: string) => photosById.get(id)),
    upsert: vi.fn(),
  }
  const deleteResults = options.deleteResults ?? new Map<string, boolean>()
  const provider = {
    deletePhotos: vi.fn(async (ids: string[]) =>
      ids.map((id) => ({
        fileId: id,
        success: deleteResults.get(id) ?? true,
      })),
    ),
    getStorageInfo: vi.fn(async () => options.storageInfo ?? makeStorageInfo()),
  }
  const sendEvent = vi.fn()

  const deps: DeleteManagerDeps = {
    photoSource,
    provider,
    sendEvent,
  }
  const manager = new DeleteManager(deps)

  return { manager, photoSource, provider, sendEvent }
}

describe('DeleteManager.deletePhotos', () => {
  test('rejects a photo that is not locally downloaded', async () => {
    const mocks = createMocks({
      photos: [makePhotoRow({ id: 'p1', downloaded: false })],
    })

    await expect(mocks.manager.deletePhotos(ACCOUNT_ID, ['p1']))
      .rejects.toMatchObject({ code: 'delete:not_backed_up' })

    expect(mocks.provider.deletePhotos).not.toHaveBeenCalled()
    expect(mocks.sendEvent).not.toHaveBeenCalled()
  })

  test('does not call provider or send events when aborted before start', async () => {
    const mocks = createMocks({
      photos: [makePhotoRow({ id: 'p1' })],
    })
    const controller = new AbortController()
    controller.abort()

    await mocks.manager.deletePhotos(ACCOUNT_ID, ['p1'], controller.signal)

    expect(mocks.provider.deletePhotos).not.toHaveBeenCalled()
    expect(mocks.sendEvent).not.toHaveBeenCalled()
  })

  test('batches by 50 items when calling provider', async () => {
    const photos = Array.from({ length: 120 }, (_, i) =>
      makePhotoRow({ id: `p${i}`, remoteId: `r${i}` }),
    )
    const mocks = createMocks({ photos })

    await mocks.manager.deletePhotos(
      ACCOUNT_ID,
      photos.map((p) => p.id),
    )

    expect(mocks.provider.deletePhotos).toHaveBeenCalledTimes(3)
    const calls = mocks.provider.deletePhotos.mock.calls as unknown as string[][]
    expect(calls[0][0]).toHaveLength(50)
    expect(calls[1][0]).toHaveLength(50)
    expect(calls[2][0]).toHaveLength(20)
  })

  test('marks successfully deleted photos with remote_deleted=1', async () => {
    const photos = [
      makePhotoRow({ id: 'p1', remoteId: 'r1' }),
      makePhotoRow({ id: 'p2', remoteId: 'r2' }),
    ]
    const mocks = createMocks({ photos })

    await mocks.manager.deletePhotos(ACCOUNT_ID, ['p1', 'p2'])

    expect(mocks.photoSource.upsert).toHaveBeenCalledTimes(2)
    for (const call of mocks.photoSource.upsert.mock.calls) {
      const input = call[1] as PhotoIndexInput
      expect(input.remoteDeleted).toBe(true)
    }
  })

  test('preserves failed items and aggregates them in result', async () => {
    const photos = [
      makePhotoRow({ id: 'p1', remoteId: 'r1' }),
      makePhotoRow({ id: 'p2', remoteId: 'r2' }),
      makePhotoRow({ id: 'p3', remoteId: 'r3' }),
    ]
    const deleteResults = new Map<string, boolean>([
      ['p1', true],
      ['p2', false],
      ['p3', true],
    ])
    const mocks = createMocks({ photos, deleteResults })

    const result = await mocks.manager.deletePhotos(ACCOUNT_ID, ['p1', 'p2', 'p3'])

    // p2 不应被标记为 remote_deleted
    const upsertedIds = mocks.photoSource.upsert.mock.calls.map(
      (call) => (call[1] as PhotoIndexInput).id,
    )
    expect(upsertedIds).toEqual(['p1', 'p3'])
    expect(result.failed).toBe(1)
    expect(result.errors).toHaveLength(1)
    expect(result.errors[0].fileId).toBe('p2')
  })

  test('refreshes storage info and emits delete:result after completion', async () => {
    const mocks = createMocks({
      photos: [makePhotoRow({ id: 'p1' })],
      storageInfo: makeStorageInfo(),
    })

    const result = await mocks.manager.deletePhotos(ACCOUNT_ID, ['p1'])

    expect(mocks.provider.getStorageInfo).toHaveBeenCalledWith(ACCOUNT_ID)
    expect(mocks.sendEvent).toHaveBeenCalledWith(
      'delete:result',
      expect.objectContaining({
        total: 1,
        deleted: 1,
        failed: 0,
      }),
    )
    expect(result.total).toBe(1)
    expect(result.deleted).toBe(1)
  })
})

describe('DeleteManager.execute', () => {
  test('alias execute calls deletePhotos with same arguments', async () => {
    const mocks = createMocks({
      photos: [makePhotoRow({ id: 'p1' })],
    })
    const spy = vi.spyOn(mocks.manager, 'deletePhotos')

    const result = await mocks.manager.execute(ACCOUNT_ID, ['p1'])

    expect(spy).toHaveBeenCalledWith(ACCOUNT_ID, ['p1'])
    expect(result.total).toBe(1)
    expect(result.deleted).toBe(1)
  })
})

describe('DeleteError', () => {
  test('carries code for IPC serialization', () => {
    const err = new DeleteError('delete:not_backed_up', 'photo not downloaded')
    expect(err.code).toBe('delete:not_backed_up')
    expect(err.message).toBe('photo not downloaded')
    expect(err instanceof Error).toBe(true)
  })
})
