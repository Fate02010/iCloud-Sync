<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { useLocalMediaStore } from '@/stores/local-media-store'
import { useAccountStore } from '@/stores/account-store'
import LocalMediaSummary from '@/components/local-media/local-media-summary.vue'
import LocalMediaToolbar from '@/components/local-media/local-media-toolbar.vue'
import LocalMediaGrid from '@/components/local-media/local-media-grid.vue'
import LocalMediaDeleteModal from '@/components/local-media/local-media-delete-modal.vue'

const { t } = useI18n()
const store = useLocalMediaStore()
const accountStore = useAccountStore()
const deleteModalOpen = ref(false)
const selectedItems = computed(() => store.selectedItems)

onMounted(() => { void store.load() })

async function confirmDelete(payload: { cloud: boolean; confirmation: string }): Promise<void> {
  deleteModalOpen.value = false
  const ids = selectedItems.value.map(item => item.id)
  if (payload.cloud) await store.deleteBoth(ids, payload.confirmation)
  else await store.trash(ids)
}

async function clearOne(fileId: string): Promise<void> { await store.clearRecords([fileId]) }
async function redownloadOne(fileId: string): Promise<void> { await store.redownload([fileId]) }
</script>

<template>
  <div class="local-media-view" data-testid="local-media-view">
    <LocalMediaToolbar
      :filters="store.filters"
      :selected-count="store.selectedIds.size"
      :total="store.total"
      :busy="store.busy || store.loading"
      @status="store.setStatus"
      @type="store.setType"
      @date-range="store.setDateRange"
      @select-all="store.selectAll"
      @scan="store.scan().catch(() => undefined)"
      @delete="deleteModalOpen = true"
    />
    <main class="local-media-content">
      <LocalMediaSummary :summary="store.summary" :loading="store.loading && !store.summary" />
      <div v-if="store.error && store.items.length === 0" class="state-card error-state" data-testid="local-media-error">
        <p>{{ t('localMedia.loadFailed') }}</p><button type="button" @click="store.load">{{ t('localMedia.retry') }}</button>
      </div>
      <div v-else-if="store.loading && store.items.length === 0" class="state-card" data-testid="local-media-loading">{{ t('localMedia.loading') }}</div>
      <div v-else-if="store.items.length === 0" class="state-card" data-testid="local-media-empty">{{ t('localMedia.empty') }}</div>
      <template v-else>
        <LocalMediaGrid
          :items="store.items"
          :account-id="accountStore.currentAccount?.id ?? ''"
          :selected-ids="store.selectedIds"
          @toggle="store.toggleSelect"
          @redownload="redownloadOne"
          @clear="clearOne"
          @show-in-folder="store.showInFolder"
        />
        <button v-if="store.hasMore" type="button" class="load-more" :disabled="store.loading" @click="store.loadMore">{{ t('localMedia.loadMore') }}</button>
      </template>
      <div v-if="store.lastResult?.failed.length" class="result-errors" data-testid="local-media-operation-errors">
        <strong>{{ t('localMedia.operationFailed', { count: store.lastResult.failed.length }) }}</strong>
        <span v-for="failure in store.lastResult.failed" :key="failure.fileId">{{ failure.message }}</span>
      </div>
    </main>
    <LocalMediaDeleteModal
      :open="deleteModalOpen"
      :items="selectedItems"
      :capability="store.capabilities"
      :busy="store.busy"
      @cancel="deleteModalOpen = false"
      @confirm="confirmDelete"
    />
  </div>
</template>

<style scoped>
.local-media-view { height: 100%; display: flex; flex-direction: column; background: var(--color-bg); }
.local-media-content { flex: 1; min-height: 0; overflow: auto; }
.state-card { min-height: 260px; display: grid; place-items: center; color: var(--color-text-secondary); margin: 18px 24px; }
.error-state { display: flex; flex-direction: column; gap: 14px; } .error-state button, .load-more { padding: 9px 16px; border: 1px solid var(--color-blue); border-radius: var(--radius-sm); background: var(--color-blue); color: white; cursor: pointer; }
.load-more { display: block; margin: 0 auto; } .load-more:disabled { opacity: .5; cursor: default; }
.result-errors { display: grid; gap: 4px; margin: 16px 24px; padding: 12px; color: var(--color-red); background: var(--color-surface); border-radius: var(--radius-sm); font-size: 12px; }
</style>
