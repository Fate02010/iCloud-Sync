<script lang="ts">
/**
 * FilterToolbar：照片库顶部工具栏。
 *
 * 设计要点（对齐 docs/详细功能设计文档.md §4.1）：
 * - 时间筛选（年/月/日期范围）、类型筛选（照片/视频）、相册筛选三组条件以 AND 组合。
 * - 媒体类型与相册筛选即时生效；时间条件在选定快捷项后即时生效。
 * - 自定义日期范围保留草稿态，直到用户显式确认范围。
 */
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
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import type { Album } from '@shared/ipc-types'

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

const open = ref(false)
const activeTab = ref<'year' | 'month' | 'range'>('year')
const timeMode = ref<'all' | 'year' | 'month' | 'range'>('all')
const toolbarElement = ref<HTMLElement>()

const selectedYear = ref<number | undefined>(undefined)
const selectedMonth = ref<number | undefined>(undefined)
const pickerYear = ref(new Date().getFullYear())

const typePhoto = ref(false)
const typeVideo = ref(false)
const selectedAlbumId = ref<string>('')
const dateFrom = ref('')
const dateTo = ref('')

const currentYear = new Date().getFullYear()
const minYear = 2018
const years = computed(() => {
  const count = Math.max(9, currentYear - minYear + 1)
  return Array.from({ length: count }, (_, i) => currentYear - i)
})

const monthNames = [
  'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
  'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
]

const timeChipLabel = computed(() => {
  if (timeMode.value === 'year' && selectedYear.value !== undefined) {
    return String(selectedYear.value)
  }
  if (timeMode.value === 'month' && selectedYear.value !== undefined && selectedMonth.value !== undefined) {
    return `${monthNames[selectedMonth.value - 1]} ${selectedYear.value}`
  }
  if (timeMode.value === 'range' && (dateFrom.value || dateTo.value)) {
    return `${dateFrom.value || '...'} ~ ${dateTo.value || '...'}`
  }
  return t('photos.allTime')
})

function toggleDropdown(): void {
  open.value = !open.value
}

function switchTab(tab: 'year' | 'month' | 'range'): void {
  activeTab.value = tab
}

function selectYear(y: number): void {
  const selected = selectedYear.value !== y
  selectedYear.value = selected ? y : undefined
  selectedMonth.value = undefined
  dateFrom.value = ''
  dateTo.value = ''
  timeMode.value = selected ? 'year' : 'all'
  commitTimeFilter()
}

function selectMonth(m: number): void {
  if (selectedMonth.value === m && selectedYear.value === pickerYear.value) {
    selectedMonth.value = undefined
    timeMode.value = 'all'
  } else {
    selectedMonth.value = m
    selectedYear.value = pickerYear.value
    timeMode.value = 'month'
  }
  dateFrom.value = ''
  dateTo.value = ''
  commitTimeFilter()
}

function changePickerYear(delta: number): void {
  const next = pickerYear.value + delta
  if (next < minYear || next > currentYear) return
  pickerYear.value = next
}

function toggleType(t: 'photo' | 'video'): void {
  if (t === 'photo') {
    typePhoto.value = !typePhoto.value
    if (typePhoto.value) typeVideo.value = false
  } else {
    typeVideo.value = !typeVideo.value
    if (typeVideo.value) typePhoto.value = false
  }
  emitFilter()
}

function setQuickRange(days: number): void {
  if (days === 0) {
    clearTimeFilter()
    commitTimeFilter()
    return
  }

  const to = new Date()
  const toStr = to.toISOString().split('T')[0] ?? ''
  dateTo.value = toStr
  const from = new Date(to)
  from.setDate(from.getDate() - days)
  dateFrom.value = from.toISOString().split('T')[0] ?? ''
  selectedYear.value = undefined
  selectedMonth.value = undefined
  timeMode.value = 'range'
  commitTimeFilter()
}

function resetFilter(): void {
  clearTimeFilter()
  typePhoto.value = false
  typeVideo.value = false
  selectedAlbumId.value = ''
  emitFilter()
  open.value = false
}

function clearTimeFilter(): void {
  selectedYear.value = undefined
  selectedMonth.value = undefined
  dateFrom.value = ''
  dateTo.value = ''
  timeMode.value = 'all'
}

function buildFilter(): FilterState {
  const filter: FilterState = {}
  if (timeMode.value === 'year' && selectedYear.value !== undefined) {
    filter.year = selectedYear.value
  } else if (timeMode.value === 'month' && selectedYear.value !== undefined && selectedMonth.value !== undefined) {
    filter.year = selectedYear.value
    filter.month = selectedMonth.value
  } else if (timeMode.value === 'range') {
    if (dateFrom.value) filter.dateFrom = dateFrom.value
    if (dateTo.value) filter.dateTo = dateTo.value
  }
  if (typePhoto.value) filter.type = 'photo'
  else if (typeVideo.value) filter.type = 'video'
  if (selectedAlbumId.value) filter.albumId = selectedAlbumId.value
  return filter
}

function emitFilter(): void {
  emit('apply', buildFilter())
}

function commitTimeFilter(): void {
  emitFilter()
  open.value = false
}

function applyDateRange(): void {
  if (!dateFrom.value || !dateTo.value) return
  selectedYear.value = undefined
  selectedMonth.value = undefined
  timeMode.value = 'range'
  commitTimeFilter()
}

function setAlbum(event: Event): void {
  selectedAlbumId.value = (event.target as HTMLSelectElement).value
  emitFilter()
}

function closeOnOutsidePointer(event: PointerEvent): void {
  if (open.value && event.target instanceof Node && !toolbarElement.value?.contains(event.target)) {
    open.value = false
  }
}

function closeOnEscape(event: KeyboardEvent): void {
  if (event.key === 'Escape') open.value = false
}

onMounted(() => {
  document.addEventListener('pointerdown', closeOnOutsidePointer)
  document.addEventListener('keydown', closeOnEscape)
})

onBeforeUnmount(() => {
  document.removeEventListener('pointerdown', closeOnOutsidePointer)
  document.removeEventListener('keydown', closeOnEscape)
})
</script>

<template>
  <div ref="toolbarElement" class="filter-toolbar">
    <span class="toolbar-title">{{ t('photos.title') }}</span>

    <div class="filter-group">
      <div class="time-filter">
        <button
          data-testid="time-filter-chip"
          class="filter-chip"
          :class="{ active: open || selectedYear !== undefined || dateFrom !== '' || dateTo !== '' }"
          @click="toggleDropdown"
        >
          {{ timeChipLabel }}
        </button>
        <div v-if="open" data-testid="time-dropdown" class="time-dropdown">
          <div class="time-tabs">
            <button
              data-testid="time-tab-year"
              class="time-tab"
              :class="{ active: activeTab === 'year' }"
              @click="switchTab('year')"
            >{{ t('photos.year') }}</button>
            <button
              data-testid="time-tab-month"
              class="time-tab"
              :class="{ active: activeTab === 'month' }"
              @click="switchTab('month')"
            >{{ t('photos.month') }}</button>
            <button
              data-testid="time-tab-range"
              class="time-tab"
              :class="{ active: activeTab === 'range' }"
              @click="switchTab('range')"
            >{{ t('photos.dateRange') }}</button>
          </div>

          <div v-if="activeTab === 'year'" class="year-grid">
            <button
              v-for="y in years"
              :key="y"
              :data-testid="`year-cell-${y}`"
              class="year-cell"
              :class="{ active: selectedYear === y }"
              @click="selectYear(y)"
            >{{ y }}</button>
          </div>

          <div v-if="activeTab === 'month'" class="month-panel">
            <div class="month-picker-header">
              <span class="month-picker-year">{{ pickerYear }}</span>
              <div class="month-picker-nav">
                <button
                  data-testid="picker-year-prev"
                  @click="changePickerYear(-1)"
                >&lt;</button>
                <button
                  data-testid="picker-year-next"
                  @click="changePickerYear(1)"
                >&gt;</button>
              </div>
            </div>
            <div class="month-grid">
              <button
                v-for="m in 12"
                :key="m"
                :data-testid="`month-cell-${m}`"
                class="month-cell"
                :class="{ active: selectedYear === pickerYear && selectedMonth === m }"
                @click="selectMonth(m)"
              >{{ monthNames[m - 1] }}</button>
            </div>
          </div>

          <div v-if="activeTab === 'range'" class="range-panel">
            <div class="date-range-row">
              <input
                data-testid="date-from"
                v-model="dateFrom"
                type="date"
                class="date-input"
              />
              <span class="date-range-sep">~</span>
              <input
                data-testid="date-to"
                v-model="dateTo"
                type="date"
                class="date-input"
              />
            </div>
            <div class="quick-picks">
              <button data-testid="quick-range-7" class="quick-pick" @click="setQuickRange(7)">{{ t('photos.last7Days') }}</button>
              <button class="quick-pick" @click="setQuickRange(30)">{{ t('photos.last30Days') }}</button>
              <button class="quick-pick" @click="setQuickRange(90)">{{ t('photos.last3Months') }}</button>
              <button class="quick-pick" @click="setQuickRange(180)">{{ t('photos.last6Months') }}</button>
              <button class="quick-pick" @click="setQuickRange(365)">{{ t('photos.lastYear') }}</button>
              <button class="quick-pick" @click="setQuickRange(0)">{{ t('photos.all') }}</button>
            </div>
          </div>

          <div class="filter-actions">
            <button
              v-if="activeTab === 'range'"
              data-testid="apply-date-range"
              class="filter-apply"
              :disabled="!dateFrom || !dateTo"
              @click="applyDateRange"
            >{{ t('photos.apply') }}</button>
            <button data-testid="filter-reset" class="filter-reset" @click="resetFilter">{{ t('photos.reset') }}</button>
          </div>
        </div>
      </div>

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

    <button
      data-testid="select-all"
      class="tb-btn tb-btn-ghost"
      @click="emit('select-all')"
    >{{ t('photos.selectAll') }}</button>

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

.time-filter {
  position: relative;
}

.filter-chip {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 5px 12px;
  border-radius: var(--radius-sm);
  font-size: 12px;
  font-weight: 500;
  background: var(--color-overlay);
  color: var(--color-text-secondary);
  border: 1px solid transparent;
  cursor: pointer;
  transition: background 0.15s, color 0.15s, border-color 0.15s;
  white-space: nowrap;
  font-family: inherit;
}

.filter-chip:hover {
  background: var(--color-surface-hover);
  border-color: var(--color-card-border);
}

.filter-chip.active {
  background: var(--color-blue-soft);
  color: var(--color-blue);
  border-color: rgba(0, 122, 255, 0.15);
}

.album-select {
  height: 28px;
  padding: 0 8px;
  border-radius: var(--radius-sm);
  font-size: 12px;
  background: var(--color-overlay);
  color: var(--color-text-secondary);
  border: 1px solid transparent;
  font-family: inherit;
  cursor: pointer;
}

.album-select:hover {
  background: var(--color-surface-hover);
  border-color: var(--color-card-border);
}

.time-dropdown {
  position: absolute;
  top: calc(100% + 6px);
  left: 0;
  width: 340px;
  background: var(--color-surface);
  border: 1px solid var(--color-card-border);
  border-radius: var(--radius-lg);
  box-shadow: var(--shadow-md);
  padding: 14px;
  z-index: 100;
}

.time-tabs {
  display: flex;
  gap: 2px;
  background: var(--color-overlay);
  border-radius: var(--radius-sm);
  padding: 2px;
  margin-bottom: 12px;
}

.time-tab {
  flex: 1;
  padding: 6px 0;
  border-radius: 4px;
  font-size: 12px;
  font-weight: 600;
  text-align: center;
  cursor: pointer;
  color: var(--color-text-secondary);
  transition: background 0.15s, color 0.15s;
  border: none;
  background: none;
  font-family: inherit;
}

.time-tab.active {
  background: var(--color-surface);
  color: var(--color-text-primary);
  box-shadow: var(--shadow-sm);
}

.year-grid {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 4px;
}

.year-cell {
  padding: 8px 4px;
  border-radius: var(--radius-sm);
  text-align: center;
  font-size: 13px;
  font-weight: 500;
  cursor: pointer;
  transition: background 0.12s;
  color: var(--color-text-primary);
  border: none;
  background: none;
  font-family: inherit;
}

.year-cell:hover {
  background: var(--color-surface-hover);
}

.year-cell.active {
  background: var(--color-blue);
  color: #fff;
}

.month-panel {
  display: block;
}

.month-picker-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 8px;
}

.month-picker-year {
  font-size: 14px;
  font-weight: 700;
}

.month-picker-nav {
  display: flex;
  gap: 4px;
}

.month-picker-nav button {
  width: 28px;
  height: 28px;
  border-radius: var(--radius-sm);
  border: none;
  background: var(--color-overlay);
  cursor: pointer;
  color: var(--color-text-secondary);
  display: flex;
  align-items: center;
  justify-content: center;
  transition: background 0.12s, color 0.12s;
  font-family: inherit;
}

.month-picker-nav button:hover {
  background: var(--color-surface-hover);
  color: var(--color-text-primary);
}

.month-grid {
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  gap: 4px;
}

.month-cell {
  padding: 8px 4px;
  border-radius: var(--radius-sm);
  text-align: center;
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
  transition: background 0.12s;
  color: var(--color-text-primary);
  border: none;
  background: none;
  font-family: inherit;
}

.month-cell:hover {
  background: var(--color-surface-hover);
}

.month-cell.active {
  background: var(--color-blue);
  color: #fff;
}

.range-panel {
  display: block;
}

.date-range-row {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 8px;
}

.date-input {
  flex: 1;
  height: 36px;
  padding: 0 10px;
  font-size: 13px;
  font-family: inherit;
  color: var(--color-text-primary);
  background: var(--color-overlay);
  border: 1.5px solid transparent;
  border-radius: var(--radius-sm);
  outline: none;
  transition: border-color 0.2s;
}

.date-input:focus {
  border-color: var(--color-blue);
}

.date-range-sep {
  color: var(--color-text-tertiary);
  font-size: 12px;
  font-weight: 500;
}

.quick-picks {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  margin-top: 8px;
}

.quick-pick {
  padding: 5px 10px;
  border-radius: 4px;
  font-size: 11px;
  font-weight: 500;
  background: var(--color-overlay);
  color: var(--color-text-secondary);
  border: none;
  cursor: pointer;
  font-family: inherit;
  transition: background 0.12s, color 0.12s;
}

.quick-pick:hover {
  background: var(--color-surface-hover);
  color: var(--color-text-primary);
}

.filter-actions {
  display: flex;
  justify-content: flex-end;
  gap: 6px;
  margin-top: 12px;
  padding-top: 10px;
  border-top: 1px solid var(--color-divider);
}

.filter-reset {
  padding: 6px 14px;
  border-radius: var(--radius-sm);
  font-size: 12px;
  font-weight: 600;
  border: none;
  cursor: pointer;
  font-family: inherit;
  background: none;
  color: var(--color-text-secondary);
  transition: background 0.12s, color 0.12s;
}

.filter-apply {
  padding: 6px 14px;
  border-radius: var(--radius-sm);
  font-size: 12px;
  font-weight: 600;
  border: none;
  cursor: pointer;
  font-family: inherit;
  background: var(--color-blue);
  color: #fff;
}

.filter-apply:disabled {
  cursor: not-allowed;
  opacity: 0.45;
}

.filter-reset:hover {
  background: var(--color-surface-hover);
  color: var(--color-text-primary);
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
  display: inline-flex;
  align-items: center;
  gap: 5px;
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

.tb-btn-primary:disabled {
  opacity: 0.35;
  cursor: not-allowed;
  filter: none;
}
</style>
