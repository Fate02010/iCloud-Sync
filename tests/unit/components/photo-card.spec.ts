import { afterEach, describe, expect, test, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { createI18n } from 'vue-i18n'
import PhotoCard from '@/components/photo/photo-card.vue'
import zhCN from '@/locales/zh-CN.json'
import enUS from '@/locales/en-US.json'
import type { PhotoMetadata } from '@shared/ipc-types'

const thumbnail = vi.fn<(photoId: string) => Promise<string>>()
const downloadStart = vi.fn()
const observerCallbacks: Array<IntersectionObserverCallback> = []

class FakeIntersectionObserver {
  constructor(callback: IntersectionObserverCallback) {
    observerCallbacks.push(callback)
  }

  observe(): void {}
  disconnect(): void {}
  unobserve(): void {}
  takeRecords(): IntersectionObserverEntry[] { return [] }
}

const photo: PhotoMetadata = {
  id: 'photo-1',
  remoteId: 'remote-1',
  filename: 'photo.jpg',
  fileType: 'photo',
  mimeType: 'image/jpeg',
  fileSize: 100,
  width: 10,
  height: 10,
  takenAt: '2026-08-01T00:00:00.000Z',
  downloaded: false,
}

function makeI18n() {
  return createI18n({
    legacy: false,
    locale: 'zh-CN',
    messages: { 'zh-CN': zhCN, 'en-US': enUS },
  })
}

afterEach(() => {
  observerCallbacks.splice(0)
  thumbnail.mockReset()
  downloadStart.mockReset()
  vi.useRealTimers()
})

describe('PhotoCard', () => {
  test('exposes the stable remote identity for duplicate-card regression checks', () => {
    Object.assign(window, {
      electronAPI: { photo: { thumbnail }, download: { start: downloadStart } },
    })

    const wrapper = mount(PhotoCard, {
      props: { photo, accountId: 'account-a', selected: false },
      global: { plugins: [makeI18n()] },
    })

    expect(wrapper.get('.photo-card').attributes('data-photo-remote-id')).toBe('remote-1')
  })

  test('marks a pending thumbnail as busy without dimming the photo library view', async () => {
    let resolveThumbnail: ((value: string) => void) | undefined
    thumbnail.mockImplementation(() => new Promise((resolve) => {
      resolveThumbnail = resolve
    }))
    Object.assign(window, {
      electronAPI: {
        photo: { thumbnail },
        download: { start: downloadStart },
      },
    })

    const wrapper = mount(PhotoCard, {
      props: { photo: { ...photo, id: 'photo-loading' }, accountId: 'account-a', selected: false },
      global: { plugins: [makeI18n()] },
    })
    observerCallbacks[0]([{ isIntersecting: true } as IntersectionObserverEntry], {} as IntersectionObserver)
    await Promise.resolve()

    expect(wrapper.get('.photo-card').attributes('aria-busy')).toBe('true')
    expect(wrapper.get('.thumb.skeleton').attributes('aria-hidden')).toBe('true')

    resolveThumbnail?.('data:image/jpeg;base64,QQ==')
  })

  test('replaces a skeleton with an image after a thumbnail resolves', async () => {
    const dataUrl = 'data:image/jpeg;base64,QQ=='
    thumbnail.mockResolvedValue(dataUrl)
    Object.assign(window, {
      electronAPI: {
        photo: { thumbnail },
        download: { start: downloadStart },
      },
    })

    const wrapper = mount(PhotoCard, {
      props: { photo, accountId: 'account-a', selected: false },
      global: { plugins: [makeI18n()] },
    })
    const callback = observerCallbacks[0]
    callback([{ isIntersecting: true } as IntersectionObserverEntry], {} as IntersectionObserver)
    await Promise.resolve()
    await Promise.resolve()

    expect(wrapper.find('img.thumb').attributes('src')).toBe(dataUrl)
    expect(wrapper.find('.thumb.skeleton').exists()).toBe(false)
    expect(downloadStart).not.toHaveBeenCalled()
  })

  test('automatically retries when the browser cannot decode a thumbnail', async () => {
    vi.useFakeTimers()
    thumbnail.mockResolvedValue('data:image/jpeg;base64,QQ==')
    Object.assign(window, {
      electronAPI: {
        photo: { thumbnail },
        download: { start: downloadStart },
      },
    })

    const wrapper = mount(PhotoCard, {
      props: { photo: { ...photo, id: 'photo-decode' }, accountId: 'account-a', selected: false },
      global: { plugins: [makeI18n()] },
    })
    observerCallbacks[0]([{ isIntersecting: true } as IntersectionObserverEntry], {} as IntersectionObserver)
    await Promise.resolve()
    await Promise.resolve()

    await wrapper.find('img.thumb').trigger('error')

    expect(wrapper.find('.thumbnail-retry').exists()).toBe(false)
    await vi.advanceTimersByTimeAsync(1_000)
    await Promise.resolve()
    await Promise.resolve()
    expect(thumbnail).toHaveBeenCalledTimes(2)
  })
})

vi.stubGlobal('IntersectionObserver', FakeIntersectionObserver)
