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

const containerRef = ref<HTMLElement | null>(null)
const containerWidth = ref(0)
const viewportHeight = ref(0)
const scrollTop = ref(0)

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
  preloadThreshold: computed(() => props.preloadThreshold ?? 50),
})

const visiblePhotos = computed<PhotoMetadata[]>(() => {
  const start = vs.startIndex.value * columns.value
  const end = (vs.endIndex.value + 1) * columns.value
  return props.photos.slice(start, end)
})

function measure(): void {
  if (containerRef.value) {
    containerWidth.value = containerRef.value.clientWidth
    viewportHeight.value = containerRef.value.clientHeight
  }
}

function onScroll(e: Event): void {
  scrollTop.value = (e.target as HTMLElement).scrollTop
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
  () => vs.needsMore.value,
  (needs) => {
    if (needs) emit('load-more')
  },
)
</script>

<template>
  <div ref="containerRef" class="virtual-scroller" @scroll="onScroll">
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
