import { beforeEach, describe, expect, test, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { createI18n } from 'vue-i18n'
import { createPinia, setActivePinia } from 'pinia'
import SettingsView from '@/views/settings-view.vue'
import zhCN from '@/locales/zh-CN.json'
import enUS from '@/locales/en-US.json'
import type { AccountSettings, ElectronAPI } from '@shared/ipc-types'
import { useAccountStore } from '@/stores/account-store'

const settings: AccountSettings = {
  downloadDir: '/tmp/icloud', directoryStructure: 'year-month', concurrency: 3,
  autoRetry: true, maxRetryAttempts: 3, resumeDownloads: true, rememberLogin: true,
  tlsValidation: true, diskSpaceWarning: 10, language: 'zh-CN', theme: 'system',
}

function installApi() {
  const sync = {
    profile: vi.fn(async () => ({
      accountId: 'account-1', targetDir: '/tmp/icloud', targetVolumeIdentity: 'volume-a',
      syncFrequency: 'manual' as const, initialSyncCompleted: false,
      lastSuccessAt: null, createdAt: '', updatedAt: '',
    })),
    setFrequency: vi.fn(async (frequency: 'manual' | 'daily' | 'weekly') => ({
      accountId: 'account-1', targetDir: '/tmp/icloud', targetVolumeIdentity: 'volume-a',
      syncFrequency: frequency, initialSyncCompleted: false,
      lastSuccessAt: null, createdAt: '', updatedAt: '',
    })),
  }
  Object.assign(window, {
    electronAPI: {
      network: { getMode: vi.fn(async () => 'direct'), setMode: vi.fn() },
      settings: { get: vi.fn(async () => settings), update: vi.fn() },
      sync,
      previewCache: { getLimitMB: vi.fn(async () => 2048), setLimitMB: vi.fn(), clear: vi.fn() },
      system: { selectDirectory: vi.fn() },
    } as unknown as ElectronAPI,
  })
  return sync
}

const i18n = createI18n({
  legacy: false, locale: 'zh-CN', fallbackLocale: 'en-US',
  messages: { 'zh-CN': zhCN, 'en-US': enUS },
})

describe('SettingsView sync controls', () => {
  let pinia: ReturnType<typeof createPinia>

  beforeEach(() => {
    pinia = createPinia()
    setActivePinia(pinia)
    installApi()
    const accountStore = useAccountStore()
    accountStore.currentAccount = {
      id: 'account-1', appleId: 'tester@example.invalid', displayName: 'Tester',
      status: 'online', isActive: true,
    }
  })

  test('changes sync frequency without exposing an external icloudpd control', async () => {
    const sync = installApi()
    const wrapper = mount(SettingsView, { global: { plugins: [i18n, pinia] } })
    await vi.waitFor(() => expect(sync.profile).toHaveBeenCalled())

    expect(wrapper.find('[data-testid="direct-backup"]').exists()).toBe(false)
    await wrapper.get('[data-testid="sync-frequency"]').setValue('weekly')
    expect(sync.setFrequency).toHaveBeenCalledWith('weekly')
  })
})
