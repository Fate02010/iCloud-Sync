<script setup lang="ts">
withDefaults(
  defineProps<{
    variant?: 'primary' | 'ghost'
    disabled?: boolean
  }>(),
  { variant: 'ghost', disabled: false },
)
</script>

<template>
  <button class="app-button" :class="`variant-${variant}`" :disabled="disabled">
    <slot />
  </button>
</template>

<style scoped>
.app-button {
  height: 32px;
  padding: 0 14px;
  border-radius: var(--radius-sm);
  font-size: 13px;
  font-weight: 500;
  font-family: inherit;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  transition: background 0.12s, filter 0.12s, opacity 0.12s;
}

.variant-primary {
  background: var(--color-blue);
  color: #fff;
}

.variant-primary:hover {
  filter: brightness(1.1);
}

.variant-primary:disabled {
  opacity: 0.35;
  cursor: not-allowed;
  filter: none;
}

.variant-ghost {
  background: transparent;
  color: var(--color-text-secondary);
}

.variant-ghost:hover {
  background: var(--color-surface-hover);
  color: var(--color-text-primary);
}
</style>
