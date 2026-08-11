import { beforeEach, describe, expect, test, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { usePhotoStore, type PhotoFilter } from '@/stores/photo-store'
import type { PaginatedResult, PhotoListOptions, PhotoMetadata } from '@shared/ipc-types'

const list = vi.fn<(options: PhotoListOptions) => Promise<PaginatedResult<PhotoMetadata>>>(async () => ({
  items: [],
  total: 0,
  page: 1,
  pageSize: 200,
  totalPages: 1,
}))

beforeEach(() => {
  setActivePinia(createPinia())
  list.mockReset()
  list.mockResolvedValue({ items: [], total: 0, page: 1, pageSize: 20, totalPages: 1 })
  Object.assign(window, {
    electronAPI: {
      photo: { list },
    },
  })
})

describe('photoStore filters', () => {
  test('loads cloud metadata in pages of 20', async () => {
    const store = usePhotoStore()

    await store.loadPhotos('account-1')

    expect(list).toHaveBeenCalledWith(expect.objectContaining({
      page: 1,
      pageSize: 20,
    }))
  })

  test('forwards date range filters to the typed photo IPC request', async () => {
    const store = usePhotoStore()
    await store.loadPhotos('account-1')
    list.mockClear()

    await store.setFilter({
      dateFrom: '2024-01-01T00:00:00.000Z',
      dateTo: '2024-01-31T23:59:59.999Z',
    } as PhotoFilter)

    expect(list).toHaveBeenCalledWith(expect.objectContaining({
      dateFrom: '2024-01-01T00:00:00.000Z',
      dateTo: '2024-01-31T23:59:59.999Z',
    }))
  })

  test('keeps the latest cloud total after loading another page', async () => {
    list
      .mockResolvedValueOnce({ ...page(0, 21, 1), nextCursor: 'cursor-1' })
      .mockResolvedValueOnce(page(20, 41, 2))
    const store = usePhotoStore()

    await store.loadPhotos('account-1')
    await store.loadMore()

    expect(store.photos).toHaveLength(40)
    expect(store.total).toBe(41)
    expect(list).toHaveBeenLastCalledWith(expect.objectContaining({ page: 2, pageSize: 20 }))
  })

  test('continues only while the catalog returns an opaque next cursor', async () => {
    list
      .mockResolvedValueOnce({ ...page(0, 20, 1), completeness: 'partial', nextCursor: 'cursor-1' })
      .mockResolvedValueOnce({ ...page(20, 40, 2), completeness: 'partial' })
    const store = usePhotoStore()

    await store.loadPhotos('account-1')
    await store.loadMore()
    await store.loadMore()

    expect(list).toHaveBeenNthCalledWith(2, expect.objectContaining({ page: 2, cursor: 'cursor-1' }))
    expect(list).toHaveBeenCalledTimes(2)
  })

  test('keeps one photo per remote identity across and within appended pages', async () => {
    list
      .mockResolvedValueOnce({
        items: [photo(1), photo(2)],
        total: 3,
        page: 1,
        pageSize: 20,
        totalPages: 1,
        nextCursor: 'cursor-1',
      })
      .mockResolvedValueOnce({
        items: [
          { ...photo(20), remoteId: 'remote-2' },
          photo(3),
          { ...photo(30), remoteId: 'remote-3' },
        ],
        total: 3,
        page: 2,
        pageSize: 20,
        totalPages: 1,
      })
    const store = usePhotoStore()

    await store.loadPhotos('account-1')
    store.toggleSelect('photo-2')
    await store.loadMore()

    expect(store.photos.map(item => item.remoteId)).toEqual(['remote-1', 'remote-2', 'remote-3'])
    expect(new Set(store.photos.map(item => item.remoteId)).size).toBe(store.photos.length)
    expect(store.selectedIds).toEqual(new Set(['photo-2']))
  })

  test('replaces stale appended data and invalid selections when the catalog requests reset', async () => {
    list
      .mockResolvedValueOnce({
        items: [photo(1), photo(2)],
        total: 3,
        page: 1,
        pageSize: 20,
        totalPages: 1,
        nextCursor: 'old-cursor',
      })
      .mockResolvedValueOnce({
        items: [photo(3), { ...photo(30), remoteId: 'remote-3' }],
        total: 1,
        page: 1,
        pageSize: 20,
        totalPages: 1,
        nextCursor: 'new-cursor',
        resetRequired: true,
        resetReason: 'catalog-revision-changed',
      })
    const store = usePhotoStore()

    await store.loadPhotos('account-1')
    store.selectAll(['photo-1', 'photo-2'])
    await store.loadMore()

    expect(store.photos.map(item => item.remoteId)).toEqual(['remote-3'])
    expect(store.selectedIds).toEqual(new Set())
    expect(store.currentPage).toBe(1)
    expect(store.nextCursor).toBe('new-cursor')
  })
})

function page(start: number, total: number, currentPage: number) {
  return {
    items: Array.from({ length: 20 }, (_, index) => photo(start + index)),
    total,
    page: currentPage,
    pageSize: 20,
    totalPages: Math.ceil(total / 20),
  }
}

function photo(index: number): PhotoMetadata {
  return {
    id: `photo-${index}`,
    remoteId: `remote-${index}`,
    filename: `photo-${index}.jpg`,
    fileType: 'photo',
    mimeType: 'image/jpeg',
    fileSize: 1024,
    width: 100,
    height: 100,
    takenAt: '2026-08-03T00:00:00.000Z',
    downloaded: false,
  }
}
