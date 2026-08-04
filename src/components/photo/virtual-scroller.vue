<script setup lang="ts">
/**
 * VirtualScroller：照片网格虚拟滚动容器。
 *
 * 设计要点（对齐 docs/详细功能设计文档.md §3.3）：
 * - 使用 useVirtualScroll 计算可见行 [startIndex, endIndex] 与行高。
 * - 容器宽度自适应列数：>=1200px→6 列；>=800→4；>=600→3；否则 2。
 * - 滚动接近底部（needsMore=true）时 emit load-more，由父组件触发下一页加载。
 */
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import type { PhotoMetadata } from '@shared/ipc-types'
import { useVirtualScroll } from '@/composables/use-virtual-scroll'
import PhotoCard from './photo-card.vue'

const props = defineProps<{
  photos: PhotoMetadata[]
  accountId: string
  selectedIds: Set<string>
  bufferSize?: number
  preloadThreshold?: number
}>()

const emit = defineEmits<{
  'toggle-select': [photoId: string]
  open: [photoId: string]
  'load-more': []
}>()

const { locale } = useI18n()
const containerRef = ref<HTMLElement | null>(null)
const containerWidth = ref(0)
const viewportHeight = ref(0)
const scrollTop = ref(0)
const hasUserScrolled = ref(false)
const lastLoadRequestPhotoCount = ref<number | null>(null)

const MONTH_HEADER_HEIGHT = 42
const monthNames = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
]

interface MonthSummary {
  key: string
  label: string
  count: number
}

function computeColumns(width: number): number {
  if (width >= 1200) return 6
  if (width >= 800) return 4
  if (width >= 600) return 3
  return 2
}

const columns = computed(() => computeColumns(containerWidth.value))

const vs = useVirtualScroll({
  total: computed(() => props.photos.length),
  containerWidth,
  columns,
  viewportHeight,
  scrollTop,
  bufferSize: computed(() => props.bufferSize ?? 2),
  preloadThreshold: computed(() => props.preloadThreshold ?? 30),
})

const visiblePhotos = computed<PhotoMetadata[]>(() => {
  const start = vs.startIndex.value * columns.value
  const end = (vs.endIndex.value + 1) * columns.value
  return props.photos.slice(start, end)
})

const monthSummaries = computed<MonthSummary[]>(() => {
  const summaries = new Map<string, MonthSummary>()
  for (const photo of props.photos) {
    const date = new Date(photo.takenAt)
    const year = date.getFullYear()
    const month = date.getMonth() + 1
    const key = `${year}-${month}`
    const existing = summaries.get(key)
    if (existing) {
      existing.count++
      continue
    }
    const label = locale.value.startsWith('zh')
      ? `${year} 年 ${month} 月`
      : `${monthNames[month - 1] ?? month} ${year}`
    summaries.set(key, { key, label, count: 1 })
  }
  return [...summaries.values()]
})

const activeMonthSummary = computed<MonthSummary | undefined>(() => {
  if (props.photos.length === 0 || vs.rowHeight.value <= 0) return undefined
  const firstVisibleRow = Math.floor(scrollTop.value / vs.rowHeight.value)
  const photoIndex = Math.min(props.photos.length - 1, firstVisibleRow * columns.value)
  const photo = props.photos[photoIndex]
  if (!photo) return undefined
  const date = new Date(photo.takenAt)
  return monthSummaries.value.find((summary) => summary.key === `${date.getFullYear()}-${date.getMonth() + 1}`)
})

function measure(): void {
  if (containerRef.value) {
    containerWidth.value = containerRef.value.clientWidth
    viewportHeight.value = containerRef.value.clientHeight
  }
}

function onScroll(e: Event): void {
  const nextScrollTop = (e.target as HTMLElement).scrollTop
  if (nextScrollTop > 0) hasUserScrolled.value = true
  scrollTop.value = Math.max(0, nextScrollTop - MONTH_HEADER_HEIGHT)
}

let resizeObserver: ResizeObserver | null = null

onMounted(() => {
  measure()
  if (containerRef.value && typeof ResizeObserver !== 'undefined') {
    resizeObserver = new ResizeObserver(measure)
    resizeObserver.observe(containerRef.value)
  }
})

onUnmounted(() => {
  resizeObserver?.disconnect()
})

watch(
  [() => vs.needsMore.value, hasUserScrolled, () => props.photos.length],
  ([needsMore, scrolled, photoCount]) => {
    if (!needsMore || !scrolled || lastLoadRequestPhotoCount.value === photoCount) return
    lastLoadRequestPhotoCount.value = photoCount
    emit('load-more')
  },
)
</script>

<template>
  <div ref="containerRef" class="virtual-scroller" @scroll="onScroll">
    <div v-if="activeMonthSummary" class="virtual-month-header" data-testid="virtual-month-heading">
      <span class="virtual-month-name">{{ activeMonthSummary.label }}</span>
      <span class="virtual-month-count">{{ activeMonthSummary.count }}</span>
      <span class="virtual-month-divider" data-testid="virtual-month-divider" aria-hidden="true" />
    </div>
    <div class="virtual-spacer" :style="{ height: `${vs.totalHeight.value}px` }">
      <div
        class="virtual-window"
        :style="{ transform: `translateY(${vs.offsetY.value}px)` }"
      >
        <PhotoCard
          v-for="photo in visiblePhotos"
          :key="photo.id"
          :photo="photo"
          :account-id="props.accountId"
          :selected="props.selectedIds.has(photo.id)"
          @toggle-select="$emit('toggle-select', photo.id)"
          @open="$emit('open', photo.id)"
        />
      </div>
    </div>
  </div>
</template>

<style scoped>
.virtual-scroller {
  flex: 1;
  overflow-y: auto;
  position: relative;
}

.virtual-month-header {
  height: 42px;
  box-sizing: border-box;
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 0 26px;
  position: sticky;
  top: 0;
  z-index: 5;
  background: var(--color-bg);
}

.virtual-month-name {
  font-size: 16px;
  font-weight: 700;
  letter-spacing: -0.01em;
}

.virtual-month-count {
  font-size: 12px;
  color: var(--color-text-tertiary);
  font-weight: 500;
}

.virtual-month-divider {
  flex: 1;
  height: 1px;
  margin-left: 4px;
  background: var(--color-divider);
}

.virtual-spacer {
  position: relative;
  width: 100%;
}

.virtual-window {
  position: absolute;
  top: 0;
  left: 0;
  right: 0;
  display: grid;
  grid-template-columns: repeat(v-bind(columns), 1fr);
  gap: 3px;
  padding: 20px 24px 24px;
}
</style>
