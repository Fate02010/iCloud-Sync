<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import type { DownloadError } from '@shared/ipc-types'

defineProps<{
  items: DownloadError[]
}>()

const emit = defineEmits<{
  retry: [fileId: string]
}>()

const { t } = useI18n()

function onRetry(fileId: string): void {
  emit('retry', fileId)
}
</script>

<template>
  <div class="failed-list">
    <div v-if="items.length === 0" class="failed-empty" data-testid="failed-empty">
      {{ t('downloads.noFailedFiles') }}
    </div>
    <table v-else class="fail-table">
      <thead>
        <tr>
          <th>{{ t('downloads.colFile') }}</th>
          <th>{{ t('downloads.colError') }}</th>
          <th>{{ t('downloads.colRetryCount') }}</th>
          <th class="col-action"></th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="item in items" :key="item.fileId" data-testid="failed-row">
          <td class="fail-name">{{ item.filename }}</td>
          <td class="fail-reason">{{ item.error }}</td>
          <td class="fail-retry-count">{{ item.retryCount }}</td>
          <td class="col-action">
            <button
              type="button"
              class="retry-btn"
              data-testid="retry-button"
              @click="onRetry(item.fileId)"
            >
              {{ t('downloads.retry') }}
            </button>
          </td>
        </tr>
      </tbody>
    </table>
  </div>
</template>

<style scoped>
.failed-list {
  background: var(--color-surface);
  border: 1px solid var(--color-card-border);
  border-radius: var(--radius-lg);
  overflow: hidden;
}

.failed-empty {
  padding: 24px;
  text-align: center;
  color: var(--color-text-tertiary);
  font-size: 13px;
}

.fail-table {
  width: 100%;
  border-collapse: collapse;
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

.fail-table tr:hover td {
  background: var(--color-surface-hover);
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

.col-action {
  width: 80px;
  text-align: right;
}

.retry-btn {
  padding: 4px 10px;
  border-radius: var(--radius-sm);
  font-size: 11px;
  font-weight: 600;
  border: none;
  cursor: pointer;
  font-family: inherit;
  background: var(--color-blue-soft);
  color: var(--color-blue);
  transition: background 0.12s, color 0.12s;
}

.retry-btn:hover {
  background: var(--color-blue);
  color: #fff;
}
</style>
