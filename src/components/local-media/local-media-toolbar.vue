<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import type { LocalMediaListOptions } from '@shared/ipc-types'

const props = defineProps<{ filters: LocalMediaListOptions; selectedCount: number; total: number; busy: boolean }>()
const emit = defineEmits<{
  status: [value: NonNullable<LocalMediaListOptions['status']>]
  type: [value: NonNullable<LocalMediaListOptions['type']>]
  selectAll: []
  scan: []
  delete: []
}>()
const { t } = useI18n()
</script>

<template>
  <header class="local-toolbar">
    <div><h1>{{ t('localMedia.title') }}</h1><p>{{ t('localMedia.subtitle') }}</p></div>
    <div class="toolbar-actions">
      <label><span class="sr-only">{{ t('localMedia.statusFilter') }}</span><select :value="props.filters.status" data-testid="local-media-status" @change="emit('status', ($event.target as HTMLSelectElement).value as NonNullable<LocalMediaListOptions['status']>)"><option value="all">{{ t('localMedia.all') }}</option><option value="available">{{ t('localMedia.available') }}</option><option value="missing">{{ t('localMedia.missing') }}</option></select></label>
      <label><span class="sr-only">{{ t('localMedia.typeFilter') }}</span><select :value="props.filters.type" data-testid="local-media-type" @change="emit('type', ($event.target as HTMLSelectElement).value as NonNullable<LocalMediaListOptions['type']>)"><option value="all">{{ t('localMedia.all') }}</option><option value="photo">{{ t('localMedia.photos') }}</option><option value="video">{{ t('localMedia.videos') }}</option></select></label>
      <button type="button" :disabled="props.busy" data-testid="scan-local-media" @click="emit('scan')">{{ t('localMedia.scan') }}</button>
      <button type="button" :disabled="props.busy || props.total === 0" data-testid="select-all-local-media" @click="emit('selectAll')">{{ t('localMedia.selectAll') }}</button>
      <button type="button" :disabled="props.busy || props.selectedCount === 0" data-testid="open-local-delete" @click="emit('delete')">{{ t('localMedia.deleteSelected') }}</button>
    </div>
  </header>
</template>

<style scoped>
.local-toolbar { min-height: 72px; padding: 16px 28px; display: flex; align-items: center; justify-content: space-between; gap: 20px; border-bottom: 1px solid var(--color-divider); background: var(--color-surface); }
h1 { margin: 0; font-size: 24px; } p { margin: 4px 0 0; color: var(--color-text-secondary); font-size: 13px; }
.toolbar-actions { display: flex; flex-wrap: wrap; justify-content: flex-end; align-items: center; gap: 8px; }
select, button { min-height: 34px; border: 1px solid var(--color-card-border); border-radius: var(--radius-sm); background: var(--color-surface); color: var(--color-text-primary); padding: 0 10px; font: inherit; cursor: pointer; }
button { color: var(--color-blue); font-weight: 600; } button:disabled { opacity: .45; cursor: default; }
.sr-only { position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px; overflow: hidden; clip: rect(0,0,0,0); white-space: nowrap; border: 0; }
@media (max-width: 900px) { .local-toolbar { align-items: flex-start; flex-direction: column; } .toolbar-actions { justify-content: flex-start; } }
</style>
