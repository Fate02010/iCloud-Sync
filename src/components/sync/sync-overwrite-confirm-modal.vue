<script setup lang="ts">
import { ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import AppButton from '@/components/ui/app-button.vue'
import AppModal from '@/components/ui/app-modal.vue'

const props = defineProps<{ open: boolean; estimatedBytes: number; targetDir: string }>()
const emit = defineEmits<{ confirm: []; cancel: [] }>()
const { t } = useI18n()
const acknowledged = ref(false)

watch(() => props.open, (open) => {
  if (!open) acknowledged.value = false
})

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
  <AppModal :open="open" :title="t('sync.overwriteTitle')" @close="emit('cancel')">
    <div class="modal-copy">
      <p>{{ t('sync.overwriteWarning') }}</p>
      <p class="target">{{ targetDir }}</p>
      <p class="estimate">{{ t('sync.estimatedSize') }}: {{ formatBytes(estimatedBytes) }}</p>
      <label class="acknowledgement">
        <input v-model="acknowledged" type="checkbox" data-testid="sync-overwrite-acknowledgement" />
        <span>{{ t('sync.overwriteAcknowledgement') }}</span>
      </label>
      <div class="action-row">
        <AppButton variant="ghost" data-testid="overwrite-cancel" @click="emit('cancel')">{{ t('sync.cancel') }}</AppButton>
        <AppButton variant="primary" data-testid="sync-overwrite-confirm" :disabled="!acknowledged" @click="emit('confirm')">{{ t('sync.overwriteConfirm') }}</AppButton>
      </div>
    </div>
  </AppModal>
</template>

<style scoped>
.modal-copy { min-width: 320px; color: var(--color-text-secondary); }
.target { padding: 10px; border-radius: var(--radius-sm); background: var(--color-content-bg); color: var(--color-text-primary); word-break: break-all; }
.estimate { margin: 12px 0; color: var(--color-text-secondary); font-size: 12px; }
.acknowledgement { display: flex; align-items: flex-start; gap: 8px; color: var(--color-text-primary); font-size: 13px; line-height: 1.4; }
.acknowledgement input { margin-top: 3px; }
.action-row { display: flex; justify-content: flex-end; gap: 8px; margin-top: 18px; }
</style>
