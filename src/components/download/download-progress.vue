<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import type { DownloadTask } from '@/stores/download-store'

const props = defineProps<{
  task: DownloadTask
  recovered?: boolean
}>()

const emit = defineEmits<{
  pause: [taskId: string]
  resume: [taskId: string]
  cancel: [taskId: string]
}>()

const { t } = useI18n()

const progressPercent = computed(() => {
  const total = props.task.totalFiles
  if (!total) return 0
  return Math.min(100, Math.round((props.task.completedFiles / total) * 100))
})

const isRunning = computed(() => props.task.status === 'running')
const isPaused = computed(() => props.task.status === 'paused')

function formatSpeed(bytesPerSec: number): string {
  if (bytesPerSec <= 0) return ''
  if (bytesPerSec >= 1024 * 1024) {
    return `${(bytesPerSec / (1024 * 1024)).toFixed(1)} MB/s`
  }
  if (bytesPerSec >= 1024) {
    return `${(bytesPerSec / 1024).toFixed(1)} KB/s`
  }
  return `${bytesPerSec} B/s`
}

function formatEta(seconds: number): string {
  if (seconds <= 0) return ''
  if (seconds >= 3600) {
    return `${Math.round(seconds / 3600)} h`
  }
  if (seconds >= 60) {
    return `${Math.round(seconds / 60)} min`
  }
  return `${seconds} s`
}

const statsLine = computed(() => {
  if (isPaused.value) return t('downloads.paused')
  const speed = formatSpeed(props.task.speed)
  const eta = formatEta(props.task.eta)
  if (!speed && !eta) return ''
  return [speed, eta].filter(Boolean).join(' · ')
})

const filesLine = computed(() => `${props.task.completedFiles} / ${props.task.totalFiles}`)

function onPause(): void {
  emit('pause', props.task.taskId)
}
function onResume(): void {
  emit('resume', props.task.taskId)
}
function onCancel(): void {
  emit('cancel', props.task.taskId)
}
</script>

<template>
  <div class="download-progress" :data-status="task.status">
    <div v-if="recovered" class="recovered-hint" data-testid="recovered-hint">
      {{ t('downloads.recoveredHint') }}
    </div>
    <div class="progress-header">
      <div class="progress-info">
        <div class="progress-title">{{ task.currentFile || t('downloads.downloading') }}</div>
        <div class="progress-meta">
          <span data-testid="progress-files">{{ filesLine }}</span>
          <span v-if="task.totalBytes" class="meta-sep">·</span>
          <span v-if="task.totalBytes">{{ task.targetDir }}</span>
        </div>
      </div>
      <div class="progress-actions">
        <button
          v-if="isRunning"
          type="button"
          class="icon-btn"
          data-testid="pause-button"
          :title="t('downloads.pause')"
          @click="onPause"
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
            <rect x="6" y="4" width="4" height="16" />
            <rect x="14" y="4" width="4" height="16" />
          </svg>
        </button>
        <button
          v-if="isPaused"
          type="button"
          class="icon-btn"
          data-testid="resume-button"
          :title="t('downloads.resume')"
          @click="onResume"
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
            <polygon points="5 3 19 12 5 21 5 3" />
          </svg>
        </button>
        <button
          type="button"
          class="icon-btn danger"
          data-testid="cancel-button"
          :title="t('downloads.cancel')"
          @click="onCancel"
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
            <line x1="18" y1="6" x2="6" y2="18" />
            <line x1="6" y1="6" x2="18" y2="18" />
          </svg>
        </button>
      </div>
    </div>
    <div class="progress-track">
      <div
        class="progress-fill"
        :class="task.status"
        data-testid="progress-fill"
        :style="{ width: `${progressPercent}%` }"
      ></div>
    </div>
    <div class="progress-stats" data-testid="progress-stats">
      <span>{{ filesLine }}</span>
      <span v-if="statsLine">{{ statsLine }}</span>
    </div>
  </div>
</template>

<style scoped>
.download-progress {
  background: var(--color-surface);
  border: 1px solid var(--color-card-border);
  border-radius: var(--radius-lg);
  padding: 20px;
}

.recovered-hint {
  background: var(--color-orange-soft);
  color: var(--color-orange);
  padding: 8px 12px;
  border-radius: var(--radius-sm);
  font-size: 12px;
  margin-bottom: 12px;
}

.progress-header {
  display: flex;
  align-items: center;
  gap: 12px;
  margin-bottom: 14px;
}

.progress-info {
  flex: 1;
  min-width: 0;
}

.progress-title {
  font-size: 14px;
  font-weight: 600;
  margin-bottom: 2px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.progress-meta {
  font-size: 12px;
  color: var(--color-text-secondary);
  display: flex;
  gap: 8px;
}

.meta-sep {
  color: var(--color-text-tertiary);
}

.progress-actions {
  display: flex;
  gap: 6px;
}

.icon-btn {
  width: 32px;
  height: 32px;
  border-radius: var(--radius-sm);
  border: 1px solid var(--color-card-border);
  background: var(--color-surface);
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
  color: var(--color-text-secondary);
  transition: background 0.12s, color 0.12s;
}

.icon-btn:hover {
  background: var(--color-surface-hover);
  color: var(--color-text-primary);
}

.icon-btn.danger:hover {
  background: var(--color-red-soft);
  color: var(--color-red);
  border-color: transparent;
}

.icon-btn svg {
  width: 15px;
  height: 15px;
}

.progress-track {
  width: 100%;
  height: 6px;
  background: var(--color-overlay);
  border-radius: 3px;
  overflow: hidden;
  margin-bottom: 8px;
}

.progress-fill {
  height: 100%;
  border-radius: 3px;
  transition: width 0.5s ease;
  background: var(--color-blue);
}

.progress-fill.paused {
  background: var(--color-orange);
}

.progress-fill.completed {
  background: var(--color-green);
}

.progress-stats {
  display: flex;
  justify-content: space-between;
  font-size: 12px;
  color: var(--color-text-tertiary);
  font-variant-numeric: tabular-nums;
}
</style>
