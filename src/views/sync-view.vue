<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { useSyncStore } from '@/stores/sync-store'
import AppButton from '@/components/ui/app-button.vue'
import type { SyncMode } from '@shared/ipc-types'

const { t } = useI18n()
const store = useSyncStore()
const selectedMode = ref<SyncMode>('initial')

const hasTarget = computed(() => Boolean(store.profile?.targetDir))
const isBusy = computed(() => ['loading-profile', 'scanning', 'syncing'].includes(store.uiState))
const canPrepare = computed(() => hasTarget.value && !isBusy.value && store.uiState !== 'awaiting-confirmation')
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

onMounted(() => {
  store.subscribe()
  void store.loadProfile()
})

async function chooseTarget(): Promise<void> {
  const targetDir = await window.electronAPI.system.selectDirectory()
  if (targetDir) await store.configureTarget(targetDir)
}

async function prepare(): Promise<void> {
  await store.prepare(selectedMode.value)
}

async function confirm(): Promise<void> {
  await store.confirm()
}

function modeLabel(mode: SyncMode): string {
  return t(`sync.${mode}`)
}

function formatBytes(value: number): string {
  if (value < 1024) return `${value} B`
  const units = ['KB', 'MB', 'GB', 'TB']
  let amount = value / 1024
  let unit = units[0]
  for (const candidate of units) {
    unit = candidate
    if (amount < 1024 || candidate === units[units.length - 1]) break
    amount /= 1024
  }
  return `${amount.toFixed(amount >= 10 ? 0 : 1)} ${unit}`
}
</script>

<template>
  <div class="sync-view" data-testid="sync-view">
    <header class="toolbar">
      <div>
        <h1 class="toolbar-title">{{ t('sync.title') }}</h1>
        <p class="toolbar-subtitle">{{ statusText }}</p>
      </div>
      <AppButton variant="ghost" data-testid="choose-target" @click="chooseTarget">
        {{ t('sync.chooseTarget') }}
      </AppButton>
    </header>

    <main class="content">
      <section v-if="!hasTarget" class="empty-card" data-testid="sync-needs-target">
        <div class="empty-icon">↗</div>
        <h2>{{ t('sync.targetNotConfigured') }}</h2>
        <p>{{ t('sync.noTargetHint') }}</p>
        <AppButton variant="primary" @click="chooseTarget">{{ t('sync.chooseTarget') }}</AppButton>
      </section>

      <template v-else>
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
              data-testid="prepare-sync"
              :disabled="!canPrepare"
              @click="prepare"
            >
              {{ t('sync.prepare') }}
            </AppButton>
          </div>
          <div class="mode-options">
            <label v-for="mode in (['initial', 'incremental', 'overwrite'] as SyncMode[])" :key="mode" class="mode-option">
              <input v-model="selectedMode" type="radio" name="sync-mode" :value="mode" />
              <span>{{ modeLabel(mode) }}</span>
            </label>
          </div>
        </section>

        <section v-if="store.preparation" class="preparation-card" data-testid="sync-preparation">
          <div class="stats-grid">
            <div><span>{{ t('sync.files') }}</span><strong>{{ store.preparation.candidateFiles }}</strong></div>
            <div><span>{{ t('sync.photos') }}</span><strong>{{ store.preparation.candidatePhotos }}</strong></div>
            <div><span>{{ t('sync.videos') }}</span><strong>{{ store.preparation.candidateVideos }}</strong></div>
            <div><span>{{ t('sync.estimatedSize') }}</span><strong>{{ formatBytes(store.preparation.estimatedBytes) }}</strong></div>
          </div>
          <p class="status-line">{{ statusText }}</p>
          <div class="action-row">
            <AppButton variant="ghost" @click="store.reset">{{ t('sync.cancel') }}</AppButton>
            <AppButton variant="primary" data-testid="confirm-sync" :disabled="store.uiState !== 'awaiting-confirmation'" @click="confirm">
              {{ t('sync.confirm') }}
            </AppButton>
          </div>
        </section>

        <section v-if="store.run" class="run-card" data-testid="sync-run">
          <div class="run-heading">
            <strong>{{ statusText }}</strong>
            <span>{{ store.run.completedFiles }}/{{ store.run.candidateFiles }}</span>
          </div>
          <div class="progress-track"><div class="progress-fill" :style="{ width: `${Math.min(100, store.run.estimatedBytes ? store.run.downloadedBytes / store.run.estimatedBytes * 100 : 0)}%` }"></div></div>
          <div class="action-row">
            <AppButton v-if="store.uiState === 'syncing'" variant="ghost" @click="store.pause()">{{ t('sync.pause') }}</AppButton>
            <AppButton v-if="store.uiState === 'paused'" variant="primary" @click="store.resume()">{{ t('sync.resume') }}</AppButton>
            <AppButton v-if="store.uiState === 'partial-failed'" variant="ghost" @click="store.retryFailed()">{{ t('sync.retry') }}</AppButton>
            <AppButton v-if="['syncing', 'paused'].includes(store.uiState)" variant="ghost" @click="store.cancel()">{{ t('sync.stop') }}</AppButton>
          </div>
          <p v-if="store.run.failedFiles > 0" class="warning">{{ t('sync.retryHint') }}</p>
        </section>
      </template>
    </main>
  </div>
</template>

<style scoped>
.sync-view { height: 100%; display: flex; flex-direction: column; background: var(--color-content-bg); }
.toolbar { min-height: 72px; padding: 16px 28px; display: flex; align-items: center; justify-content: space-between; border-bottom: 1px solid var(--color-divider); background: var(--color-surface); }
.toolbar-title { margin: 0; font-size: 24px; font-weight: 700; }
.toolbar-subtitle { margin: 4px 0 0; color: var(--color-text-secondary); font-size: 13px; }
.content { flex: 1; overflow: auto; padding: 28px; max-width: 980px; width: 100%; margin: 0 auto; box-sizing: border-box; }
.empty-card, .target-card, .mode-card, .preparation-card, .run-card { background: var(--color-surface); border: 1px solid var(--color-card-border); border-radius: var(--radius-lg); box-shadow: var(--shadow-card); }
.empty-card { min-height: 320px; display: flex; flex-direction: column; align-items: center; justify-content: center; text-align: center; padding: 32px; }
.empty-icon { width: 48px; height: 48px; border-radius: 50%; display: grid; place-items: center; color: var(--color-blue); background: var(--color-nav-active); font-size: 24px; }
.empty-card h2 { margin: 16px 0 8px; }
.empty-card p { margin: 0 0 20px; color: var(--color-text-secondary); }
.target-card, .mode-card, .preparation-card, .run-card { padding: 20px; margin-bottom: 16px; }
.target-card, .section-heading, .run-heading, .action-row { display: flex; align-items: center; justify-content: space-between; gap: 16px; }
.target-copy { min-width: 0; display: grid; gap: 6px; }
.target-copy strong { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.target-copy small, .eyebrow, .stats-grid span { color: var(--color-text-tertiary); font-size: 12px; }
.eyebrow { display: block; text-transform: uppercase; letter-spacing: .05em; font-weight: 600; }
.frequency-control { display: grid; gap: 6px; min-width: 150px; }
.frequency-control label { color: var(--color-text-secondary); font-size: 12px; }
.frequency-control select { padding: 8px 10px; border: 1px solid var(--color-card-border); border-radius: var(--radius-sm); background: var(--color-surface); color: var(--color-text-primary); }
.section-heading h2 { margin: 4px 0 0; font-size: 18px; }
.mode-options { display: flex; flex-wrap: wrap; gap: 10px; margin-top: 20px; }
.mode-option { padding: 10px 12px; border-radius: var(--radius-sm); background: var(--color-surface-hover); color: var(--color-text-secondary); cursor: pointer; }
.mode-option:has(input:checked) { color: var(--color-blue); background: var(--color-nav-active); }
.stats-grid { display: grid; grid-template-columns: repeat(4, 1fr); gap: 12px; }
.stats-grid div { display: grid; gap: 6px; padding: 12px; border-radius: var(--radius-sm); background: var(--color-content-bg); }
.stats-grid strong { font-size: 18px; }
.status-line { color: var(--color-text-secondary); }
.progress-track { height: 8px; margin: 14px 0; border-radius: 8px; background: var(--color-overlay); overflow: hidden; }
.progress-fill { height: 100%; border-radius: inherit; background: var(--color-blue); transition: width .2s ease; }
.warning { color: var(--color-orange); font-size: 13px; }
@media (max-width: 760px) { .target-card, .section-heading { align-items: flex-start; flex-direction: column; } .stats-grid { grid-template-columns: repeat(2, 1fr); } }
</style>
