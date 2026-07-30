<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import type { HistoryTaskDetail } from '@shared/ipc-types'

const props = defineProps<{
  detail: HistoryTaskDetail
}>()

const emit = defineEmits<{
  retry: [taskId: string]
  'open-folder': [path: string]
}>()

const { t } = useI18n()

const successRate = computed(() => {
  const total = props.detail.totalFiles
  if (!total) return 0
  return Math.min(100, Math.round((props.detail.completedFiles / total) * 100))
})

const hasFailures = computed(() => props.detail.failedItems.length > 0)

function formatBytes(bytes: number): string {
  if (bytes <= 0) return '0 B'
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  const i = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)))
  return `${(bytes / Math.pow(1024, i)).toFixed(i === 0 ? 0 : 1)} ${units[i]}`
}

function formatDuration(seconds: number): string {
  if (seconds <= 0) return '-'
  if (seconds >= 3600) {
    const h = Math.floor(seconds / 3600)
    const m = Math.round((seconds % 3600) / 60)
    return `${h}h ${m}m`
  }
  if (seconds >= 60) {
    return `${Math.round(seconds / 60)}m`
  }
  return `${seconds}s`
}

function formatSpeed(bytesPerSec: number): string {
  if (bytesPerSec <= 0) return '-'
  if (bytesPerSec >= 1024 * 1024) {
    return `${(bytesPerSec / (1024 * 1024)).toFixed(1)} MB/s`
  }
  if (bytesPerSec >= 1024) {
    return `${(bytesPerSec / 1024).toFixed(1)} KB/s`
  }
  return `${bytesPerSec} B/s`
}

function onRetry(): void {
  emit('retry', props.detail.id)
}

function onOpenFolder(): void {
  emit('open-folder', props.detail.targetDir)
}
</script>

<template>
  <div class="history-detail" data-testid="history-detail">
    <div class="detail-grid">
      <div class="detail-item">
        <div class="detail-label">{{ t('history.detailPhotos') }}</div>
        <div class="detail-value">{{ detail.photos }}</div>
      </div>
      <div class="detail-item">
        <div class="detail-label">{{ t('history.detailVideos') }}</div>
        <div class="detail-value">{{ detail.videos }}</div>
      </div>
      <div class="detail-item">
        <div class="detail-label">{{ t('history.detailDuration') }}</div>
        <div class="detail-value">{{ formatDuration(detail.duration) }}</div>
      </div>
      <div class="detail-item">
        <div class="detail-label">{{ t('history.detailAvgSpeed') }}</div>
        <div class="detail-value">{{ formatSpeed(detail.avgSpeed) }}</div>
      </div>
      <div class="detail-item detail-path">
        <div class="detail-label">{{ t('history.detailPath') }}</div>
        <div class="detail-value path-value">{{ detail.targetDir }}</div>
      </div>
      <div class="detail-item">
        <div class="detail-label">{{ t('history.detailSuccessRate') }}</div>
        <div class="detail-value">{{ successRate }}%</div>
      </div>
    </div>

    <div class="detail-bar">
      <div class="detail-bar-track">
        <div
          class="detail-bar-fill"
          :class="detail.status"
          :style="{ width: `${successRate}%` }"
        ></div>
      </div>
    </div>

    <table v-if="hasFailures" class="fail-table">
      <thead>
        <tr>
          <th>{{ t('history.detailFailed') }}</th>
          <th>{{ t('history.detailError') }}</th>
          <th>{{ t('history.detailRetryCount') }}</th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="(item, index) in detail.failedItems" :key="index" data-testid="failed-item">
          <td class="fail-name">{{ item.filename }}</td>
          <td class="fail-reason">{{ item.error }}</td>
          <td class="fail-retry-count">{{ item.retryCount }}</td>
        </tr>
      </tbody>
    </table>

    <div class="detail-actions">
      <button
        v-if="hasFailures"
        type="button"
        class="detail-btn retry"
        data-testid="retry-button"
        @click="onRetry"
      >
        {{ t('history.retryFailed') }}
      </button>
      <button
        type="button"
        class="detail-btn"
        data-testid="open-folder-button"
        @click="onOpenFolder"
      >
        {{ t('history.openFolder') }}
      </button>
    </div>
  </div>
</template>

<style scoped>
.history-detail {
  padding: 12px 16px 14px;
  border-top: 1px solid var(--color-divider);
}

.detail-grid {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 10px;
  margin-bottom: 12px;
}

.detail-item {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.detail-label {
  font-size: 10px;
  font-weight: 600;
  color: var(--color-text-tertiary);
  letter-spacing: 0.04em;
  text-transform: uppercase;
}

.detail-value {
  font-size: 13px;
  font-weight: 500;
  font-variant-numeric: tabular-nums;
}

.detail-path {
  grid-column: span 1;
}

.path-value {
  font-size: 11px;
  font-family: 'SF Mono', Menlo, monospace;
  word-break: break-all;
}

.detail-bar {
  margin-top: 4px;
  margin-bottom: 12px;
}

.detail-bar-track {
  width: 100%;
  height: 4px;
  background: var(--color-overlay);
  border-radius: 2px;
  overflow: hidden;
}

.detail-bar-fill {
  height: 100%;
  border-radius: 2px;
  background: var(--color-green);
}

.detail-bar-fill.failed {
  background: var(--color-red);
}

.detail-bar-fill.partial {
  background: var(--color-orange);
}

.detail-bar-fill.cancelled {
  background: var(--color-text-tertiary);
}

.fail-table {
  width: 100%;
  border-collapse: collapse;
  margin-bottom: 12px;
}

.fail-table th {
  text-align: left;
  font-size: 11px;
  font-weight: 600;
  color: var(--color-text-tertiary);
  padding: 8px 12px;
  border-bottom: 1px solid var(--color-divider);
  letter-spacing: 0.03em;
  text-transform: uppercase;
}

.fail-table td {
  font-size: 13px;
  padding: 10px 12px;
  border-bottom: 1px solid var(--color-divider);
  vertical-align: middle;
}

.fail-table tr:last-child td {
  border-bottom: none;
}

.fail-name {
  font-weight: 500;
}

.fail-reason {
  color: var(--color-red);
  font-size: 12px;
}

.fail-retry-count {
  color: var(--color-text-secondary);
  font-variant-numeric: tabular-nums;
}

.detail-actions {
  display: flex;
  gap: 6px;
}

.detail-btn {
  height: 28px;
  padding: 0 12px;
  border-radius: var(--radius-sm);
  font-size: 11px;
  font-weight: 500;
  border: 1px solid var(--color-card-border);
  background: var(--color-surface);
  cursor: pointer;
  color: var(--color-text-secondary);
  font-family: inherit;
  transition: background 0.12s, color 0.12s;
}

.detail-btn:hover {
  background: var(--color-surface-hover);
  color: var(--color-text-primary);
}

.detail-btn.retry {
  color: var(--color-red);
}
</style>
