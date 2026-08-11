/**
 * photoStore：渲染进程侧照片浏览状态。
 *
 * 设计要点（对齐 docs/详细功能设计文档.md §3.2 与 §4.1）：
 * - 通过 window.electronAPI.photo.* 与主进程通信；不直接持有 IPC 句柄。
 * - 切换账号或筛选变化时必须清空 photos 与 selectedIds，避免跨账号/筛选残留。
 * - 每页 20 条云端元数据，避免首次浏览枚举过多媒体。
 * - selectedIds 使用 Set，便于 O(1) 查询与切换；替换时整体替换 ref 以触发响应。
 */

import { defineStore } from 'pinia'
import { ref } from 'vue'
import type {
  CatalogProgressEvent,
  PaginatedResult,
  PhotoListOptions,
  PhotoMetadata,
} from '@shared/ipc-types'
import { CLOUD_MEDIA_PAGE_SIZE } from '@shared/constants'

/** 照片筛选条件；与主进程 PhotoListOptions 的非分页字段对齐。 */
export interface PhotoFilter {
  type?: 'photo' | 'video'
  albumId?: string
  year?: number
  month?: number
  dateFrom?: string
  dateTo?: string
}

const PAGE_SIZE = CLOUD_MEDIA_PAGE_SIZE

export const usePhotoStore = defineStore('photo', () => {
  const photos = ref<PhotoMetadata[]>([])
  const selectedIds = ref<Set<string>>(new Set())
  const currentAccountId = ref<string | null>(null)
  const filter = ref<PhotoFilter | null>(null)
  const currentPage = ref(1)
  const total = ref(0)
  const nextCursor = ref<string | undefined>(undefined)
  const completeness = ref<'complete' | 'partial'>('complete')
  const source = ref<'local' | 'cold-start' | 'targeted'>('local')
  const catalog = ref<PaginatedResult<PhotoMetadata>['catalog']>(undefined)
  const loading = ref(false)
  const error = ref<string | undefined>(undefined)
  const deleting = ref(false)
  const deleteError = ref<string | undefined>(undefined)

  function buildOptions(accountId: string, page: number, currentFilter: PhotoFilter | null, cursor?: string): PhotoListOptions {
    return {
      accountId,
      page,
      pageSize: PAGE_SIZE,
      type: currentFilter?.type,
      albumId: currentFilter?.albumId,
      year: currentFilter?.year,
      month: currentFilter?.month,
      dateFrom: currentFilter?.dateFrom,
      dateTo: currentFilter?.dateTo,
      cursor,
    }
  }

  async function fetchPage(accountId: string, page: number, cursor?: string): Promise<PaginatedResult<PhotoMetadata>> {
    const options = buildOptions(accountId, page, filter.value, cursor)
    return await window.electronAPI.photo.list(options)
  }

  /** 清空列表、选择、分页游标；保留账号与筛选由调用方决定是否覆盖。 */
  function resetListState(): void {
    photos.value = []
    selectedIds.value = new Set()
    currentPage.value = 1
    total.value = 0
    nextCursor.value = undefined
    completeness.value = 'complete'
    source.value = 'local'
    catalog.value = undefined
    error.value = undefined
  }

  async function loadPhotos(accountId: string): Promise<void> {
    currentAccountId.value = accountId
    resetListState()
    loading.value = true
    try {
      const result = await fetchPage(accountId, 1)
      applyResult(result, false)
    } catch (e) {
      error.value = (e as Error).message
    } finally {
      loading.value = false
    }
  }

  async function loadMore(): Promise<void> {
    if (!currentAccountId.value) return
    if (loading.value) return
    if (!nextCursor.value) return
    loading.value = true
    try {
      const nextPage = currentPage.value + 1
      const result = await fetchPage(currentAccountId.value, nextPage, nextCursor.value)
      applyResult(result, true)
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
      applyResult(result, false)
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

  function applyResult(result: PaginatedResult<PhotoMetadata>, append: boolean): void {
    const shouldAppend = append && result.resetRequired !== true
    photos.value = uniqueByRemoteId(shouldAppend ? [...photos.value, ...result.items] : result.items)
    if (!shouldAppend) {
      const visibleIds = new Set(photos.value.map(item => item.id))
      selectedIds.value = new Set([...selectedIds.value].filter(id => visibleIds.has(id)))
    }
    total.value = result.total
    currentPage.value = result.page
    nextCursor.value = result.nextCursor
    completeness.value = result.completeness ?? 'complete'
    source.value = result.source ?? 'local'
    catalog.value = result.catalog
  }

  function applyCatalogProgress(progress: CatalogProgressEvent): void {
    if (currentAccountId.value !== progress.accountId) return
    catalog.value = progress.catalog
    completeness.value = progress.catalog.status === 'complete' ? 'complete' : 'partial'
    if (progress.catalog.status === 'complete') source.value = 'local'
  }

  /**
   * 从 iCloud 远端删除指定照片，完成后刷新当前列表。
   *
   * - 委派 window.electronAPI.delete.execute；主进程 DeleteManager 负责校验已下载、分批删除。
   * - 成功后重新加载照片列表，使 remote_deleted=1 的项从视图消失。
   * - 失败时记录 deleteError 并向上抛出，便于调用方（如确认弹窗）感知结果。
   * - 返回 void：ElectronAPI.delete.execute 当前声明为 Promise<void>（preload 桥接），
   *   详细的 DeleteResult 由 delete:result 事件推送，渲染进程通过事件监听获取。
   */
  async function deleteFromICloud(fileIds: string[]): Promise<void> {
    if (fileIds.length === 0) return
    deleting.value = true
    deleteError.value = undefined
    try {
      await window.electronAPI.delete.execute(fileIds)
      // 刷新当前列表：remote_deleted=1 的项应从视图消失
      if (currentAccountId.value) {
        await loadPhotos(currentAccountId.value)
      }
    } catch (e) {
      deleteError.value = (e as Error).message
      throw e
    } finally {
      deleting.value = false
    }
  }

  return {
    photos,
    selectedIds,
    currentAccountId,
    filter,
    currentPage,
    total,
    nextCursor,
    completeness,
    source,
    catalog,
    loading,
    error,
    deleting,
    deleteError,
    loadPhotos,
    loadMore,
    toggleSelect,
    selectAll,
    clearSelection,
    switchAccount,
    setFilter,
    clearFilter,
    applyCatalogProgress,
    deleteFromICloud,
  }
})

function uniqueByRemoteId(items: PhotoMetadata[]): PhotoMetadata[] {
  const unique = new Map<string, PhotoMetadata>()
  for (const item of items) {
    if (!unique.has(item.remoteId)) unique.set(item.remoteId, item)
  }
  return [...unique.values()]
}
