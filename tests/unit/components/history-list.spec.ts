import { describe, test, expect, beforeEach, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createI18n } from 'vue-i18n'
import HistoryList from '@/components/history/history-list.vue'
import zhCN from '@/locales/zh-CN.json'
import enUS from '@/locales/en-US.json'
import type { ElectronAPI, HistoryTask, HistoryTaskDetail } from '@shared/ipc-types'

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
    system: {
      selectDirectory: vi.fn(),
      getDiskSpace: vi.fn(),
      getStorageInfo: vi.fn(),
      openPath: vi.fn(),
    },
    settings: { get: vi.fn(), update: vi.fn() },
    history: { list: vi.fn(), detail: vi.fn() },
  } as unknown as ElectronAPI
}

function makeTask(overrides: Partial<HistoryTask> = {}): HistoryTask {
  return {
    id: 'task-1',
    accountId: 'acc-A',
    accountEmail: 'a@icloud.com',
    totalFiles: 10,
    completedFiles: 10,
    failedFiles: 0,
    totalBytes: 100 * 1024 * 1024,
    status: 'completed',
    createdAt: '2026-07-30T10:00:00Z',
    completedAt: '2026-07-30T11:00:00Z',
    ...overrides,
  }
}

function makeDetail(overrides: Partial<HistoryTaskDetail> = {}): HistoryTaskDetail {
  return {
    ...makeTask(),
    targetDir: '/target/dir',
    photos: 8,
    videos: 2,
    duration: 3600,
    avgSpeed: 3 * 1024 * 1024,
    failedItems: [],
    ...overrides,
  }
}

interface HistoryListProps {
  items: HistoryTask[]
  loading: boolean
  statusFilter: 'completed' | 'failed' | 'partial' | 'cancelled' | undefined
  currentPage: number
  totalPages: number
  detail: HistoryTaskDetail | null
  detailTaskId: string | null
}

function mountList(overrides: Partial<HistoryListProps> = {}) {
  const props: HistoryListProps = {
    items: [],
    loading: false,
    statusFilter: undefined,
    currentPage: 1,
    totalPages: 1,
    detail: null,
    detailTaskId: null,
    ...overrides,
  }
  return mount(HistoryList, {
    props: props as never,
    global: { plugins: [createPinia(), makeI18n()] },
  })
}

describe('HistoryList', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    window.electronAPI = mockElectronAPI()
  })

  describe('summary and list', () => {
    test('renders one row per task with file count, size and account email', () => {
      const tasks = [
        makeTask({
          id: 't1',
          totalFiles: 156,
          totalBytes: 28.4 * 1024 * 1024 * 1024,
          accountEmail: 'a@icloud.com',
          status: 'completed',
        }),
        makeTask({
          id: 't2',
          totalFiles: 84,
          totalBytes: 18.6 * 1024 * 1024 * 1024,
          accountEmail: 'b@icloud.com',
          status: 'partial',
          failedFiles: 5,
        }),
      ]
      const wrapper = mountList({ items: tasks })

      const rows = wrapper.findAll('[data-testid=history-row]')
      expect(rows).toHaveLength(2)
      expect(rows[0].text()).toContain('156')
      expect(rows[0].text()).toContain('a@icloud.com')
      expect(rows[1].text()).toContain('84')
      expect(rows[1].text()).toContain('b@icloud.com')
    })

    test('renders summary counts across all loaded tasks', () => {
      const tasks = [
        makeTask({
          id: 't1',
          totalFiles: 100,
          completedFiles: 100,
          totalBytes: 10 * 1024 * 1024 * 1024,
        }),
        makeTask({
          id: 't2',
          totalFiles: 50,
          completedFiles: 45,
          totalBytes: 5 * 1024 * 1024 * 1024,
        }),
      ]
      const wrapper = mountList({ items: tasks })

      const summary = wrapper.get('[data-testid=history-summary]').text()
      expect(summary).toContain('2') // total tasks
      expect(summary).toContain('145') // completed files across tasks
    })
  })

  describe('filter tabs', () => {
    test('emits filter-change with status when a filter chip is clicked', async () => {
      const wrapper = mountList()
      await wrapper.get('[data-testid=filter-completed]').trigger('click')
      expect(wrapper.emitted('filter-change')).toBeTruthy()
      expect(wrapper.emitted('filter-change')?.[0]).toEqual(['completed'])
    })

    test('emits filter-change with undefined when All chip is clicked', async () => {
      const wrapper = mountList({ statusFilter: 'failed' })
      await wrapper.get('[data-testid=filter-all]').trigger('click')
      expect(wrapper.emitted('filter-change')?.[0]).toEqual([undefined])
    })
  })

  describe('expand detail', () => {
    test('emits expand with taskId when a row is clicked', async () => {
      const tasks = [makeTask({ id: 't1' })]
      const wrapper = mountList({ items: tasks })
      await wrapper.get('[data-testid=history-row]').trigger('click')
      expect(wrapper.emitted('expand')).toBeTruthy()
      expect(wrapper.emitted('expand')?.[0]).toEqual(['t1'])
    })

    test('renders detail panel when detailTaskId matches a task', () => {
      const tasks = [makeTask({ id: 't1' })]
      const detail = makeDetail({ id: 't1', targetDir: '/photos', photos: 10, videos: 2 })
      const wrapper = mountList({ items: tasks, detail, detailTaskId: 't1' })
      expect(wrapper.find('[data-testid=history-detail]').exists()).toBe(true)
    })

    test('does not render detail panel when no task is expanded', () => {
      const tasks = [makeTask({ id: 't1' })]
      const wrapper = mountList({ items: tasks, detailTaskId: null })
      expect(wrapper.find('[data-testid=history-detail]').exists()).toBe(false)
    })
  })

  describe('retry button', () => {
    test('emits retry with taskId when retry button clicked', async () => {
      const tasks = [makeTask({ id: 't1', status: 'partial', failedFiles: 3 })]
      const detail = makeDetail({
        id: 't1',
        failedItems: [
          { filename: 'a.jpg', error: 'timeout', retryCount: 1 },
        ],
      })
      const wrapper = mountList({ items: tasks, detail, detailTaskId: 't1' })

      await wrapper.get('[data-testid=retry-button]').trigger('click')

      expect(wrapper.emitted('retry')).toBeTruthy()
      expect(wrapper.emitted('retry')?.[0]).toEqual(['t1'])
    })
  })

  describe('open folder button', () => {
    test('emits open-folder with targetDir when open folder button clicked', async () => {
      const tasks = [makeTask({ id: 't1' })]
      const detail = makeDetail({ id: 't1', targetDir: '/photos/2026' })
      const wrapper = mountList({ items: tasks, detail, detailTaskId: 't1' })

      await wrapper.get('[data-testid=open-folder-button]').trigger('click')

      expect(wrapper.emitted('open-folder')).toBeTruthy()
      expect(wrapper.emitted('open-folder')?.[0]).toEqual(['/photos/2026'])
    })
  })

  describe('pagination', () => {
    test('emits page-change with next page when next button clicked', async () => {
      const wrapper = mountList({ currentPage: 1, totalPages: 3 })
      await wrapper.get('[data-testid=page-next]').trigger('click')
      expect(wrapper.emitted('page-change')?.[0]).toEqual([2])
    })

    test('emits page-change with previous page when prev button clicked', async () => {
      const wrapper = mountList({ currentPage: 2, totalPages: 3 })
      await wrapper.get('[data-testid=page-prev]').trigger('click')
      expect(wrapper.emitted('page-change')?.[0]).toEqual([1])
    })
  })
})
