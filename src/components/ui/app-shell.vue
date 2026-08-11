<script setup lang="ts">
import { RouterView } from 'vue-router'
import { useGlobalPreferences } from '@/composables/use-global-preferences'
import AppSidebar from './app-sidebar.vue'

useGlobalPreferences()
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
