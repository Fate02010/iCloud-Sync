<script lang="ts">
export interface FilterState {
  type?: 'photo' | 'video'
  albumId?: string
  year?: number
  month?: number
  dateFrom?: string
  dateTo?: string
}
</script>

<script setup lang="ts">
import { ref } from 'vue'
import { useI18n } from 'vue-i18n'
import type { Album } from '@shared/ipc-types'
import TimeFilterPicker from '@/components/filters/time-filter-picker.vue'
import type { TimeFilterValue } from '@/components/filters/time-filter-types'

const props = defineProps<{
  albums: Album[]
  selectedCount: number
  downloadDisabled: boolean
  loading: boolean
}>()

const emit = defineEmits<{
  apply: [filter: FilterState]
  'select-all': []
  'clear-selection': []
  download: []
  refresh: []
}>()

const { t } = useI18n()
const timeFilter = ref<TimeFilterValue>({ mode: 'all' })
const timeFilterResetKey = ref(0)
const typePhoto = ref(false)
const typeVideo = ref(false)
const selectedAlbumId = ref('')

function applyTimeFilter(value: TimeFilterValue): void {
  timeFilter.value = value
  emitFilter()
}

function toggleType(type: 'photo' | 'video'): void {
  if (type === 'photo') {
    typePhoto.value = !typePhoto.value
    if (typePhoto.value) typeVideo.value = false
  } else {
    typeVideo.value = !typeVideo.value
    if (typeVideo.value) typePhoto.value = false
  }
  emitFilter()
}

function resetFilter(): void {
  timeFilter.value = { mode: 'all' }
  timeFilterResetKey.value++
  typePhoto.value = false
  typeVideo.value = false
  selectedAlbumId.value = ''
  emitFilter()
}

function buildFilter(): FilterState {
  const filter: FilterState = {}
  if (timeFilter.value.mode === 'year') {
    filter.year = timeFilter.value.year
  } else if (timeFilter.value.mode === 'month') {
    filter.year = timeFilter.value.year
    filter.month = timeFilter.value.month
  } else if (timeFilter.value.mode === 'range') {
    filter.dateFrom = timeFilter.value.dateFrom
    filter.dateTo = timeFilter.value.dateTo
  }
  if (typePhoto.value) filter.type = 'photo'
  else if (typeVideo.value) filter.type = 'video'
  if (selectedAlbumId.value) filter.albumId = selectedAlbumId.value
  return filter
}

function emitFilter(): void {
  emit('apply', buildFilter())
}

function setAlbum(event: Event): void {
  selectedAlbumId.value = (event.target as HTMLSelectElement).value
  emitFilter()
}
</script>

<template>
  <div class="filter-toolbar">
    <span class="toolbar-title">{{ t('photos.title') }}</span>

    <div class="filter-group">
      <TimeFilterPicker test-id-prefix="photo" :reset-key="timeFilterResetKey" @change="applyTimeFilter" />
      <button data-testid="filter-reset" class="filter-reset" @click="resetFilter">{{ t('photos.reset') }}</button>
      <button
        data-testid="type-photo"
        class="filter-chip"
        :class="{ active: typePhoto }"
        @click="toggleType('photo')"
      >{{ t('photos.typePhotos') }}</button>
      <button
        data-testid="type-video"
        class="filter-chip"
        :class="{ active: typeVideo }"
        @click="toggleType('video')"
      >{{ t('photos.videos') }}</button>

      <select data-testid="album-select" :value="selectedAlbumId" class="album-select" @change="setAlbum">
        <option value="">{{ t('photos.allAlbums') }}</option>
        <option v-for="alb in props.albums" :key="alb.id" :value="alb.id">{{ alb.name }}</option>
      </select>
    </div>

    <button
      data-testid="refresh-photos"
      class="tb-btn tb-btn-ghost"
      :disabled="props.loading"
      @click="emit('refresh')"
    >{{ t('photos.refresh') }}</button>

    <button data-testid="select-all" class="tb-btn tb-btn-ghost" @click="emit('select-all')">{{ t('photos.selectAll') }}</button>

    <button
      data-testid="download"
      class="tb-btn tb-btn-primary"
      :disabled="props.downloadDisabled"
      @click="emit('download')"
    >{{ t('photos.download') }}</button>
  </div>
</template>

<style scoped>
.filter-toolbar {
  height: var(--toolbar-height);
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 0 24px;
  border-bottom: 1px solid var(--color-card-border);
  background: var(--color-toolbar-bg);
  backdrop-filter: var(--backdrop-filter);
  -webkit-backdrop-filter: var(--backdrop-filter);
  flex-shrink: 0;
  position: relative;
  z-index: 20;
}

.toolbar-title {
  font-size: 18px;
  font-weight: 700;
  letter-spacing: -0.02em;
  margin-right: auto;
}

.filter-group {
  display: flex;
  align-items: center;
  gap: 6px;
}

.filter-chip,
.filter-reset,
.album-select {
  height: 28px;
  padding: 0 10px;
  border-radius: var(--radius-sm);
  font-size: 12px;
  font-weight: 500;
  background: var(--color-overlay);
  color: var(--color-text-secondary);
  border: 1px solid transparent;
  cursor: pointer;
  font-family: inherit;
  white-space: nowrap;
}

.filter-chip:hover,
.filter-reset:hover,
.album-select:hover {
  background: var(--color-surface-hover);
  border-color: var(--color-card-border);
}

.filter-chip.active {
  background: var(--color-blue-soft);
  color: var(--color-blue);
  border-color: rgba(0, 122, 255, 0.15);
}

.filter-reset {
  background: transparent;
}

.tb-btn {
  height: 32px;
  padding: 0 14px;
  border-radius: var(--radius-sm);
  font-size: 13px;
  font-weight: 500;
  border: none;
  cursor: pointer;
  font-family: inherit;
  transition: background 0.12s, filter 0.12s, opacity 0.12s;
}

.tb-btn-ghost {
  background: transparent;
  color: var(--color-text-secondary);
}

.tb-btn-ghost:hover {
  background: var(--color-surface-hover);
  color: var(--color-text-primary);
}

.tb-btn-primary {
  background: var(--color-blue);
  color: #fff;
}

.tb-btn-primary:hover {
  filter: brightness(1.1);
}

.tb-btn-primary:disabled,
.tb-btn:disabled {
  opacity: 0.35;
  cursor: not-allowed;
  filter: none;
}
</style>
