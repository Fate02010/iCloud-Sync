/**
 * useVirtualScroll：照片网格虚拟滚动计算。
 *
 * 设计要点（对齐 docs/详细功能设计文档.md §3.3）：
 * - 行高动态计算：rowHeight = floor(containerWidth / columns)。
 * - 可视窗口：仅渲染 [startIndex, endIndex] 行，上下各多渲染 bufferSize 行（默认 2）。
 * - 预加载阈值：当剩余条目数 <= preloadThreshold（默认 30）时，needsMore=true，
 *   供调用方触发下一页加载。
 * - startIndex/endIndex 自动 clamp：startIndex >= 0，endIndex <= totalRows-1。
 */

import { computed, toValue, type ComputedRef, type MaybeRefOrGetter } from 'vue'
import { CLOUD_MEDIA_PAGE_SIZE } from '@shared/constants'

export interface UseVirtualScrollOptions {
  /** 总条目数（非行数）。 */
  total: MaybeRefOrGetter<number>
  /** 容器宽度（px），用于动态计算行高。 */
  containerWidth: MaybeRefOrGetter<number>
  /** 每行列数。 */
  columns: MaybeRefOrGetter<number>
  /** 可视区域高度（px）。 */
  viewportHeight: MaybeRefOrGetter<number>
  /** 当前滚动位置（px）。 */
  scrollTop: MaybeRefOrGetter<number>
  /** 上下缓冲行数，默认 2。 */
  bufferSize?: MaybeRefOrGetter<number>
  /** 预加载阈值（条目数），默认 30。 */
  preloadThreshold?: MaybeRefOrGetter<number>
}

export interface UseVirtualScrollReturn {
  /** 动态计算的行高（px）。 */
  rowHeight: ComputedRef<number>
  /** 总行数。 */
  totalRows: ComputedRef<number>
  /** 渲染起始行索引（含缓冲，已 clamp）。 */
  startIndex: ComputedRef<number>
  /** 渲染结束行索引（含缓冲，已 clamp）。 */
  endIndex: ComputedRef<number>
  /** 占位元素总高度（px）。 */
  totalHeight: ComputedRef<number>
  /** 渲染区域上方偏移量（px），用于把可见行向下推到正确位置。 */
  offsetY: ComputedRef<number>
  /** 是否需要加载下一页。 */
  needsMore: ComputedRef<boolean>
}

const DEFAULT_BUFFER_SIZE = 2
const DEFAULT_PRELOAD_THRESHOLD = CLOUD_MEDIA_PAGE_SIZE

export function useVirtualScroll(options: UseVirtualScrollOptions): UseVirtualScrollReturn {
  const rowHeight = computed(() => {
    const cols = toValue(options.columns)
    if (cols <= 0) return 0
    return Math.floor(toValue(options.containerWidth) / cols)
  })

  const totalRows = computed(() => {
    const cols = toValue(options.columns)
    if (cols <= 0) return 0
    return Math.ceil(toValue(options.total) / cols)
  })

  const startIndex = computed(() => {
    const height = rowHeight.value
    if (height <= 0) return 0
    const firstVisible = Math.floor(toValue(options.scrollTop) / height)
    const buffer = toValue(options.bufferSize ?? DEFAULT_BUFFER_SIZE)
    return Math.max(0, firstVisible - buffer)
  })

  const endIndex = computed(() => {
    const height = rowHeight.value
    const rows = totalRows.value
    if (rows === 0) return -1
    if (height <= 0) return rows - 1
    const firstVisible = Math.floor(toValue(options.scrollTop) / height)
    const visibleCount = Math.ceil(toValue(options.viewportHeight) / height)
    const lastVisible = firstVisible + visibleCount - 1
    const buffer = toValue(options.bufferSize ?? DEFAULT_BUFFER_SIZE)
    return Math.min(rows - 1, lastVisible + buffer)
  })

  const totalHeight = computed(() => totalRows.value * rowHeight.value)

  const offsetY = computed(() => startIndex.value * rowHeight.value)

  const needsMore = computed(() => {
    const height = rowHeight.value
    if (height <= 0) return false
    const total = toValue(options.total)
    const cols = toValue(options.columns)
    if (cols <= 0) return false
    const firstVisible = Math.floor(toValue(options.scrollTop) / height)
    const visibleCount = Math.ceil(toValue(options.viewportHeight) / height)
    const lastVisible = firstVisible + visibleCount - 1
    // 行索引 → 该行末尾条目索引（行 r 的最后一条是 (r+1)*cols - 1，下一条是 (r+1)*cols）
    const nextItemIndex = (lastVisible + 1) * cols
    const remaining = total - nextItemIndex
    const threshold = toValue(options.preloadThreshold ?? DEFAULT_PRELOAD_THRESHOLD)
    return remaining <= threshold
  })

  return { rowHeight, totalRows, startIndex, endIndex, totalHeight, offsetY, needsMore }
}
