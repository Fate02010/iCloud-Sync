<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import type { HistoryTask, HistoryTaskDetail } from '@shared/ipc-types'
import type { HistoryTaskStatus } from '@/stores/history-store'
import HistoryDetail from '@/components/history/history-detail.vue'

type StatusFilter = HistoryTaskStatus | undefined

const props = defineProps<{
  items: HistoryTask[]
  loading: boolean
  statusFilter: StatusFilter
  currentPage: number
  totalPages: number
  detail: HistoryTaskDetail | null
  detailTaskId: string | null
}>()

const emit = defineEmits<{
  'filter-change': [status: StatusFilter]
  'page-change': [page: number]
  expand: [taskId: string]
  retry: [taskId: string]
  'open-folder': [path: string]
}>()

const { t } = useI18n()

interface Summary {
  totalTasks: number
  totalFiles: number
  totalBytes: number
}

const summary = computed<Summary>(() => {
  return props.items.reduce<Summary>(
    (acc, task) => {
      acc.totalTasks += 1
      acc.totalFiles += task.completedFiles
      acc.totalBytes += task.totalBytes
      return acc
    },
    { totalTasks: 0, totalFiles: 0, totalBytes: 0 },
  )
})

const filters: Array<{ key: StatusFilter; label: string; testId: string }> = [
  { key: undefined, label: t('history.all'), testId: 'filter-all' },
  { key: 'completed', label: t('history.success'), testId: 'filter-completed' },
  { key: 'failed', label: t('history.failed'), testId: 'filter-failed' },
  { key: 'partial', label: t('history.partial'), testId: 'filter-partial' },
  { key: 'cancelled', label: t('history.cancelled'), testId: 'filter-cancelled' },
]

function isChipActive(status: StatusFilter): boolean {
  return props.statusFilter === status
}

function onFilter(status: StatusFilter): void {
  emit('filter-change', status)
}

function isExpanded(taskId: string): boolean {
  return props.detailTaskId === taskId && props.detail !== null
}

function onRowClick(taskId: string): void {
  emit('expand', taskId)
}

function onRetry(taskId: string): void {
  emit('retry', taskId)
}

function onOpenFolder(path: string): void {
  emit('open-folder', path)
}

function onPrevPage(): void {
  if (props.currentPage > 1) {
    emit('page-change', props.currentPage - 1)
  }
}

function onNextPage(): void {
  if (props.currentPage < props.totalPages) {
    emit('page-change', props.currentPage + 1)
  }
}

function formatBytes(bytes: number): string {
  if (bytes <= 0) return '0 B'
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  const i = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)))
  return `${(bytes / Math.pow(1024, i)).toFixed(i === 0 ? 0 : 1)} ${units[i]}`
}

function formatTime(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
}

function formatDate(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso
  return date.toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' })
}

function statusLabel(status: HistoryTaskStatus): string {
  switch (status) {
    case 'completed':
      return t('history.success')
    case 'failed':
      return t('history.failed')
    case 'partial':
      return t('history.partial')
    case 'cancelled':
      return t('history.cancelled')
  }
}
</script>

<template>
  <div class="history-list">
    <!-- Filter chips -->
    <div class="filter-chips">
      <button
        v-for="filter in filters"
        :key="filter.testId"
        type="button"
        class="chip"
        :class="{ active: isChipActive(filter.key) }"
        :data-testid="filter.testId"
        @click="onFilter(filter.key)"
      >
        {{ filter.label }}
      </button>
    </div>

    <!-- Summary strip -->
    <div class="summary-strip" data-testid="history-summary">
      <div class="summary-item">
        <span class="summary-label">{{ t('history.summaryTasks') }}</span>
        <span class="summary-val">{{ summary.totalTasks }}</span>
      </div>
      <div class="summary-item">
        <span class="summary-label">{{ t('history.summaryFiles') }}</span>
        <span class="summary-val">{{ summary.totalFiles }}</span>
      </div>
      <div class="summary-item">
        <span class="summary-label">{{ t('history.summarySize') }}</span>
        <span class="summary-val">{{ formatBytes(summary.totalBytes) }}</span>
      </div>
    </div>

    <!-- Empty / loading -->
    <div v-if="loading" class="state-hint" data-testid="history-loading">
      {{ t('history.loading') }}
    </div>
    <div v-else-if="items.length === 0" class="state-hint" data-testid="history-empty">
      {{ t('history.empty') }}
    </div>

    <!-- Timeline rows -->
    <div v-else class="timeline">
      <div
        v-for="task in items"
        :key="task.id"
        class="history-card"
        :class="{ expanded: isExpanded(task.id) }"
      >
        <div
          class="history-row"
          data-testid="history-row"
          @click="onRowClick(task.id)"
        >
          <div class="h-icon" :class="task.status">
            <svg
              v-if="task.status === 'completed'"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="2.5"
              stroke-linecap="round"
            >
              <polyline points="20 6 9 17 4 12" />
            </svg>
            <svg
              v-else-if="task.status === 'failed'"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="2"
              stroke-linecap="round"
            >
              <circle cx="12" cy="12" r="10" />
              <line x1="15" y1="9" x2="9" y2="15" />
              <line x1="9" y1="9" x2="15" y2="15" />
            </svg>
            <svg
              v-else-if="task.status === 'partial'"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="2"
              stroke-linecap="round"
            >
              <circle cx="12" cy="12" r="10" />
              <line x1="12" y1="8" x2="12" y2="12" />
              <line x1="12" y1="16" x2="12.01" y2="16" />
            </svg>
            <svg
              v-else
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="2"
              stroke-linecap="round"
            >
              <circle cx="12" cy="12" r="10" />
              <line x1="8" y1="12" x2="16" y2="12" />
            </svg>
          </div>
          <div class="h-info">
            <div class="h-title">{{ formatDate(task.createdAt) }}</div>
            <div class="h-meta">
              <span>{{ task.totalFiles }} {{ t('history.summaryFiles') }}</span>
              <span>{{ formatBytes(task.totalBytes) }}</span>
              <span>{{ task.accountEmail }}</span>
            </div>
          </div>
          <span class="h-badge" :class="task.status">{{ statusLabel(task.status) }}</span>
          <span class="h-time">{{ formatTime(task.createdAt) }}</span>
        </div>

        <HistoryDetail
          v-if="isExpanded(task.id)"
          :detail="detail!"
          @retry="onRetry"
          @open-folder="onOpenFolder"
        />
      </div>
    </div>

    <!-- Pagination -->
    <div v-if="totalPages > 1" class="pagination">
      <button
        type="button"
        class="page-btn"
        :class="{ disabled: currentPage <= 1 }"
        data-testid="page-prev"
        :disabled="currentPage <= 1"
        @click="onPrevPage"
      >
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
          <polyline points="15 18 9 12 15 6" />
        </svg>
      </button>
      <span class="page-info">
        {{ currentPage }} / {{ totalPages }}
      </span>
      <button
        type="button"
        class="page-btn"
        :class="{ disabled: currentPage >= totalPages }"
        data-testid="page-next"
        :disabled="currentPage >= totalPages"
        @click="onNextPage"
      >
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
          <polyline points="9 18 15 12 9 6" />
        </svg>
      </button>
    </div>
  </div>
</template>

<style scoped>
.history-list {
  display: flex;
  flex-direction: column;
  flex: 1;
  min-height: 0;
}

.filter-chips {
  display: flex;
  gap: 4px;
  padding: 12px 24px;
  border-bottom: 1px solid var(--color-divider);
}

.chip {
  height: 28px;
  padding: 0 12px;
  border-radius: 14px;
  font-size: 12px;
  font-weight: 500;
  border: 1px solid var(--color-card-border);
  background: var(--color-surface);
  cursor: pointer;
  color: var(--color-text-secondary);
  font-family: inherit;
  transition: background 0.12s, color 0.12s, border-color 0.12s;
}

.chip:hover {
  background: var(--color-surface-hover);
  color: var(--color-text-primary);
}

.chip.active {
  background: var(--color-blue-soft);
  color: var(--color-blue);
  border-color: transparent;
  font-weight: 600;
}

.summary-strip {
  display: flex;
  gap: 20px;
  padding: 16px 24px;
  border-bottom: 1px solid var(--color-divider);
  background: var(--color-surface);
  font-size: 12px;
  color: var(--color-text-secondary);
}

.summary-item {
  display: flex;
  align-items: center;
  gap: 5px;
}

.summary-val {
  font-weight: 700;
  color: var(--color-text-primary);
  font-variant-numeric: tabular-nums;
}

.state-hint {
  padding: 60px 20px;
  text-align: center;
  color: var(--color-text-tertiary);
  font-size: 13px;
}

.timeline {
  padding: 0 24px;
  overflow-y: auto;
  flex: 1;
}

.history-card {
  background: var(--color-surface);
  border: 1px solid var(--color-card-border);
  border-radius: var(--radius-lg);
  margin-bottom: 8px;
  overflow: hidden;
  transition: box-shadow 0.15s;
}

.history-card:hover {
  box-shadow: var(--shadow-md);
}

.history-card.expanded {
  box-shadow: var(--shadow-md);
}

.history-row {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 12px 16px;
  cursor: pointer;
}

.h-icon {
  width: 34px;
  height: 34px;
  border-radius: 8px;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}

.h-icon svg {
  width: 16px;
  height: 16px;
}

.h-icon.completed {
  background: var(--color-green-soft);
  color: var(--color-green);
}

.h-icon.failed {
  background: var(--color-red-soft);
  color: var(--color-red);
}

.h-icon.partial {
  background: var(--color-orange-soft);
  color: var(--color-orange);
}

.h-icon.cancelled {
  background: var(--color-overlay);
  color: var(--color-text-tertiary);
}

.h-info {
  flex: 1;
  min-width: 0;
}

.h-title {
  font-size: 13px;
  font-weight: 600;
  margin-bottom: 1px;
}

.h-meta {
  font-size: 11px;
  color: var(--color-text-tertiary);
  display: flex;
  gap: 10px;
  flex-wrap: wrap;
}

.h-time {
  font-size: 12px;
  color: var(--color-text-tertiary);
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
}

.h-badge {
  display: inline-flex;
  align-items: center;
  padding: 2px 7px;
  border-radius: 5px;
  font-size: 10px;
  font-weight: 600;
  white-space: nowrap;
}

.h-badge.completed {
  background: var(--color-green-soft);
  color: var(--color-green);
}

.h-badge.failed {
  background: var(--color-red-soft);
  color: var(--color-red);
}

.h-badge.partial {
  background: var(--color-orange-soft);
  color: var(--color-orange);
}

.h-badge.cancelled {
  background: var(--color-overlay);
  color: var(--color-text-tertiary);
}

.pagination {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  padding: 20px 24px 32px;
}

.page-btn {
  width: 32px;
  height: 32px;
  border-radius: var(--radius-sm);
  border: 1px solid var(--color-card-border);
  background: var(--color-surface);
  cursor: pointer;
  color: var(--color-text-secondary);
  font-family: inherit;
  display: flex;
  align-items: center;
  justify-content: center;
  transition: background 0.12s, color 0.12s;
}

.page-btn:hover:not(.disabled) {
  background: var(--color-surface-hover);
  color: var(--color-text-primary);
}

.page-btn.disabled {
  opacity: 0.3;
  pointer-events: none;
}

.page-btn svg {
  width: 14px;
  height: 14px;
}

.page-info {
  font-size: 12px;
  color: var(--color-text-tertiary);
  font-variant-numeric: tabular-nums;
}
</style>
