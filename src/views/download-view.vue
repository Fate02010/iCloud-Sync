<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted } from 'vue'
import { storeToRefs } from 'pinia'
import { useI18n } from 'vue-i18n'
import { usePhotoStore } from '@/stores/photo-store'
import { usePhotoSelection } from '@/composables/use-photo-selection'
import { useDownloadStore } from '@/stores/download-store'
import { useSettingsStore } from '@/stores/settings-store'
import DownloadProgress from '@/components/download/download-progress.vue'
import FailedList from '@/components/download/failed-list.vue'
import DownloadConfirmModal from '@/components/download/download-confirm-modal.vue'
import AppButton from '@/components/ui/app-button.vue'
import type { DownloadError } from '@shared/ipc-types'

const { t } = useI18n()
const photoStore = usePhotoStore()
const downloadStore = useDownloadStore()
const settingsStore = useSettingsStore()

const selection = usePhotoSelection(() => photoStore.photos)

const { tasks, failedFiles, pendingSelection, recoveredTaskIds } = storeToRefs(downloadStore)

const activeTasks = computed(() =>
  Object.values(tasks.value).filter((task) => task.status !== 'completed'),
)

const completedTasks = computed(() =>
  Object.values(tasks.value).filter((task) => task.status === 'completed'),
)

const allFailedFiles = computed<DownloadError[]>(() =>
  Object.values(failedFiles.value).flat(),
)

const hasAnyTask = computed(() => Object.keys(tasks.value).length > 0)

const stats = computed(() => {
  const all = Object.values(tasks.value)
  const totalFiles = all.reduce((sum, task) => sum + task.totalFiles, 0)
  const completedFiles = all.reduce((sum, task) => sum + task.completedFiles, 0)
  const failedCount = all.reduce((sum, task) => sum + task.failedFiles, 0)
  const remaining = Math.max(0, totalFiles - completedFiles - failedCount)
  return { totalFiles, completedFiles, failedCount, remaining }
})

const selectedCount = computed(() => selection.selectedCount.value)

const pendingFileCount = computed(() => pendingSelection.value?.fileIds.length ?? 0)
const pendingEstimatedSize = computed(() => pendingSelection.value?.estimatedSize ?? 0)
const pendingTargetDir = computed(() => pendingSelection.value?.targetDir ?? '')

async function startNewDownload(): Promise<void> {
  const fileIds = [...selection.selectedIds.value]
  if (fileIds.length === 0) return
  // 重新加载设置，确保使用最新的 downloadDir（测试或 IPC 更新后渲染进程缓存可能已过期）
  await settingsStore.load()
  const estimatedSize = selection.getEstimatedSize()
  const targetDir = settingsStore.settings?.downloadDir ?? ''
  downloadStore.prepareDownload(fileIds, estimatedSize, targetDir)
}

async function selectDirectory(): Promise<void> {
  const dir = await window.electronAPI.system.selectDirectory()
  const sel = pendingSelection.value
  if (dir && sel) {
    downloadStore.prepareDownload(sel.fileIds, sel.estimatedSize, dir)
  }
}

function onConfirm(): void {
  void downloadStore.confirmStart()
}

function onCancelConfirm(): void {
  downloadStore.cancelConfirm()
}

function onPauseTask(taskId: string): void {
  void downloadStore.pause(taskId)
}
function onResumeTask(taskId: string): void {
  void downloadStore.resume(taskId)
}
function onCancelTask(taskId: string): void {
  void downloadStore.cancel(taskId)
}

function onRetryFile(fileId: string): void {
  for (const [taskId, list] of Object.entries(failedFiles.value)) {
    if (list.some((f) => f.fileId === fileId)) {
      void downloadStore.retryFailed(taskId)
      return
    }
  }
}

function pauseAll(): void {
  for (const task of activeTasks.value) {
    if (task.status === 'running') {
      void downloadStore.pause(task.taskId)
    }
  }
}

function cancelAll(): void {
  for (const task of activeTasks.value) {
    void downloadStore.cancel(task.taskId)
  }
}

let offProgress: (() => void) | null = null
let offComplete: (() => void) | null = null
let offError: (() => void) | null = null

onMounted(() => {
  offProgress = window.electronEvents.on('download:progress', (p) => {
    downloadStore.onProgress(p)
  })
  offComplete = window.electronEvents.on('download:complete', (r) => {
    downloadStore.onComplete(r)
  })
  offError = window.electronEvents.on('download:error', (e) => {
    downloadStore.onError(e)
  })
})

onBeforeUnmount(() => {
  offProgress?.()
  offComplete?.()
  offError?.()
  offProgress = null
  offComplete = null
  offError = null
})
</script>

<template>
  <div class="download-view">
    <header class="toolbar">
      <h1 class="toolbar-title">{{ t('downloads.title') }}</h1>
      <AppButton
        variant="primary"
        data-testid="new-download-btn"
        :disabled="selectedCount === 0"
        @click="startNewDownload"
      >
        {{ t('downloads.startNew') }}
      </AppButton>
      <template v-if="hasAnyTask">
        <AppButton variant="ghost" data-testid="pause-all-btn" @click="pauseAll">
          {{ t('downloads.pauseAll') }}
        </AppButton>
        <AppButton variant="ghost" data-testid="cancel-all-btn" @click="cancelAll">
          {{ t('downloads.cancelAll') }}
        </AppButton>
      </template>
    </header>

    <div class="content">
      <div
        v-if="!hasAnyTask && !pendingSelection"
        class="empty-state"
        data-testid="empty-state"
      >
        <div class="empty-title">{{ t('downloads.empty') }}</div>
        <div class="empty-sub">{{ t('downloads.emptyHint') }}</div>
      </div>

      <template v-else>
        <section v-if="hasAnyTask" class="stats-row">
          <div class="stat-card">
            <div class="stat-label">{{ t('downloads.confirmFileCount') }}</div>
            <div class="stat-value">{{ stats.totalFiles }}</div>
          </div>
          <div class="stat-card">
            <div class="stat-label">{{ t('downloads.completed') }}</div>
            <div class="stat-value">{{ stats.completedFiles }}</div>
          </div>
          <div class="stat-card">
            <div class="stat-label">{{ t('downloads.remaining') }}</div>
            <div class="stat-value">{{ stats.remaining }}</div>
          </div>
          <div class="stat-card">
            <div class="stat-label">{{ t('downloads.failedFiles') }}</div>
            <div class="stat-value">{{ stats.failedCount }}</div>
          </div>
        </section>

        <section v-if="activeTasks.length > 0" class="section">
          <h2 class="section-title">{{ t('downloads.activeTasks') }}</h2>
          <DownloadProgress
            v-for="task in activeTasks"
            :key="task.taskId"
            :task="task"
            :recovered="recoveredTaskIds.has(task.taskId)"
            data-testid="active-task"
            @pause="onPauseTask"
            @resume="onResumeTask"
            @cancel="onCancelTask"
          />
        </section>

        <section v-if="allFailedFiles.length > 0" class="section">
          <h2 class="section-title">
            {{ t('downloads.failedFiles') }} ({{ allFailedFiles.length }})
          </h2>
          <FailedList :items="allFailedFiles" data-testid="failed-list" @retry="onRetryFile" />
        </section>

        <section v-if="completedTasks.length > 0" class="section">
          <h2 class="section-title">{{ t('downloads.recentlyCompleted') }}</h2>
          <div
            v-for="task in completedTasks"
            :key="task.taskId"
            class="completed-card"
            data-testid="completed-task"
          >
            <div class="completed-info">
              <div class="completed-title">{{ task.targetDir || task.taskId }}</div>
              <div class="completed-meta">
                <span>{{ task.completedFiles }} / {{ task.totalFiles }}</span>
                <span class="status-badge done">{{ t('downloads.completed') }}</span>
              </div>
            </div>
          </div>
        </section>
      </template>
    </div>

    <DownloadConfirmModal
      :open="pendingSelection !== null"
      :file-count="pendingFileCount"
      :estimated-size="pendingEstimatedSize"
      :target-dir="pendingTargetDir"
      @confirm="onConfirm"
      @cancel="onCancelConfirm"
      @select-directory="selectDirectory"
    />
  </div>
</template>

<style scoped>
.download-view {
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 0;
}

.toolbar {
  height: var(--toolbar-height);
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 0 24px;
  border-bottom: 1px solid var(--color-card-border);
  background: var(--color-toolbar-bg);
  flex-shrink: 0;
  position: relative;
  z-index: 1001;
}

.toolbar-title {
  font-size: 18px;
  font-weight: 700;
  letter-spacing: -0.02em;
  margin-right: auto;
}

.content {
  flex: 1;
  overflow-y: auto;
  padding: 24px;
}

.empty-state {
  text-align: center;
  padding: 60px 20px;
  color: var(--color-text-tertiary);
}

.empty-title {
  font-size: 14px;
  font-weight: 600;
  color: var(--color-text-secondary);
  margin-bottom: 4px;
}

.empty-sub {
  font-size: 12px;
}

.stats-row {
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  gap: 12px;
  margin-bottom: 24px;
}

.stat-card {
  background: var(--color-surface);
  border: 1px solid var(--color-card-border);
  border-radius: var(--radius-lg);
  padding: 18px 20px;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.stat-label {
  font-size: 12px;
  font-weight: 500;
  color: var(--color-text-tertiary);
}

.stat-value {
  font-size: 26px;
  font-weight: 800;
  letter-spacing: -0.03em;
  font-variant-numeric: tabular-nums;
}

.section {
  margin-bottom: 28px;
}

.section-title {
  font-size: 16px;
  font-weight: 700;
  letter-spacing: -0.01em;
  margin-bottom: 14px;
}

.completed-card {
  background: var(--color-surface);
  border: 1px solid var(--color-card-border);
  border-radius: var(--radius-lg);
  padding: 16px 20px;
  margin-bottom: 10px;
}

.completed-info {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.completed-title {
  font-size: 14px;
  font-weight: 600;
}

.completed-meta {
  font-size: 12px;
  color: var(--color-text-secondary);
  display: flex;
  align-items: center;
  gap: 10px;
}

.status-badge {
  display: inline-flex;
  align-items: center;
  padding: 2px 8px;
  border-radius: 5px;
  font-size: 11px;
  font-weight: 600;
}

.status-badge.done {
  background: var(--color-green-soft);
  color: var(--color-green);
}
</style>
