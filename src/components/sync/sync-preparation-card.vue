<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import AppButton from '@/components/ui/app-button.vue'
import type { SyncPreparation } from '@shared/ipc-types'

defineProps<{
  preparation: SyncPreparation
  targetDir: string
  targetFreeBytes: number
  primaryLabel: string
  busy?: boolean
}>()
const emit = defineEmits<{ confirm: []; cancel: [] }>()
const { t } = useI18n()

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
  <section class="preparation-card" data-testid="sync-confirm-summary">
    <div class="summary-heading">
      <div>
        <span class="eyebrow">{{ primaryLabel }}</span>
        <p class="target-path">{{ targetDir }}</p>
      </div>
      <div class="free-space">
        <span>{{ t('sync.freeSpace') }}</span>
        <strong>{{ formatBytes(targetFreeBytes) }}</strong>
      </div>
    </div>
    <div class="stats-grid">
      <div><span>{{ t('sync.files') }}</span><strong>{{ preparation.candidateFiles }}</strong></div>
      <div><span>{{ t('sync.photos') }}</span><strong>{{ preparation.candidatePhotos }}</strong></div>
      <div><span>{{ t('sync.videos') }}</span><strong>{{ preparation.candidateVideos }}</strong></div>
      <div><span>{{ t('sync.estimatedSize') }}</span><strong>{{ formatBytes(preparation.estimatedBytes) }}</strong></div>
    </div>
    <div class="action-row">
      <AppButton variant="ghost" @click="emit('cancel')">{{ t('sync.cancel') }}</AppButton>
      <AppButton variant="primary" data-testid="sync-confirm" :disabled="busy" @click="emit('confirm')">
        {{ t('sync.confirm') }}
      </AppButton>
    </div>
  </section>
</template>

<style scoped>
.preparation-card { padding: 20px; background: var(--color-surface); border: 1px solid var(--color-card-border); border-radius: var(--radius-lg); box-shadow: var(--shadow-card); }
.summary-heading { display: flex; align-items: flex-start; justify-content: space-between; gap: 16px; margin-bottom: 16px; }
.eyebrow { color: var(--color-text-tertiary); font-size: 12px; font-weight: 600; letter-spacing: .04em; text-transform: uppercase; }
.target-path { margin: 6px 0 0; color: var(--color-text-secondary); font-size: 12px; word-break: break-all; }
.free-space { display: grid; gap: 5px; text-align: right; }
.free-space span { color: var(--color-text-tertiary); font-size: 12px; }
.free-space strong { color: var(--color-text-primary); }
.stats-grid { display: grid; grid-template-columns: repeat(4, 1fr); gap: 12px; }
.stats-grid div { display: grid; gap: 6px; padding: 12px; border-radius: var(--radius-sm); background: var(--color-content-bg); }
.stats-grid span { color: var(--color-text-tertiary); font-size: 12px; }
.stats-grid strong { font-size: 18px; }
.action-row { display: flex; justify-content: flex-end; gap: 8px; margin-top: 18px; }
@media (max-width: 760px) { .stats-grid { grid-template-columns: repeat(2, 1fr); } }
@media (max-width: 560px) { .summary-heading { flex-direction: column; } .free-space { text-align: left; } }
</style>
