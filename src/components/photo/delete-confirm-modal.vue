<script setup lang="ts">
/**
 * DeleteConfirmModal：iCloud 删除二次确认弹窗。
 *
 * 设计要点（对 align docs/详细功能设计文档.md §7.2）：
 * - 必须显示数量与「不可恢复」警告（deleteConfirmDesc）。
 * - 必须显示「本地副本不受影响」（deleteLocalCopyNote），消除用户对本地照片被删的顾虑。
 * - 取消时不触发任何 IPC 调用；确认时通过 photoStore.deleteFromICloud 委派主进程。
 * - 删除进行中禁用按钮，防止重复提交。
 */

import { useI18n } from 'vue-i18n'
import { usePhotoStore } from '@/stores/photo-store'
import AppModal from '@/components/ui/app-modal.vue'
import AppButton from '@/components/ui/app-button.vue'

const props = defineProps<{
  open: boolean
  fileIds: string[]
  count: number
  size: string
}>()

const emit = defineEmits<{
  confirmed: []
  cancel: []
}>()

const { t } = useI18n()
const photoStore = usePhotoStore()

async function onConfirm(): Promise<void> {
  try {
    await photoStore.deleteFromICloud(props.fileIds)
    emit('confirmed')
  } catch {
    // 错误已记录到 photoStore.deleteError；不 emit confirmed 以便用户重试
  }
}
</script>

<template>
  <AppModal :open="open" :title="t('icloud.deleteConfirmTitle')" @close="emit('cancel')">
    <div class="delete-body">
      <p class="delete-desc">
        {{ t('icloud.deleteConfirmDesc', { count, size }) }}
      </p>
      <div class="delete-warn">
        {{ t('icloud.deleteWarning') }}
      </div>
      <p class="delete-local-note">
        {{ t('icloud.deleteLocalCopyNote') }}
      </p>
      <p v-if="photoStore.deleteError" class="delete-error">
        {{ photoStore.deleteError }}
      </p>
    </div>
    <div class="delete-actions">
      <AppButton variant="ghost" data-testid="cancel-delete" @click="emit('cancel')">
        {{ t('icloud.cancel') }}
      </AppButton>
      <AppButton
        variant="primary"
        :disabled="photoStore.deleting"
        data-testid="confirm-delete"
        @click="onConfirm"
      >
        {{ photoStore.deleting ? '...' : t('icloud.deletePermanently') }}
      </AppButton>
    </div>
  </AppModal>
</template>

<style scoped>
.delete-body {
  display: flex;
  flex-direction: column;
  gap: 12px;
  min-width: 320px;
  max-width: 420px;
}

.delete-desc {
  font-size: 13px;
  line-height: 1.5;
  color: var(--color-text-primary);
}

.delete-warn {
  padding: 10px 12px;
  background: var(--color-red-soft);
  border-radius: var(--radius-sm);
  font-size: 12px;
  line-height: 1.5;
  color: var(--color-red);
}

.delete-local-note {
  font-size: 12px;
  line-height: 1.5;
  color: var(--color-text-secondary);
}

.delete-error {
  font-size: 12px;
  color: var(--color-red);
}

.delete-actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  margin-top: 16px;
}
</style>
