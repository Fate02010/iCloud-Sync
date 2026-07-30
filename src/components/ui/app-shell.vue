<script setup lang="ts">
import { watchEffect, onUnmounted } from 'vue'
import { RouterView } from 'vue-router'
import AppSidebar from './app-sidebar.vue'

type Theme = 'light' | 'dark' | 'system'

const props = withDefaults(defineProps<{ theme?: Theme }>(), { theme: 'system' })

function applyTheme(theme: Theme) {
  const root = document.documentElement
  if (theme === 'system') {
    // Remove the override so the CSS `@media (prefers-color-scheme)` rule applies.
    delete root.dataset.theme
  } else {
    root.dataset.theme = theme
  }
}

watchEffect(() => {
  applyTheme(props.theme)
})

onUnmounted(() => {
  delete document.documentElement.dataset.theme
})
</script>

<template>
  <div class="app-shell">
    <AppSidebar />
    <main class="app-main">
      <RouterView />
    </main>
  </div>
</template>

<style scoped>
.app-shell {
  display: flex;
  height: 100%;
  overflow: hidden;
  background: var(--color-bg);
}

.app-main {
  flex: 1;
  display: flex;
  flex-direction: column;
  min-width: 0;
}
</style>
