import { defineStore } from 'pinia'
import { ref } from 'vue'
import type { AccountSettings, NetworkMode, PreviewCacheLimitMB } from '@shared/ipc-types'
import { DEFAULT_PREVIEW_CACHE_MAX_MB } from '@shared/constants'
import type { Theme } from '@shared/theme'

/**
 * settingsStore：渲染进程侧的账号设置状态镜像。
 *
 * - load 调用 IPC settings.get 拉取当前账号设置；切换账号后应再次调用 load。
 * - update 调用 IPC settings.update 并在本地合并 patch，避免等待再次 IPC 往返。
 * - applyTheme 根据 settings.theme 在 document.documentElement 上设置 data-theme 属性；
 *   'system' 时移除属性以回退到 prefers-color-scheme 媒体查询。
 * - 不持有任何凭证或 token；所有持久化由主进程负责。
 */
export const useSettingsStore = defineStore('settings', () => {
  const settings = ref<AccountSettings | null>(null)
  const loading = ref(false)
  const previewCacheLimitMB = ref<PreviewCacheLimitMB>(DEFAULT_PREVIEW_CACHE_MAX_MB)
  const networkMode = ref<NetworkMode>('direct')
  const networkModeUpdating = ref(false)
  let loadVersion = 0

  async function loadNetworkMode(): Promise<void> {
    networkMode.value = await window.electronAPI.network.getMode()
  }

  async function setNetworkMode(value: NetworkMode): Promise<void> {
    networkModeUpdating.value = true
    try {
      await window.electronAPI.network.setMode(value)
      networkMode.value = value
    } finally {
      networkModeUpdating.value = false
    }
  }

  async function load(): Promise<boolean> {
    const version = ++loadVersion
    loading.value = true
    try {
      const loaded = await window.electronAPI.settings.get()
      if (version !== loadVersion) return false
      settings.value = loaded
      return true
    } finally {
      if (version === loadVersion) loading.value = false
    }
  }

  async function update(patch: Partial<AccountSettings>): Promise<void> {
    await window.electronAPI.settings.update(patch)
    if (settings.value) {
      settings.value = { ...settings.value, ...patch }
    }
  }

  async function loadPreviewCacheLimit(): Promise<void> {
    previewCacheLimitMB.value = await window.electronAPI.previewCache.getLimitMB()
  }

  async function setPreviewCacheLimit(value: PreviewCacheLimitMB): Promise<void> {
    await window.electronAPI.previewCache.setLimitMB(value)
    previewCacheLimitMB.value = value
  }

  async function clearPreviewCache(): Promise<void> {
    await window.electronAPI.previewCache.clear()
  }

  /** 将指定主题应用到文档根节点；缺省时使用当前账号设置。 */
  function applyTheme(theme: Theme = settings.value?.theme ?? 'system'): void {
    if (theme === 'system') {
      document.documentElement.removeAttribute('data-theme')
    } else {
      document.documentElement.setAttribute('data-theme', theme)
    }
  }

  return {
    settings,
    loading,
    previewCacheLimitMB,
    networkMode,
    networkModeUpdating,
    load,
    update,
    loadPreviewCacheLimit,
    setPreviewCacheLimit,
    clearPreviewCache,
    loadNetworkMode,
    setNetworkMode,
    applyTheme,
  }
})
