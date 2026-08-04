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
  <div class="app-frame">
    <div class="window-drag-region" data-testid="window-drag-region" aria-hidden="true"></div>
    <div class="app-shell">
      <AppSidebar />
      <main class="app-main">
        <RouterView />
      </main>
    </div>
  </div>
</template>

<style scoped>
.app-frame {
  display: flex;
  flex-direction: column;
  height: 100%;
  overflow: hidden;
  background: var(--color-bg);
}

.window-drag-region {
  height: 36px;
  flex-shrink: 0;
  -webkit-app-region: drag;
  app-region: drag;
}

.app-shell {
  display: flex;
  flex: 1;
  min-height: 0;
  overflow: hidden;
}

.app-main {
  flex: 1;
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
}
</style>
