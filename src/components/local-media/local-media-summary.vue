<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import type { LocalMediaSummary } from '@shared/ipc-types'

defineProps<{ summary: LocalMediaSummary | null; loading?: boolean }>()
const { t } = useI18n()

function formatBytes(value: number): string {
  if (value < 1024) return `${value} B`
  const units = ['KB', 'MB', 'GB', 'TB']
  let size = value
  let index = -1
  do { size /= 1024; index++ } while (size >= 1024 && index < units.length - 1)
  return `${size.toFixed(size >= 10 ? 0 : 1)} ${units[index]}`
}
</script>

<template>
  <section class="local-summary" aria-label="local media summary">
    <div class="summary-card"><span>{{ t('localMedia.available') }}</span><strong v-if="!loading">{{ summary?.availableItems ?? 0 }}</strong><span v-else>—</span></div>
    <div class="summary-card"><span>{{ t('localMedia.missing') }}</span><strong v-if="!loading">{{ summary?.missingItems ?? 0 }}</strong><span v-else>—</span></div>
    <div class="summary-card"><span>{{ t('localMedia.localSize') }}</span><strong v-if="!loading">{{ formatBytes(summary?.availableBytes ?? 0) }}</strong><span v-else>—</span></div>
    <div class="summary-card"><span>{{ t('localMedia.lastChecked') }}</span><strong v-if="!loading">{{ summary?.lastCheckedAt ? new Date(summary.lastCheckedAt).toLocaleString() : t('localMedia.neverChecked') }}</strong><span v-else>—</span></div>
  </section>
</template>

<style scoped>
.local-summary { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 12px; }
.summary-card { display: grid; gap: 6px; padding: 16px; background: var(--color-surface); border: 1px solid var(--color-card-border); border-radius: var(--radius-lg); }
.summary-card span { color: var(--color-text-tertiary); font-size: 12px; }
.summary-card strong { color: var(--color-text-primary); font-size: 18px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
@media (max-width: 780px) { .local-summary { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
</style>
