import { beforeEach, describe, expect, test, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { useLocalMediaStore } from '@/stores/local-media-store'
import type { LocalMediaItem, PaginatedResult } from '@shared/ipc-types'

const api = {
  list: vi.fn<() => Promise<PaginatedResult<LocalMediaItem>>>(async () => ({ items: [], total: 0, page: 1, pageSize: 50, totalPages: 1 })),
  summary: vi.fn(async () => ({ availableItems: 0, missingItems: 0, availableBytes: 0, lastCheckedAt: null })),
  capabilities: vi.fn(async () => ({ canDeleteCloud: false, reason: 'disabled' })),
  scan: vi.fn(async () => ({ total: 0, succeeded: [], failed: [], remoteDeleted: [], localTrashed: [] })),
  redownload: vi.fn(async () => ({ taskId: 'task-1' })),
  clearRecords: vi.fn(async () => ({ total: 0, succeeded: [], failed: [], remoteDeleted: [], localTrashed: [] })),
  trash: vi.fn(async () => ({ total: 0, succeeded: [], failed: [], remoteDeleted: [], localTrashed: [] })),
  deleteBoth: vi.fn(async () => ({ total: 0, succeeded: [], failed: [], remoteDeleted: [], localTrashed: [] })),
  showInFolder: vi.fn(async () => undefined),
}

beforeEach(() => {
  setActivePinia(createPinia())
  Object.assign(window, { electronAPI: { localMedia: api } })
  vi.clearAllMocks()
})

describe('local media store', () => {
  test('以全部状态和全部类型加载第一页', async () => {
    const store = useLocalMediaStore()
    await store.load()
    expect(api.list).toHaveBeenCalledWith({ page: 1, pageSize: 50, status: 'all', type: 'all' })
    expect(api.summary).toHaveBeenCalledOnce()
    expect(api.capabilities).toHaveBeenCalledOnce()
  })

  test('加载更多时按 ID 去重并递增页码', async () => {
    api.list
      .mockResolvedValueOnce({ items: [{ id: 'a', filename: 'a.jpg', fileType: 'photo', fileSize: 1, downloaded: true, localPath: '/a', localFileStatus: 'available', localCheckedAt: null, remoteId: 'ra', mimeType: 'image/jpeg', width: 1, height: 1, takenAt: '2025-01-01' }] as LocalMediaItem[], total: 2, page: 1, pageSize: 50, totalPages: 2 })
      .mockResolvedValueOnce({ items: [{ id: 'a', filename: 'a.jpg', fileType: 'photo', fileSize: 1, downloaded: true, localPath: '/a', localFileStatus: 'available', localCheckedAt: null, remoteId: 'ra', mimeType: 'image/jpeg', width: 1, height: 1, takenAt: '2025-01-01' }, { id: 'b', filename: 'b.jpg', fileType: 'photo', fileSize: 2, downloaded: true, localPath: '/b', localFileStatus: 'missing', localCheckedAt: null, remoteId: 'rb', mimeType: 'image/jpeg', width: 1, height: 1, takenAt: '2024-12-01' }] as LocalMediaItem[], total: 2, page: 2, pageSize: 50, totalPages: 2 })
    const store = useLocalMediaStore()
    await store.load()
    await store.loadMore()
    expect(api.list).toHaveBeenLastCalledWith({ page: 2, pageSize: 50, status: 'all', type: 'all' })
    expect(store.items.map(item => item.id)).toEqual(['a', 'b'])
  })

  test('设置时间范围后从第一页重新加载', async () => {
    const store = useLocalMediaStore()

    await store.setDateRange('2025-01-01', '2026-01-01')

    expect(api.list).toHaveBeenCalledWith({
      page: 1,
      pageSize: 50,
      status: 'all',
      type: 'all',
      dateFrom: '2025-01-01',
      dateTo: '2026-01-01',
    })
  })
})
