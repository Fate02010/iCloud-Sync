<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import type { LocalMediaItem } from '@shared/ipc-types'
import LocalMediaCard from './local-media-card.vue'

const props = defineProps<{
  items: LocalMediaItem[]
  accountId: string
  selectedIds: Set<string>
}>()

const emit = defineEmits<{
  toggle: [id: string]
  redownload: [id: string]
  clear: [id: string]
  'show-in-folder': [id: string]
}>()

const { locale } = useI18n()

interface MonthGroup {
  year: number
  month: number
  items: LocalMediaItem[]
}

const grouped = computed<MonthGroup[]>(() => {
  const groups = new Map<string, MonthGroup>()
  for (const item of props.items) {
    const date = new Date(item.takenAt)
    const year = date.getFullYear()
    const month = date.getMonth() + 1
    const key = `${year}-${month}`
    const group = groups.get(key) ?? { year, month, items: [] }
    group.items.push(item)
    groups.set(key, group)
  }
  return [...groups.values()].sort((left, right) => right.year - left.year || right.month - left.month)
})

function monthLabel(year: number, month: number): string {
  if (locale.value.startsWith('zh')) return `${year} 年 ${month} 月`
  return new Intl.DateTimeFormat(locale.value, { year: 'numeric', month: 'long' }).format(new Date(year, month - 1, 1))
}
</script>

<template>
  <div class="local-media-grid" data-testid="local-media-grid">
    <section v-for="group in grouped" :key="`${group.year}-${group.month}`" class="local-media-grid__month">
      <header class="local-media-grid__month-heading" :data-testid="`local-media-month-heading-${group.year}-${group.month}`">
        <span>{{ monthLabel(group.year, group.month) }}</span>
        <small>{{ group.items.length }}</small>
        <i aria-hidden="true" />
      </header>
      <div class="local-media-grid__items">
        <LocalMediaCard
          v-for="item in group.items"
          :key="item.id"
          :item="item"
          :account-id="props.accountId"
          :selected="props.selectedIds.has(item.id)"
          @toggle="emit('toggle', item.id)"
          @redownload="emit('redownload', item.id)"
          @clear="emit('clear', item.id)"
          @show-in-folder="emit('show-in-folder', item.id)"
        />
      </div>
    </section>
  </div>
</template>

<style scoped>
.local-media-grid { padding: 20px 24px 24px; }.local-media-grid__month { margin-bottom: 28px; }
.local-media-grid__month-heading { display: flex; align-items: baseline; gap: 10px; margin-bottom: 10px; padding: 8px 2px 4px; position: sticky; top: 0; z-index: 5; background: var(--color-bg); }.local-media-grid__month-heading span { font-size: 16px; font-weight: 700; letter-spacing: -.01em; }.local-media-grid__month-heading small { color: var(--color-text-tertiary); font-size: 12px; font-weight: 500; }.local-media-grid__month-heading i { flex: 1; height: 1px; background: var(--color-divider); }
.local-media-grid__items { display: grid; grid-template-columns: repeat(auto-fill, minmax(120px, 1fr)); gap: 3px; }
</style>
