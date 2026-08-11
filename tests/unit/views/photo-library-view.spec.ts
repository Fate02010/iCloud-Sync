import { beforeEach, describe, expect, test, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { createI18n } from 'vue-i18n'
import { createMemoryHistory } from 'vue-router'
import { createPinia, setActivePinia } from 'pinia'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import PhotoLibraryView from '@/views/photo-library-view.vue'
import { createAppRouter, isAuthenticated } from '@/router'
import { usePhotoStore } from '@/stores/photo-store'
import { useAccountStore } from '@/stores/account-store'
import FilterToolbar from '@/components/photo/filter-toolbar.vue'
import zhCN from '@/locales/zh-CN.json'
import enUS from '@/locales/en-US.json'
import type { PhotoMetadata } from '@shared/ipc-types'

const { invalidateAccount } = vi.hoisted(() => ({
  invalidateAccount: vi.fn(),
}))

vi.mock('@/composables/use-thumbnail-queue', () => ({
  useThumbnailQueue: () => ({ invalidateAccount }),
}))

function makeI18n() {
  return createI18n({
    legacy: false,
    locale: 'zh-CN',
    fallbackLocale: 'en-US',
    messages: { 'zh-CN': zhCN, 'en-US': enUS },
  })
}

beforeEach(() => {
  isAuthenticated.value = true
  Object.assign(window, {
    electronAPI: {
      photo: {
        albums: vi.fn(async () => []),
        list: vi.fn(async () => ({ items: [], total: 0, page: 1, pageSize: 200, totalPages: 1 })),
        refresh: vi.fn(async () => undefined),
      },
    },
    electronEvents: { on: vi.fn(() => () => {}) },
  })
})

describe('PhotoLibraryView', () => {
  test('keeps the non-virtual photo grid inside its own scroll container', async () => {
    const photos = mediaItems(40, 0)
    ;(window.electronAPI.photo.list as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      items: photos,
      total: photos.length,
      page: 1,
      pageSize: photos.length,
      totalPages: 1,
    })
    const pinia = createPinia()
    setActivePinia(pinia)
    useAccountStore().currentAccount = {
      id: 'account-1', appleId: 'test@example.com', displayName: 'Test', status: 'online', isActive: true,
    }
    const router = createAppRouter(createMemoryHistory())
    await router.push('/')
    await router.isReady()

    const wrapper = mount(PhotoLibraryView, {
      global: { plugins: [pinia, router, makeI18n()], stubs: { VirtualScroller: true, PhotoGrid: true, PhotoDetail: true } },
    })

    await vi.waitFor(() => expect(usePhotoStore().photos).toHaveLength(40))
    expect(wrapper.get('[data-testid="photo-grid-scroll"]')).toBeTruthy()
    const source = readFileSync(join(process.cwd(), 'src/views/photo-library-view.vue'), 'utf8')
    expect(source).toMatch(/\.photo-grid-scroll\s*\{[\s\S]*?min-height:\s*0;[\s\S]*?overflow-y:\s*auto;/)
  })

  test('offers a manual next-page action after loading the first cloud page', async () => {
    const firstPage = mediaItems(20, 0)
    const secondPage = mediaItems(20, 20)
    ;(window.electronAPI.photo.list as ReturnType<typeof vi.fn>)
      .mockResolvedValueOnce({ items: firstPage, total: 21, page: 1, pageSize: 20, totalPages: 2, nextCursor: 'cursor-1' })
      .mockResolvedValueOnce({ items: secondPage, total: 41, page: 2, pageSize: 20, totalPages: 3 })
    const pinia = createPinia()
    setActivePinia(pinia)
    useAccountStore().currentAccount = {
      id: 'account-1', appleId: 'test@example.com', displayName: 'Test', status: 'online', isActive: true,
    }
    const router = createAppRouter(createMemoryHistory())
    await router.push('/')
    await router.isReady()

    const wrapper = mount(PhotoLibraryView, {
      global: { plugins: [pinia, router, makeI18n()], stubs: { VirtualScroller: true, PhotoGrid: true, PhotoDetail: true } },
    })

    await vi.waitFor(() => expect(wrapper.get('[data-testid="load-more"]').isVisible()).toBe(true))
    await wrapper.get('[data-testid="load-more"]').trigger('click')
    await vi.waitFor(() => expect(usePhotoStore().photos).toHaveLength(40))
    expect(usePhotoStore().total).toBe(41)
    expect(wrapper.find('[data-testid="load-more"]').exists()).toBe(false)
  })

  test('keeps load more available for a partial catalog even when indexed total equals the visible items', async () => {
    const firstPage = mediaItems(20, 0)
    ;(window.electronAPI.photo.list as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      items: firstPage, total: 20, page: 1, pageSize: 20, totalPages: 1,
      completeness: 'partial', source: 'cold-start', nextCursor: 'opaque-next',
    })
    const pinia = createPinia()
    setActivePinia(pinia)
    useAccountStore().currentAccount = {
      id: 'account-1', appleId: 'test@example.com', displayName: 'Test', status: 'online', isActive: true,
    }
    const router = createAppRouter(createMemoryHistory())
    await router.push('/')
    await router.isReady()

    const wrapper = mount(PhotoLibraryView, {
      global: { plugins: [pinia, router, makeI18n()], stubs: { VirtualScroller: true, PhotoGrid: true, PhotoDetail: true } },
    })

    await vi.waitFor(() => expect(wrapper.get('[data-testid="load-more"]').isVisible()).toBe(true))
  })

  test('clears queued thumbnails when the active account changes', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const accountStore = useAccountStore()
    accountStore.currentAccount = {
      id: 'account-a', appleId: 'a@example.com', displayName: 'A', status: 'online', isActive: true,
    }
    const router = createAppRouter(createMemoryHistory())
    await router.push('/')
    await router.isReady()

    mount(PhotoLibraryView, {
      global: { plugins: [pinia, router, makeI18n()], stubs: { VirtualScroller: true, PhotoGrid: true, PhotoDetail: true } },
    })
    accountStore.currentAccount = {
      id: 'account-b', appleId: 'b@example.com', displayName: 'B', status: 'online', isActive: true,
    }
    await Promise.resolve()

    expect(invalidateAccount).toHaveBeenCalledWith('account-a')
  })

  test('shows a manual load action after the automatic initial load fails', async () => {
    ;(window.electronAPI.photo.list as ReturnType<typeof vi.fn>).mockRejectedValue(new Error('engine request failed: 503'))
    const pinia = createPinia()
    setActivePinia(pinia)
    useAccountStore().currentAccount = {
      id: 'account-1', appleId: 'test@example.com', displayName: 'Test', status: 'online', isActive: true,
    }
    const router = createAppRouter(createMemoryHistory())
    await router.push('/')
    await router.isReady()

    const wrapper = mount(PhotoLibraryView, {
      global: { plugins: [pinia, router, makeI18n()], stubs: { VirtualScroller: true, PhotoGrid: true, PhotoDetail: true } },
    })

    await vi.waitFor(() => expect(wrapper.get('[data-testid="photo-load-error"]').text()).toContain('暂时无法加载云端照片'))
    expect(wrapper.get('[data-testid="photo-load-action"]').text()).toBe('加载照片')
    expect(wrapper.get('[data-testid="photo-load-error"]').text()).not.toContain('503')
  })

  test('shows a locating year state when a filtered cloud catalog request is still partial', async () => {
    ;(window.electronAPI.photo.list as ReturnType<typeof vi.fn>)
      .mockResolvedValueOnce({ items: mediaItems(1, 0), total: 1, page: 1, pageSize: 20, totalPages: 1 })
      .mockResolvedValueOnce({
        items: [],
        total: 0,
        page: 1,
        pageSize: 20,
        totalPages: 1,
        completeness: 'partial',
        source: 'targeted',
        catalog: {
          status: 'locating',
          strategy: 'ranked-date-seek',
          scope: 'library',
          indexedCount: 0,
          scannedCount: 0,
        },
      })
    const pinia = createPinia()
    setActivePinia(pinia)
    useAccountStore().currentAccount = {
      id: 'account-1', appleId: 'test@example.com', displayName: 'Test', status: 'online', isActive: true,
    }
    const router = createAppRouter(createMemoryHistory())
    await router.push('/')
    await router.isReady()

    const wrapper = mount(PhotoLibraryView, {
      global: { plugins: [pinia, router, makeI18n()], stubs: { VirtualScroller: true, PhotoGrid: true, PhotoDetail: true } },
    })

    await vi.waitFor(() => expect(usePhotoStore().photos).toHaveLength(1))
    wrapper.findComponent(FilterToolbar).vm.$emit('apply', { year: 2025 })
    await vi.waitFor(() => expect(wrapper.get('[data-testid="photo-partial-empty"]').text()).toContain('正在定位 2025 年照片'))
    expect(wrapper.get('[data-testid="photo-partial-refresh"]').text()).toBe('刷新')
  })

  test('shows shared full-catalog progress updates without blocking the photo grid', async () => {
    const listeners = new Map<string, (payload: unknown) => void>()
    ;(window.electronEvents.on as ReturnType<typeof vi.fn>).mockImplementation((channel: string, callback: (payload: unknown) => void) => {
      listeners.set(channel, callback)
      return () => listeners.delete(channel)
    })
    ;(window.electronAPI.photo.list as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      items: mediaItems(1, 0), total: 1, page: 1, pageSize: 20, totalPages: 1,
      completeness: 'partial', source: 'cold-start',
      catalog: { status: 'scanning', strategy: 'sequential', scope: 'library', indexedCount: 1, scannedCount: 1 },
    })
    const pinia = createPinia()
    setActivePinia(pinia)
    useAccountStore().currentAccount = {
      id: 'account-1', appleId: 'test@example.com', displayName: 'Test', status: 'online', isActive: true,
    }
    const router = createAppRouter(createMemoryHistory())
    await router.push('/')
    await router.isReady()
    const wrapper = mount(PhotoLibraryView, {
      global: { plugins: [pinia, router, makeI18n()], stubs: { VirtualScroller: true, PhotoGrid: true, PhotoDetail: true } },
    })

    await vi.waitFor(() => expect(usePhotoStore().photos).toHaveLength(1))
    listeners.get('photo:catalog-progress')?.({
      accountId: 'account-1',
      catalog: { status: 'scanning', strategy: 'sequential', scope: 'library', indexedCount: 120, scannedCount: 120 },
    })

    await vi.waitFor(() => expect(wrapper.get('[data-testid="catalog-progress"]').text()).toContain('已扫描 120 项'))
    expect(wrapper.find('[data-testid="photo-grid-scroll"]').exists()).toBe(true)
  })

  test('refreshes the cloud list from the toolbar after the initial load succeeds', async () => {
    ;(window.electronAPI.photo.list as ReturnType<typeof vi.fn>)
      .mockResolvedValueOnce({ items: mediaItems(1, 0), total: 1, page: 1, pageSize: 20, totalPages: 1 })
    const pinia = createPinia()
    setActivePinia(pinia)
    useAccountStore().currentAccount = {
      id: 'account-1', appleId: 'test@example.com', displayName: 'Test', status: 'online', isActive: true,
    }
    const router = createAppRouter(createMemoryHistory())
    await router.push('/')
    await router.isReady()

    const wrapper = mount(PhotoLibraryView, {
      global: { plugins: [pinia, router, makeI18n()], stubs: { VirtualScroller: true, PhotoGrid: true, PhotoDetail: true } },
    })

    await vi.waitFor(() => expect(usePhotoStore().photos[0]?.id).toBe('photo-0'))
    await wrapper.get('[data-testid="refresh-photos"]').trigger('click')
    await vi.waitFor(() => expect(window.electronAPI.photo.refresh).toHaveBeenCalledTimes(1))
    expect(window.electronAPI.photo.list).toHaveBeenCalledTimes(1)
    expect(usePhotoStore().photos[0]?.id).toBe('photo-0')
  })

  test('routes selected photos to the download confirmation page', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const router = createAppRouter(createMemoryHistory())
    await router.push('/')
    await router.isReady()
    const photoStore = usePhotoStore()
    photoStore.selectAll(['photo-1'])

    const wrapper = mount(PhotoLibraryView, {
      global: {
        plugins: [pinia, router, makeI18n()],
        stubs: {
          VirtualScroller: true,
          PhotoGrid: true,
          PhotoDetail: true,
        },
      },
    })

    const downloadButton = wrapper.get('[data-testid="download"]').element as HTMLButtonElement
    expect(downloadButton.disabled).toBe(false)
    expect(isAuthenticated.value).toBe(true)
    wrapper.findComponent(FilterToolbar).vm.$emit('download')
    await vi.waitFor(() => {
      expect(router.currentRoute.value.name).toBe('downloads')
    })

    expect(photoStore.selectedIds.has('photo-1')).toBe(true)
  })
})

function mediaItems(count: number, start: number): PhotoMetadata[] {
  return Array.from({ length: count }, (_, index) => ({
    id: `photo-${start + index}`,
    remoteId: `remote-${start + index}`,
    filename: `photo-${start + index}.jpg`,
    fileType: 'photo',
    mimeType: 'image/jpeg',
    fileSize: 1024,
    width: 100,
    height: 100,
    takenAt: '2026-08-03T00:00:00.000Z',
    downloaded: false,
  }))
}
