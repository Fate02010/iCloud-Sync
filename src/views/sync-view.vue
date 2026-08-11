<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useSyncStore } from '@/stores/sync-store'
import { useAccountStore } from '@/stores/account-store'
import AppButton from '@/components/ui/app-button.vue'
import SyncPreparationCard from '@/components/sync/sync-preparation-card.vue'
import SyncProgressCard from '@/components/sync/sync-progress-card.vue'
import SyncFailedList from '@/components/sync/sync-failed-list.vue'
import SyncOverwriteConfirmModal from '@/components/sync/sync-overwrite-confirm-modal.vue'
import type { SyncMode } from '@shared/ipc-types'

const { t } = useI18n()
const store = useSyncStore()
const accountStore = useAccountStore()
const selectedMode = ref<SyncMode>('initial')
const showOverwriteConfirm = ref(false)

const hasTarget = computed(() => Boolean(store.profile?.targetDir))
const isBusy = computed(() => ['loading-profile', 'scanning', 'syncing'].includes(store.uiState))
const canPrepare = computed(() => hasTarget.value && !isBusy.value && store.uiState !== 'awaiting-confirmation')
const primaryActionLabel = computed(() => store.profile?.initialSyncCompleted ? t('sync.checkAndFill') : t('sync.syncAll'))
const summaryItems = computed(() => store.backupSummary ? [
  { key: 'icloudCurrentItems', value: store.backupSummary.icloudCurrentItems },
  { key: 'backedUpCurrentItems', value: store.backupSummary.backedUpCurrentItems },
  { key: 'retainedRemoteDeletedItems', value: store.backupSummary.retainedRemoteDeletedItems },
  { key: 'pendingItems', value: store.backupSummary.pendingItems },
  { key: 'failedItems', value: store.backupSummary.failedItems },
] : [])
const statusText = computed(() => {
  switch (store.uiState) {
    case 'loading-profile': return t('common.loading')
    case 'needs-target': return t('sync.targetNotConfigured')
    case 'scanning': return t('sync.scanning')
    case 'awaiting-confirmation': return t('sync.awaitingConfirmation')
    case 'syncing': return t('sync.syncing')
    case 'paused': return t('sync.paused')
    case 'completed': return t('sync.completed')
    case 'partial-failed': return t('sync.partialFailed')
    case 'error': return store.errorMessage ?? t('sync.error')
    default: return hasTarget.value ? t('sync.targetDescription') : t('sync.noTargetHint')
  }
})

onMounted(async () => {
  store.subscribe()
  const accountId = accountStore.currentAccount?.id ?? null
  store.resetAccountContext(accountId)
  await loadAccountProfile(accountId)
})

watch(
  () => accountStore.currentAccount?.id,
  (accountId, previousAccountId) => {
    if (accountId === previousAccountId) return
    store.resetAccountContext(accountId ?? null)
    if (accountId) void loadAccountProfile(accountId)
  },
)

async function loadAccountProfile(accountId: string | null): Promise<void> {
  await store.loadProfile()
  if ((accountStore.currentAccount?.id ?? null) !== accountId) return
  selectedMode.value = store.profile?.initialSyncCompleted ? 'incremental' : 'initial'
}

async function chooseTarget(): Promise<void> {
  const targetDir = await window.electronAPI.system.selectDirectory()
  if (targetDir) await store.configureTarget(targetDir)
}

async function prepare(): Promise<void> {
  if (selectedMode.value === 'overwrite') {
    showOverwriteConfirm.value = true
    return
  }
  await store.prepare(selectedMode.value)
}

async function confirmOverwrite(): Promise<void> {
  showOverwriteConfirm.value = false
  await store.prepare('overwrite')
}

async function confirm(): Promise<void> {
  await store.confirm()
}

function modeLabel(mode: SyncMode): string {
  return t(`sync.${mode}`)
}

</script>

<template>
  <div class="sync-view" data-testid="sync-view">
    <header class="toolbar">
      <div>
        <h1 class="toolbar-title">{{ t('sync.title') }}</h1>
        <p class="toolbar-subtitle">{{ statusText }}</p>
      </div>
      <AppButton variant="ghost" data-testid="sync-select-directory" @click="chooseTarget">
        {{ t('sync.chooseTarget') }}
      </AppButton>
    </header>

    <main class="content">
      <section v-if="!hasTarget" class="empty-card" data-testid="sync-needs-target">
        <div class="empty-icon">↗</div>
        <h2>{{ t('sync.targetNotConfigured') }}</h2>
        <p>{{ t('sync.noTargetHint') }}</p>
        <AppButton variant="primary" data-testid="sync-select-directory-empty" @click="chooseTarget">{{ t('sync.chooseTarget') }}</AppButton>
      </section>

      <template v-else>
        <section v-if="store.backupSummary" class="summary-card" data-testid="backup-summary">
          <div v-for="item in summaryItems" :key="item.key" class="summary-item">
            <span>{{ t(`sync.${item.key}`) }}</span>
            <strong>{{ item.value }}</strong>
          </div>
        </section>

        <section class="target-card">
          <div class="target-copy">
            <span class="eyebrow">{{ t('sync.target') }}</span>
            <strong>{{ store.profile?.targetDir }}</strong>
            <small>{{ t('sync.targetDescription') }}</small>
          </div>
          <div class="frequency-control">
            <label for="sync-frequency">{{ t('sync.frequency') }}</label>
            <select
              id="sync-frequency"
              :value="store.profile?.syncFrequency ?? 'manual'"
              data-testid="sync-frequency"
              @change="store.setFrequency(($event.target as HTMLSelectElement).value as 'manual' | 'daily' | 'weekly')"
            >
              <option value="manual">{{ t('sync.manual') }}</option>
              <option value="daily">{{ t('sync.daily') }}</option>
              <option value="weekly">{{ t('sync.weekly') }}</option>
            </select>
          </div>
        </section>

        <section class="mode-card">
          <div class="section-heading">
            <div>
              <span class="eyebrow">{{ t('sync.prepare') }}</span>
              <h2>{{ modeLabel(selectedMode) }}</h2>
            </div>
            <AppButton
              variant="primary"
              data-testid="sync-primary-action"
              :disabled="!canPrepare"
              @click="prepare"
            >
              {{ primaryActionLabel }}
            </AppButton>
          </div>
          <div class="mode-options">
            <label v-for="mode in (['initial', 'incremental', 'overwrite'] as SyncMode[])" :key="mode" class="mode-option" :data-testid="mode === 'overwrite' ? 'sync-overwrite-action' : undefined">
              <input v-model="selectedMode" type="radio" name="sync-mode" :value="mode" />
              <span>{{ modeLabel(mode) }}</span>
            </label>
          </div>
        </section>

        <SyncPreparationCard
          v-if="store.preparation"
          :preparation="store.preparation"
          :target-dir="store.profile?.targetDir ?? ''"
          :target-free-bytes="store.preparation.targetFreeBytes"
          :primary-label="primaryActionLabel"
          :busy="store.uiState !== 'awaiting-confirmation'"
          @cancel="store.reset"
          @confirm="confirm"
        />

        <template v-if="store.run">
          <SyncProgressCard
            :run="store.run"
            :state="store.uiState"
            @pause="store.pause()"
            @resume="store.resume()"
            @cancel="store.cancel()"
            @retry="store.retryFailed()"
          />
          <SyncFailedList :run="store.run" />
        </template>
      </template>
    </main>
    <SyncOverwriteConfirmModal
      :open="showOverwriteConfirm"
      :estimated-bytes="store.preparation?.estimatedBytes ?? 0"
      :target-dir="store.profile?.targetDir ?? ''"
      @cancel="showOverwriteConfirm = false"
      @confirm="confirmOverwrite"
    />
  </div>
</template>

<style scoped>
.sync-view { height: 100%; display: flex; flex-direction: column; background: var(--color-content-bg); }
.toolbar { min-height: 72px; padding: 16px 28px; display: flex; align-items: center; justify-content: space-between; border-bottom: 1px solid var(--color-divider); background: var(--color-surface); }
.toolbar-title { margin: 0; font-size: 24px; font-weight: 700; }
.toolbar-subtitle { margin: 4px 0 0; color: var(--color-text-secondary); font-size: 13px; }
.content { flex: 1; overflow: auto; padding: 28px; max-width: 980px; width: 100%; margin: 0 auto; box-sizing: border-box; }
.empty-card, .summary-card, .target-card, .mode-card { background: var(--color-surface); border: 1px solid var(--color-card-border); border-radius: var(--radius-lg); box-shadow: var(--shadow-card); }
.empty-card { min-height: 320px; display: flex; flex-direction: column; align-items: center; justify-content: center; text-align: center; padding: 32px; }
.empty-icon { width: 48px; height: 48px; border-radius: 50%; display: grid; place-items: center; color: var(--color-blue); background: var(--color-nav-active); font-size: 24px; }
.empty-card h2 { margin: 16px 0 8px; }
.empty-card p { margin: 0 0 20px; color: var(--color-text-secondary); }
.target-card, .mode-card { padding: 20px; margin-bottom: 16px; }
.summary-card { display: grid; grid-template-columns: repeat(5, minmax(0, 1fr)); gap: 1px; padding: 1px; margin-bottom: 16px; overflow: hidden; }
.summary-item { display: flex; min-width: 0; flex-direction: column; gap: 6px; padding: 16px; background: var(--color-surface); }
.summary-item span { color: var(--color-text-secondary); font-size: 12px; }
.summary-item strong { font-size: 22px; }
.target-card, .section-heading { display: flex; align-items: center; justify-content: space-between; gap: 16px; }
.target-copy { min-width: 0; display: grid; gap: 6px; }
.target-copy strong { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.target-copy small, .eyebrow { color: var(--color-text-tertiary); font-size: 12px; }
.eyebrow { display: block; text-transform: uppercase; letter-spacing: .05em; font-weight: 600; }
.frequency-control { display: grid; gap: 6px; min-width: 150px; }
.frequency-control label { color: var(--color-text-secondary); font-size: 12px; }
.frequency-control select { padding: 8px 10px; border: 1px solid var(--color-card-border); border-radius: var(--radius-sm); background: var(--color-surface); color: var(--color-text-primary); }
.section-heading h2 { margin: 4px 0 0; font-size: 18px; }
.mode-options { display: flex; flex-wrap: wrap; gap: 10px; margin-top: 20px; }
.mode-option { padding: 10px 12px; border-radius: var(--radius-sm); background: var(--color-surface-hover); color: var(--color-text-secondary); cursor: pointer; }
.mode-option:has(input:checked) { color: var(--color-blue); background: var(--color-nav-active); }
@media (max-width: 760px) {
  .summary-card { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .target-card, .section-heading { align-items: flex-start; flex-direction: column; }
}
</style>
