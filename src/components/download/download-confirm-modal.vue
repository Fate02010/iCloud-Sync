<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import AppModal from '@/components/ui/app-modal.vue'
import AppButton from '@/components/ui/app-button.vue'

const props = defineProps<{
  open: boolean
  fileCount: number
  estimatedSize: number
  targetDir: string
}>()

const emit = defineEmits<{
  confirm: []
  cancel: []
  selectDirectory: []
}>()

const { t } = useI18n()

function formatSize(bytes: number): string {
  if (bytes <= 0) return '0 B'
  if (bytes >= 1024 * 1024 * 1024) {
    return `${(bytes / (1024 * 1024 * 1024)).toFixed(1)} GB`
  }
  if (bytes >= 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
  }
  if (bytes >= 1024) {
    return `${(bytes / 1024).toFixed(1)} KB`
  }
  return `${bytes} B`
}

function onConfirm(): void {
  if (!props.targetDir) return
  emit('confirm')
}
</script>

<template>
  <AppModal :open="open" :title="t('downloads.confirmTitle')" @close="emit('cancel')">
    <div class="confirm-body">
      <div class="confirm-row">
        <span class="confirm-label">{{ t('downloads.confirmFileCount') }}</span>
        <span class="confirm-value">{{ fileCount }}</span>
      </div>
      <div class="confirm-row">
        <span class="confirm-label">{{ t('downloads.confirmEstimatedSize') }}</span>
        <span class="confirm-value">{{ formatSize(estimatedSize) }}</span>
      </div>
      <div class="confirm-row">
        <span class="confirm-label">{{ t('downloads.confirmTargetDir') }}</span>
        <span class="confirm-value dir-value">
          <template v-if="targetDir">{{ targetDir }}</template>
          <button
            v-else
            type="button"
            class="select-dir-btn"
            data-testid="select-dir-button"
            @click="emit('selectDirectory')"
          >
            {{ t('downloads.selectDirectory') }}
          </button>
        </span>
      </div>
      <div v-if="!targetDir" class="confirm-warning">
        {{ t('downloads.dirRequired') }}
      </div>
    </div>
    <div class="confirm-actions">
      <AppButton variant="ghost" data-testid="confirm-cancel" @click="emit('cancel')">
        {{ t('common.cancel') }}
      </AppButton>
      <AppButton
        variant="primary"
        :disabled="!targetDir"
        data-testid="confirm-start"
        @click="onConfirm"
      >
        {{ t('downloads.confirmStart') }}
      </AppButton>
    </div>
  </AppModal>
</template>

<style scoped>
.confirm-body {
  display: flex;
  flex-direction: column;
  gap: 12px;
  min-width: 320px;
}

.confirm-row {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 16px;
  font-size: 13px;
}

.confirm-label {
  color: var(--color-text-secondary);
}

.confirm-value {
  color: var(--color-text-primary);
  font-weight: 500;
  text-align: right;
  word-break: break-all;
}

.dir-value {
  display: flex;
  align-items: center;
  justify-content: flex-end;
}

.select-dir-btn {
  background: var(--color-blue-soft);
  color: var(--color-blue);
  border: none;
  border-radius: var(--radius-sm);
  padding: 4px 10px;
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
  font-family: inherit;
}

.select-dir-btn:hover {
  background: var(--color-blue);
  color: #fff;
}

.confirm-warning {
  font-size: 12px;
  color: var(--color-orange);
}

.confirm-actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  margin-top: 16px;
}
</style>
