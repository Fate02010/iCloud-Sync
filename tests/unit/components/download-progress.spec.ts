import { describe, test, expect, beforeEach, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createI18n } from 'vue-i18n'
import DownloadProgress from '@/components/download/download-progress.vue'
import FailedList from '@/components/download/failed-list.vue'
import zhCN from '@/locales/zh-CN.json'
import enUS from '@/locales/en-US.json'
import type { DownloadError, ElectronAPI } from '@shared/ipc-types'
import type { DownloadTask } from '@/stores/download-store'

function makeI18n() {
  return createI18n({
    legacy: false,
    locale: 'en-US',
    fallbackLocale: 'zh-CN',
    messages: { 'zh-CN': zhCN, 'en-US': enUS },
  })
}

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
    system: { selectDirectory: vi.fn(), getDiskSpace: vi.fn(), getStorageInfo: vi.fn() },
    settings: { get: vi.fn(), update: vi.fn() },
    history: { list: vi.fn(), detail: vi.fn() },
  } as unknown as ElectronAPI
}

function makeTask(overrides: Partial<DownloadTask> = {}): DownloadTask {
  return {
    taskId: 'task-A',
    status: 'running',
    totalFiles: 10,
    completedFiles: 5,
    failedFiles: 0,
    totalBytes: 10 * 1024 * 1024,
    downloadedBytes: 5 * 1024 * 1024,
    speed: 0,
    eta: 0,
    currentFile: '',
    targetDir: '/target',
    ...overrides,
  }
}

function mountProgress(props: Partial<InstanceType<typeof DownloadProgress>['$props']> = {}) {
  return mount(DownloadProgress, {
    props: { task: makeTask(), recovered: false, ...props } as never,
    global: { plugins: [createPinia(), makeI18n()] },
  })
}

describe('DownloadProgress', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    window.electronAPI = mockElectronAPI()
  })

  describe('progress bar', () => {
    test('renders fill width based on completedFiles / totalFiles', () => {
      const wrapper = mountProgress({ task: makeTask({ completedFiles: 5, totalFiles: 10 }) })
      const fill = wrapper.get('[data-testid=progress-fill]')
      expect(fill.attributes('style') ?? '').toContain('width: 50%')
    })

    test('shows 100% width when task is completed', () => {
      const wrapper = mountProgress({
        task: makeTask({ status: 'completed', completedFiles: 10, totalFiles: 10 }),
      })
      const fill = wrapper.get('[data-testid=progress-fill]')
      expect(fill.attributes('style') ?? '').toContain('width: 100%')
    })
  })

  describe('speed and ETA', () => {
    test('renders speed in MB/s and ETA in minutes', () => {
      const wrapper = mountProgress({
        task: makeTask({ speed: 3.2 * 1024 * 1024, eta: 18 * 60 }),
      })
      const stats = wrapper.get('[data-testid=progress-stats]').text()
      expect(stats).toContain('3.2')
      expect(stats).toContain('18')
    })

    test('renders paused label instead of speed when task is paused', () => {
      const wrapper = mountProgress({ task: makeTask({ status: 'paused' }) })
      const stats = wrapper.get('[data-testid=progress-stats]').text()
      expect(stats).not.toContain('/s')
    })
  })

  describe('action buttons', () => {
    test('emits pause when pause button clicked on running task', async () => {
      const wrapper = mountProgress({ task: makeTask({ status: 'running' }) })
      await wrapper.get('[data-testid=pause-button]').trigger('click')
      expect(wrapper.emitted('pause')).toBeTruthy()
    })

    test('emits resume when resume button clicked on paused task', async () => {
      const wrapper = mountProgress({ task: makeTask({ status: 'paused' }) })
      await wrapper.get('[data-testid=resume-button]').trigger('click')
      expect(wrapper.emitted('resume')).toBeTruthy()
    })

    test('emits cancel when cancel button clicked', async () => {
      const wrapper = mountProgress({ task: makeTask() })
      await wrapper.get('[data-testid=cancel-button]').trigger('click')
      expect(wrapper.emitted('cancel')).toBeTruthy()
    })
  })

  describe('recovered task hint', () => {
    test('shows recovered hint when recovered prop is true', () => {
      const wrapper = mountProgress({ recovered: true })
      expect(wrapper.find('[data-testid=recovered-hint]').exists()).toBe(true)
    })

    test('hides recovered hint when recovered prop is false', () => {
      const wrapper = mountProgress({ recovered: false })
      expect(wrapper.find('[data-testid=recovered-hint]').exists()).toBe(false)
    })
  })
})

describe('FailedList', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    window.electronAPI = mockElectronAPI()
  })

  function makeError(overrides: Partial<DownloadError> = {}): DownloadError {
    return {
      taskId: 'task-A',
      fileId: 'file-1',
      filename: 'IMG_0001.HEIC',
      error: 'Connection timeout',
      retryCount: 3,
      ...overrides,
    }
  }

  function mountFailedList(items: DownloadError[]) {
    return mount(FailedList, {
      props: { items },
      global: { plugins: [createPinia(), makeI18n()] },
    })
  }

  test('renders one row per failed file with filename, error and retry count', () => {
    const items = [
      makeError({ fileId: 'f1', filename: 'A.HEIC', error: 'timeout', retryCount: 2 }),
      makeError({ fileId: 'f2', filename: 'B.MOV', error: '503', retryCount: 1 }),
    ]
    const wrapper = mountFailedList(items)

    const rows = wrapper.findAll('[data-testid=failed-row]')
    expect(rows).toHaveLength(2)
    expect(rows[0].text()).toContain('A.HEIC')
    expect(rows[0].text()).toContain('timeout')
    expect(rows[0].text()).toContain('2')
    expect(rows[1].text()).toContain('B.MOV')
    expect(rows[1].text()).toContain('503')
    expect(rows[1].text()).toContain('1')
  })

  test('emits retry with fileId when retry button clicked', async () => {
    const items = [makeError({ fileId: 'f1', filename: 'A.HEIC' })]
    const wrapper = mountFailedList(items)

    await wrapper.get('[data-testid=retry-button]').trigger('click')

    expect(wrapper.emitted('retry')).toBeTruthy()
    expect(wrapper.emitted('retry')?.[0]).toEqual(['f1'])
  })

  test('renders empty placeholder when there are no failed files', () => {
    const wrapper = mountFailedList([])
    expect(wrapper.find('[data-testid=failed-empty]').exists()).toBe(true)
  })
})
