<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { useAccountStore } from '@/stores/account-store'
import AppModal from '@/components/ui/app-modal.vue'
import type { AccountInfo } from '@shared/ipc-types'

const { t } = useI18n()
const store = useAccountStore()

const emit = defineEmits<{ add: [] }>()

const pendingRemoval = ref<AccountInfo | null>(null)

const accounts = computed(() => store.accounts)

function statusLabel(account: AccountInfo): string {
  if (account.isActive) return t('account.active')
  switch (account.status) {
    case 'online':
      return t('account.online')
    case 'offline':
      return t('account.offline')
    case 'token_expired':
      return t('account.tokenExpired')
    default:
      return ''
  }
}

function statusClass(account: AccountInfo): string {
  if (account.isActive) return 'active'
  return account.status
}

async function switchTo(account: AccountInfo): Promise<void> {
  if (account.isActive) return
  await store.switchAccount(account.id)
}

function confirmRemove(account: AccountInfo): void {
  pendingRemoval.value = account
}

async function doRemove(): Promise<void> {
  if (!pendingRemoval.value) return
  await store.removeAccount(pendingRemoval.value.id)
  pendingRemoval.value = null
}

function cancelRemove(): void {
  pendingRemoval.value = null
}
</script>

<template>
  <div class="account-switcher">
    <header class="switcher-header">
      <span class="title">{{ t('account.title') }}</span>
      <button class="add-btn" type="button" @click="emit('add')">
        {{ t('account.add') }}
      </button>
    </header>

    <ul class="account-list">
      <li
        v-for="account in accounts"
        :key="account.id"
        :class="['account-item', { active: account.isActive }]"
      >
        <button class="account-main" type="button" @click="switchTo(account)">
          <span :class="['status-dot', statusClass(account)]" aria-hidden="true"></span>
          <span class="account-info">
            <span class="account-name">{{ account.displayName || account.appleId }}</span>
            <span class="account-email">{{ account.appleId }}</span>
          </span>
          <span class="account-status">{{ statusLabel(account) }}</span>
        </button>
        <button
          class="remove-btn"
          type="button"
          :title="t('account.remove')"
          @click="confirmRemove(account)"
        >
          ×
        </button>
      </li>
    </ul>

    <AppModal
      :open="pendingRemoval !== null"
      :title="t('account.removeConfirmTitle')"
      @close="cancelRemove"
    >
      <p class="remove-warning">{{ t('account.removeConfirmDesc') }}</p>
      <div class="modal-actions">
        <button class="btn-secondary" type="button" @click="cancelRemove">
          {{ t('common.cancel') }}
        </button>
        <button class="btn-danger" type="button" @click="doRemove">
          {{ t('account.remove') }}
        </button>
      </div>
    </AppModal>
  </div>
</template>

<style scoped>
.account-switcher {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.switcher-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.title {
  font-size: 14px;
  font-weight: 700;
}

.add-btn {
  background: none;
  border: none;
  color: var(--color-blue);
  cursor: pointer;
  font-family: inherit;
  font-size: 13px;
}

.add-btn:hover {
  opacity: 0.7;
}

.account-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.account-item {
  display: flex;
  align-items: center;
  border-radius: var(--radius-sm);
  padding: 8px 10px;
  transition: background 0.12s;
}

.account-item:hover {
  background: var(--color-surface-hover);
}

.account-item.active {
  background: var(--color-nav-active);
}

.account-main {
  flex: 1;
  display: flex;
  align-items: center;
  gap: 10px;
  background: none;
  border: none;
  cursor: pointer;
  font-family: inherit;
  text-align: left;
  padding: 0;
  min-width: 0;
}

.status-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  flex-shrink: 0;
}

.status-dot.online,
.status-dot.active {
  background: var(--color-green);
}

.status-dot.offline {
  background: var(--color-text-tertiary);
}

.status-dot.token_expired {
  background: var(--color-orange);
}

.account-info {
  display: flex;
  flex-direction: column;
  min-width: 0;
  flex: 1;
}

.account-name {
  font-size: 13px;
  font-weight: 500;
  color: var(--color-text-primary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.account-email {
  font-size: 11px;
  color: var(--color-text-secondary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.account-status {
  font-size: 11px;
  color: var(--color-text-secondary);
  flex-shrink: 0;
}

.remove-btn {
  background: none;
  border: none;
  cursor: pointer;
  color: var(--color-text-tertiary);
  font-size: 18px;
  padding: 2px 6px;
  line-height: 1;
  flex-shrink: 0;
}

.remove-btn:hover {
  color: var(--color-red);
}

.remove-warning {
  font-size: 13px;
  color: var(--color-text-secondary);
  line-height: 1.5;
  margin: 0;
}

.modal-actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  margin-top: 20px;
}

.btn-secondary,
.btn-danger {
  height: 32px;
  padding: 0 14px;
  border-radius: var(--radius-sm);
  font-size: 13px;
  font-weight: 500;
  font-family: inherit;
  cursor: pointer;
  border: none;
}

.btn-secondary {
  background: var(--color-overlay);
  color: var(--color-text-primary);
}

.btn-danger {
  background: var(--color-red);
  color: #fff;
}
</style>
