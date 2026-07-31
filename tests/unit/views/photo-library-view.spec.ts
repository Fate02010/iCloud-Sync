import { beforeEach, describe, expect, test, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { createI18n } from 'vue-i18n'
import { createMemoryHistory } from 'vue-router'
import { createPinia, setActivePinia } from 'pinia'
import PhotoLibraryView from '@/views/photo-library-view.vue'
import { createAppRouter, isAuthenticated } from '@/router'
import { usePhotoStore } from '@/stores/photo-store'
import FilterToolbar from '@/components/photo/filter-toolbar.vue'
import zhCN from '@/locales/zh-CN.json'
import enUS from '@/locales/en-US.json'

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
