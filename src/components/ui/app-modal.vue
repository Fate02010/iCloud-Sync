<script setup lang="ts">
import AppModalCloseButton from '@/components/ui/app-modal-close-button.vue'

defineProps<{ open: boolean; title: string }>()
defineEmits<{ close: [] }>()
</script>

<template>
  <Teleport to="body">
    <Transition name="fade">
      <div v-if="open" class="app-modal-backdrop" @click.self="$emit('close')">
        <div class="app-modal-panel">
          <header class="app-modal-header">
            <span>{{ title }}</span>
            <AppModalCloseButton @close="$emit('close')" />
          </header>
          <div class="app-modal-body">
            <slot />
          </div>
        </div>
      </div>
    </Transition>
  </Teleport>
</template>

<style scoped>
.app-modal-backdrop {
  position: fixed;
  inset: 0;
  background: rgba(0, 0, 0, 0.3);
  backdrop-filter: var(--backdrop-filter);
  -webkit-backdrop-filter: var(--backdrop-filter);
  display: flex;
  align-items: center;
  justify-content: center;
  z-index: 1000;
}

.app-modal-panel {
  background: var(--color-surface);
  border: 1px solid var(--color-card-border);
  border-radius: var(--radius-lg);
  box-shadow: var(--shadow-md);
  min-width: 320px;
  max-width: 90vw;
  max-height: 90vh;
  overflow: hidden;
}

.app-modal-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  min-height: 32px;
  padding: 12px 14px 12px 20px;
  font-size: 15px;
  font-weight: 700;
  border-bottom: 1px solid var(--color-divider);
}

.app-modal-body {
  padding: 20px;
}
</style>
