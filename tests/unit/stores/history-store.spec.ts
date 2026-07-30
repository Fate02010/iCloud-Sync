import { describe, test, expect, beforeEach, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { useHistoryStore } from '@/stores/history-store'
import type { HistoryTaskStatus } from '@/stores/history-store'
import type {
  ElectronAPI,
  HistoryTask,
  HistoryTaskDetail,
  PaginatedResult,
} from '@shared/ipc-types'

/**
 * 构造仅填充测试所需方法的 ElectronAPI mock。
 * openPath 未在 shared/ipc-types.ts 的 ElectronAPI.system 中声明，
 * 此处通过 as unknown as 注入，匹配 store 内部的同类转型。
 */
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

function makePage(
  tasks: HistoryTask[],
  page = 1,
  pageSize = 20,
  total?: number,
): PaginatedResult<HistoryTask> {
  const t = total ?? tasks.length
  return {
    items: tasks,
    total: t,
    page,
    pageSize,
    totalPages: Math.max(1, Math.ceil(t / pageSize)),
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

describe('historyStore', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    window.electronAPI = mockElectronAPI()
  })

  describe('loadForAccount', () => {
    test('loads first page for the account and populates items', async () => {
      const store = useHistoryStore()
      const listSpy = window.electronAPI.history.list as ReturnType<typeof vi.fn>
      listSpy.mockResolvedValue(
        makePage([makeTask({ id: 'task-1', accountId: 'acc-A' })]),
      )

      await store.loadForAccount('acc-A')

      expect(listSpy).toHaveBeenCalledWith({
        page: 1,
        pageSize: 20,
        status: undefined,
      })
      expect(store.items).toHaveLength(1)
      expect(store.items[0].id).toBe('task-1')
      expect(store.currentAccountId).toBe('acc-A')
      expect(store.currentPage).toBe(1)
    })

    test('clears old items before loading new account to avoid cross-account flash', async () => {
      const store = useHistoryStore()
      const listSpy = window.electronAPI.history.list as ReturnType<typeof vi.fn>

      // 先加载账号 A
      listSpy.mockResolvedValueOnce(
        makePage([makeTask({ id: 'task-A', accountId: 'acc-A' })]),
      )
      await store.loadForAccount('acc-A')
      expect(store.items).toHaveLength(1)

      // 切换到账号 B，使用可控 promise 检查加载前状态
      let resolveB: (value: PaginatedResult<HistoryTask>) => void = () => {}
      listSpy.mockReturnValueOnce(
        new Promise<PaginatedResult<HistoryTask>>((resolve) => {
          resolveB = resolve
        }),
      )

      const loadPromise = store.loadForAccount('acc-B')
      // IPC 尚未返回时，旧列表已被清空，且当前账号已切换
      expect(store.items).toHaveLength(0)
      expect(store.currentAccountId).toBe('acc-B')

      resolveB(makePage([makeTask({ id: 'task-B', accountId: 'acc-B' })]))
      await loadPromise

      expect(store.items.every((item) => item.accountId === 'acc-B')).toBe(true)
    })
  })

  describe('pagination', () => {
    test('loadPage fetches the given page from IPC and updates currentPage', async () => {
      const store = useHistoryStore()
      const listSpy = window.electronAPI.history.list as ReturnType<typeof vi.fn>
      listSpy.mockResolvedValue(makePage([makeTask({ id: 'task-1' })]))
      await store.loadForAccount('acc-A')

      listSpy.mockResolvedValue(makePage([makeTask({ id: 'task-21' })], 2, 20, 40))
      await store.loadPage(2)

      expect(listSpy).toHaveBeenCalledWith({
        page: 2,
        pageSize: 20,
        status: undefined,
      })
      expect(store.currentPage).toBe(2)
      expect(store.items[0].id).toBe('task-21')
    })
  })

  describe('status filter', () => {
    const statuses: HistoryTaskStatus[] = ['completed', 'failed', 'partial', 'cancelled']

    test('setStatusFilter passes completed status to IPC and reloads page 1', async () => {
      const store = useHistoryStore()
      const listSpy = window.electronAPI.history.list as ReturnType<typeof vi.fn>
      listSpy.mockResolvedValue(makePage([]))
      await store.loadForAccount('acc-A')
      listSpy.mockClear()

      await store.setStatusFilter('completed')

      expect(listSpy).toHaveBeenCalledWith({
        page: 1,
        pageSize: 20,
        status: 'completed',
      })
      expect(store.statusFilter).toBe('completed')
      expect(store.currentPage).toBe(1)
    })

    test('setStatusFilter with undefined clears the filter and reloads all', async () => {
      const store = useHistoryStore()
      const listSpy = window.electronAPI.history.list as ReturnType<typeof vi.fn>
      listSpy.mockResolvedValue(makePage([]))
      await store.loadForAccount('acc-A')
      await store.setStatusFilter('failed')
      listSpy.mockClear()

      await store.setStatusFilter(undefined)

      expect(listSpy).toHaveBeenCalledWith({
        page: 1,
        pageSize: 20,
        status: undefined,
      })
      expect(store.statusFilter).toBeUndefined()
    })

    test.each(statuses)('forwards status %s to IPC', async (status) => {
      setActivePinia(createPinia())
      window.electronAPI = mockElectronAPI()
      const store = useHistoryStore()
      const listSpy = window.electronAPI.history.list as ReturnType<typeof vi.fn>
      listSpy.mockResolvedValue(makePage([]))
      await store.loadForAccount('acc-A')
      listSpy.mockClear()

      await store.setStatusFilter(status)

      expect(listSpy).toHaveBeenCalledWith({
        page: 1,
        pageSize: 20,
        status,
      })
    })
  })

  describe('loadDetail', () => {
    test('fetches task detail via IPC and stores it', async () => {
      const store = useHistoryStore()
      const detailSpy = window.electronAPI.history.detail as ReturnType<typeof vi.fn>
      detailSpy.mockResolvedValue(makeDetail({ id: 'task-1', targetDir: '/photos' }))

      await store.loadDetail('task-1')

      expect(detailSpy).toHaveBeenCalledWith('task-1')
      expect(store.detail).not.toBeNull()
      expect(store.detail?.id).toBe('task-1')
      expect(store.detail?.targetDir).toBe('/photos')
      expect(store.detailTaskId).toBe('task-1')
    })

    test('clearDetail collapses the expanded detail', async () => {
      const store = useHistoryStore()
      const detailSpy = window.electronAPI.history.detail as ReturnType<typeof vi.fn>
      detailSpy.mockResolvedValue(makeDetail({ id: 'task-1' }))
      await store.loadDetail('task-1')

      store.clearDetail()

      expect(store.detail).toBeNull()
      expect(store.detailTaskId).toBeNull()
    })
  })

  describe('retryFailed', () => {
    test('calls only download.retryFailed for the given task, not other download actions', async () => {
      const store = useHistoryStore()
      const retrySpy = window.electronAPI.download.retryFailed as ReturnType<typeof vi.fn>
      const startSpy = window.electronAPI.download.start as ReturnType<typeof vi.fn>
      const pauseSpy = window.electronAPI.download.pause as ReturnType<typeof vi.fn>
      const cancelSpy = window.electronAPI.download.cancel as ReturnType<typeof vi.fn>
      retrySpy.mockResolvedValue(undefined)

      await store.retryFailed('task-X')

      expect(retrySpy).toHaveBeenCalledWith('task-X')
      expect(startSpy).not.toHaveBeenCalled()
      expect(pauseSpy).not.toHaveBeenCalled()
      expect(cancelSpy).not.toHaveBeenCalled()
    })
  })

  describe('openFolder', () => {
    test('opens the path via system IPC, not from the renderer', async () => {
      const store = useHistoryStore()
      const system = window.electronAPI.system as unknown as {
        openPath: ReturnType<typeof vi.fn>
      }
      system.openPath.mockResolvedValue(undefined)

      await store.openFolder('/some/path')

      expect(system.openPath).toHaveBeenCalledWith('/some/path')
    })
  })
})
