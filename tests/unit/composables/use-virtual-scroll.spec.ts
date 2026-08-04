import { describe, test, expect, beforeEach, vi } from 'vitest'
import { ref } from 'vue'
import { createPinia, setActivePinia } from 'pinia'
import { useVirtualScroll } from '@/composables/use-virtual-scroll'
import { usePhotoStore } from '@/stores/photo-store'
import type { PhotoMetadata, ElectronAPI, PaginatedResult } from '@shared/ipc-types'

function mockElectronAPI(): ElectronAPI {
  return {
    auth: { login: vi.fn(), verify2FA: vi.fn(), logout: vi.fn() },
    account: { list: vi.fn(), switch: vi.fn(), remove: vi.fn() },
    photo: { list: vi.fn(), albums: vi.fn(), thumbnail: vi.fn(), detail: vi.fn() },
    download: {
      start: vi.fn(),
      pause: vi.fn(),
      resume: vi.fn(),
      cancel: vi.fn(),
      retryFailed: vi.fn(),
    },
    sync: { start: vi.fn(), confirm: vi.fn() },
    delete: { execute: vi.fn() },
    system: {
      selectDirectory: vi.fn(),
      getDiskSpace: vi.fn(),
      getStorageInfo: vi.fn(),
    },
    settings: { get: vi.fn(), update: vi.fn() },
    history: { list: vi.fn(), detail: vi.fn() },
  } as unknown as ElectronAPI
}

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

function pageOf(items: PhotoMetadata[]): PaginatedResult<PhotoMetadata> {
  return {
    items,
    total: items.length,
    page: 1,
    pageSize: 200,
    totalPages: 1,
  }
}

describe('useVirtualScroll', () => {
  test('renders only visible rows plus 2 buffer rows above and below', () => {
    const total = ref(1000)
    const scrollTop = ref(1000)
    const { startIndex, endIndex } = useVirtualScroll({
      total,
      containerWidth: ref(100),
      columns: ref(1),
      viewportHeight: ref(500),
      scrollTop,
    })

    // rowHeight = 100 / 1 = 100
    // 可视行：10..14 (5 行, viewportHeight/rowHeight = 5)
    // 含上下各 2 行缓冲：8..16
    expect(startIndex.value).toBe(8)
    expect(endIndex.value).toBe(16)
  })

  test('requests next page when within 50 items of the bottom', () => {
    const total = ref(200)
    const scrollTop = ref(14500)
    const { needsMore } = useVirtualScroll({
      total,
      containerWidth: ref(100),
      columns: ref(1),
      viewportHeight: ref(500),
      scrollTop,
      preloadThreshold: 50,
    })

    // rowHeight = 100, 可视最后行 = floor(14500/100) + ceil(500/100) - 1 = 145 + 4 = 149
    // 对应条目索引 (149+1)*1 = 150, 剩余 200 - 150 = 50, 在阈值内
    expect(needsMore.value).toBe(true)
  })

  test('uses a 20 item preloading threshold by default', () => {
    const { needsMore } = useVirtualScroll({
      total: ref(200),
      containerWidth: ref(100),
      columns: ref(1),
      viewportHeight: ref(500),
      scrollTop: ref(17000),
    })

    expect(needsMore.value).toBe(false)
  })

  test('does not request next page when far from bottom', () => {
    const total = ref(200)
    const scrollTop = ref(0)
    const { needsMore } = useVirtualScroll({
      total,
      containerWidth: ref(100),
      columns: ref(1),
      viewportHeight: ref(500),
      scrollTop,
      preloadThreshold: 50,
    })

    // 可视最后行 4, 对应条目 5; 剩余 195; 不在阈值内
    expect(needsMore.value).toBe(false)
  })

  test('computes dynamic row height based on container width and columns', () => {
    const containerWidth = ref(1200)
    const columns = ref(4)
    const { rowHeight } = useVirtualScroll({
      total: ref(100),
      containerWidth,
      columns,
      viewportHeight: ref(500),
      scrollTop: ref(0),
    })

    expect(rowHeight.value).toBe(300) // 1200 / 4

    containerWidth.value = 600
    expect(rowHeight.value).toBe(150) // 600 / 4

    columns.value = 6
    expect(rowHeight.value).toBe(100) // 600 / 6
  })

  test('clamps startIndex to non-negative and endIndex to totalRows-1', () => {
    // total=3, viewportHeight=500 → visibleCount=5 > totalRows，会触发 clamp
    const { startIndex, endIndex, totalRows } = useVirtualScroll({
      total: ref(3),
      containerWidth: ref(100),
      columns: ref(1),
      viewportHeight: ref(500),
      scrollTop: ref(0),
      bufferSize: ref(2),
    })

    expect(startIndex.value).toBe(0) // clamp 自 -2
    expect(totalRows.value).toBe(3)
    expect(endIndex.value).toBe(totalRows.value - 1) // clamp 自 6
  })
})

describe('photoStore isolation on account/filter change', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    window.electronAPI = mockElectronAPI()
  })

  test('clears photos and selection when switching account', async () => {
    const firstLoad: PaginatedResult<PhotoMetadata> = pageOf([
      makePhoto({ id: 'p1', remoteId: 'r1' }),
      makePhoto({ id: 'p2', remoteId: 'r2' }),
    ])
    const empty: PaginatedResult<PhotoMetadata> = pageOf([])
    ;(window.electronAPI.photo.list as ReturnType<typeof vi.fn>)
      .mockResolvedValueOnce(firstLoad)
      .mockResolvedValueOnce(empty)

    const store = usePhotoStore()
    await store.loadPhotos('acc-1')
    store.toggleSelect('p1')
    store.toggleSelect('p2')

    expect(store.photos).toHaveLength(2)
    expect(store.selectedIds.size).toBe(2)

    await store.switchAccount('acc-2')

    expect(store.currentAccountId).toBe('acc-2')
    expect(store.photos).toHaveLength(0)
    expect(store.selectedIds.size).toBe(0)
  })

  test('clears photos and selection when filter changes', async () => {
    const initial: PaginatedResult<PhotoMetadata> = pageOf([
      makePhoto({ id: 'p1', remoteId: 'r1' }),
      makePhoto({ id: 'p2', remoteId: 'r2' }),
    ])
    const afterFilter: PaginatedResult<PhotoMetadata> = pageOf([
      makePhoto({ id: 'p3', remoteId: 'r3' }),
    ])
    ;(window.electronAPI.photo.list as ReturnType<typeof vi.fn>)
      .mockResolvedValueOnce(initial)
      .mockResolvedValueOnce(afterFilter)

    const store = usePhotoStore()
    await store.loadPhotos('acc-1')
    store.toggleSelect('p1')
    store.toggleSelect('p2')
    expect(store.selectedIds.size).toBe(2)

    await store.setFilter({ type: 'photo' })

    expect(store.selectedIds.size).toBe(0)
    expect(store.photos).toHaveLength(1)
    expect(store.photos[0].id).toBe('p3')
  })
})
