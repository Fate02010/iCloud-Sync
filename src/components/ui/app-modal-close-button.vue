<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import { IconX } from '@tabler/icons-vue'

const emit = defineEmits<{ close: [] }>()
const { t } = useI18n()
</script>

<template>
  <button
    type="button"
    class="app-modal-close-button"
    :aria-label="t('common.close')"
    data-testid="modal-close"
    @click.stop="emit('close')"
  >
    <IconX :size="18" :stroke-width="2" aria-hidden="true" />
  </button>
</template>

<style scoped>
.app-modal-close-button {
  display: grid;
  flex: 0 0 auto;
  width: 32px;
  height: 32px;
  padding: 0;
  place-items: center;
  border: 0;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--color-text-secondary);
  cursor: pointer;
}

.app-modal-close-button:hover {
  background: var(--color-surface-hover);
  color: var(--color-text-primary);
}

.app-modal-close-button:active {
  background: var(--color-overlay);
}

.app-modal-close-button:focus-visible {
  outline: 2px solid var(--color-blue);
  outline-offset: 2px;
}
</style>
