<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import type { SyncRunSnapshot } from '@shared/ipc-types'

defineProps<{ run: SyncRunSnapshot }>()
const { t } = useI18n()
</script>

<template>
  <section v-if="run.failedFiles > 0" class="failed-card" data-testid="sync-failed-list">
    <div>
      <strong>{{ t('sync.partialFailed') }}</strong>
      <p>{{ t('sync.retryHint') }}</p>
    </div>
  </section>
</template>

<style scoped>
.failed-card { display: flex; align-items: center; justify-content: space-between; gap: 16px; padding: 16px 20px; margin-top: 12px; border: 1px solid var(--color-orange); border-radius: var(--radius-lg); background: var(--color-orange-soft); }
.failed-card p { margin: 6px 0 0; color: var(--color-text-secondary); font-size: 12px; }
</style>
