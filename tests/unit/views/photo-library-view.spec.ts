import { beforeEach, describe, expect, test, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { createI18n } from 'vue-i18n'
import { createMemoryHistory } from 'vue-router'
import { createPinia, setActivePinia } from 'pinia'
import PhotoLibraryView from '@/views/photo-library-view.vue'
import { createAppRouter, isAuthenticated } from '@/router'
import { usePhotoStore } from '@/stores/photo-store'
import { useAccountStore } from '@/stores/account-store'
import FilterToolbar from '@/components/photo/filter-toolbar.vue'
import zhCN from '@/locales/zh-CN.json'
import enUS from '@/locales/en-US.json'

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
      },
    },
  })
})

describe('PhotoLibraryView', () => {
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

  test('shows a retry state instead of leaving a failed cloud request loading forever', async () => {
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
    expect(wrapper.get('[data-testid="photo-load-error"]').text()).not.toContain('503')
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
