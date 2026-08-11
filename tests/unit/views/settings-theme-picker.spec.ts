import { beforeEach, describe, expect, test, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { createI18n } from 'vue-i18n'
import { createPinia, setActivePinia } from 'pinia'
import SettingsView from '@/views/settings-view.vue'
import zhCN from '@/locales/zh-CN.json'
import enUS from '@/locales/en-US.json'
import { useAccountStore } from '@/stores/account-store'
import type { AccountSettings, ElectronAPI } from '@shared/ipc-types'
import { THEME_IDS } from '@shared/theme'

const settings: AccountSettings = {
  downloadDir: '/tmp/icloud',
  directoryStructure: 'year-month',
  concurrency: 3,
  autoRetry: true,
  maxRetryAttempts: 3,
  resumeDownloads: true,
  rememberLogin: true,
  tlsValidation: true,
  diskSpaceWarning: 10,
  language: 'zh-CN',
  theme: 'system',
}

describe('SettingsView theme picker', () => {
  let pinia: ReturnType<typeof createPinia>

  beforeEach(() => {
    document.documentElement.removeAttribute('data-theme')
    pinia = createPinia()
    setActivePinia(pinia)
    useAccountStore().currentAccount = {
      id: 'account-1',
      appleId: 'tester@example.invalid',
      displayName: 'Tester',
      status: 'online',
      isActive: true,
    }
    window.electronAPI = {
      network: { getMode: vi.fn(async () => 'direct'), setMode: vi.fn() },
      settings: { get: vi.fn(async () => settings), update: vi.fn() },
      sync: { profile: vi.fn(async () => null) },
      previewCache: { getLimitMB: vi.fn(async () => 2048) },
    } as unknown as ElectronAPI
  })

  test('renders every theme preview and persists the selected theme', async () => {
    const i18n = createI18n({
      legacy: false,
      locale: 'zh-CN',
      fallbackLocale: 'en-US',
      messages: { 'zh-CN': zhCN, 'en-US': enUS },
    })
    const wrapper = mount(SettingsView, { global: { plugins: [i18n, pinia] } })
    await flushPromises()

    const options = wrapper.findAll('[data-theme-option]')
    expect(options.map((option) => option.attributes('data-theme-option'))).toEqual(THEME_IDS)
    expect(wrapper.get('[data-theme-option="system"]').attributes('aria-pressed')).toBe('true')

    await wrapper.get('[data-theme-option="forest"]').trigger('click')
    await flushPromises()

    expect(window.electronAPI.settings.update).toHaveBeenCalledWith({ theme: 'forest' })
    expect(document.documentElement.dataset.theme).toBe('forest')
    expect(wrapper.get('[data-theme-option="forest"]').classes()).toContain('active')
  })
})
