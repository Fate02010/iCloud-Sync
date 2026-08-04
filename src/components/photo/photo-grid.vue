<script setup lang="ts">
/**
 * PhotoGrid：照片网格容器。
 *
 * 设计要点（对齐 docs/详细功能设计文档.md §3.3）：
 * - 渲染 PhotoCard 列表，按年/月分组。
 * - 年/月头部 sticky 定位，滚动时浮在顶部。
 * - 选择与打开详情事件透传给父组件，由 photo-library-view 调用 selection composable。
 */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import type { PhotoMetadata } from '@shared/ipc-types'
import PhotoCard from './photo-card.vue'

const props = defineProps<{
  photos: PhotoMetadata[]
  accountId: string
  selectedIds: Set<string>
}>()

defineEmits<{
  'toggle-select': [photoId: string]
  open: [photoId: string]
}>()

const { locale } = useI18n()

interface MonthGroup {
  year: number
  month: number
  photos: PhotoMetadata[]
}

const monthNames = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
]

const grouped = computed<MonthGroup[]>(() => {
  const map = new Map<string, MonthGroup>()
  for (const photo of props.photos) {
    const d = new Date(photo.takenAt)
    const year = d.getFullYear()
    const month = d.getMonth() + 1
    const key = `${year}-${month}`
    let group = map.get(key)
    if (!group) {
      group = { year, month, photos: [] }
      map.set(key, group)
    }
    group.photos.push(photo)
  }
  return Array.from(map.values()).sort((a, b) => {
    if (a.year !== b.year) return b.year - a.year
    return b.month - a.month
  })
})

function monthLabel(year: number, month: number): string {
  if (locale.value.startsWith('zh')) return `${year} 年 ${month} 月`
  return `${monthNames[month - 1] ?? month} ${year}`
}
</script>

<template>
  <div class="photo-grid-container">
    <div v-for="group in grouped" :key="`${group.year}-${group.month}`" class="month-group">
      <div class="month-header" :data-testid="`month-heading-${group.year}-${group.month}`">
        <span class="month-name">{{ monthLabel(group.year, group.month) }}</span>
        <span class="month-count">{{ group.photos.length }}</span>
        <span class="month-divider" data-testid="month-divider" aria-hidden="true" />
      </div>
      <div class="photo-grid">
        <PhotoCard
          v-for="photo in group.photos"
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
.photo-grid-container {
  padding: 20px 24px 24px;
}

.month-group {
  margin-bottom: 28px;
}

.month-header {
  display: flex;
  align-items: baseline;
  gap: 10px;
  margin-bottom: 10px;
  padding: 0 2px;
  position: sticky;
  top: 0;
  z-index: 5;
  background: var(--color-bg);
  padding-top: 8px;
  padding-bottom: 4px;
}

.month-divider {
  flex: 1;
  height: 1px;
  background: var(--color-divider);
  margin-left: 4px;
}

.month-name {
  font-size: 16px;
  font-weight: 700;
  letter-spacing: -0.01em;
}

.month-count {
  font-size: 12px;
  color: var(--color-text-tertiary);
  font-weight: 500;
}

.photo-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(120px, 1fr));
  gap: 3px;
}
</style>
