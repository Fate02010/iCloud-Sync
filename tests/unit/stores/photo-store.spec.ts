import { beforeEach, describe, expect, test, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { usePhotoStore, type PhotoFilter } from '@/stores/photo-store'

const list = vi.fn(async () => ({
  items: [],
  total: 0,
  page: 1,
  pageSize: 200,
  totalPages: 1,
}))

beforeEach(() => {
  setActivePinia(createPinia())
  list.mockClear()
  Object.assign(window, {
    electronAPI: {
      photo: { list },
    },
  })
})

describe('photoStore filters', () => {
  test('loads cloud metadata in pages of 50', async () => {
    const store = usePhotoStore()

    await store.loadPhotos('account-1')

    expect(list).toHaveBeenCalledWith(expect.objectContaining({
      page: 1,
      pageSize: 50,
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
})
