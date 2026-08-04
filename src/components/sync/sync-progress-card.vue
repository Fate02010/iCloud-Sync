<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import AppButton from '@/components/ui/app-button.vue'
import type { SyncRunSnapshot, SyncPauseReason } from '@shared/ipc-types'

const props = defineProps<{ run: SyncRunSnapshot; state: string }>()
const emit = defineEmits<{ pause: []; resume: []; cancel: []; retry: [] }>()
const { t } = useI18n()
const percent = () => props.run.estimatedBytes > 0
  ? Math.min(100, Math.round(props.run.downloadedBytes / props.run.estimatedBytes * 100))
  : 0
const pauseReason = (reason?: SyncPauseReason): string | undefined => reason ? t(`sync.pauseReason.${reason}`) : undefined
</script>

<template>
  <section class="run-card" data-testid="sync-run">
    <div class="run-heading">
      <strong>{{ t(`sync.${state === 'partial-failed' ? 'partialFailed' : state}`) }}</strong>
      <span>{{ run.completedFiles }}/{{ run.candidateFiles }}</span>
    </div>
    <p v-if="run.pauseReason" class="pause-reason">{{ pauseReason(run.pauseReason) }}</p>
    <div class="progress-track"><div class="progress-fill" :style="{ width: `${percent()}%` }"></div></div>
    <div class="run-details">
      <span v-if="run.currentFilename">{{ run.currentFilename }}</span>
      <span v-if="run.speed > 0">{{ t('sync.speed') }}: {{ run.speed }} B/s</span>
      <span v-if="run.eta > 0">{{ t('sync.eta') }}: {{ run.eta }}s</span>
    </div>
    <div class="action-row">
      <AppButton v-if="state === 'syncing'" variant="ghost" @click="emit('pause')">{{ t('sync.pause') }}</AppButton>
      <AppButton v-if="state === 'paused'" variant="primary" @click="emit('resume')">{{ t('sync.resume') }}</AppButton>
      <AppButton v-if="state === 'partial-failed'" variant="ghost" @click="emit('retry')">{{ t('sync.retry') }}</AppButton>
      <AppButton v-if="['syncing', 'paused'].includes(state)" variant="ghost" @click="emit('cancel')">{{ t('sync.stop') }}</AppButton>
    </div>
  </section>
</template>

<style scoped>
.run-card { padding: 20px; background: var(--color-surface); border: 1px solid var(--color-card-border); border-radius: var(--radius-lg); box-shadow: var(--shadow-card); }
.run-heading, .action-row { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
.progress-track { height: 8px; margin: 14px 0; border-radius: 8px; background: var(--color-overlay); overflow: hidden; }
.progress-fill { height: 100%; border-radius: inherit; background: var(--color-blue); transition: width .2s ease; }
.pause-reason { margin: 10px 0; color: var(--color-text-secondary); font-size: 12px; }
.run-details { display: flex; flex-wrap: wrap; gap: 12px; color: var(--color-text-tertiary); font-size: 12px; }
.action-row { justify-content: flex-end; }
</style>
