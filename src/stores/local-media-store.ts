import { computed, ref } from 'vue'
import { defineStore } from 'pinia'
import type {
  CloudDeleteCapability,
  LocalMediaBatchResult,
  LocalMediaItem,
  LocalMediaListOptions,
  LocalMediaStatus,
  LocalMediaSummary,
} from '@shared/ipc-types'

const PAGE_SIZE = 50

export const useLocalMediaStore = defineStore('local-media', () => {
  const items = ref<LocalMediaItem[]>([])
  const selectedIds = ref<Set<string>>(new Set())
  const filters = ref<LocalMediaListOptions>({ page: 1, pageSize: PAGE_SIZE, status: 'all', type: 'all' })
  const summary = ref<LocalMediaSummary | null>(null)
  const capabilities = ref<CloudDeleteCapability>({ canDeleteCloud: false })
  const total = ref(0)
  const totalPages = ref(1)
  const loading = ref(false)
  const busy = ref(false)
  const error = ref<string | null>(null)
  const lastResult = ref<LocalMediaBatchResult | null>(null)

  const selectedItems = computed(() => items.value.filter(item => selectedIds.value.has(item.id)))
  const hasMore = computed(() => filters.value.page < totalPages.value)

  function resetSelection(): void {
    selectedIds.value = new Set()
  }

  async function load(): Promise<void> {
    loading.value = true
    error.value = null
    items.value = []
    resetSelection()
    filters.value = { ...filters.value, page: 1 }
    try {
      const [page, nextSummary, nextCapabilities] = await Promise.all([
        window.electronAPI.localMedia.list({ ...filters.value }),
        window.electronAPI.localMedia.summary(),
        window.electronAPI.localMedia.capabilities(),
      ])
      applyPage(page.items, page.total, page.totalPages, 1)
      summary.value = nextSummary
      capabilities.value = nextCapabilities
    } catch (cause) {
      error.value = errorMessage(cause)
    } finally {
      loading.value = false
    }
  }

  async function loadMore(): Promise<void> {
    if (loading.value || !hasMore.value) return
    loading.value = true
    error.value = null
    const nextPage = filters.value.page + 1
    try {
      const page = await window.electronAPI.localMedia.list({ ...filters.value, page: nextPage })
      const ids = new Set(items.value.map(item => item.id))
      const uniqueItems = page.items.filter(item => !ids.has(item.id))
      items.value = [...items.value, ...uniqueItems]
      filters.value = { ...filters.value, page: nextPage }
      total.value = page.total
      totalPages.value = page.totalPages
    } catch (cause) {
      error.value = errorMessage(cause)
    } finally {
      loading.value = false
    }
  }

  async function setStatus(status: LocalMediaStatus | 'all'): Promise<void> {
    filters.value = { ...filters.value, status, page: 1 }
    await load()
  }

  async function setType(type: 'photo' | 'video' | 'all'): Promise<void> {
    filters.value = { ...filters.value, type, page: 1 }
    await load()
  }

  async function setDateRange(dateFrom?: string, dateTo?: string): Promise<void> {
    const nextFilters: LocalMediaListOptions = { ...filters.value, page: 1 }
    if (dateFrom && dateTo) {
      nextFilters.dateFrom = dateFrom
      nextFilters.dateTo = dateTo
    } else {
      delete nextFilters.dateFrom
      delete nextFilters.dateTo
    }
    filters.value = nextFilters
    await load()
  }

  function toggleSelect(id: string): void {
    const next = new Set(selectedIds.value)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    selectedIds.value = next
  }

  function selectAll(): void {
    selectedIds.value = new Set(items.value.map(item => item.id))
  }

  async function scan(fileIds?: string[]): Promise<LocalMediaBatchResult> {
    return await runBatch(() => window.electronAPI.localMedia.scan(fileIds))
  }

  async function redownload(fileIds: string[]): Promise<{ taskId: string }> {
    busy.value = true
    error.value = null
    try {
      return await window.electronAPI.localMedia.redownload(fileIds)
    } catch (cause) {
      error.value = errorMessage(cause)
      throw cause
    } finally {
      busy.value = false
      await load()
    }
  }

  async function clearRecords(fileIds: string[]): Promise<LocalMediaBatchResult> {
    return await runBatch(() => window.electronAPI.localMedia.clearRecords(fileIds))
  }

  async function trash(fileIds: string[]): Promise<LocalMediaBatchResult> {
    return await runBatch(() => window.electronAPI.localMedia.trash(fileIds))
  }

  async function deleteBoth(fileIds: string[], confirmation: string): Promise<LocalMediaBatchResult> {
    return await runBatch(() => window.electronAPI.localMedia.deleteBoth(fileIds, confirmation))
  }

  async function showInFolder(fileId: string): Promise<void> {
    await window.electronAPI.localMedia.showInFolder(fileId)
  }

  async function runBatch(action: () => Promise<LocalMediaBatchResult>): Promise<LocalMediaBatchResult> {
    busy.value = true
    error.value = null
    try {
      const result = await action()
      lastResult.value = result
      return result
    } catch (cause) {
      error.value = errorMessage(cause)
      throw cause
    } finally {
      busy.value = false
      resetSelection()
      await load()
    }
  }

  function applyPage(
    nextItems: LocalMediaItem[],
    nextTotal: number,
    nextTotalPages: number,
    page: number,
  ): void {
    items.value = nextItems
    total.value = nextTotal
    totalPages.value = Math.max(1, nextTotalPages)
    filters.value = { ...filters.value, page }
  }

  return {
    items,
    selectedIds,
    selectedItems,
    filters,
    summary,
    capabilities,
    total,
    totalPages,
    hasMore,
    loading,
    busy,
    error,
    lastResult,
    load,
    loadMore,
    setStatus,
    setType,
    setDateRange,
    toggleSelect,
    selectAll,
    resetSelection,
    scan,
    redownload,
    clearRecords,
    trash,
    deleteBoth,
    showInFolder,
  }
})

function errorMessage(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause)
}
