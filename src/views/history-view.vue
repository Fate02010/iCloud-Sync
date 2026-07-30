<script setup lang="ts">
import { onMounted, watch } from 'vue'
import { storeToRefs } from 'pinia'
import { useI18n } from 'vue-i18n'
import { useHistoryStore } from '@/stores/history-store'
import { useAccountStore } from '@/stores/account-store'
import HistoryList from '@/components/history/history-list.vue'
import type { HistoryTaskStatus } from '@/stores/history-store'

const { t } = useI18n()
const historyStore = useHistoryStore()
const accountStore = useAccountStore()

const {
  items,
  loading,
  statusFilter,
  currentPage,
  totalPages,
  detail,
  detailTaskId,
} = storeToRefs(historyStore)

watch(
  () => accountStore.currentAccount?.id,
  (newId, oldId) => {
    if (newId && newId !== oldId) {
      void historyStore.loadForAccount(newId)
    }
  },
)

onMounted(() => {
  const accountId = accountStore.currentAccount?.id
  if (accountId) {
    void historyStore.loadForAccount(accountId)
  }
})

function onFilterChange(status: HistoryTaskStatus | undefined): void {
  void historyStore.setStatusFilter(status)
}

function onPageChange(page: number): void {
  void historyStore.loadPage(page)
}

function onExpand(taskId: string): void {
  if (historyStore.detailTaskId === taskId) {
    historyStore.clearDetail()
    return
  }
  void historyStore.loadDetail(taskId)
}

function onRetry(taskId: string): void {
  void historyStore.retryFailed(taskId)
}

function onOpenFolder(path: string): void {
  void historyStore.openFolder(path)
}
</script>

<template>
  <div class="history-view">
    <header class="toolbar">
      <h1 class="toolbar-title">{{ t('history.title') }}</h1>
    </header>
    <HistoryList
      :items="items"
      :loading="loading"
      :status-filter="statusFilter"
      :current-page="currentPage"
      :total-pages="totalPages"
      :detail="detail"
      :detail-task-id="detailTaskId"
      @filter-change="onFilterChange"
      @page-change="onPageChange"
      @expand="onExpand"
      @retry="onRetry"
      @open-folder="onOpenFolder"
    />
  </div>
</template>

<style scoped>
.history-view {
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
}

.toolbar-title {
  font-size: 18px;
  font-weight: 700;
  letter-spacing: -0.02em;
}
</style>
