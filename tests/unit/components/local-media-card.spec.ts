import { afterEach, describe, expect, test, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { createI18n } from 'vue-i18n'
import LocalMediaCard from '@/components/local-media/local-media-card.vue'
import zhCN from '@/locales/zh-CN.json'
import type { LocalMediaItem } from '@shared/ipc-types'

const thumbnail = vi.fn<(photoId: string) => Promise<string>>()
const observerCallbacks: Array<IntersectionObserverCallback> = []

class IntersectingObserver {
  constructor(callback: IntersectionObserverCallback) {
    observerCallbacks.push(callback)
  }

  observe(): void {}
  disconnect(): void {}
  unobserve(): void {}
  takeRecords(): IntersectionObserverEntry[] { return [] }
}

const availableItem: LocalMediaItem = {
  id: 'available-1', remoteId: 'remote-1', filename: 'available.jpg', fileType: 'photo', mimeType: 'image/jpeg',
  fileSize: 100, width: 10, height: 10, takenAt: '2025-01-01T00:00:00.000Z', downloaded: true,
  localPath: '/managed/available.jpg', localFileStatus: 'available', localCheckedAt: null,
}

function mountCard(item: LocalMediaItem) {
  return mount(LocalMediaCard, {
    props: { item, accountId: 'account-a', selected: false },
    global: { plugins: [createI18n({ legacy: false, locale: 'zh-CN', messages: { 'zh-CN': zhCN } })] },
  })
}

afterEach(() => {
  observerCallbacks.splice(0)
  thumbnail.mockReset()
})

describe('LocalMediaCard', () => {
  test('可用文件进入可见区后复用缩略图队列', async () => {
    thumbnail.mockResolvedValue('data:image/jpeg;base64,QQ==')
    Object.assign(window, { electronAPI: { photo: { thumbnail } } })
    const wrapper = mountCard(availableItem)

    observerCallbacks[0]([{ isIntersecting: true } as IntersectionObserverEntry], {} as IntersectionObserver)
    await Promise.resolve()
    await Promise.resolve()

    expect(thumbnail).toHaveBeenCalledWith('available-1')
    expect(wrapper.find('img.local-media-card__thumbnail').exists()).toBe(true)
  })

  test('缺失文件不请求缩略图，显示重新下载和清除记录操作', () => {
    Object.assign(window, { electronAPI: { photo: { thumbnail } } })
    const wrapper = mountCard({ ...availableItem, id: 'missing-1', localFileStatus: 'missing' })

    expect(observerCallbacks).toHaveLength(0)
    expect(thumbnail).not.toHaveBeenCalled()
    expect(wrapper.find('[data-testid=local-media-redownload]').exists()).toBe(true)
    expect(wrapper.find('[data-testid=local-media-clear-record]').exists()).toBe(true)
  })
})

vi.stubGlobal('IntersectionObserver', IntersectingObserver)
