import { beforeEach, describe, expect, test, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { createI18n } from 'vue-i18n'
import { createPinia, setActivePinia } from 'pinia'
import ICloudManageView from '@/views/icloud-manage-view.vue'
import { useAccountStore } from '@/stores/account-store'
import { usePhotoStore } from '@/stores/photo-store'
import zhCN from '@/locales/zh-CN.json'
import enUS from '@/locales/en-US.json'

const summary = {
  indexedItems: 12,
  indexedPhotos: 9,
  indexedVideos: 3,
  downloadedItems: 4,
  downloadedBytes: 3 * 1024 * 1024,
}

function makeI18n() {
  return createI18n({
    legacy: false,
    locale: 'zh-CN',
    fallbackLocale: 'en-US',
    messages: { 'zh-CN': zhCN, 'en-US': enUS },
  })
}

function mountView() {
  const pinia = createPinia()
  setActivePinia(pinia)
  useAccountStore().currentAccount = {
    id: 'account-1',
    appleId: 'user@example.com',
    displayName: 'User',
    status: 'online',
    isActive: true,
  }
  return mount(ICloudManageView, {
    global: {
      plugins: [pinia, makeI18n()],
      stubs: { DeleteConfirmModal: true },
    },
  })
}

beforeEach(() => {
  Object.assign(window, {
    electronAPI: {
      photo: { summary: vi.fn(async () => summary) },
      settings: {
        get: vi.fn(async () => ({
          downloadDir: '/Volumes/Photos', directoryStructure: 'year-month', concurrency: 3,
          autoRetry: true, maxRetryAttempts: 3, resumeDownloads: true, rememberLogin: true,
          tlsValidation: true, diskSpaceWarning: 10, language: 'zh-CN', theme: 'system',
        })),
      },
      history: {
        list: vi.fn(async () => ({
          items: [{
            id: 'task-1', accountId: 'account-1', accountEmail: 'user@example.com', totalFiles: 3,
            completedFiles: 3, failedFiles: 0, totalBytes: 1024, status: 'completed', createdAt: '2026-08-04T00:00:00.000Z',
          }], total: 1, page: 1, pageSize: 1, totalPages: 1,
        })),
      },
      system: {
        getDiskSpace: vi.fn(async () => ({ total: 1000, used: 200, free: 800 })),
        getStorageInfo: vi.fn(),
      },
    },
  })
})

describe('ICloudManageView', () => {
  test('shows account-scoped local summary instead of a fabricated storage quota', async () => {
    const wrapper = mountView()

    await vi.waitFor(() => expect(wrapper.get('[data-testid="indexed-items"]').text()).toBe('12'))

    expect(wrapper.get('[data-testid="indexed-photos"]').text()).toBe('9')
    expect(wrapper.get('[data-testid="indexed-videos"]').text()).toBe('3')
    expect(wrapper.get('[data-testid="downloaded-items"]').text()).toBe('4')
    expect(wrapper.text()).toContain('/Volumes/Photos')
    expect(wrapper.text()).toContain('暂不可用')
    expect(wrapper.find('.storage-ring').exists()).toBe(false)
    expect(wrapper.find('.photo-placeholder').exists()).toBe(false)
    expect(window.electronAPI.system.getStorageInfo).not.toHaveBeenCalled()
  })

  test('keeps verified account and target information visible when summary loading fails', async () => {
    ;(window.electronAPI.photo.summary as ReturnType<typeof vi.fn>).mockRejectedValue(new Error('offline'))
    const wrapper = mountView()

    await vi.waitFor(() => expect(wrapper.text()).toContain('/Volumes/Photos'))

    expect(wrapper.text()).toContain('user@example.com')
    expect(wrapper.get('[data-testid="indexed-items"]').text()).toBe('暂不可用')
  })

  test('enables cloud deletion only for selected downloaded media', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const accountStore = useAccountStore()
    accountStore.currentAccount = {
      id: 'account-1', appleId: 'user@example.com', displayName: 'User', status: 'online', isActive: true,
    }
    const photoStore = usePhotoStore()
    photoStore.photos = [{
      id: 'downloaded', remoteId: 'downloaded', filename: 'downloaded.jpg', fileType: 'photo', mimeType: 'image/jpeg',
      fileSize: 1024, width: 10, height: 10, takenAt: '2026-08-04T00:00:00.000Z', downloaded: true,
    }]
    photoStore.selectAll(['downloaded'])

    const wrapper = mount(ICloudManageView, {
      global: { plugins: [pinia, makeI18n()], stubs: { DeleteConfirmModal: true } },
    })

    await vi.waitFor(() => expect(wrapper.find('[data-testid="delete-selected-btn"]').exists()).toBe(true))
    expect((wrapper.get('[data-testid="delete-selected-btn"]').element as HTMLButtonElement).disabled).toBe(false)
  })
})
