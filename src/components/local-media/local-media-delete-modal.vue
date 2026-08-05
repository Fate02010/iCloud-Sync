<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import type { CloudDeleteCapability, LocalMediaItem } from '@shared/ipc-types'

const props = defineProps<{ open: boolean; items: LocalMediaItem[]; capability: CloudDeleteCapability; busy?: boolean }>()
const emit = defineEmits<{ cancel: []; confirm: [payload: { cloud: boolean; confirmation: string }] }>()
const { t } = useI18n()
const cloudDelete = ref(false)
const confirmation = ref('')

watch(() => props.open, (open) => {
  if (open) { cloudDelete.value = false; confirmation.value = '' }
})

const canConfirm = computed(() => !props.busy && (!cloudDelete.value || confirmation.value === 'DELETE'))
const totalBytes = computed(() => props.items.reduce((total, item) => total + item.fileSize, 0))

function formatBytes(value: number): string {
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`
  return `${(value / (1024 * 1024)).toFixed(1)} MB`
}
</script>

<template>
  <div v-if="props.open" class="modal-backdrop" role="presentation">
    <section class="delete-modal" role="dialog" aria-modal="true" :aria-label="t('localMedia.deleteTitle')">
      <header><h2>{{ t('localMedia.deleteTitle') }}</h2><button type="button" class="close" @click="emit('cancel')">×</button></header>
      <p>{{ t('localMedia.deleteDescription', { count: props.items.length, size: formatBytes(totalBytes) }) }}</p>
      <label class="cloud-toggle">
        <input v-model="cloudDelete" type="checkbox" data-testid="delete-cloud-toggle" :disabled="!props.capability.canDeleteCloud || props.busy" />
        <span>{{ t('localMedia.deleteCloudToo') }}</span>
      </label>
      <p v-if="!props.capability.canDeleteCloud" class="hint">{{ props.capability.reason ?? t('common.unavailable') }}</p>
      <label v-if="cloudDelete" class="confirmation-label">
        {{ t('localMedia.confirmationLabel') }}
        <input v-model="confirmation" data-testid="cloud-delete-confirmation" autocomplete="off" spellcheck="false" />
      </label>
      <footer>
        <button type="button" @click="emit('cancel')">{{ t('common.cancel') }}</button>
        <button type="button" data-testid="confirm-delete" :disabled="!canConfirm" @click="emit('confirm', { cloud: cloudDelete, confirmation })">{{ cloudDelete ? t('localMedia.deleteBoth') : t('localMedia.moveToTrash') }}</button>
      </footer>
    </section>
  </div>
</template>

<style scoped>
.modal-backdrop { position: fixed; inset: 0; z-index: 30; display: grid; place-items: center; padding: 24px; background: rgba(0,0,0,.28); }
.delete-modal { width: min(460px, 100%); padding: 22px; background: var(--color-surface); border: 1px solid var(--color-card-border); border-radius: var(--radius-lg); box-shadow: var(--shadow-card); }
header, footer { display: flex; align-items: center; justify-content: space-between; gap: 12px; } h2 { margin: 0; font-size: 18px; } p { color: var(--color-text-secondary); line-height: 1.5; }
.close { border: 0; background: transparent; color: var(--color-text-secondary); font-size: 24px; cursor: pointer; } .cloud-toggle, .confirmation-label { display: flex; align-items: center; gap: 8px; margin: 16px 0; font-size: 13px; } .confirmation-label { align-items: stretch; flex-direction: column; }
.confirmation-label input { padding: 9px; border: 1px solid var(--color-card-border); border-radius: var(--radius-sm); background: var(--color-surface); color: var(--color-text-primary); } .hint { margin: 0; color: var(--color-text-tertiary); font-size: 12px; }
footer { justify-content: flex-end; margin-top: 20px; } footer button { padding: 9px 14px; border: 1px solid var(--color-card-border); border-radius: var(--radius-sm); background: var(--color-surface); color: var(--color-text-primary); cursor: pointer; } footer button:last-child { border-color: var(--color-blue); background: var(--color-blue); color: white; } footer button:disabled { opacity: .45; cursor: default; }
</style>
