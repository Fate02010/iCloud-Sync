import { describe, test, expect, vi } from 'vitest'
import { PhotoService } from '@electron/modules/photo/photo-service'
import type { PreviewCache } from '@electron/utils/preview-cache'
import { FakeProvider } from '@electron/platform/fake-provider'
import type {
  PhotoMetadata,
  Album,
  PaginatedResult,
} from '@shared/ipc-types'
import type { PhotoIndexRow } from '@electron/database/repositories/photo-index-repo'
import type { AlbumRow } from '@electron/database/repositories/album-repo'

const ACCOUNT_ID = 'acc-1'
const OTHER_ACCOUNT_ID = 'acc-2'
const PHOTO_ID = 'photo-1'

function makePhoto(overrides: Partial<PhotoMetadata> = {}): PhotoMetadata {
  return {
    id: 'photo-1',
    remoteId: 'remote-1',
    filename: 'photo.jpg',
    fileType: 'photo',
    mimeType: 'image/jpeg',
    fileSize: 1024,
    width: 100,
    height: 100,
    takenAt: '2024-01-01T00:00:00.000Z',
    downloaded: false,
    ...overrides,
  }
}

function makePhotoRow(overrides: Partial<PhotoIndexRow> = {}): PhotoIndexRow {
  return {
    id: 'photo-1',
    accountId: ACCOUNT_ID,
    remoteId: 'remote-1',
    filename: 'photo.jpg',
    fileType: 'photo',
    mimeType: 'image/jpeg',
    fileSize: 1024,
    width: 100,
    height: 100,
    takenAt: '2024-01-01T00:00:00.000Z',
    albumId: null,
    localPath: null,
    checksum: null,
    downloaded: false,
    localFileStatus: 'unknown',
    localCheckedAt: null,
    remoteDeleted: false,
    remoteDeletedAt: null,
    createdAt: '2024-01-01T00:00:00.000Z',
    updatedAt: '2024-01-01T00:00:00.000Z',
    ...overrides,
  }
}

function makeAlbum(overrides: Partial<Album> = {}): Album {
  return {
    id: 'album-1',
    remoteId: 'remote-album-1',
    name: 'Album 1',
    photoCount: 10,
    source: 'user',
    ...overrides,
  }
}

function makeAlbumRow(overrides: Partial<AlbumRow> = {}): AlbumRow {
  return {
    id: 'album-1',
    accountId: ACCOUNT_ID,
    remoteId: 'remote-album-1',
    name: 'Album 1',
    photoCount: 10,
    source: 'user',
    createdAt: '2024-01-01T00:00:00.000Z',
    ...overrides,
  }
}

function emptyPage(page = 1, pageSize = 200): PaginatedResult<PhotoIndexRow> {
  return { items: [], total: 0, page, pageSize, totalPages: 1 }
}

interface Mocks {
  photoRepo: {
    upsert: ReturnType<typeof vi.fn>
    list: ReturnType<typeof vi.fn>
    findById: ReturnType<typeof vi.fn>
    findByRemoteId: ReturnType<typeof vi.fn>
    summary: ReturnType<typeof vi.fn>
  }
  albumRepo: {
    upsert: ReturnType<typeof vi.fn>
    list: ReturnType<typeof vi.fn>
  }
  provider: FakeProvider
  previewCache: {
    get: ReturnType<typeof vi.fn<PreviewCache['get']>>
    set: ReturnType<typeof vi.fn<PreviewCache['set']>>
    clear: ReturnType<typeof vi.fn<PreviewCache['clear']>>
    setMaxBytes: ReturnType<typeof vi.fn<PreviewCache['setMaxBytes']>>
  }
  service: PhotoService
}

function createMocks(options: {
  photos?: PhotoMetadata[]
  albums?: Album[]
  localPhotos?: PaginatedResult<PhotoIndexRow>
  localAlbums?: AlbumRow[]
} = {}): Mocks {
  const photoRepo = {
    upsert: vi.fn(),
    list: vi.fn().mockReturnValue(options.localPhotos ?? emptyPage()),
    findById: vi.fn(),
    findByRemoteId: vi.fn(),
    summary: vi.fn().mockReturnValue({
      indexedItems: 3,
      indexedPhotos: 2,
      indexedVideos: 1,
      downloadedItems: 1,
      downloadedBytes: 1024,
    }),
  }
  const albumRepo = {
    upsert: vi.fn(),
    list: vi.fn().mockReturnValue(options.localAlbums ?? []),
  }
  const provider = new FakeProvider({
    photos: options.photos ?? [],
    albums: options.albums ?? [],
    thumbnailBuffer: Buffer.from([0xff, 0xd8, 0xff, 0xd9]),
  })
  const previewCache = {
    get: vi.fn<PreviewCache['get']>(),
    set: vi.fn<PreviewCache['set']>(),
    clear: vi.fn<PreviewCache['clear']>(),
    setMaxBytes: vi.fn<PreviewCache['setMaxBytes']>(),
  }
  const service = new PhotoService({
    photoRepo,
    albumRepo,
    provider,
    previewCache,
  })
  return { photoRepo, albumRepo, provider, previewCache, service }
}

describe('PhotoService.getPhotoList', () => {
  test('starts an explicit full catalog refresh without replacing the current page', async () => {
    const refresh = vi.fn().mockResolvedValue(undefined)
    const mocks = createMocks()
    const service = new PhotoService({
      photoRepo: mocks.photoRepo,
      albumRepo: mocks.albumRepo,
      provider: mocks.provider,
      previewCache: mocks.previewCache,
      coordinator: { list: vi.fn(), refresh },
    } as ConstructorParameters<typeof PhotoService>[0])

    await service.refreshCatalog(ACCOUNT_ID)

    expect(refresh).toHaveBeenCalledWith(ACCOUNT_ID)
  })

  test('starts the shared full catalog scan after returning the first page', async () => {
    const backgroundScan = vi.fn().mockResolvedValue(undefined)
    const mocks = createMocks()
    const coordinator = {
      list: vi.fn().mockResolvedValue({
        items: [makePhoto()], total: 1, page: 1, pageSize: 20, totalPages: 1,
        completeness: 'partial' as const, source: 'cold-start' as const,
        catalog: { status: 'partial' as const, strategy: 'sequential' as const, scope: 'library', indexedCount: 1, scannedCount: 1 },
      }),
      startBackgroundScan: backgroundScan,
    }
    const service = new PhotoService({
      photoRepo: mocks.photoRepo,
      albumRepo: mocks.albumRepo,
      provider: mocks.provider,
      previewCache: mocks.previewCache,
      coordinator,
    } as ConstructorParameters<typeof PhotoService>[0])

    const result = await service.getPhotoList(ACCOUNT_ID, { page: 1, pageSize: 20 })
    await Promise.resolve()

    expect(result.completeness).toBe('partial')
    expect(backgroundScan).toHaveBeenCalledWith(ACCOUNT_ID)
  })

  test('returns a cloud page immediately instead of indexing the whole library', async () => {
    const first = makePhoto({ id: 'first', remoteId: 'remote-first' })
    const mocks = createMocks()
    const getPhotoPage = vi.fn().mockResolvedValue({ items: [first], hasMore: true })
    Object.assign(mocks.provider, { getPhotoPage })

    const result = await mocks.service.getPhotoList(ACCOUNT_ID, { page: 1, pageSize: 200 })

    expect(getPhotoPage).toHaveBeenCalledWith(ACCOUNT_ID, { page: 1, pageSize: 200 })
    expect(mocks.photoRepo.list).not.toHaveBeenCalled()
    expect(mocks.photoRepo.upsert).toHaveBeenCalledWith(ACCOUNT_ID, expect.objectContaining({ id: 'first' }))
    expect(result).toMatchObject({ items: [first], page: 1, pageSize: 200, total: 201, totalPages: 2 })
  })

  test('fetches from provider and upserts when local index is empty', async () => {
    const photo = makePhoto({ id: 'p1', remoteId: 'r1' })
    const localEmpty = emptyPage()
    const localAfterUpsert: PaginatedResult<PhotoIndexRow> = {
      items: [makePhotoRow({ id: 'p1', remoteId: 'r1' })],
      total: 1,
      page: 1,
      pageSize: 200,
      totalPages: 1,
    }

    const mocks = createMocks({ photos: [photo] })
    mocks.photoRepo.list
      .mockReturnValueOnce(localEmpty)
      .mockReturnValueOnce(localAfterUpsert)

    const result = await mocks.service.getPhotoList(ACCOUNT_ID, { page: 1, pageSize: 200 })

    expect(mocks.photoRepo.upsert).toHaveBeenCalledWith(
      ACCOUNT_ID,
      expect.objectContaining({ id: 'p1', remoteId: 'r1' }),
    )
    expect(result.items).toHaveLength(1)
    expect(result.items[0].id).toBe('p1')
  })

  test('returns from DB directly when local index has data', async () => {
    const row = makePhotoRow()
    const localResult: PaginatedResult<PhotoIndexRow> = {
      items: [row],
      total: 1,
      page: 1,
      pageSize: 200,
      totalPages: 1,
    }

    const mocks = createMocks({ localPhotos: localResult })

    const result = await mocks.service.getPhotoList(ACCOUNT_ID, { page: 1, pageSize: 200 })

    expect(mocks.photoRepo.upsert).not.toHaveBeenCalled()
    expect(result.items).toHaveLength(1)
    expect(result.items[0].id).toBe(row.id)
  })

  test('uses page size of 200 by default', async () => {
    const mocks = createMocks({
      localPhotos: {
        items: [makePhotoRow()],
        total: 1,
        page: 1,
        pageSize: 200,
        totalPages: 1,
      },
    })

    await mocks.service.getPhotoList(ACCOUNT_ID, { page: 1, pageSize: 200 })

    expect(mocks.photoRepo.list).toHaveBeenCalledWith(
      ACCOUNT_ID,
      expect.objectContaining({ pageSize: 200 }),
    )
  })

  test('passes page parameter correctly (page 2)', async () => {
    const mocks = createMocks({
      localPhotos: {
        items: [makePhotoRow()],
        total: 1,
        page: 2,
        pageSize: 200,
        totalPages: 1,
      },
    })

    await mocks.service.getPhotoList(ACCOUNT_ID, { page: 2, pageSize: 200 })

    expect(mocks.photoRepo.list).toHaveBeenCalledWith(
      ACCOUNT_ID,
      expect.objectContaining({ page: 2 }),
    )
  })

  test('forwards date and media filters to the local index', async () => {
    const mocks = createMocks({
      localPhotos: {
        items: [makePhotoRow()],
        total: 1,
        page: 1,
        pageSize: 200,
        totalPages: 1,
      },
    })

    await mocks.service.getPhotoList(ACCOUNT_ID, {
      page: 1,
      pageSize: 200,
      type: 'photo',
      albumId: 'album-1',
      year: 2024,
      month: 1,
      dateFrom: '2024-01-01T00:00:00.000Z',
      dateTo: '2024-01-31T23:59:59.999Z',
    })

    expect(mocks.photoRepo.list).toHaveBeenCalledWith(
      ACCOUNT_ID,
      expect.objectContaining({
        type: 'photo',
        albumId: 'album-1',
        year: 2024,
        month: 1,
        dateFrom: '2024-01-01T00:00:00.000Z',
        dateTo: '2024-01-31T23:59:59.999Z',
      }),
    )
  })

  test('respects account boundary by querying only with the given account id', async () => {
    const mocks = createMocks({
      localPhotos: {
        items: [makePhotoRow()],
        total: 1,
        page: 1,
        pageSize: 200,
        totalPages: 1,
      },
    })

    await mocks.service.getPhotoList(ACCOUNT_ID, { page: 1, pageSize: 200 })

    expect(mocks.photoRepo.list).toHaveBeenCalledWith(ACCOUNT_ID, expect.anything())
    for (const call of mocks.photoRepo.list.mock.calls) {
      expect(call[0]).toBe(ACCOUNT_ID)
      expect(call[0]).not.toBe(OTHER_ACCOUNT_ID)
    }
  })
})

describe('PhotoService.getSummary', () => {
  test('returns the account-scoped local cloud library summary', () => {
    const mocks = createMocks()

    expect(mocks.service.getSummary(ACCOUNT_ID)).toEqual({
      indexedItems: 3,
      indexedPhotos: 2,
      indexedVideos: 1,
      downloadedItems: 1,
      downloadedBytes: 1024,
    })
    expect(mocks.photoRepo.summary).toHaveBeenCalledWith(ACCOUNT_ID)
  })
})

describe('PhotoService.getThumbnail', () => {
  test('returns a persisted preview before calling the cloud provider', async () => {
    const mocks = createMocks()
    const dataUrl = 'data:image/jpeg;base64,/9j/2Q=='
    mocks.previewCache.get.mockResolvedValue(dataUrl)

    const spy = vi.spyOn(mocks.provider, 'getThumbnail')

    const result = await mocks.service.getThumbnail(ACCOUNT_ID, PHOTO_ID)

    expect(result).toBe(dataUrl)
    expect(mocks.previewCache.get).toHaveBeenCalledWith(ACCOUNT_ID, PHOTO_ID, 256)
    expect(spy).not.toHaveBeenCalled()
  })

  test('does not render a cached non-JPEG response as a thumbnail', async () => {
    const mocks = createMocks()
    mocks.previewCache.get.mockResolvedValue('data:image/jpeg;base64,bm90LWFuLWltYWdl')
    const providerSpy = vi.spyOn(mocks.provider, 'getThumbnail')

    await expect(mocks.service.getThumbnail(ACCOUNT_ID, PHOTO_ID)).resolves.toMatch(/^data:image\/jpeg;base64,/)
    expect(providerSpy).toHaveBeenCalledWith(PHOTO_ID)
  })

  test('stores a preview without calling downloadOriginal', async () => {
    const mocks = createMocks()
    const spy = vi.spyOn(mocks.provider, 'getThumbnail')
    const originalSpy = vi.spyOn(mocks.provider, 'downloadOriginal')
    mocks.previewCache.get.mockResolvedValue(undefined)

    const result = await mocks.service.getThumbnail(ACCOUNT_ID, PHOTO_ID)

    expect(spy).toHaveBeenCalledWith(PHOTO_ID)
    expect(result).toMatch(/^data:image\/jpeg;base64,/)
    expect(mocks.previewCache.set).toHaveBeenCalledWith(
      ACCOUNT_ID,
      PHOTO_ID,
      256,
      expect.stringMatching(/^data:image\/jpeg;base64,/),
    )
    expect(originalSpy).not.toHaveBeenCalled()
  })

  test('rejects a non-JPEG thumbnail instead of caching a broken image', async () => {
    const mocks = createMocks()
    mocks.previewCache.get.mockResolvedValue(undefined)
    vi.spyOn(mocks.provider, 'getThumbnail').mockResolvedValue(Buffer.from('not-an-image'))

    await expect(mocks.service.getThumbnail(ACCOUNT_ID, PHOTO_ID)).rejects.toThrow('thumbnail response is not a JPEG')
    expect(mocks.previewCache.set).not.toHaveBeenCalled()
  })
})

describe('PhotoService.refreshIndex', () => {
  test('fetches from provider again and upserts each photo', async () => {
    const photos = [
      makePhoto({ id: 'p1', remoteId: 'r1' }),
      makePhoto({ id: 'p2', remoteId: 'r2' }),
    ]
    const mocks = createMocks({ photos })

    await mocks.service.refreshIndex(ACCOUNT_ID)

    expect(mocks.photoRepo.upsert).toHaveBeenCalledTimes(2)
    expect(mocks.photoRepo.upsert).toHaveBeenCalledWith(
      ACCOUNT_ID,
      expect.objectContaining({ id: 'p1', remoteId: 'r1' }),
    )
    expect(mocks.photoRepo.upsert).toHaveBeenCalledWith(
      ACCOUNT_ID,
      expect.objectContaining({ id: 'p2', remoteId: 'r2' }),
    )
  })

  test('continues through provider pages until the final partial page', async () => {
    const firstPage = Array.from({ length: 200 }, (_, index) =>
      makePhoto({ id: `p-${index}`, remoteId: `r-${index}` }),
    )
    const secondPage = [
      makePhoto({ id: 'p-200', remoteId: 'r-200' }),
      makePhoto({ id: 'p-201', remoteId: 'r-201' }),
    ]
    const mocks = createMocks()
    const getPhotoList = vi
      .spyOn(mocks.provider, 'getPhotoList')
      .mockResolvedValueOnce(firstPage)
      .mockResolvedValueOnce(secondPage)

    await mocks.service.refreshIndex(ACCOUNT_ID)

    expect(mocks.photoRepo.upsert).toHaveBeenCalledTimes(202)
    expect(getPhotoList).toHaveBeenNthCalledWith(1, ACCOUNT_ID, {
      page: 1,
      pageSize: 200,
      accountId: ACCOUNT_ID,
    })
    expect(getPhotoList).toHaveBeenNthCalledWith(2, ACCOUNT_ID, {
      page: 2,
      pageSize: 200,
      accountId: ACCOUNT_ID,
    })
  })
})

describe('PhotoService.getAlbums', () => {
  test('fetches from provider and upserts when local albums empty', async () => {
    const album = makeAlbum({ id: 'a1', remoteId: 'ar1' })
    const mocks = createMocks({ albums: [album] })
    mocks.albumRepo.list
      .mockReturnValueOnce([])
      .mockReturnValueOnce([makeAlbumRow({ id: 'a1', remoteId: 'ar1' })])

    const result = await mocks.service.getAlbums(ACCOUNT_ID)

    expect(mocks.albumRepo.upsert).toHaveBeenCalledWith(
      ACCOUNT_ID,
      expect.objectContaining({ id: 'a1', remoteId: 'ar1' }),
    )
    expect(result).toHaveLength(1)
    expect(result[0].id).toBe('a1')
  })

  test('returns from DB directly when local albums exist', async () => {
    const row = makeAlbumRow()
    const mocks = createMocks({ localAlbums: [row] })

    const result = await mocks.service.getAlbums(ACCOUNT_ID)

    expect(mocks.albumRepo.upsert).not.toHaveBeenCalled()
    expect(result).toHaveLength(1)
    expect(result[0].id).toBe(row.id)
  })
})
