import { describe, expect, test } from 'vitest'
import { mount } from '@vue/test-utils'
import { createI18n } from 'vue-i18n'
import PhotoGrid from '@/components/photo/photo-grid.vue'
import zhCN from '@/locales/zh-CN.json'
import enUS from '@/locales/en-US.json'
import type { PhotoMetadata } from '@shared/ipc-types'

const photos: PhotoMetadata[] = [
  {
    id: 'august-photo',
    remoteId: 'august-remote',
    filename: 'august.jpg',
    fileType: 'photo',
    mimeType: 'image/jpeg',
    fileSize: 1024,
    width: 100,
    height: 100,
    takenAt: '2026-08-03T00:00:00.000Z',
    downloaded: false,
  },
  {
    id: 'july-photo',
    remoteId: 'july-remote',
    filename: 'july.jpg',
    fileType: 'photo',
    mimeType: 'image/jpeg',
    fileSize: 1024,
    width: 100,
    height: 100,
    takenAt: '2026-07-30T00:00:00.000Z',
    downloaded: false,
  },
]

function makeI18n() {
  return createI18n({
    legacy: false,
    locale: 'zh-CN',
    messages: { 'zh-CN': zhCN, 'en-US': enUS },
  })
}

describe('PhotoGrid', () => {
  test('shows every group with a year-month heading and divider', () => {
    const wrapper = mount(PhotoGrid, {
      props: { photos, accountId: 'account-1', selectedIds: new Set<string>() },
      global: {
        plugins: [makeI18n()],
        stubs: { PhotoCard: true },
      },
    })

    expect(wrapper.get('[data-testid="month-heading-2026-8"]').text()).toContain('2026 年 8 月')
    expect(wrapper.get('[data-testid="month-heading-2026-7"]').text()).toContain('2026 年 7 月')
    expect(wrapper.findAll('[data-testid="month-divider"]')).toHaveLength(2)
  })
})
