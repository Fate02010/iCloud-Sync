<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import type { LocalMediaItem } from '@shared/ipc-types'

const props = defineProps<{ items: LocalMediaItem[]; selectedIds: Set<string> }>()
const emit = defineEmits<{ toggle: [id: string]; redownload: [id: string]; clear: [id: string]; showInFolder: [id: string] }>()
const { locale, t } = useI18n()

const groups = computed(() => {
  const map = new Map<string, { key: string; label: string; items: LocalMediaItem[] }>()
  for (const item of [...props.items].sort((a, b) => Date.parse(b.takenAt) - Date.parse(a.takenAt))) {
    const date = new Date(item.takenAt)
    const key = `${date.getFullYear()}-${date.getMonth() + 1}`
    const label = locale.value.startsWith('zh') ? `${date.getFullYear()} 年 ${date.getMonth() + 1} 月` : date.toLocaleDateString(locale.value, { year: 'numeric', month: 'long' })
    const group = map.get(key) ?? { key, label, items: [] }
    group.items.push(item)
    map.set(key, group)
  }
  return [...map.values()]
})

function formatBytes(value: number): string {
  if (value < 1024) return `${value} B`
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`
  return `${(value / (1024 * 1024)).toFixed(1)} MB`
}
</script>

<template>
  <div class="local-grid" data-testid="local-media-grid">
    <section v-for="group in groups" :key="group.key" class="media-month">
      <header class="month-heading"><h2>{{ group.label }}</h2><span>{{ group.items.length }}</span><i aria-hidden="true" /></header>
      <div class="media-cards">
        <article v-for="item in group.items" :key="item.id" class="media-card" :class="{ missing: item.localFileStatus === 'missing', selected: props.selectedIds.has(item.id) }">
          <div class="media-icon" aria-hidden="true">{{ item.fileType === 'video' ? '▶' : '▧' }}</div>
          <div class="media-copy"><strong :title="item.filename">{{ item.filename }}</strong><span>{{ formatBytes(item.fileSize) }}</span></div>
          <input type="checkbox" :checked="props.selectedIds.has(item.id)" :aria-label="item.filename" @change="emit('toggle', item.id)" />
          <div class="card-actions">
            <button v-if="item.localFileStatus === 'missing'" type="button" @click="emit('redownload', item.id)">{{ t('localMedia.redownload') }}</button>
            <button v-if="item.localFileStatus === 'missing'" type="button" @click="emit('clear', item.id)">{{ t('localMedia.clearRecord') }}</button>
            <button v-else type="button" @click="emit('showInFolder', item.id)">{{ t('localMedia.showInFolder') }}</button>
          </div>
        </article>
      </div>
    </section>
  </div>
</template>

<style scoped>
.local-grid { padding: 24px 28px; } .media-month { margin-bottom: 28px; }
.month-heading { display: flex; align-items: baseline; gap: 10px; margin-bottom: 12px; } .month-heading h2 { margin: 0; font-size: 17px; } .month-heading span { color: var(--color-text-tertiary); font-size: 12px; } .month-heading i { flex: 1; height: 1px; background: var(--color-divider); }
.media-cards { display: grid; grid-template-columns: repeat(auto-fill, minmax(220px, 1fr)); gap: 10px; }
.media-card { position: relative; display: grid; grid-template-columns: 42px 1fr auto; gap: 10px; align-items: center; padding: 12px; background: var(--color-surface); border: 1px solid var(--color-card-border); border-radius: var(--radius-md); }
.media-card.missing { border-color: color-mix(in srgb, var(--color-red) 35%, var(--color-card-border)); } .media-card.selected { border-color: var(--color-blue); background: var(--color-nav-active); }
.media-icon { width: 42px; height: 42px; display: grid; place-items: center; border-radius: var(--radius-sm); background: var(--color-surface-hover); color: var(--color-blue); font-size: 20px; }
.media-copy { min-width: 0; display: grid; gap: 4px; } .media-copy strong { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 13px; } .media-copy span { color: var(--color-text-tertiary); font-size: 11px; }
.card-actions { grid-column: 1 / -1; display: flex; gap: 8px; } .card-actions button { border: 0; background: transparent; color: var(--color-blue); padding: 2px 0; font: inherit; font-size: 12px; cursor: pointer; } input { accent-color: var(--color-blue); }
</style>
