import { defineStore } from 'pinia'
import { ref } from 'vue'
import type { AccountSettings } from '@shared/ipc-types'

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

  async function load(): Promise<void> {
    loading.value = true
    try {
      settings.value = await window.electronAPI.settings.get()
    } finally {
      loading.value = false
    }
  }

  async function update(patch: Partial<AccountSettings>): Promise<void> {
    await window.electronAPI.settings.update(patch)
    if (settings.value) {
      settings.value = { ...settings.value, ...patch }
    }
  }

  /** 将当前 theme 应用到 document.documentElement；store 无 settings 时无操作。 */
  function applyTheme(): void {
    const theme = settings.value?.theme
    if (!theme) return
    if (theme === 'system') {
      document.documentElement.removeAttribute('data-theme')
    } else {
      document.documentElement.setAttribute('data-theme', theme)
    }
  }

  return { settings, loading, load, update, applyTheme }
})
