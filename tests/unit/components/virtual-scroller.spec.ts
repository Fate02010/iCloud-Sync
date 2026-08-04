import { afterEach, describe, expect, test, vi } from 'vitest'
import { nextTick } from 'vue'
import { mount } from '@vue/test-utils'
import { createI18n } from 'vue-i18n'
import VirtualScroller from '@/components/photo/virtual-scroller.vue'
import zhCN from '@/locales/zh-CN.json'
import enUS from '@/locales/en-US.json'
import type { PhotoMetadata } from '@shared/ipc-types'

const photos: PhotoMetadata[] = Array.from({ length: 20 }, (_, index) => ({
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
}))

const nextPagePhotos: PhotoMetadata[] = Array.from({ length: 20 }, (_, index) => ({
  ...photos[index],
  id: `photo-${index + photos.length}`,
  remoteId: `remote-${index + photos.length}`,
  filename: `photo-${index + photos.length}.jpg`,
}))

const multiMonthPhotos: PhotoMetadata[] = Array.from({ length: 12 }, (_, index) => ({
  ...photos[index],
  id: `grouped-${index}`,
  remoteId: `grouped-remote-${index}`,
  takenAt: index < 6 ? '2026-08-03T00:00:00.000Z' : '2026-07-30T00:00:00.000Z',
}))

afterEach(() => {
  vi.restoreAllMocks()
})

function makeI18n() {
  return createI18n({
    legacy: false,
    locale: 'zh-CN',
    messages: { 'zh-CN': zhCN, 'en-US': enUS },
  })
}

describe('VirtualScroller', () => {
  test('keeps the current year-month heading and divider visible while virtualizing', async () => {
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(1200)
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(800)

    const wrapper = mount(VirtualScroller, {
      props: { photos: multiMonthPhotos, accountId: 'account-1', selectedIds: new Set<string>() },
      global: { plugins: [makeI18n()], stubs: { PhotoCard: true } },
    })

    await nextTick()
    expect(wrapper.get('[data-testid="virtual-month-heading"]').text()).toContain('2026 年 8 月')
    expect(wrapper.find('[data-testid="virtual-month-divider"]').exists()).toBe(true)

    Object.defineProperty(wrapper.element, 'scrollTop', { configurable: true, value: 243 })
    await wrapper.trigger('scroll')

    expect(wrapper.get('[data-testid="virtual-month-heading"]').text()).toContain('2026 年 7 月')
  })

  test('does not fetch a second page until the user scrolls near the end', async () => {
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(1200)
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(800)

    const wrapper = mount(VirtualScroller, {
      props: { photos, accountId: 'account-1', selectedIds: new Set<string>() },
      global: { plugins: [makeI18n()], stubs: { PhotoCard: true } },
    })

    await nextTick()
    expect(wrapper.emitted('load-more')).toBeUndefined()

    Object.defineProperty(wrapper.element, 'scrollTop', { configurable: true, value: 1 })
    await wrapper.trigger('scroll')

    expect(wrapper.emitted('load-more')).toHaveLength(1)
  })

  test('requests another page when the viewport remains near the end after a page is appended', async () => {
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(1200)
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(800)

    const wrapper = mount(VirtualScroller, {
      props: { photos, accountId: 'account-1', selectedIds: new Set<string>() },
      global: { plugins: [makeI18n()], stubs: { PhotoCard: true } },
    })

    Object.defineProperty(wrapper.element, 'scrollTop', { configurable: true, value: 1 })
    await wrapper.trigger('scroll')
    expect(wrapper.emitted('load-more')).toHaveLength(1)

    await wrapper.setProps({ photos: [...photos, ...nextPagePhotos] })

    expect(wrapper.emitted('load-more')).toHaveLength(2)
  })
})
