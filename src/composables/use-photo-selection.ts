/**
 * usePhotoSelection：照片选择状态管理。
 *
 * 设计要点（对齐 docs/详细功能设计文档.md §4.2 / §4.3）：
 * - 选择状态使用 Set<string>，与 photoStore.selectedIds 同源，保证切换账号/筛选时由 store 清空。
 * - selectAll/invertSelection 接收当前可见 ID 集合，避免选择已不在视图中的项。
 * - getEstimatedSize 由调用方传入的 photo metadata 计算，避免 composable 持有数据快照。
 */

import { computed, toValue, type ComputedRef, type MaybeRefOrGetter, type Ref } from 'vue'
import { storeToRefs } from 'pinia'
import { usePhotoStore } from '@/stores/photo-store'
import type { PhotoMetadata } from '@shared/ipc-types'

export interface PhotoSelection {
  selectedIds: Ref<Set<string>>
  selectedCount: ComputedRef<number>
  isSelected(photoId: string): boolean
  toggleSelect(photoId: string): void
  selectAll(ids: string[]): void
  clear(): void
  invertSelection(allIds: string[]): void
  getSelectedPhotos(): PhotoMetadata[]
  getEstimatedSize(): number
}

export function usePhotoSelection(
  photos: MaybeRefOrGetter<PhotoMetadata[]>,
): PhotoSelection {
  const store = usePhotoStore()
  const { selectedIds } = storeToRefs(store)

  const selectedCount = computed(() => selectedIds.value.size)

  function isSelected(photoId: string): boolean {
    return selectedIds.value.has(photoId)
  }

  function toggleSelect(photoId: string): void {
    store.toggleSelect(photoId)
  }

  function selectAll(ids: string[]): void {
    store.selectAll(ids)
  }

  function clear(): void {
    store.clearSelection()
  }

  function invertSelection(allIds: string[]): void {
    const current = selectedIds.value
    const next = new Set<string>()
    for (const id of allIds) {
      if (!current.has(id)) next.add(id)
    }
    selectedIds.value = next
  }

  function getSelectedPhotos(): PhotoMetadata[] {
    const list = toValue(photos)
    const set = selectedIds.value
    return list.filter((p) => set.has(p.id))
  }

  function getEstimatedSize(): number {
    return getSelectedPhotos().reduce((sum, p) => sum + p.fileSize, 0)
  }

  return {
    selectedIds,
    selectedCount,
    isSelected,
    toggleSelect,
    selectAll,
    clear,
    invertSelection,
    getSelectedPhotos,
    getEstimatedSize,
  }
}
