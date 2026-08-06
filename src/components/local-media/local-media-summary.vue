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
    <div class="summary-item"><span>{{ t('localMedia.available') }}</span><strong v-if="!loading">{{ summary?.availableItems ?? 0 }}</strong><span v-else>—</span></div>
    <div class="summary-item"><span>{{ t('localMedia.missing') }}</span><strong v-if="!loading">{{ summary?.missingItems ?? 0 }}</strong><span v-else>—</span></div>
    <div class="summary-item"><span>{{ t('localMedia.localSize') }}</span><strong v-if="!loading">{{ formatBytes(summary?.availableBytes ?? 0) }}</strong><span v-else>—</span></div>
    <div class="summary-item"><span>{{ t('localMedia.lastChecked') }}</span><strong v-if="!loading">{{ summary?.lastCheckedAt ? new Date(summary.lastCheckedAt).toLocaleString() : t('localMedia.neverChecked') }}</strong><span v-else>—</span></div>
  </section>
</template>

<style scoped>
.local-summary { display: flex; align-items: center; gap: 24px; min-height: 42px; padding: 0 24px; border-bottom: 1px solid var(--color-divider); background: var(--color-surface); }
.summary-item { display: flex; align-items: baseline; gap: 6px; min-width: 0; }.summary-item span { color: var(--color-text-tertiary); font-size: 12px; }.summary-item strong { color: var(--color-text-primary); font-size: 14px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
@media (max-width: 780px) { .local-summary { overflow-x: auto; gap: 16px; } .summary-item { flex-shrink: 0; } }
</style>
