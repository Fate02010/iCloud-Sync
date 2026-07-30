<script setup lang="ts">
/**
 * ICloudManageView：iCloud 管理页面。
 *
 * 设计要点（对齐 docs/详细功能设计文档.md §7 与 docs/ui-prototype/icloud.html）：
 * - 顶部展示 iCloud 配额概览（system.getStorageInfo），含照片/视频/其他/可用占比。
 * - 主体为照片网格，点击切换选择；底部选择栏汇总数量与大小。
 * - 「从 iCloud 删除」按钮仅在选择全部已下载时可用；禁用未下载项删除。
 * - 删除入口唯一：必须通过 DeleteConfirmModal 二次确认，不提供无确认的删除路径。
 * - 删除完成后刷新配额与列表。
 */

import { ref, computed, onMounted } from 'vue'
import { useI18n } from 'vue-i18n'
import { usePhotoStore } from '@/stores/photo-store'
import { useAccountStore } from '@/stores/account-store'
import DeleteConfirmModal from '@/components/photo/delete-confirm-modal.vue'
import type { StorageInfo } from '@shared/ipc-types'

const { t } = useI18n()

const photoStore = usePhotoStore()
const accountStore = useAccountStore()

const storageInfo = ref<StorageInfo | null>(null)
const showDeleteModal = ref(false)

const selectedPhotos = computed(() =>
  photoStore.photos.filter((p) => photoStore.selectedIds.has(p.id)),
)

const selectedCount = computed(() => selectedPhotos.value.length)

const selectedSize = computed(() => {
  const bytes = selectedPhotos.value.reduce((sum, p) => sum + p.fileSize, 0)
  return formatSize(bytes)
})

/** 仅当全部已选择项都已下载时允许删除；禁用未下载项删除。 */
const canDelete = computed(() => {
  if (selectedCount.value === 0) return false
  return selectedPhotos.value.every((p) => p.downloaded)
})

const usedPercentage = computed(() => {
  if (!storageInfo.value || storageInfo.value.total === 0) return 0
  return Math.round((storageInfo.value.used / storageInfo.value.total) * 100)
})

function formatSize(bytes: number): string {
  if (bytes <= 0) return '0 B'
  if (bytes >= 1024 * 1024 * 1024) {
    return `${(bytes / (1024 * 1024 * 1024)).toFixed(1)} GB`
  }
  if (bytes >= 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
  }
  if (bytes >= 1024) {
    return `${(bytes / 1024).toFixed(1)} KB`
  }
  return `${bytes} B`
}

async function fetchStorageInfo(): Promise<void> {
  try {
    storageInfo.value = await window.electronAPI.system.getStorageInfo()
  } catch {
    storageInfo.value = null
  }
}

async function ensurePhotosLoaded(): Promise<void> {
  const accountId = accountStore.currentAccount?.id
  if (!accountId) return
  if (photoStore.currentAccountId === accountId && photoStore.photos.length > 0) return
  await photoStore.loadPhotos(accountId)
}

function openDeleteModal(): void {
  if (!canDelete.value) return
  showDeleteModal.value = true
}

function closeDeleteModal(): void {
  showDeleteModal.value = false
}

async function onDeleted(): Promise<void> {
  closeDeleteModal()
  photoStore.clearSelection()
  await Promise.all([fetchStorageInfo(), ensurePhotosLoaded()])
}

onMounted(async () => {
  await Promise.all([fetchStorageInfo(), ensurePhotosLoaded()])
})
</script>

<template>
  <div class="icloud-manage-view">
    <!-- 存储概览 -->
    <section v-if="storageInfo" class="storage-overview">
      <div class="storage-chart">
        <div class="storage-ring">
          <svg viewBox="0 0 120 120">
            <circle class="track" cx="60" cy="60" r="50" />
            <circle
              class="used-arc"
              cx="60"
              cy="60"
              r="50"
              :stroke-dasharray="`${(usedPercentage / 100) * 314} 314`"
            />
          </svg>
          <div class="storage-center">
            <span class="storage-percent">{{ usedPercentage }}%</span>
            <span class="storage-label">{{ t('icloud.storageUsed') }}</span>
          </div>
        </div>
      </div>
      <div class="storage-details">
        <div class="storage-row">
          <span class="storage-dot dot-photos" />
          <span class="storage-name">{{ t('icloud.photos') }}</span>
          <span class="storage-value">{{ formatSize(storageInfo.photos) }}</span>
        </div>
        <div class="storage-row">
          <span class="storage-dot dot-videos" />
          <span class="storage-name">{{ t('icloud.videos') }}</span>
          <span class="storage-value">{{ formatSize(storageInfo.videos) }}</span>
        </div>
        <div class="storage-row">
          <span class="storage-dot dot-other" />
          <span class="storage-name">{{ t('icloud.other') }}</span>
          <span class="storage-value">{{ formatSize(storageInfo.other) }}</span>
        </div>
        <div class="storage-row">
          <span class="storage-dot dot-free" />
          <span class="storage-name">{{ t('icloud.free') }}</span>
          <span class="storage-value">{{ formatSize(storageInfo.free) }}</span>
        </div>
      </div>
      <div class="storage-action">
        <button
          class="delete-action-btn"
          :disabled="!canDelete"
          data-testid="delete-selected-btn"
          @click="openDeleteModal"
        >
          {{ t('icloud.deleteSelected') }}
        </button>
      </div>
    </section>

    <!-- 照片网格 -->
    <div v-if="photoStore.loading && photoStore.photos.length === 0" class="empty-state">
      {{ t('photos.loading') }}
    </div>
    <div v-else-if="photoStore.photos.length === 0" class="empty-state">
      {{ t('photos.empty') }}
    </div>
    <div v-else class="photo-grid">
      <div
        v-for="photo in photoStore.photos"
        :key="photo.id"
        class="photo-cell"
        :class="{ selected: photoStore.selectedIds.has(photo.id) }"
        data-testid="photo-cell"
        @click="photoStore.toggleSelect(photo.id)"
      >
        <div class="photo-placeholder" />
        <span v-if="photo.downloaded" class="downloaded-badge" data-testid="downloaded-badge">
          ✓
        </span>
        <span v-if="photo.fileType === 'video'" class="video-badge">▶</span>
      </div>
    </div>

    <!-- 选择栏 -->
    <div v-if="selectedCount > 0" class="selection-bar" data-testid="selection-bar">
      <span class="sel-count">{{ t('common.selected', { count: selectedCount }) }}</span>
      <span class="sel-size">{{ t('common.estimatedSize', { size: selectedSize }) }}</span>
      <span v-if="!canDelete" class="sel-hint">{{ t('icloud.notDownloaded') }}</span>
      <span class="sel-spacer" />
      <button class="sel-btn sel-btn-clear" @click="photoStore.clearSelection()">
        {{ t('photos.clearSelection') }}
      </button>
      <button
        class="sel-btn sel-btn-delete"
        :disabled="!canDelete"
        data-testid="selection-delete-btn"
        @click="openDeleteModal"
      >
        {{ t('icloud.deleteSelected') }}
      </button>
    </div>

    <!-- 删除确认弹窗（唯一删除入口） -->
    <DeleteConfirmModal
      :open="showDeleteModal"
      :file-ids="selectedPhotos.map((p) => p.id)"
      :count="selectedCount"
      :size="selectedSize"
      @confirmed="onDeleted"
      @cancel="closeDeleteModal"
    />
  </div>
</template>

<style scoped>
.icloud-manage-view {
  flex: 1;
  display: flex;
  flex-direction: column;
  min-height: 0;
  overflow-y: auto;
}

.storage-overview {
  display: flex;
  gap: 16px;
  padding: 20px 24px;
  border-bottom: 1px solid var(--color-divider);
  background: var(--color-surface);
  align-items: center;
}

.storage-chart {
  flex-shrink: 0;
}

.storage-ring {
  position: relative;
  width: 100px;
  height: 100px;
}

.storage-ring svg {
  width: 100%;
  height: 100%;
  transform: rotate(-90deg);
}

.storage-ring circle {
  fill: none;
  stroke-width: 10;
  stroke-linecap: round;
}

.storage-ring .track {
  stroke: var(--color-overlay);
}

.storage-ring .used-arc {
  stroke: var(--color-blue);
}

.storage-center {
  position: absolute;
  inset: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
}

.storage-percent {
  font-size: 20px;
  font-weight: 800;
}

.storage-label {
  font-size: 10px;
  color: var(--color-text-tertiary);
}

.storage-details {
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.storage-row {
  display: flex;
  align-items: center;
  gap: 10px;
}

.storage-dot {
  width: 10px;
  height: 10px;
  border-radius: 3px;
  flex-shrink: 0;
}

.dot-photos {
  background: var(--color-blue);
}

.dot-videos {
  background: #af52de;
}

.dot-other {
  background: var(--color-orange);
}

.dot-free {
  background: var(--color-green);
  opacity: 0.5;
}

.storage-name {
  font-size: 13px;
  font-weight: 500;
  flex: 1;
}

.storage-value {
  font-size: 13px;
  font-weight: 700;
}

.storage-action {
  flex-shrink: 0;
}

.delete-action-btn {
  height: 34px;
  padding: 0 16px;
  border-radius: var(--radius-sm);
  font-size: 13px;
  font-weight: 600;
  border: none;
  cursor: pointer;
  font-family: inherit;
  background: var(--color-red-soft);
  color: var(--color-red);
  transition: background 0.12s, color 0.12s;
}

.delete-action-btn:hover:not(:disabled) {
  background: var(--color-red);
  color: #fff;
}

.delete-action-btn:disabled {
  opacity: 0.35;
  cursor: not-allowed;
}

.photo-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(120px, 1fr));
  gap: 3px;
  padding: 20px 24px;
}

.photo-cell {
  position: relative;
  aspect-ratio: 1;
  border-radius: 4px;
  overflow: hidden;
  cursor: pointer;
  background: var(--color-overlay);
}

.photo-placeholder {
  width: 100%;
  height: 100%;
  background: linear-gradient(135deg, var(--color-overlay), var(--color-surface-hover));
}

.photo-cell.selected .photo-placeholder {
  outline: 3px solid var(--color-blue);
  outline-offset: -3px;
}

.downloaded-badge {
  position: absolute;
  top: 6px;
  right: 6px;
  width: 20px;
  height: 20px;
  border-radius: 50%;
  background: var(--color-green);
  color: #fff;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 11px;
  font-weight: 700;
}

.video-badge {
  position: absolute;
  bottom: 6px;
  right: 6px;
  background: rgba(0, 0, 0, 0.6);
  color: #fff;
  font-size: 10px;
  padding: 2px 6px;
  border-radius: 4px;
}

.empty-state {
  flex: 1;
  display: flex;
  align-items: center;
  justify-content: center;
  color: var(--color-text-tertiary);
  font-size: 14px;
}

.selection-bar {
  position: sticky;
  bottom: 0;
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 10px 24px;
  background: var(--color-surface);
  border-top: 1px solid var(--color-card-border);
  box-shadow: 0 -4px 20px rgba(0, 0, 0, 0.04);
  z-index: 20;
}

.sel-count {
  font-size: 14px;
  font-weight: 700;
}

.sel-size {
  font-size: 12px;
  color: var(--color-text-secondary);
}

.sel-hint {
  font-size: 12px;
  color: var(--color-orange);
}

.sel-spacer {
  flex: 1;
}

.sel-btn {
  height: 30px;
  padding: 0 14px;
  border-radius: var(--radius-sm);
  font-size: 12px;
  font-weight: 600;
  border: none;
  cursor: pointer;
  font-family: inherit;
  transition: background 0.12s, filter 0.12s, opacity 0.12s;
}

.sel-btn-clear {
  background: var(--color-overlay);
  color: var(--color-text-secondary);
}

.sel-btn-clear:hover {
  background: var(--color-surface-hover);
  color: var(--color-text-primary);
}

.sel-btn-delete {
  background: var(--color-red);
  color: #fff;
}

.sel-btn-delete:hover:not(:disabled) {
  filter: brightness(1.1);
}

.sel-btn-delete:disabled {
  opacity: 0.35;
  cursor: not-allowed;
}
</style>
