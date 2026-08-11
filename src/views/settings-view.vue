<script setup lang="ts">
/**
 * SettingsView：设置页面。
 *
 * 设计要点（对齐 docs/详细功能设计文档.md §10 与 docs/ui-prototype/settings.html）：
 * - 通过 settingsStore 加载并更新当前账号设置；切换账号后 store 会重新 load。
 * - 下载位置调用 system.selectDirectory IPC 让用户选择目录。
 * - 并发数严格限制在 [1,5]；主题与语言变更后立即应用到 DOM 与 i18n。
 * - 当前阶段不接入账号管理、缓存清理等非核心功能；保留占位 UI 待后续迭代。
 */

import { computed, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useSettingsStore } from '@/stores/settings-store'
import { useAccountStore } from '@/stores/account-store'
import { THEME_OPTIONS } from '@/theme/theme-registry'
import type { AccountSettings, NetworkMode, PreviewCacheLimitMB, SyncFrequency } from '@shared/ipc-types'
import { PREVIEW_CACHE_LIMITS_MB } from '@shared/constants'

const { t, locale } = useI18n({ useScope: 'global' })

const store = useSettingsStore()
const accountStore = useAccountStore()

const directoryStructures: Array<{
  value: AccountSettings['directoryStructure']
  label: string
}> = [
  { value: 'year', label: 'Year' },
  { value: 'year-month', label: 'Year / Month' },
  { value: 'year-month-day', label: 'Year / Month / Day' },
  { value: 'flat', label: 'Flat' },
]

const languages: Array<{ value: AccountSettings['language']; label: string }> = [
  { value: 'zh-CN', label: '中文' },
  { value: 'en-US', label: 'English' },
]

const themes = THEME_OPTIONS

const concurrency = ref(3)
const downloadDir = ref('')
const directoryStructure = ref<AccountSettings['directoryStructure']>('year-month')
const theme = ref<AccountSettings['theme']>('system')
const language = ref<AccountSettings['language']>('zh-CN')
const syncFrequency = ref<SyncFrequency>('manual')

const settings = computed<AccountSettings | null>(() => store.settings)
const hasActiveAccount = computed(() => Boolean(accountStore.currentAccount))
const previewCacheLimit = computed(() => store.previewCacheLimitMB)
const previewCacheLimits = PREVIEW_CACHE_LIMITS_MB

function syncFromStore(): void {
  const s = settings.value
  if (!s) return
  concurrency.value = s.concurrency
  downloadDir.value = s.downloadDir
  directoryStructure.value = s.directoryStructure
  theme.value = s.theme
  language.value = s.language
}

watch(settings, syncFromStore, { deep: true })

onMounted(async () => {
  await store.loadNetworkMode()
  if (!hasActiveAccount.value) return
  await store.load()
  await loadSyncProfile()
  await store.loadPreviewCacheLimit()
  syncFromStore()
  store.applyTheme()
  locale.value = language.value
})

async function selectDirectory(): Promise<void> {
  const picked = await window.electronAPI.system.selectDirectory()
  if (picked === null) return
  downloadDir.value = picked
  await store.update({ downloadDir: picked })
}

async function loadSyncProfile(): Promise<void> {
  const profile = await window.electronAPI.sync.profile().catch(() => null)
  if (profile) syncFrequency.value = profile.syncFrequency
}

async function changeSyncFrequency(value: SyncFrequency): Promise<void> {
  syncFrequency.value = value
  await window.electronAPI.sync.setFrequency(value)
}

async function stepConcurrency(delta: number): Promise<void> {
  const next = Math.min(5, Math.max(1, concurrency.value + delta))
  if (next === concurrency.value) return
  concurrency.value = next
  await store.update({ concurrency: next })
}

async function changeDirectoryStructure(
  value: AccountSettings['directoryStructure'],
): Promise<void> {
  directoryStructure.value = value
  await store.update({ directoryStructure: value })
}

async function changeTheme(value: AccountSettings['theme']): Promise<void> {
  await store.update({ theme: value })
  theme.value = value
  store.applyTheme(value)
}

async function changeLanguage(value: AccountSettings['language']): Promise<void> {
  language.value = value
  locale.value = value
  await store.update({ language: value })
}

async function changePreviewCacheLimit(value: PreviewCacheLimitMB): Promise<void> {
  await store.setPreviewCacheLimit(value)
}

async function changeNetworkMode(value: NetworkMode): Promise<void> {
  await store.setNetworkMode(value)
}

async function clearPreviewCache(): Promise<void> {
  if (!window.confirm(t('settings.clearPreviewCacheConfirm'))) return
  await store.clearPreviewCache()
}

</script>

<template>
  <div class="settings-view">
    <div class="content-inner">
      <section class="settings-group" data-testid="network-mode">
        <h2 class="group-title">{{ t('settings.network') }}</h2>
        <div class="settings-card">
          <div class="setting-row setting-row-stack">
            <div class="setting-content">
              <div class="setting-label">{{ t('settings.networkMode') }}</div>
              <div class="setting-desc">{{ t('settings.networkModeDescription') }}</div>
            </div>
            <div class="network-options">
              <button
                type="button"
                class="network-option"
                :class="{ active: store.networkMode === 'direct' }"
                :disabled="store.networkModeUpdating"
                data-testid="network-mode-direct"
                @click="changeNetworkMode('direct')"
              >
                <span>{{ t('settings.networkDirect') }}</span>
                <small>{{ t('settings.networkDirectDescription') }}</small>
              </button>
              <button
                type="button"
                class="network-option"
                :class="{ active: store.networkMode === 'system' }"
                :disabled="store.networkModeUpdating"
                data-testid="network-mode-system"
                @click="changeNetworkMode('system')"
              >
                <span>{{ t('settings.networkSystem') }}</span>
                <small>{{ t('settings.networkSystemDescription') }}</small>
              </button>
            </div>
            <div v-if="store.networkModeUpdating" class="setting-desc">{{ t('settings.networkModeRestarting') }}</div>
          </div>
        </div>
      </section>

      <template v-if="hasActiveAccount">
      <!-- Storage -->
      <section class="settings-group">
        <h2 class="group-title">{{ t('settings.storage') }}</h2>
        <div class="settings-card">
          <div class="setting-row">
            <div class="setting-content">
              <div class="setting-label">{{ t('settings.downloadLocation') }}</div>
              <div class="setting-desc">
                {{ t('settings.diskSpaceWarning') }}
              </div>
            </div>
            <div class="path-row">
              <input
                class="path-input"
                type="text"
                :value="downloadDir"
                readonly
                :placeholder="t('settings.downloadLocation')"
              />
              <button
                class="path-btn"
                :title="t('common.save')"
                @click="selectDirectory"
              >
                <svg
                  width="14"
                  height="14"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="2"
                  stroke-linecap="round"
                >
                  <path
                    d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"
                  />
                </svg>
              </button>
            </div>
          </div>

          <div class="setting-row">
            <div class="setting-content">
              <div class="setting-label">{{ t('settings.directoryStructure') }}</div>
            </div>
            <select
              class="setting-select"
              :value="directoryStructure"
              @change="changeDirectoryStructure(($event.target as HTMLSelectElement).value as AccountSettings['directoryStructure'])"
            >
              <option
                v-for="opt in directoryStructures"
                :key="opt.value"
                :value="opt.value"
              >
                {{ opt.label }}
              </option>
            </select>
          </div>
          <div class="setting-row">
            <div class="setting-content">
              <div class="setting-label">{{ t('settings.thumbnailCache') }}</div>
              <div class="setting-desc">{{ t('settings.previewCacheDescription') }}</div>
            </div>
            <select
              class="setting-select"
              :value="previewCacheLimit"
              @change="changePreviewCacheLimit(Number(($event.target as HTMLSelectElement).value) as PreviewCacheLimitMB)"
            >
              <option v-for="limit in previewCacheLimits" :key="limit" :value="limit">
                {{ t('settings.previewCacheSize', { size: limit >= 1024 ? `${limit / 1024} GiB` : `${limit} MiB` }) }}
              </option>
            </select>
          </div>
          <div class="setting-row">
            <div class="setting-content">
              <div class="setting-label">{{ t('settings.clearPreviewCache') }}</div>
              <div class="setting-desc">{{ t('settings.clearPreviewCacheDescription') }}</div>
            </div>
            <button class="clear-cache-btn" type="button" @click="clearPreviewCache">
              {{ t('settings.clearCache') }}
            </button>
          </div>
        </div>
      </section>

      <section class="settings-group" data-testid="sync-frequency-setting">
        <h2 class="group-title">{{ t('sync.title') }}</h2>
        <div class="settings-card">
          <div class="setting-row">
            <div class="setting-content">
              <div class="setting-label">{{ t('sync.frequency') }}</div>
              <div class="setting-desc">{{ t('sync.targetDescription') }}</div>
            </div>
            <select
              class="setting-select"
              data-testid="sync-frequency"
              :value="syncFrequency"
              @change="changeSyncFrequency(($event.target as HTMLSelectElement).value as SyncFrequency)"
            >
              <option value="manual" data-testid="sync-frequency-manual">{{ t('sync.manual') }}</option>
              <option value="daily" data-testid="sync-frequency-daily">{{ t('sync.daily') }}</option>
              <option value="weekly" data-testid="sync-frequency-weekly">{{ t('sync.weekly') }}</option>
            </select>
          </div>
        </div>
      </section>

      <!-- Downloads -->
      <section class="settings-group">
        <h2 class="group-title">{{ t('settings.downloadsSection') }}</h2>
        <div class="settings-card">
          <div class="setting-row">
            <div class="setting-content">
              <div class="setting-label">{{ t('settings.concurrentDownloads') }}</div>
              <div class="setting-desc">1-5</div>
            </div>
            <div class="stepper">
              <button
                class="stepper-btn"
                :disabled="concurrency <= 1"
                @click="stepConcurrency(-1)"
              >
                -
              </button>
              <span class="stepper-val">{{ concurrency }}</span>
              <button
                class="stepper-btn"
                :disabled="concurrency >= 5"
                @click="stepConcurrency(1)"
              >
                +
              </button>
            </div>
          </div>
        </div>
      </section>

      <!-- Appearance -->
      <section class="settings-group">
        <h2 class="group-title">{{ t('settings.appearance') }}</h2>
        <div class="settings-card">
          <div class="setting-row theme-setting-row">
            <div class="setting-content">
              <div class="setting-label">{{ t('settings.theme') }}</div>
            </div>
            <div class="theme-options">
              <button
                v-for="opt in themes"
                :key="opt.value"
                type="button"
                class="theme-opt"
                :class="{ active: theme === opt.value }"
                :data-theme-option="opt.value"
                :data-testid="`theme-option-${opt.value}`"
                :data-theme-value="opt.value"
                :aria-pressed="theme === opt.value"
                :title="t(`settings.${opt.labelKey}`)"
                @click="changeTheme(opt.value)"
              >
                <span class="theme-opt-inner" :class="opt.previewClass" aria-hidden="true" />
                <span class="theme-label">{{ t(`settings.${opt.labelKey}`) }}</span>
              </button>
            </div>
          </div>

          <div class="setting-row">
            <div class="setting-content">
              <div class="setting-label">{{ t('settings.language') }}</div>
            </div>
            <select
              class="setting-select"
              data-testid="language-select"
              :value="language"
              @change="changeLanguage(($event.target as HTMLSelectElement).value as AccountSettings['language'])"
            >
              <option
                v-for="opt in languages"
                :key="opt.value"
                :value="opt.value"
              >
                {{ opt.label }}
              </option>
            </select>
          </div>
        </div>
      </section>
      </template>
    </div>
  </div>
</template>

<style scoped>
.settings-view {
  flex: 1;
  overflow-y: auto;
  padding: 32px 40px;
  background: var(--color-bg);
}

.content-inner {
  max-width: 640px;
  margin: 0 auto;
}

.settings-group {
  margin-bottom: 32px;
}

.group-title {
  font-size: 13px;
  font-weight: 600;
  color: var(--color-text-tertiary);
  letter-spacing: 0.04em;
  text-transform: uppercase;
  margin: 0 0 10px 4px;
}

.settings-card {
  background: var(--color-surface);
  border: 1px solid var(--color-card-border);
  border-radius: var(--radius-lg);
  overflow: hidden;
}

.setting-row {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 14px 18px;
  border-bottom: 1px solid var(--color-divider);
  min-height: 52px;
}

.setting-row:last-child {
  border-bottom: none;
}

.setting-row:hover {
  background: var(--color-surface-hover);
}

.setting-content {
  flex: 1;
  min-width: 0;
}

.setting-row-stack {
  align-items: flex-start;
  flex-direction: column;
}

.network-options {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
  width: 100%;
}

.network-option {
  display: flex;
  min-height: 68px;
  flex-direction: column;
  align-items: flex-start;
  gap: 4px;
  padding: 12px;
  border: 1px solid var(--color-card-border);
  border-radius: var(--radius-md);
  background: var(--color-surface-hover);
  color: var(--color-text-primary);
  cursor: pointer;
  font: inherit;
  text-align: left;
}

.network-option.active {
  border-color: var(--color-blue);
  background: var(--color-blue-soft);
}

.network-option:disabled {
  cursor: wait;
  opacity: 0.65;
}

.network-option small {
  color: var(--color-text-tertiary);
  font-size: 12px;
  line-height: 1.35;
}

.setting-label {
  font-size: 14px;
  font-weight: 500;
  color: var(--color-text-primary);
}

.setting-desc {
  font-size: 12px;
  color: var(--color-text-tertiary);
  margin-top: 1px;
}

.path-row {
  display: flex;
  align-items: center;
  gap: 8px;
  max-width: 320px;
  flex-shrink: 0;
}

.path-input {
  flex: 1;
  min-width: 0;
  background: var(--color-surface-hover);
  border: none;
  border-radius: var(--radius-sm);
  padding: 7px 12px;
  font-size: 12px;
  color: var(--color-text-primary);
  font-family: 'SF Mono', Menlo, monospace;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.path-input:focus {
  outline: 2px solid var(--color-blue);
  outline-offset: 1px;
}

.path-btn {
  width: 32px;
  height: 32px;
  border-radius: var(--radius-sm);
  border: 1px solid var(--color-card-border);
  background: var(--color-surface);
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
  color: var(--color-text-secondary);
  flex-shrink: 0;
  transition: background 0.12s, color 0.12s;
}

.path-btn:hover {
  background: var(--color-surface-hover);
  color: var(--color-text-primary);
}

.clear-cache-btn {
  border: 1px solid var(--color-card-border);
  border-radius: var(--radius-sm);
  background: var(--color-surface);
  color: var(--color-text-secondary);
  cursor: pointer;
  font: inherit;
  font-size: 13px;
  font-weight: 500;
  min-height: 32px;
  padding: 0 12px;
}

.clear-cache-btn:hover {
  background: var(--color-surface-hover);
  color: var(--color-text-primary);
}

.setting-select {
  appearance: none;
  -webkit-appearance: none;
  background: var(--color-surface-hover);
  border: none;
  border-radius: var(--radius-sm);
  padding: 6px 28px 6px 10px;
  font-size: 13px;
  font-weight: 500;
  color: var(--color-text-primary);
  font-family: inherit;
  cursor: pointer;
  background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='10' height='6' fill='none'%3E%3Cpath d='M1 1l4 4 4-4' stroke='%2386868B' stroke-width='1.5' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E");
  background-repeat: no-repeat;
  background-position: right 10px center;
  max-width: 200px;
}

.setting-select:focus {
  outline: 2px solid var(--color-blue);
  outline-offset: 1px;
}

.stepper {
  display: flex;
  align-items: center;
  background: var(--color-surface-hover);
  border-radius: var(--radius-sm);
  overflow: hidden;
  flex-shrink: 0;
}

.stepper-btn {
  width: 30px;
  height: 28px;
  border: none;
  background: none;
  cursor: pointer;
  font-size: 14px;
  font-weight: 600;
  color: var(--color-text-secondary);
  font-family: inherit;
  display: flex;
  align-items: center;
  justify-content: center;
  transition: background 0.12s, color 0.12s;
}

.stepper-btn:hover:not(:disabled) {
  background: var(--color-surface-active);
  color: var(--color-text-primary);
}

.stepper-btn:disabled {
  opacity: 0.4;
  cursor: not-allowed;
}

.stepper-val {
  width: 28px;
  text-align: center;
  font-size: 13px;
  font-weight: 600;
  color: var(--color-text-primary);
  font-variant-numeric: tabular-nums;
}

.theme-options {
  display: flex;
  gap: 6px;
  flex-shrink: 0;
  flex-wrap: wrap;
}

.theme-setting-row {
  align-items: flex-start;
  flex-direction: column;
  gap: 8px;
}

.theme-opt {
  width: 52px;
  border: 2px solid var(--color-card-border);
  border-radius: var(--radius-md);
  background: var(--color-surface);
  cursor: pointer;
  padding: 0;
  display: flex;
  flex-direction: column;
  align-items: stretch;
  transition: border-color 0.15s;
  font-family: inherit;
}

.theme-opt:hover {
  border-color: var(--color-text-tertiary);
}

.theme-opt.active {
  border-color: var(--color-blue);
  background: var(--color-blue-soft);
}

.theme-opt-inner {
  height: 26px;
  border-radius: 5px 5px 0 0;
  display: block;
}

.theme-preview-system { background: linear-gradient(to right, #F5F5F7 50%, #1C1C1E 50%); }
.theme-preview-light { background: #F5F5F7; }
.theme-preview-dark { background: #1C1C1E; }
.theme-preview-aurora { background: linear-gradient(135deg, #F8F3EB, #C87E14); }
.theme-preview-midnight { background: linear-gradient(135deg, #08080F, #818CF8); }
.theme-preview-frost { background: linear-gradient(135deg, #D8E0EA, #4A7CC2); }
.theme-preview-forest { background: linear-gradient(135deg, #0C150F, #34D399); }
.theme-preview-sakura { background: linear-gradient(135deg, #FDF3F4, #D4628A); }

.theme-label {
  font-size: 9px;
  color: var(--color-text-tertiary);
  text-align: center;
  padding: 3px 0;
  line-height: 1;
}
</style>
