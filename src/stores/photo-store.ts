/**
 * photoStore：渲染进程侧照片浏览状态。
 *
 * 设计要点（对齐 docs/详细功能设计文档.md §3.2 与 §4.1）：
 * - 通过 window.electronAPI.photo.* 与主进程通信；不直接持有 IPC 句柄。
 * - 切换账号或筛选变化时必须清空 photos 与 selectedIds，避免跨账号/筛选残留。
 * - 每页 200 条（与 PhotoService 默认页大小一致）。
 * - selectedIds 使用 Set，便于 O(1) 查询与切换；替换时整体替换 ref 以触发响应。
 */

import { defineStore } from 'pinia'
import { ref } from 'vue'
import type {
  PaginatedResult,
  PhotoListOptions,
  PhotoMetadata,
} from '@shared/ipc-types'

/** 照片筛选条件；与主进程 PhotoListOptions 的非分页字段对齐。 */
export interface PhotoFilter {
  type?: 'photo' | 'video'
  albumId?: string
  year?: number
  month?: number
}

const PAGE_SIZE = 200

export const usePhotoStore = defineStore('photo', () => {
  const photos = ref<PhotoMetadata[]>([])
  const selectedIds = ref<Set<string>>(new Set())
  const currentAccountId = ref<string | null>(null)
  const filter = ref<PhotoFilter | null>(null)
  const currentPage = ref(1)
  const total = ref(0)
  const loading = ref(false)
  const error = ref<string | undefined>(undefined)

  function buildOptions(accountId: string, page: number, currentFilter: PhotoFilter | null): PhotoListOptions {
    return {
      accountId,
      page,
      pageSize: PAGE_SIZE,
      type: currentFilter?.type,
      albumId: currentFilter?.albumId,
      year: currentFilter?.year,
      month: currentFilter?.month,
    }
  }

  async function fetchPage(accountId: string, page: number): Promise<PaginatedResult<PhotoMetadata>> {
    const options = buildOptions(accountId, page, filter.value)
    return await window.electronAPI.photo.list(options)
  }

  /** 清空列表、选择、分页游标；保留账号与筛选由调用方决定是否覆盖。 */
  function resetListState(): void {
    photos.value = []
    selectedIds.value = new Set()
    currentPage.value = 1
    total.value = 0
    error.value = undefined
  }

  async function loadPhotos(accountId: string): Promise<void> {
    currentAccountId.value = accountId
    resetListState()
    loading.value = true
    try {
      const result = await fetchPage(accountId, 1)
      photos.value = result.items
      total.value = result.total
      currentPage.value = 1
    } catch (e) {
      error.value = (e as Error).message
    } finally {
      loading.value = false
    }
  }

  async function loadMore(): Promise<void> {
    if (!currentAccountId.value) return
    if (loading.value) return
    if (photos.value.length >= total.value) return
    loading.value = true
    try {
      const nextPage = currentPage.value + 1
      const result = await fetchPage(currentAccountId.value, nextPage)
      photos.value = [...photos.value, ...result.items]
      currentPage.value = nextPage
    } catch (e) {
      error.value = (e as Error).message
    } finally {
      loading.value = false
    }
  }

  function toggleSelect(id: string): void {
    const next = new Set(selectedIds.value)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    selectedIds.value = next
  }

  function selectAll(ids: string[]): void {
    selectedIds.value = new Set(ids)
  }

  function clearSelection(): void {
    selectedIds.value = new Set()
  }

  /** 切换账号：清空数据与选择，重新加载第一页。 */
  async function switchAccount(accountId: string): Promise<void> {
    await loadPhotos(accountId)
  }

  /** 切换筛选：清空数据与选择，重新加载第一页。 */
  async function setFilter(newFilter: PhotoFilter): Promise<void> {
    filter.value = newFilter
    if (!currentAccountId.value) return
    resetListState()
    loading.value = true
    try {
      const result = await fetchPage(currentAccountId.value, 1)
      photos.value = result.items
      total.value = result.total
      currentPage.value = 1
    } catch (e) {
      error.value = (e as Error).message
    } finally {
      loading.value = false
    }
  }

  function clearFilter(): void {
    if (filter.value === null) return
    filter.value = null
    if (currentAccountId.value) {
      void loadPhotos(currentAccountId.value)
    }
  }

  return {
    photos,
    selectedIds,
    currentAccountId,
    filter,
    currentPage,
    total,
    loading,
    error,
    loadPhotos,
    loadMore,
    toggleSelect,
    selectAll,
    clearSelection,
    switchAccount,
    setFilter,
    clearFilter,
  }
})
