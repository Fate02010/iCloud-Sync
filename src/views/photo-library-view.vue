<script setup lang="ts">
/**
 * PhotoLibraryView：照片库主视图。
 *
 * 设计要点（对齐 docs/详细功能设计文档.md §3.2 / §4.1）：
 * - 通过 photoStore 加载照片、应用筛选；通过 usePhotoSelection 维护选择状态。
 * - FilterToolbar emit apply 后将 FilterState 转换为 PhotoFilter 调用 store.setFilter。
 *   日期范围、类型和相册筛选均通过 store 传递给主进程索引查询。
 * - VirtualScroller 触发 load-more 时调用 store.loadMore。
 */
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'
import { usePhotoStore, type PhotoFilter } from '@/stores/photo-store'
import { useAccountStore } from '@/stores/account-store'
import { usePhotoSelection } from '@/composables/use-photo-selection'
import { useThumbnailQueue } from '@/composables/use-thumbnail-queue'
import type { Album, PhotoMetadata } from '@shared/ipc-types'
import FilterToolbar, { type FilterState } from '@/components/photo/filter-toolbar.vue'
import VirtualScroller from '@/components/photo/virtual-scroller.vue'
import PhotoGrid from '@/components/photo/photo-grid.vue'
import PhotoDetail from '@/components/photo/photo-detail.vue'

const { t } = useI18n()
const router = useRouter()

const photoStore = usePhotoStore()
const accountStore = useAccountStore()
const selection = usePhotoSelection(() => photoStore.photos)
const thumbnailQueue = useThumbnailQueue()

const albums = ref<Album[]>([])
const detailOpen = ref(false)
const detailPhoto = ref<PhotoMetadata | null>(null)
let offNetworkModeChanged: (() => void) | undefined
let offCatalogProgress: (() => void) | undefined

const downloadDisabled = computed(() => selection.selectedCount.value === 0)
const useVirtualMode = computed(() => photoStore.photos.length > 200 || photoStore.total > photoStore.photos.length || Boolean(photoStore.nextCursor))
const canLoadMore = computed(() => !photoStore.loading && Boolean(photoStore.nextCursor))
const partialEmptyText = computed(() => {
  if (photoStore.completeness !== 'partial') return t('photos.empty')
  if (photoStore.catalog?.status === 'locating' && photoStore.filter?.year !== undefined) {
    return t('photos.locatingYear', { year: photoStore.filter.year })
  }
  if (photoStore.catalog?.status === 'locating') return t('photos.locating')
  return t('photos.catalogUpdating')
})
const showPartialRefresh = computed(() => !photoStore.loading && photoStore.photos.length === 0 && photoStore.completeness === 'partial')
const showCatalogProgress = computed(() => {
  const status = photoStore.catalog?.status
  return status === 'locating' || status === 'scanning'
})
const catalogProgressLabel = computed(() => {
  const catalog = photoStore.catalog
  if (!catalog) return ''
  if (catalog.totalCount !== undefined) return t('photos.catalogProgress', { indexed: catalog.indexedCount, total: catalog.totalCount })
  return t('photos.catalogScanned', { indexed: catalog.indexedCount })
})

async function loadAlbums(): Promise<void> {
  try {
    albums.value = await window.electronAPI.photo.albums()
  } catch {
    albums.value = []
  }
}

async function ensureLoaded(): Promise<void> {
  const accountId = accountStore.currentAccount?.id
  if (!accountId) return
  if (photoStore.currentAccountId === accountId && photoStore.photos.length > 0) return
  await photoStore.loadPhotos(accountId)
}

async function loadPhotosManually(): Promise<void> {
  const accountId = accountStore.currentAccount?.id
  if (accountId) await photoStore.loadPhotos(accountId)
}

async function refreshPhotos(): Promise<void> {
  const accountId = accountStore.currentAccount?.id
  if (accountId) await photoStore.loadPhotos(accountId)
}

function loadMore(): void {
  void photoStore.loadMore()
}

onMounted(async () => {
  offNetworkModeChanged = window.electronEvents?.on('network:mode-changed', () => {
    const accountId = accountStore.currentAccount?.id
    if (!accountId) return
    thumbnailQueue.invalidateAccount(accountId)
    void photoStore.loadPhotos(accountId)
  })
  offCatalogProgress = window.electronEvents?.on('photo:catalog-progress', (progress) => {
    if (progress.accountId !== accountStore.currentAccount?.id) return
    photoStore.applyCatalogProgress(progress)
    if (progress.catalog.status === 'complete' && !photoStore.loading) void photoStore.loadPhotos(progress.accountId)
  })
  await loadAlbums()
  await ensureLoaded()
})

onUnmounted(() => {
  offNetworkModeChanged?.()
  offCatalogProgress?.()
})

watch(
  () => accountStore.currentAccount?.id,
  (_accountId, previousAccountId) => {
    if (previousAccountId) thumbnailQueue.invalidateAccount(previousAccountId)
    void ensureLoaded()
  },
)

function applyFilter(state: FilterState): void {
  const filter: PhotoFilter = {}
  if (state.type) filter.type = state.type
  if (state.albumId) filter.albumId = state.albumId
  if (state.year !== undefined) filter.year = state.year
  if (state.month !== undefined) filter.month = state.month
  if (state.dateFrom) filter.dateFrom = state.dateFrom
  if (state.dateTo) filter.dateTo = state.dateTo
  if (!accountStore.currentAccount?.id) return
  thumbnailQueue.invalidateAccount(accountStore.currentAccount.id)
  void photoStore.setFilter(filter)
}

function selectAll(): void {
  selection.selectAll(photoStore.photos.map((p) => p.id))
}

function openDetail(photoId: string): void {
  const photo = photoStore.photos.find((p) => p.id === photoId) ?? null
  detailPhoto.value = photo
  detailOpen.value = true
}

function closeDetail(): void {
  detailOpen.value = false
}

function downloadFromDetail(photoId: string): void {
  detailOpen.value = false
  // 触发单文件下载：复用工具栏下载流程，将选择置为该 photo
  selection.selectAll([photoId])
  void handleDownload()
}

async function handleDownload(): Promise<void> {
  if (downloadDisabled.value) return
  await router.push('/downloads')
}
</script>

<template>
  <div class="photo-library-view">
    <FilterToolbar
      :albums="albums"
      :selected-count="selection.selectedCount.value"
      :download-disabled="downloadDisabled"
      :loading="photoStore.loading"
      @apply="applyFilter"
      @refresh="refreshPhotos"
      @select-all="selectAll"
      @clear-selection="selection.clear()"
      @download="handleDownload"
    />

    <div v-if="showCatalogProgress" class="catalog-progress" data-testid="catalog-progress">
      <span>{{ catalogProgressLabel }}</span>
      <span v-if="photoStore.catalog?.totalCount !== undefined" class="catalog-progress-track">
        <span
          class="catalog-progress-fill"
          :style="{ width: `${Math.min(100, (photoStore.catalog.indexedCount / Math.max(1, photoStore.catalog.totalCount)) * 100)}%` }"
        />
      </span>
    </div>

    <div v-if="selection.selectedCount.value > 0" class="selection-bar">
      <span class="sel-count">{{ t('common.selected', { count: selection.selectedCount.value }) }}</span>
      <span class="sel-size">{{ t('common.estimatedSize', { size: selection.getEstimatedSize() }) }}</span>
      <button class="sel-btn sel-btn-ghost" @click="selection.clear()">
        {{ t('photos.clearSelection') }}
      </button>
    </div>

    <div v-if="photoStore.loading && photoStore.photos.length === 0" class="empty-state">
      {{ t('photos.loading') }}
    </div>

    <div v-else-if="photoStore.error" class="empty-state load-error" data-testid="photo-load-error">
      <p>{{ t('photos.loadFailed') }}</p>
      <button type="button" class="retry-button" data-testid="photo-load-action" @click="loadPhotosManually">{{ t('photos.loadPhotos') }}</button>
    </div>

    <div v-else-if="photoStore.photos.length === 0" class="empty-state empty-state-column" data-testid="photo-partial-empty">
      <p>{{ partialEmptyText }}</p>
      <button
        v-if="showPartialRefresh"
        type="button"
        class="retry-button"
        data-testid="photo-partial-refresh"
        @click="refreshPhotos"
      >
        {{ t('photos.refresh') }}
      </button>
    </div>

    <template v-else>
      <VirtualScroller
        v-if="useVirtualMode"
        :photos="photoStore.photos"
        :account-id="accountStore.currentAccount?.id ?? ''"
        :selected-ids="selection.selectedIds.value"
        @toggle-select="selection.toggleSelect($event)"
        @open="openDetail"
        @load-more="loadMore"
      />
      <div v-else class="photo-grid-scroll" data-testid="photo-grid-scroll">
        <PhotoGrid
          :photos="photoStore.photos"
          :account-id="accountStore.currentAccount?.id ?? ''"
          :selected-ids="selection.selectedIds.value"
          @toggle-select="selection.toggleSelect($event)"
          @open="openDetail"
        />
      </div>
      <button
        v-if="useVirtualMode && canLoadMore"
        type="button"
        class="load-more-button"
        data-testid="load-more"
        @click="loadMore"
      >
        {{ t('photos.loadMore') }}
      </button>
    </template>

    <PhotoDetail
      :open="detailOpen"
      :photo="detailPhoto"
      @close="closeDetail"
      @download="downloadFromDetail"
    />
  </div>
</template>

<style scoped>
.photo-library-view {
  flex: 1;
  display: flex;
  flex-direction: column;
  min-height: 0;
}

.selection-bar {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 8px 24px;
  background: var(--color-blue-soft);
  border-bottom: 1px solid rgba(0, 122, 255, 0.1);
  font-size: 13px;
  font-weight: 500;
  color: var(--color-blue);
  flex-shrink: 0;
}

.catalog-progress {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 6px 24px;
  color: var(--color-text-secondary);
  background: var(--color-statusbar-bg);
  border-bottom: 1px solid var(--color-divider);
  font-size: 12px;
  flex-shrink: 0;
}

.catalog-progress-track {
  width: 120px;
  height: 4px;
  overflow: hidden;
  border-radius: 999px;
  background: var(--color-blue-soft);
}

.catalog-progress-fill {
  display: block;
  height: 100%;
  border-radius: inherit;
  background: var(--color-blue);
  transition: width 180ms ease;
}

.sel-count {
  font-weight: 700;
}

.sel-size {
  font-weight: 400;
  color: var(--color-text-secondary);
}

.sel-btn {
  margin-left: auto;
  height: 28px;
  padding: 0 12px;
  border-radius: var(--radius-sm);
  font-size: 12px;
  font-weight: 600;
  border: none;
  cursor: pointer;
  font-family: inherit;
}

.sel-btn-ghost {
  background: transparent;
  color: var(--color-blue);
}

.sel-btn-ghost:hover {
  background: rgba(0, 122, 255, 0.1);
}

.empty-state {
  flex: 1;
  display: flex;
  align-items: center;
  justify-content: center;
  color: var(--color-text-tertiary);
  font-size: 14px;
}

.empty-state p {
  margin: 0;
}

.empty-state-column {
  flex-direction: column;
  gap: 12px;
}

.load-error {
  flex-direction: column;
  gap: 12px;
  color: var(--color-text-secondary);
}

.photo-grid-scroll {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  overscroll-behavior: contain;
}

.load-more-button {
  align-self: center;
  margin: 12px 0 20px;
  padding: 9px 18px;
  border: 0;
  border-radius: var(--radius-md);
  background: var(--color-blue-soft);
  color: var(--color-blue);
  cursor: pointer;
  font: inherit;
  font-size: 13px;
  font-weight: 600;
}

.load-more-button:hover {
  background: rgba(0, 122, 255, 0.18);
}

.load-error p {
  margin: 0;
}

.retry-button {
  min-width: 88px;
  height: 32px;
  border: 0;
  border-radius: var(--radius-sm);
  color: #fff;
  background: var(--color-blue);
  cursor: pointer;
  font: inherit;
  font-size: 13px;
  font-weight: 600;
}
</style>
