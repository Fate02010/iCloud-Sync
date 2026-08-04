<script setup lang="ts">
/**
 * ICloudManageView：展示本机已索引的云端资料与下载状态。
 * Apple iCloud 配额不是公开可靠数据源，因此明确标注为不可用而不伪造数值。
 */
import { computed, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { usePhotoStore } from '@/stores/photo-store'
import { useAccountStore } from '@/stores/account-store'
import { useSettingsStore } from '@/stores/settings-store'
import DeleteConfirmModal from '@/components/photo/delete-confirm-modal.vue'
import type { CloudLibrarySummary, DiskSpaceInfo, HistoryTask } from '@shared/ipc-types'

const { t } = useI18n()
const photoStore = usePhotoStore()
const accountStore = useAccountStore()
const settingsStore = useSettingsStore()

const summary = ref<CloudLibrarySummary | null>(null)
const latestTask = ref<HistoryTask | null>(null)
const diskSpace = ref<DiskSpaceInfo | null>(null)
const overviewLoading = ref(false)
const showDeleteModal = ref(false)

const activeAccount = computed(() => accountStore.currentAccount)
const downloadDirectory = computed(() => settingsStore.settings?.downloadDir || null)
const selectedPhotos = computed(() => photoStore.photos.filter(photo => photoStore.selectedIds.has(photo.id)))
const selectedCount = computed(() => selectedPhotos.value.length)
const selectedSize = computed(() => formatSize(selectedPhotos.value.reduce((total, photo) => total + photo.fileSize, 0)))
const canDelete = computed(() => selectedCount.value > 0 && selectedPhotos.value.every(photo => photo.downloaded))

function summaryValue(value: number | undefined): string {
  if (value !== undefined) return String(value)
  return overviewLoading.value ? t('photos.loading') : t('common.unavailable')
}

function summarySize(value: number | undefined): string {
  if (value !== undefined) return formatSize(value)
  return overviewLoading.value ? t('photos.loading') : t('common.unavailable')
}

function formatSize(bytes: number): string {
  if (bytes <= 0) return '0 B'
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  const index = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)))
  return `${(bytes / (1024 ** index)).toFixed(index === 0 ? 0 : 1)} ${units[index]}`
}

function accountStatus(): string {
  if (!activeAccount.value) return t('common.unavailable')
  const key = activeAccount.value.status === 'token_expired' ? 'tokenExpired' : activeAccount.value.status
  return t(`account.${key}`)
}

function latestTaskText(): string {
  if (!latestTask.value) return t('icloud.noDownloadHistory')
  return `${latestTask.value.status} · ${formatDate(latestTask.value.createdAt)}`
}

function formatDate(value: string): string {
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString()
}

async function loadOverview(): Promise<void> {
  overviewLoading.value = true
  const [summaryResult, settingsResult, historyResult] = await Promise.allSettled([
    window.electronAPI.photo.summary(),
    settingsStore.load(),
    window.electronAPI.history.list({ page: 1, pageSize: 1 }),
  ])
  summary.value = summaryResult.status === 'fulfilled' ? summaryResult.value : null
  latestTask.value = historyResult.status === 'fulfilled' ? historyResult.value.items[0] ?? null : null
  diskSpace.value = null
  if (settingsResult.status === 'fulfilled' && downloadDirectory.value) {
    const diskResult = await Promise.allSettled([window.electronAPI.system.getDiskSpace(downloadDirectory.value)])
    diskSpace.value = diskResult[0]?.status === 'fulfilled' ? diskResult[0].value : null
  }
  overviewLoading.value = false
}

function openDeleteModal(): void {
  if (canDelete.value) showDeleteModal.value = true
}

function closeDeleteModal(): void {
  showDeleteModal.value = false
}

async function onDeleted(): Promise<void> {
  closeDeleteModal()
  photoStore.clearSelection()
  await loadOverview()
}

onMounted(() => {
  void loadOverview()
})
</script>

<template>
  <div class="icloud-manage-view">
    <section class="overview-heading">
      <div>
        <h1>{{ t('icloud.overview') }}</h1>
        <p>{{ t('icloud.overviewDescription') }}</p>
      </div>
      <button
        class="delete-action-btn"
        :disabled="!canDelete"
        data-testid="delete-selected-btn"
        @click="openDeleteModal"
      >
        {{ t('icloud.deleteSelected') }}
      </button>
    </section>

    <section class="overview-grid" aria-label="iCloud overview">
      <article class="overview-card account-card">
        <span class="card-label">{{ t('icloud.currentAccount') }}</span>
        <strong>{{ activeAccount?.appleId ?? t('common.unavailable') }}</strong>
        <span class="card-note">{{ t('icloud.accountStatus') }}: {{ accountStatus() }}</span>
      </article>

      <article class="overview-card">
        <span class="card-label">{{ t('icloud.indexedItems') }}</span>
        <strong data-testid="indexed-items">{{ summaryValue(summary?.indexedItems) }}</strong>
        <span class="card-note">{{ t('icloud.indexedMediaHint') }}</span>
      </article>

      <article class="overview-card">
        <span class="card-label">{{ t('icloud.indexedPhotos') }}</span>
        <strong data-testid="indexed-photos">{{ summaryValue(summary?.indexedPhotos) }}</strong>
        <span class="card-note">{{ t('icloud.indexedVideos') }}: <b data-testid="indexed-videos">{{ summaryValue(summary?.indexedVideos) }}</b></span>
      </article>

      <article class="overview-card">
        <span class="card-label">{{ t('icloud.downloadedOriginals') }}</span>
        <strong data-testid="downloaded-items">{{ summaryValue(summary?.downloadedItems) }}</strong>
        <span class="card-note">{{ summarySize(summary?.downloadedBytes) }}</span>
      </article>

      <article class="overview-card">
        <span class="card-label">{{ t('icloud.downloadDirectory') }}</span>
        <strong class="path-value">{{ downloadDirectory ?? t('icloud.notConfigured') }}</strong>
        <span class="card-note">{{ t('icloud.diskFree') }}: {{ diskSpace ? formatSize(diskSpace.free) : t('common.unavailable') }}</span>
      </article>

      <article class="overview-card">
        <span class="card-label">{{ t('icloud.latestDownload') }}</span>
        <strong>{{ latestTaskText() }}</strong>
        <span class="card-note">{{ t('icloud.latestDownloadHint') }}</span>
      </article>

      <article class="overview-card quota-card">
        <span class="card-label">{{ t('icloud.appleCapacity') }}</span>
        <strong>{{ t('common.unavailable') }}</strong>
        <span class="card-note">{{ t('icloud.appleCapacityUnavailable') }}</span>
      </article>
    </section>

    <section class="selection-panel">
      <div>
        <strong>{{ t('common.selected', { count: selectedCount }) }}</strong>
        <span>{{ t('common.estimatedSize', { size: selectedSize }) }}</span>
      </div>
      <p v-if="selectedCount > 0 && !canDelete" class="selection-warning">{{ t('icloud.deleteDownloadedOnly') }}</p>
      <button v-if="selectedCount > 0" class="clear-selection" @click="photoStore.clearSelection()">
        {{ t('photos.clearSelection') }}
      </button>
    </section>

    <DeleteConfirmModal
      :open="showDeleteModal"
      :file-ids="selectedPhotos.map(photo => photo.id)"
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
  min-height: 0;
  overflow-y: auto;
  padding: 32px;
  background: var(--color-bg);
}

.overview-heading {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 24px;
  margin-bottom: 24px;
}

.overview-heading h1,
.overview-heading p {
  margin: 0;
}

.overview-heading h1 {
  font-size: 24px;
  letter-spacing: -0.03em;
}

.overview-heading p,
.card-note,
.selection-panel span {
  color: var(--color-text-secondary);
  font-size: 13px;
}

.overview-heading p {
  margin-top: 6px;
}

.overview-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
  gap: 12px;
}

.overview-card {
  min-height: 116px;
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 18px;
  border: 1px solid var(--color-card-border);
  border-radius: var(--radius-md);
  background: var(--color-surface);
}

.overview-card strong {
  overflow-wrap: anywhere;
  font-size: 22px;
  letter-spacing: -0.02em;
}

.card-label {
  color: var(--color-text-secondary);
  font-size: 12px;
  font-weight: 600;
}

.card-note {
  margin-top: auto;
}

.path-value {
  font-size: 14px !important;
}

.quota-card {
  border-style: dashed;
}

.selection-panel {
  display: flex;
  align-items: center;
  gap: 12px;
  margin-top: 20px;
  padding: 16px 18px;
  border: 1px solid var(--color-card-border);
  border-radius: var(--radius-md);
  background: var(--color-surface);
}

.selection-panel > div {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.selection-warning {
  margin: 0 auto 0 12px;
  color: var(--color-orange);
  font-size: 13px;
}

.clear-selection {
  margin-left: auto;
  border: 0;
  background: transparent;
  color: var(--color-blue);
  cursor: pointer;
  font: inherit;
  font-size: 13px;
  font-weight: 600;
}

.delete-action-btn {
  height: 34px;
  padding: 0 16px;
  border: none;
  border-radius: var(--radius-sm);
  background: var(--color-red-soft);
  color: var(--color-red);
  cursor: pointer;
  font: inherit;
  font-size: 13px;
  font-weight: 600;
}

.delete-action-btn:disabled {
  cursor: not-allowed;
  opacity: 0.4;
}

@media (max-width: 720px) {
  .icloud-manage-view {
    padding: 20px;
  }

  .overview-heading {
    align-items: stretch;
    flex-direction: column;
  }

  .delete-action-btn {
    align-self: flex-start;
  }
}
</style>
