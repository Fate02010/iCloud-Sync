<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import type { LocalMediaListOptions } from '@shared/ipc-types'
import TimeFilterPicker from '@/components/filters/time-filter-picker.vue'
import type { TimeFilterValue } from '@/components/filters/time-filter-types'

const props = defineProps<{ filters: LocalMediaListOptions; selectedCount: number; total: number; busy: boolean }>()
const emit = defineEmits<{
  status: [value: NonNullable<LocalMediaListOptions['status']>]
  type: [value: NonNullable<LocalMediaListOptions['type']>]
  'date-range': [dateFrom?: string, dateTo?: string]
  selectAll: []
  scan: []
  delete: []
}>()
const { t } = useI18n()

function applyTimeFilter(value: TimeFilterValue): void {
  if (value.mode === 'all') emit('date-range')
  else emit('date-range', value.dateFrom, value.dateTo)
}
</script>

<template>
  <header class="local-toolbar">
    <div class="local-toolbar__heading">
      <h1>{{ t('localMedia.title') }}</h1>
      <span>{{ t('localMedia.subtitle') }}</span>
    </div>
    <div class="toolbar-actions">
      <TimeFilterPicker test-id-prefix="local" :disabled="props.busy" @change="applyTimeFilter" />
      <label><span class="sr-only">{{ t('localMedia.statusFilter') }}</span><select :value="props.filters.status" data-testid="local-media-status" @change="emit('status', ($event.target as HTMLSelectElement).value as NonNullable<LocalMediaListOptions['status']>)"><option value="all">{{ t('localMedia.all') }}</option><option value="available">{{ t('localMedia.available') }}</option><option value="missing">{{ t('localMedia.missing') }}</option></select></label>
      <label><span class="sr-only">{{ t('localMedia.typeFilter') }}</span><select :value="props.filters.type" data-testid="local-media-type" @change="emit('type', ($event.target as HTMLSelectElement).value as NonNullable<LocalMediaListOptions['type']>)"><option value="all">{{ t('localMedia.all') }}</option><option value="photo">{{ t('localMedia.photos') }}</option><option value="video">{{ t('localMedia.videos') }}</option></select></label>
      <button type="button" :disabled="props.busy" data-testid="scan-local-media" @click="emit('scan')">{{ t('localMedia.scan') }}</button>
      <button type="button" :disabled="props.busy || props.total === 0" data-testid="select-all-local-media" @click="emit('selectAll')">{{ t('localMedia.selectAll') }}</button>
      <button type="button" :disabled="props.busy || props.selectedCount === 0" data-testid="open-local-delete" @click="emit('delete')">{{ t('localMedia.deleteSelected') }}</button>
    </div>
  </header>
</template>

<style scoped>
.local-toolbar { min-height: var(--toolbar-height); padding: 0 24px; display: flex; align-items: center; justify-content: space-between; gap: 12px; border-bottom: 1px solid var(--color-card-border); background: var(--color-toolbar-bg); flex-shrink: 0; }
.local-toolbar__heading { min-width: 0; display: flex; align-items: baseline; gap: 10px; }.local-toolbar h1 { margin: 0; font-size: 18px; font-weight: 700; letter-spacing: -.02em; white-space: nowrap; }.local-toolbar__heading span { overflow: hidden; color: var(--color-text-tertiary); font-size: 12px; text-overflow: ellipsis; white-space: nowrap; }
.toolbar-actions { display: flex; flex-wrap: wrap; justify-content: flex-end; align-items: center; gap: 6px; } select, button { height: 28px; border: 1px solid transparent; border-radius: var(--radius-sm); background: var(--color-overlay); color: var(--color-text-secondary); padding: 0 10px; font: inherit; font-size: 12px; cursor: pointer; } select:hover, button:hover:not(:disabled) { border-color: var(--color-card-border); background: var(--color-surface-hover); color: var(--color-text-primary); } button { color: var(--color-blue); font-weight: 600; } button:disabled { opacity: .45; cursor: default; }.sr-only { position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px; overflow: hidden; clip: rect(0,0,0,0); white-space: nowrap; border: 0; }
@media (max-width: 1080px) { .local-toolbar { align-items: flex-start; flex-direction: column; padding: 12px 24px; }.toolbar-actions { justify-content: flex-start; }.local-toolbar__heading span { display: none; } }
</style>
