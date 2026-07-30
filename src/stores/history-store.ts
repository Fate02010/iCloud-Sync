import { defineStore } from 'pinia'
import { ref } from 'vue'
import type {
  HistoryListOptions,
  HistoryTask,
  HistoryTaskDetail,
  PaginatedResult,
} from '@shared/ipc-types'

/** 下载任务终态；与 shared/ipc-types.ts 中 HistoryTask.status 的内联联合保持一致。 */
export type HistoryTaskStatus = 'completed' | 'failed' | 'partial' | 'cancelled'

/**
 * historyStore：下载历史查询与详情（对齐 docs/详细功能设计文档.md §8）。
 *
 * 设计要点：
 * - 账号边界：loadForAccount 切换账号时同步清空 items 再 await IPC，避免闪现跨账号记录。
 * - 状态筛选：statusFilter 通过 HistoryListOptions 传给主进程；主进程按账号 + 状态过滤。
 * - 详情加载：loadDetail 拉取单任务详情；clearDetail 收起面板。
 * - 重试边界：retryFailed 只调用 download.retryFailed(taskId)，不触及其他下载动作。
 * - 打开目录：通过 system IPC openPath；渲染进程不自行访问文件系统路径。
 *   openPath 尚未在 shared/ipc-types.ts 的 ElectronAPI.system 中声明，
 *   主进程补齐后可移除此局部类型并直接使用 window.electronAPI.system.openPath。
 */
export type HistoryStatusFilter = HistoryTaskStatus | undefined

interface SystemAPIWithOpenPath {
  selectDirectory(): Promise<string | null>
  getDiskSpace(path: string): Promise<unknown>
  getStorageInfo(): Promise<unknown>
  openPath(path: string): Promise<void>
}

const DEFAULT_PAGE_SIZE = 20

export const useHistoryStore = defineStore('history', () => {
  const items = ref<HistoryTask[]>([])
  const currentAccountId = ref<string | null>(null)
  const currentPage = ref(1)
  const pageSize = ref(DEFAULT_PAGE_SIZE)
  const totalPages = ref(1)
  const total = ref(0)
  const statusFilter = ref<HistoryStatusFilter>(undefined)
  const loading = ref(false)
  const error = ref<string | undefined>(undefined)
  const detail = ref<HistoryTaskDetail | null>(null)
  const detailTaskId = ref<string | null>(null)
  const detailLoading = ref(false)
  const detailError = ref<string | undefined>(undefined)

  function buildOptions(page: number, status: HistoryStatusFilter): HistoryListOptions {
    return { page, pageSize: pageSize.value, status }
  }

  async function fetchPage(accountId: string, page: number, status: HistoryStatusFilter): Promise<PaginatedResult<HistoryTask>> {
    const options = buildOptions(page, status)
    return await window.electronAPI.history.list(options)
  }

  /** 清空列表与分页游标；保留账号与筛选由调用方决定是否覆盖。 */
  function resetListState(): void {
    items.value = []
    currentPage.value = 1
    totalPages.value = 1
    total.value = 0
    error.value = undefined
  }

  function clearDetail(): void {
    detail.value = null
    detailTaskId.value = null
    detailError.value = undefined
  }

  async function loadForAccount(accountId: string): Promise<void> {
    // 同步清空旧账号记录与详情，避免 IPC 返回前闪现跨账号数据
    currentAccountId.value = accountId
    statusFilter.value = undefined
    resetListState()
    clearDetail()
    loading.value = true
    try {
      const result = await fetchPage(accountId, 1, undefined)
      items.value = result.items
      total.value = result.total
      totalPages.value = result.totalPages
      currentPage.value = result.page
    } catch (e) {
      error.value = (e as Error).message
    } finally {
      loading.value = false
    }
  }

  async function loadPage(page: number): Promise<void> {
    if (!currentAccountId.value) return
    if (loading.value) return
    loading.value = true
    error.value = undefined
    try {
      const result = await fetchPage(currentAccountId.value, page, statusFilter.value)
      items.value = result.items
      total.value = result.total
      totalPages.value = result.totalPages
      currentPage.value = result.page
    } catch (e) {
      error.value = (e as Error).message
    } finally {
      loading.value = false
    }
  }

  async function setStatusFilter(status: HistoryStatusFilter): Promise<void> {
    if (!currentAccountId.value) return
    statusFilter.value = status
    resetListState()
    loading.value = true
    try {
      const result = await fetchPage(currentAccountId.value, 1, status)
      items.value = result.items
      total.value = result.total
      totalPages.value = result.totalPages
      currentPage.value = result.page
    } catch (e) {
      error.value = (e as Error).message
    } finally {
      loading.value = false
    }
  }

  async function loadDetail(taskId: string): Promise<void> {
    detailLoading.value = true
    detailError.value = undefined
    detailTaskId.value = taskId
    try {
      detail.value = await window.electronAPI.history.detail(taskId)
    } catch (e) {
      detail.value = null
      detailError.value = (e as Error).message
    } finally {
      detailLoading.value = false
    }
  }

  async function retryFailed(taskId: string): Promise<void> {
    await window.electronAPI.download.retryFailed(taskId)
  }

  async function openFolder(path: string): Promise<void> {
    const system = window.electronAPI.system as unknown as SystemAPIWithOpenPath
    await system.openPath(path)
  }

  return {
    items,
    currentAccountId,
    currentPage,
    pageSize,
    totalPages,
    total,
    statusFilter,
    loading,
    error,
    detail,
    detailTaskId,
    detailLoading,
    detailError,
    loadForAccount,
    loadPage,
    setStatusFilter,
    loadDetail,
    clearDetail,
    retryFailed,
    openFolder,
  }
})
