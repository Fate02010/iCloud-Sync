<script setup lang="ts">
import { computed, type Component } from 'vue'
import { RouterLink } from 'vue-router'
import { useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import {
  IconAlbum,
  IconCloud,
  IconDownload,
  IconFolder,
  IconHistory,
  IconLogin,
  IconLogout,
  IconPhoto,
  IconRefresh,
  IconSettings,
} from '@tabler/icons-vue'
import appMarkUrl from '@/assets/app-mark.png'
import { useAccountStore } from '@/stores/account-store'
import { useAuthStore } from '@/stores/auth-store'
import { isAuthenticated } from '@/router'

const { t } = useI18n()
const router = useRouter()
const accountStore = useAccountStore()
const authStore = useAuthStore()
const activeAccount = computed(() => accountStore.currentAccount)

interface NavItem {
  name: string
  labelKey: string
  icon: Component
}

interface NavSection {
  titleKey: string
  items: NavItem[]
}

const sections: NavSection[] = [
  {
    titleKey: 'shell.sidebar.library',
    items: [
      { name: 'photos', labelKey: 'nav.photos', icon: IconPhoto },
      { name: 'albums', labelKey: 'nav.albums', icon: IconAlbum },
    ],
  },
  {
    titleKey: 'shell.sidebar.tools',
    items: [
      { name: 'sync', labelKey: 'nav.sync', icon: IconRefresh },
      { name: 'downloads', labelKey: 'nav.downloads', icon: IconDownload },
      { name: 'local-media', labelKey: 'nav.localMedia', icon: IconFolder },
      { name: 'icloud', labelKey: 'nav.icloud', icon: IconCloud },
      { name: 'history', labelKey: 'nav.history', icon: IconHistory },
    ],
  },
  {
    titleKey: 'shell.sidebar.system',
    items: [
      { name: 'settings', labelKey: 'nav.settings', icon: IconSettings },
      { name: 'login', labelKey: 'auth.login', icon: IconLogin },
    ],
  },
]

async function signOut(): Promise<void> {
  const accountId = activeAccount.value?.id
  if (!accountId) return
  await authStore.logout(accountId)
  accountStore.reset()
  isAuthenticated.value = false
  await router.replace({ name: 'login' })
}
</script>

<template>
  <aside class="app-sidebar">
    <div class="sidebar-top">
      <img :src="appMarkUrl" class="app-mark" data-testid="app-mark" alt="" />
      <span class="app-name">{{ t('app.name') }}</span>
    </div>

    <nav class="sidebar-nav">
      <template v-for="section in sections" :key="section.titleKey">
        <div class="nav-section">{{ t(section.titleKey) }}</div>
        <RouterLink
          v-for="item in section.items"
          :key="item.name"
          v-show="item.name !== 'login' || !activeAccount"
          :to="{ name: item.name }"
          class="nav-item"
          active-class="active"
        >
          <component
            :is="item.icon"
            class="nav-icon"
            :data-nav-icon="item.name"
            :size="16"
            :stroke-width="1.5"
            aria-hidden="true"
          />
          {{ t(item.labelKey) }}
        </RouterLink>
        <button
          v-if="section.titleKey === 'shell.sidebar.system' && activeAccount"
          type="button"
          class="nav-item sign-out"
          data-testid="sign-out"
          @click="signOut"
        >
          <IconLogout
            class="nav-icon"
            data-nav-icon="logout"
            :size="16"
            :stroke-width="1.5"
            aria-hidden="true"
          />
          {{ t('auth.logout') }}
        </button>
      </template>
    </nav>

    <div class="sidebar-footer">
      <div class="storage-bar"><div class="storage-fill"></div></div>
      <span class="storage-text">{{ t('shell.sidebar.storagePlaceholder') }}</span>
    </div>
  </aside>
</template>

<style scoped>
.app-sidebar {
  width: var(--sidebar-width);
  min-width: var(--sidebar-width);
  height: 100%;
  background: var(--color-sidebar-bg);
  backdrop-filter: var(--backdrop-filter);
  -webkit-backdrop-filter: var(--backdrop-filter);
  border-right: 1px solid var(--color-card-border);
  display: flex;
  flex-direction: column;
  user-select: none;
  z-index: 10;
}

.sidebar-top {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 20px 16px 12px;
  border-bottom: 1px solid var(--color-divider);
}

.app-mark {
  width: 28px;
  height: 28px;
  border-radius: 6px;
}

.app-name {
  font-size: 14px;
  font-weight: 700;
  letter-spacing: -0.01em;
}

.sidebar-nav {
  flex: 1;
  padding: 12px 10px;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.nav-section {
  font-size: 11px;
  font-weight: 600;
  color: var(--color-text-tertiary);
  padding: 16px 12px 6px;
  letter-spacing: 0.04em;
  text-transform: uppercase;
}

.nav-item {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 9px 12px;
  border-radius: var(--radius-sm);
  font-size: 13px;
  font-weight: 500;
  color: var(--color-text-secondary);
  transition: background 0.12s, color 0.12s;
}

.sign-out {
  width: 100%;
  border: 0;
  background: transparent;
  font-family: inherit;
  text-align: left;
  cursor: pointer;
}

.nav-item:hover {
  background: var(--color-surface-hover);
  color: var(--color-text-primary);
}

.nav-icon {
  flex: 0 0 auto;
  opacity: 0.6;
}

.nav-item:hover .nav-icon {
  opacity: 0.85;
}

.nav-item.active {
  background: var(--color-nav-active);
  color: var(--color-blue);
  font-weight: 600;
}

.nav-item.active .nav-icon {
  opacity: 1;
}

.sidebar-footer {
  padding: 12px 16px;
  border-top: 1px solid var(--color-divider);
  display: flex;
  align-items: center;
  gap: 8px;
}

.storage-bar {
  flex: 1;
  height: 4px;
  background: var(--color-overlay);
  border-radius: 2px;
  overflow: hidden;
}

.storage-fill {
  height: 100%;
  background: var(--color-blue);
  border-radius: 2px;
  width: 62%;
  transition: width 0.3s;
}

.storage-text {
  font-size: 11px;
  color: var(--color-text-tertiary);
  white-space: nowrap;
}
</style>
